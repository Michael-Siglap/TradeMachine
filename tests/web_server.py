"""Start the web app with made-up prices, for the browser tests in web/tests.

Everything but the prices is real. A few extra symbols stand in for things
that can go wrong, so those can be tested without the internet too.
"""

import argparse
import tempfile
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
import uvicorn

from src import api, paper
from src.cash import BILLS
from src.data import (
    COLUMNS,
    MARKETS,
    Market,
    UnknownMarketError,
    YahooUnavailableError,
)
from src.model import walk_forward
from tests.conftest import make_prices, session_on

LAST_DAY = "2026-12-31"
DAYS = 3000
# Bitcoin's history is much shorter than the rest, as it is on Yahoo Finance.
SHORTER = {"BTC-USD": 1700, "NEW": 300}


def load_made_up_market(symbol: str) -> Market:
    if symbol == "NOPE":
        raise UnknownMarketError("There are no prices for NOPE.")
    if symbol == "DOWN":
        raise YahooUnavailableError("Yahoo Finance is down.")

    days = SHORTER.get(symbol, DAYS)
    seed = 2 + list(MARKETS).index(symbol) if symbol in MARKETS else 1
    close = make_prices(days, seed)
    close.index = pd.bdate_range(end=LAST_DAY, periods=days, name="Date")
    if symbol == BILLS:
        close[:] = 4.0  # Percent a year.
    market = Market(
        symbol=symbol,
        name=MARKETS.get(symbol, symbol),
        kind="INDEX" if symbol.startswith("^") else "EQUITY",
        currency="JPY" if symbol == "^N225" else "USD",
        prices=close.to_frame().reindex(columns=COLUMNS),
        fetched_at=datetime.now(timezone.utc),
    )
    if symbol == "SAVED":
        return replace(market, stale=True)
    if symbol == "LONG":
        return replace(market, name="Berkshire Hathaway Inc. New Class B")
    return market


def save_made_up_calls(symbol: str, days_ago: list[int]) -> None:
    """Save calls as if the app had been running on those days."""
    market = load_made_up_market(symbol)
    # Each prediction ignores what came later, so one run covers every day.
    forecast = walk_forward(market.prices["Close"])
    for ago in days_ago:
        day = market.prices.index[-1 - ago]
        paper.save_call(
            replace(
                market, prices=market.prices[:day], session=session_on(day)
            ),
            replace(forecast, close=forecast.close[:day], risk=forecast.risk[:day]),
            day.tz_localize("UTC") + pd.Timedelta(hours=23),
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    port = parser.parse_args().port
    api.load_market = load_made_up_market
    with tempfile.TemporaryDirectory() as folder:
        paper.PAPER_DIR = Path(folder)
        # Sixty days, two of them missed. Bitcoin has only just started.
        save_made_up_calls("^GSPC", [a for a in range(60, -1, -1) if a not in (7, 8)])
        save_made_up_calls("BTC-USD", [0])
        uvicorn.run(api.app, host="127.0.0.1", port=port, log_level="warning")
