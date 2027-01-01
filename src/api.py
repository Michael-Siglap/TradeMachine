"""The web app's API. It also serves the front end once that has been built."""

from __future__ import annotations

import threading
from collections import defaultdict
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, replace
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
    check_warnings,
    run_backtest,
    score_risk,
    summarize,
)
from src.cash import BILLS, earns_interest, interest_for, load_rates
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
from src.paper import (
    count_falls,
    follow_calls,
    is_followed,
    judge_calls,
    read_calls,
)

WEB_BUILD = Path(__file__).resolve().parents[1] / "web" / "dist"
RETRY_YAHOO_AFTER = timedelta(minutes=1)

app = FastAPI(title="TradeMachine")


@dataclass(frozen=True)
class _Loaded:
    market: Market
    forecast: Forecast


_markets: dict[str, tuple[Market, datetime]] = {}  # With when to check again.
_loaded: dict[str, _Loaded] = {}
_locks: defaultdict[str, threading.RLock] = defaultdict(threading.RLock)


def _market(symbol: str) -> Market:
    """Return a market's prices, reusing the ones in memory if fresh."""
    symbol = normalize_symbol(symbol)
    with _locks[symbol]:
        now = datetime.now(timezone.utc)
        known, check_again = _markets.get(symbol, (None, now))
        if known and now < check_again:
            return known
        market = load_market(symbol)
        if known and known.prices.equals(market.prices):
            market = replace(market, prices=known.prices)
        wait = RETRY_YAHOO_AFTER if market.stale else CACHE_LIFETIME
        _markets[symbol] = market, now + wait
        return market


def _load(symbol: str) -> _Loaded:
    """Return a market and its forecast, training only when prices change.

    The lock means two requests for the same market train the model once.
    """
    symbol = normalize_symbol(symbol)
    with _locks[symbol]:
        market, known = _market(symbol), _loaded.get(symbol)
        if known and known.market is market:
            return known
        unchanged = known and known.market.prices is market.prices
        _loaded[symbol] = _Loaded(
            market=market,
            forecast=(
                known.forecast if unchanged else walk_forward(market.prices["Close"])
            ),
        )
        return _loaded[symbol]


@contextmanager
def _working_on(symbol: str) -> Iterator[_Loaded]:
    """Load a market, and let no other request calculate with it meanwhile.

    The page asks for several results at once. pandas prepares an index the
    first time it is searched, and a second thread searching the same one before
    that is finished gets an error or a wrong answer.

    The interest rates are fetched before that, so that while Yahoo is slow to
    send them, the market's forecast doesn't have to wait.
    """
    symbol = normalize_symbol(symbol)
    if earns_interest(_market(symbol)):
        load_rates(_market)
    with _locks[symbol]:
        yield _load(symbol)


def _interest(market: Market) -> pd.Series | None:
    if not earns_interest(market):
        return None
    with _locks[BILLS]:  # Every market in dollars shares these rates.
        return interest_for(market, _market)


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
            "usual": _numbers(result.usual),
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
    """How good the warnings were, and what acting on them would have made."""
    with _working_on(symbol) as loaded:
        interest = _interest(loaded.market)
        result = run_backtest(loaded.forecast, limit, cost, interest)
        warnings = check_warnings(loaded.forecast, limit)
    values = {
        "model": result.model,
        "same_share": result.same_share,
        "holding": result.holding,
    }
    return JSONResponse(
        {
            **{name: _numbers(value, 2) for name, value in values.items()},
            "summary": {name: summarize(value) for name, value in values.items()},
            "share": result.share,
            "interest": interest is not None,
            "warnings": {"limit": limit, **warnings},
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


@app.get("/api/markets/{symbol:path}/verdict")
def verdict(
    symbol: str,
    limit: float = Query(DEFAULT_LIMIT, ge=0, le=1),
    cost: float = Query(DEFAULT_COST, ge=0, le=0.05),
) -> JSONResponse:
    """The backtest in a few numbers, for comparing markets."""
    with _working_on(symbol) as loaded:
        interest = _interest(loaded.market)
        result = run_backtest(loaded.forecast, limit, cost, interest)
        warnings = check_warnings(loaded.forecast, limit)
    return JSONResponse(
        {
            **_identity(loaded),
            "since": _days(loaded.forecast.close.index[:1])[0],
            "warnings": {"limit": limit, **warnings},
            "share": result.share,
            "model": summarize(result.model),
            "same_share": summarize(result.same_share),
        }
    )


@app.get("/api/markets/{symbol:path}/paper")
def paper(symbol: str) -> JSONResponse:
    """The calls saved as they were made, and what following them has made."""
    symbol = normalize_symbol(symbol)
    with _working_on(symbol) as loaded:
        calls = read_calls(symbol)
        interest = _interest(loaded.market)
        account = follow_calls(loaded.forecast.close, calls, interest)
        judged = judge_calls(loaded.forecast.close, calls)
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
                    "worst": worst,
                    "fell": bool(after.fell),
                    "late": bool(after.late),
                }
                for call, after, worst in zip(
                    calls.itertuples(),
                    judged.itertuples(),
                    _numbers(judged["worst"]),
                    strict=True,
                )
            ],
            "falls": count_falls(calls, judged),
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
