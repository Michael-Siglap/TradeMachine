from datetime import datetime, timezone

import pandas as pd
import pytest

from src.cash import BILLS, daily_interest, interest_for
from src.data import Market, UnknownMarketError, YahooUnavailableError


def make_market(symbol, currency, close):
    now = datetime.now(timezone.utc)
    return Market(symbol, symbol, "INDEX", currency, close.to_frame("Close"), now)


def test_each_day_earns_the_rate_known_at_the_close_before():
    # Thursday, Friday, Monday and Tuesday, with no rate published on Monday.
    days = pd.DatetimeIndex(["2024-01-04", "2024-01-05", "2024-01-08", "2024-01-09"])
    rate = pd.Series([3.65, 7.3, 36.5], days[[0, 1, 3]])
    earned = daily_interest(rate, days)
    # Friday's rate covers the three days to Monday, and then Tuesday as well.
    assert earned.tolist() == pytest.approx([0, 0.0001, 0.0006, 0.0002])


def test_cash_never_shrinks_and_earns_nothing_before_the_first_rate():
    days = pd.bdate_range("2024-01-01", periods=4)
    earned = daily_interest(pd.Series([-0.1, 3.65], days[1:3]), days)
    assert earned.tolist() == pytest.approx([0, 0, 0, 0.0001])


def test_only_dollars_earn_interest():
    days = pd.bdate_range("2024-01-01", periods=3)
    asked = []

    def load(symbol):
        asked.append(symbol)
        return make_market(symbol, "USD", pd.Series(3.65, days))

    close = pd.Series([1.0, 2, 3], days)
    assert interest_for(make_market("^N225", "JPY", close), load) is None
    assert asked == []
    earned = interest_for(make_market("^GSPC", "USD", close), load)
    assert asked == [BILLS]
    assert earned.tolist() == pytest.approx([0, 0.0001, 0.0001])
    # Corn is quoted in US cents.
    cents = interest_for(make_market("ZC=F", "USX", close), load)
    assert cents.tolist() == earned.tolist()


def test_a_missing_rate_is_not_blamed_on_the_market():
    def load(symbol):
        raise UnknownMarketError(f"No prices for {symbol}.")

    close = pd.Series([1.0, 2], pd.bdate_range("2024-01-01", periods=2))
    with pytest.raises(YahooUnavailableError, match="Treasury bill rate"):
        interest_for(make_market("^GSPC", "USD", close), load)
