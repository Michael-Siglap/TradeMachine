"""The web app's API. It also serves the front end once that has been built."""

from __future__ import annotations

import threading
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pandas as pd
from fastapi import FastAPI, Query, Request
from fastapi.responses import JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles

from src.backtest import (
    DEFAULT_COST,
    DEFAULT_LIMIT,
    by_year,
    run_backtest,
    score_risk,
    summarize,
)
from src.data import (
    CACHE_LIFETIME,
    MARKETS,
    Market,
    MarketError,
    UnknownMarketError,
    YahooUnavailableError,
    load_market,
    normalize_symbol,
)
from src.features import FEATURES, YEAR
from src.model import Forecast, walk_forward
from src.paper import follow_calls, is_followed, read_calls

WEB_BUILD = Path(__file__).resolve().parents[1] / "web" / "dist"
RETRY_YAHOO_AFTER = timedelta(minutes=1)

app = FastAPI(title="TradeMachine")


@dataclass(frozen=True)
class _Loaded:
    market: Market
    forecast: Forecast
    check_again: datetime


_loaded: dict[str, _Loaded] = {}
_locks: defaultdict[str, threading.Lock] = defaultdict(threading.Lock)


def _load(symbol: str) -> _Loaded:
    """Return a market and its forecast, reusing the one in memory if fresh.

    The lock means two requests for the same market train the model once.
    """
    symbol = normalize_symbol(symbol)
    with _locks[symbol]:
        now = datetime.now(timezone.utc)
        known = _loaded.get(symbol)
        if known and now < known.check_again:
            return known
        market = load_market(symbol)
        unchanged = known and known.market.prices.equals(market.prices)
        _loaded[symbol] = _Loaded(
            market=market,
            forecast=(
                known.forecast if unchanged else walk_forward(market.prices["Close"])
            ),
            check_again=now + (RETRY_YAHOO_AFTER if market.stale else CACHE_LIFETIME),
        )
        return _loaded[symbol]


@app.exception_handler(MarketError)
def _explain(_: Request, error: MarketError) -> JSONResponse:
    status = {UnknownMarketError: 404, YahooUnavailableError: 503}.get(type(error), 422)
    return JSONResponse({"message": str(error)}, status)


@app.get("/api/markets")
def list_markets() -> JSONResponse:
    """The built-in markets."""
    return JSONResponse([{"symbol": s, "name": n} for s, n in MARKETS.items()])


@app.get("/api/markets/{symbol:path}/glance")
def glance(symbol: str) -> JSONResponse:
    """The past year and the latest risk, for the list of markets."""
    loaded = _load(symbol)
    forecast = loaded.forecast
    return JSONResponse(
        {
            **_identity(loaded),
            "date": _days(forecast.close.index[-1:])[0],
            "close": _numbers(forecast.close.iloc[-YEAR:], 6),
            "risk": _numbers(forecast.risk.iloc[-YEAR:]),
        }
    )


@app.get("/api/markets/{symbol:path}/forecast")
def forecast(symbol: str) -> JSONResponse:
    """Every daily prediction, and how far each signal moved it."""
    loaded = _load(symbol)
    result = loaded.forecast
    return JSONResponse(
        {
            **_identity(loaded),
            "currency": loaded.market.currency,
            "stale": loaded.market.stale,
            "defaults": {"limit": DEFAULT_LIMIT, "cost": DEFAULT_COST},
            "dates": _days(result.close.index),
            "close": _numbers(result.close, 6),
            "risk": _numbers(result.risk),
            "starting": _numbers(result.starting),
            "worst": _numbers(result.worst),
            "signals": [
                {
                    "key": feature.key,
                    "label": feature.label,
                    "values": _numbers(result.signals[feature.key]),
                    "pushes": _numbers(result.pushes[feature.key]),
                }
                for feature in FEATURES
            ],
            "score": score_risk(result),
        }
    )


@app.get("/api/markets/{symbol:path}/backtest")
def backtest(
    symbol: str,
    limit: float = Query(DEFAULT_LIMIT, ge=0, le=1),
    cost: float = Query(DEFAULT_COST, ge=0, le=0.05),
) -> JSONResponse:
    """What following the model would have made, next to simply holding."""
    result = run_backtest(_load(symbol).forecast, limit, cost)
    return JSONResponse(
        {
            "model": _numbers(result.model, 2),
            "holding": _numbers(result.holding, 2),
            "summary": {
                "model": summarize(result.model),
                "holding": summarize(result.holding),
                "time_in": float(result.held.mean()),
            },
            "years": [
                {"year": int(year), **row}
                for year, row in by_year(result).round(4).to_dict("index").items()
            ],
            "trades": [
                {
                    "bought": str(trade.bought.date()),
                    "sold": None if pd.isna(trade.sold) else str(trade.sold.date()),
                    "gain": round(trade.gain, 4),
                }
                for trade in result.trades.itertuples()
            ],
        }
    )


@app.get("/api/markets/{symbol:path}/paper")
def paper(symbol: str) -> JSONResponse:
    """The calls saved as they were made, and what following them has made."""
    forecast = _load(symbol).forecast
    symbol = normalize_symbol(symbol)
    calls = read_calls(symbol)
    account = follow_calls(forecast.close, calls)
    worst = forecast.worst.reindex(calls["day"])
    return JSONResponse(
        {
            "followed": is_followed(symbol),
            "limit": DEFAULT_LIMIT,
            "calls": [
                {
                    "day": str(call.day.date()),
                    "saved_at": call.saved_at.isoformat(),
                    "risk": call.risk,
                    "fall_size": call.fall_size,
                    "own": bool(call.own),
                    "worst": after,
                }
                for call, after in zip(calls.itertuples(), _numbers(worst))
            ],
            "missed": account.missed if account else 0,
            "dates": _days(account.result.model.index) if account else [],
            "model": _numbers(account.result.model, 2) if account else [],
            "holding": _numbers(account.result.holding, 2) if account else [],
        }
    )


def _identity(loaded: _Loaded) -> dict:
    return {
        "symbol": loaded.market.symbol,
        "name": loaded.market.name,
        "kind": loaded.market.kind,
        "fall_size": loaded.forecast.fall_size,
    }


def _days(index: pd.DatetimeIndex) -> list[str]:
    return index.strftime("%Y-%m-%d").tolist()


def _numbers(values: pd.Series, decimals: int = 4) -> list[float | None]:
    """Round for the wire. JSON has no NaN, so unknown values become null."""
    return [None if v != v else v for v in values.round(decimals).tolist()]


if WEB_BUILD.is_dir():
    app.mount("/", StaticFiles(directory=WEB_BUILD, html=True))
else:

    @app.get("/")
    def not_built() -> PlainTextResponse:
        return PlainTextResponse(
            "The web app hasn't been built yet. Run this, then restart:\n\n"
            "    cd web && npm install && npm run build\n"
        )
