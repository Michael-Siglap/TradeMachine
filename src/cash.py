"""What money earns while it is out of the market.

Cash in dollars earns the three-month US Treasury bill rate, which is close to
what a money market fund pays. Yahoo Finance has no such rate for most other
currencies, so cash in those earns nothing here.
"""

from __future__ import annotations

from collections.abc import Callable

import pandas as pd

from src.data import Market, MarketError, YahooUnavailableError, load_market

BILLS = "^IRX"  # The three-month Treasury bill rate, in percent a year.
DOLLARS = ("USD", "USX")  # Yahoo quotes some futures in US cents, as USX.


def interest_for(
    market: Market, load: Callable[[str], Market] = load_market
) -> pd.Series | None:
    """What cash earned over the day ending at each close.

    None if the market isn't priced in dollars.
    """
    if not earns_interest(market):
        return None
    bills = load_rates(load)
    return daily_interest(bills.prices["Close"], market.prices.index)


def earns_interest(market: Market) -> bool:
    return market.currency in DOLLARS


def load_rates(load: Callable[[str], Market] = load_market) -> Market:
    try:
        return load(BILLS)
    except MarketError as error:
        raise YahooUnavailableError(
            "Yahoo Finance didn't return the US Treasury bill rate, which money "
            "in cash earns here. Try again in a minute."
        ) from error


def daily_interest(percent_a_year: pd.Series, days: pd.DatetimeIndex) -> pd.Series:
    """Spread a yearly rate over the days between closes.

    Money is lent at one close and paid back at the next, so each day earns
    the rate known at the close before it. A weekend earns three days.
    """
    # The rate dipped just below zero in March 2020. Plain cash doesn't.
    rate = percent_a_year.clip(lower=0).reindex(days, method="ffill").shift(1) / 100
    between = days.to_series().diff().dt.days
    return (rate * between / 365).fillna(0)
