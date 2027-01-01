"""Start the web app with made-up prices, for the browser tests in web/tests.

Everything but the prices is real. A few extra symbols stand in for things
that can go wrong, so those can be tested without the internet too.
"""

import argparse
from dataclasses import replace
from datetime import datetime, timezone

import pandas as pd
import uvicorn

from src import api
from src.data import (
    COLUMNS,
    MARKETS,
    Market,
    UnknownMarketError,
    YahooUnavailableError,
)
from tests.conftest import make_prices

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
    market = Market(
        symbol=symbol,
        name=MARKETS.get(symbol, symbol),
        kind="INDEX" if symbol.startswith("^") else "EQUITY",
        currency="USD",
        prices=close.to_frame().reindex(columns=COLUMNS),
        fetched_at=datetime.now(timezone.utc),
    )
    if symbol == "SAVED":
        return replace(market, stale=True)
    if symbol == "LONG":
        return replace(market, name="Berkshire Hathaway Inc. New Class B")
    return market


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    port = parser.parse_args().port
    api.load_market = load_made_up_market
    uvicorn.run(api.app, host="127.0.0.1", port=port, log_level="warning")
