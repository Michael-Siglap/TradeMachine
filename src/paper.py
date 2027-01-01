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
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

from src.backtest import DEFAULT_COST, DEFAULT_LIMIT, Backtest, follow
from src.data import (
    MARKETS,
    Market,
    MarketError,
    YahooUnavailableError,
    load_market,
    normalize_symbol,
)
from src.model import Forecast, walk_forward

# One file per market. Unlike data/, this can't be downloaded again.
PAPER_DIR = Path(__file__).resolve().parents[1] / "paper"
CHECK_EVERY = 60 * 60  # Seconds.

# day: the last completed day the call is based on.
# trade_after: the last day whose close could be known when it was saved. The
#     call is traded at the first close after this.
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


def save_call(market: Market, forecast: Forecast) -> None:
    """Add the forecast's latest call to the end of the market's file."""
    if market.closed_through is None:
        # Its next close may have happened already, so this would be cheating.
        raise ValueError("Only a call on freshly loaded prices can be saved.")
    risk = float(forecast.risk.iloc[-1])
    row = {
        "day": forecast.risk.index[-1].date(),
        "trade_after": market.closed_through,
        "saved_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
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
        calls = pd.read_csv(
            _path(symbol), parse_dates=["day", "trade_after", "saved_at"]
        )
    except FileNotFoundError:
        return pd.DataFrame(columns=COLUMNS)
    # If two programs saved the same day at once, the first one counts.
    return calls.drop_duplicates("day", keep="first", ignore_index=True)


def follow_calls(close: pd.Series, calls: pd.DataFrame) -> Account | None:
    """Trade the saved calls on the prices that came after them.

    The prices are today's version of history. Yahoo rescales old prices
    after a split or a dividend, and only their changes matter here.
    """
    if calls.empty:
        return None
    started = calls["trade_after"].iloc[0]
    before = close.index[close.index <= started]
    if before.empty:
        return None
    close = close[before[-1] :]
    # After a day without a call, the one before it still stands.
    own = calls.drop_duplicates("trade_after", keep="last")
    own = own.set_index("trade_after")["own"].astype(float)
    wanted = own.reindex(close.index, method="ffill").fillna(0) > 0

    # The latest day is left out, since its call may be about to be saved.
    past = close.index[:-1]
    missed = (past > calls["day"].iloc[0]) & ~past.isin(calls["day"])
    return Account(follow(close, wanted, DEFAULT_COST), int(missed.sum()))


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


def _path(symbol: str) -> Path:
    return PAPER_DIR / f"{normalize_symbol(symbol)}.csv"


def _saved_symbols() -> list[str]:
    return [path.stem for path in PAPER_DIR.glob("*.csv")]
