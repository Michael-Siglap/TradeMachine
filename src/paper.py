"""Paper trading: save each day's call before its outcome, and follow it.

A backtest is easy to fool, because its author already knows what happened.
Here each call is written down first and never changed. What following the
calls would have made is then worked out from the saved calls alone, so a
later change to the model can't improve its own past.
"""

from __future__ import annotations

import csv
import logging
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from io import StringIO
from pathlib import Path

import numpy as np
import pandas as pd

from src.backtest import DEFAULT_COST, DEFAULT_LIMIT, Backtest, follow
from src.data import (
    MARKETS,
    Market,
    MarketError,
    YahooUnavailableError,
    last_closed_day,
    load_market,
    normalize_symbol,
)
from src.model import Forecast, walk_forward, worst_drop_ahead

# One file per market. Unlike data/, this can't be downloaded again.
PAPER_DIR = Path(__file__).resolve().parents[1] / "paper"
CHECK_EVERY = 60 * 60  # Seconds.
# Prices older than this could hide a whole session, if the computer slept.
OLDEST_PRICES = timedelta(minutes=10)

# day: the last completed day the call is based on.
# trade_after: the last day whose close could be known when it was saved, going
#     by the market's hours. The call is traded at the first close after this,
#     or later if saved_at shows that one was known by then too.
COLUMNS = ["day", "trade_after", "saved_at", "close", "risk", "fall_size", "own"]

log = logging.getLogger("uvicorn.error")


@dataclass(frozen=True)
class Account:
    """A pretend $10,000 that has followed the saved calls.

    result: what it made, next to simply holding, since the first call.
    missed: days without a call. It keeps whatever it owned on those.
    """

    result: Backtest
    missed: int


def save_todays_call(symbol: str) -> bool:
    """Save the model's latest call. Returns False if it already was."""
    market = load_market(symbol, refresh=True)
    if market.stale:
        raise YahooUnavailableError(
            f"Yahoo Finance didn't return new prices for {market.symbol}, so "
            "there is no new call to save."
        )
    saved = read_calls(market.symbol)
    if not saved.empty and saved["day"].iloc[-1] >= market.prices.index[-1]:
        return False
    save_call(market, walk_forward(market.prices["Close"]))
    return True


def save_call(
    market: Market, forecast: Forecast, now: datetime | None = None
) -> None:
    """Add the forecast's latest call to the end of the market's file."""
    # What is already known is decided now, not when the prices were loaded,
    # because the market may have closed in between.
    now = now or datetime.now(timezone.utc)
    if now - market.fetched_at > OLDEST_PRICES:
        raise MarketError(
            f"The prices for {market.symbol} are too old to save a call on."
        )
    risk = float(forecast.risk.iloc[-1])
    row = {
        "day": forecast.risk.index[-1].date(),
        "trade_after": last_closed_day(market, now),
        "saved_at": now.isoformat(timespec="seconds"),
        "close": round(float(forecast.close.iloc[-1]), 6),
        "risk": round(risk, 4),
        "fall_size": forecast.fall_size,
        "own": risk < DEFAULT_LIMIT,
    }
    PAPER_DIR.mkdir(exist_ok=True)
    path = _path(market.symbol)
    with path.open("a", newline="") as file:
        writer = csv.DictWriter(file, COLUMNS)
        if file.tell() == 0:
            writer.writeheader()
        writer.writerow(row)


def read_calls(symbol: str) -> pd.DataFrame:
    """Every saved call, oldest first. Empty if there are none."""
    try:
        lines = _path(symbol).read_text().splitlines()
    except FileNotFoundError:
        return pd.DataFrame(columns=COLUMNS)
    # Two programs can save at once, so a file may have a second header or the
    # same day twice. Skip extra headers, and let a day's first call count.
    header = ",".join(COLUMNS)
    text = "\n".join([header, *(line for line in lines if line != header)])
    calls = pd.read_csv(
        StringIO(text), parse_dates=["day", "trade_after", "saved_at"]
    )
    return calls.drop_duplicates("day", keep="first", ignore_index=True)


def follow_calls(
    close: pd.Series, calls: pd.DataFrame, interest: pd.Series | None = None
) -> Account | None:
    """Trade the saved calls on the prices that came after them.

    ``interest`` is what cash earned over the day ending at each close.

    The prices are today's version of history. Yahoo rescales old prices
    after a split or a dividend, and only their changes matter here.
    """
    if calls.empty:
        return None
    known = _last_known_day(calls)
    before = close.index[close.index <= known.min()]
    if before.empty:
        return None
    close = close[before[-1] :]
    # Each call counts from the last close known when it was saved, until the
    # next call replaces it. That close is an earlier day if the call was saved
    # on a weekend or a holiday.
    positions = close.index.searchsorted(known, side="right") - 1
    own = np.zeros(len(close), dtype=bool)
    for position, call in zip(positions, calls["own"], strict=True):
        own[position:] = call
    wanted = pd.Series(own, close.index)

    # The latest day is left out, since its call may be about to be saved.
    past = close.index[:-1]
    missed = (past > calls["day"].iloc[0]) & ~past.isin(calls["day"])
    result = follow(close, wanted, DEFAULT_COST, interest)
    return Account(result, int(missed.sum()))


def judge_calls(close: pd.Series, calls: pd.DataFrame) -> pd.DataFrame:
    """What followed each saved call, in the same order.

    worst: the lowest close over the next month, relative to that day's. Both
        prices are today's version of history, since Yahoo rescales old ones.
        Empty until the month is over, even if the price has already fallen.
        Otherwise falls would be counted sooner than months without one.
    fell: whether that was a sharp fall, by the size saved with the call.
    late: whether part of that month had already passed when it was saved.
    """
    day = pd.DatetimeIndex(calls["day"])
    worst = worst_drop_ahead(close).reindex(day).to_numpy(float)
    known = _last_known_day(calls)
    days = close.index
    return pd.DataFrame(
        {
            "worst": worst,
            "fell": worst <= -calls["fall_size"].to_numpy(float),
            "late": days.searchsorted(known, side="right")
            > days.searchsorted(day, side="right"),
        },
        calls.index,
    )


def count_falls(calls: pd.DataFrame, judged: pd.DataFrame) -> dict[str, int]:
    """How often a sharp fall followed a warning, and a day without one.

    Only calls whose month is over count, and not the late ones.
    """
    counted = judged["worst"].notna() & ~judged["late"]
    warned, fell = ~calls["own"].astype(bool), judged["fell"]
    return {
        "late": int(judged["late"].sum()),
        "warnings": int((counted & warned).sum()),
        "falls_after": int((counted & warned & fell).sum()),
        "others": int((counted & ~warned).sum()),
        "falls_otherwise": int((counted & ~warned & fell).sum()),
    }


def followed() -> list[str]:
    """The built-in markets, and any other that has a saved call."""
    return list(dict.fromkeys([*MARKETS, *sorted(_saved_symbols())]))


def is_followed(symbol: str) -> bool:
    return symbol in MARKETS or _path(symbol).exists()


def keep_saving() -> None:
    """Save every followed market's call as its days complete. Never returns."""
    while True:
        for symbol in followed():
            try:
                if save_todays_call(symbol):
                    log.info("Paper trading: saved today's call for %s", symbol)
            except MarketError as error:
                log.warning("Paper trading: %s", error)
            except Exception:  # One bad market must not stop the others.
                log.exception("Paper trading: couldn't save a call for %s", symbol)
        time.sleep(CHECK_EVERY)


def _last_known_day(calls: pd.DataFrame) -> pd.DatetimeIndex:
    """The last day whose close could be known when each call was saved.

    Yahoo can be slow to publish a close, or even to say that there was one. So
    go by the clock as well: at midnight UTC, every market's day before is over.
    """
    saved_on = pd.DatetimeIndex(pd.to_datetime(calls["saved_at"], utc=True))
    yesterday = saved_on.tz_localize(None).normalize() - pd.Timedelta(days=1)
    return np.maximum(pd.DatetimeIndex(calls["trade_after"]), yesterday)


def _path(symbol: str) -> Path:
    return PAPER_DIR / f"{normalize_symbol(symbol)}.csv"


def _saved_symbols() -> list[str]:
    return [path.stem for path in PAPER_DIR.glob("*.csv")]
