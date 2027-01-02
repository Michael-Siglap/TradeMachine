from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import datetime, timedelta, timezone

import pandas as pd
import pytest

from src import data
from src.data import (
    Market,
    UnknownMarketError,
    YahooUnavailableError,
    drop_unfinished_session,
    last_closed_day,
    load_market,
    normalize_symbol,
)


def make_market(hours_old: float) -> Market:
    index = pd.DatetimeIndex(["2024-01-02", "2024-01-03"], name="Date")
    return Market(
        symbol="TEST",
        name="Test & Co",
        kind="EQUITY",
        currency="USD",
        prices=pd.DataFrame({c: [1.5, 2.25] for c in data.COLUMNS}, index),
        fetched_at=datetime.now(timezone.utc) - timedelta(hours=hours_old),
    )


@pytest.fixture(autouse=True)
def temporary_cache(tmp_path, monkeypatch):
    monkeypatch.setattr(data, "DATA_DIR", tmp_path)


def yahoo_is_down(symbol):
    raise YahooUnavailableError("down")


@pytest.mark.parametrize("symbol", ["^GSPC", "BTC-USD", "GC=F", "7203.T", " aapl\n"])
def test_real_symbols_are_accepted(symbol):
    assert normalize_symbol(symbol) == symbol.strip().upper()


@pytest.mark.parametrize(
    "symbol", ["", "..", "../etc/passwd", "A/B", "A\\B", "A B", "A\nB", "X" * 21, "a%2f"]
)
def test_anything_that_could_be_a_path_is_rejected(symbol):
    with pytest.raises(UnknownMarketError):
        normalize_symbol(symbol)


def test_recent_prices_come_from_the_cache(monkeypatch):
    data._write_cache(make_market(hours_old=0.5))
    monkeypatch.setattr(data, "_fetch", yahoo_is_down)
    market = load_market("test")
    assert not market.stale
    assert market.name == "Test & Co"
    pd.testing.assert_frame_equal(market.prices, make_market(0).prices, check_freq=False)


def test_old_prices_are_used_and_marked_when_yahoo_is_down(monkeypatch):
    data._write_cache(make_market(hours_old=30))
    monkeypatch.setattr(data, "_fetch", yahoo_is_down)
    assert load_market("TEST").stale


def test_old_prices_are_used_when_yahoo_suddenly_forgets_a_symbol(monkeypatch):
    def forgets(symbol):
        raise UnknownMarketError("Who?")

    monkeypatch.setattr(data, "_fetch", forgets)
    with pytest.raises(UnknownMarketError):
        load_market("TEST")
    data._write_cache(make_market(hours_old=5))
    assert load_market("TEST").stale


def test_yahoo_being_down_with_nothing_saved_is_an_error(monkeypatch):
    monkeypatch.setattr(data, "_fetch", yahoo_is_down)
    with pytest.raises(YahooUnavailableError):
        load_market("TEST")


def test_every_download_starts_on_the_same_day(monkeypatch):
    # A start that moves with today's date would slowly change the model.
    asked = []

    class Ticker:
        history_metadata = {"currency": "USD", "instrumentType": "INDEX"}

        def __init__(self, symbol):
            pass

        def history(self, start, **_):
            asked.append(start)
            return make_market(0).prices.tz_localize("America/New_York")

    class NextYear(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime.now(tz) + timedelta(days=365)

    monkeypatch.setattr(data.yf, "Ticker", Ticker)
    data._fetch("TEST")
    monkeypatch.setattr(data, "datetime", NextYear)
    data._fetch("TEST")
    assert asked == ["2007-01-01"] * 2


def test_a_damaged_cache_is_fetched_again(monkeypatch, tmp_path):
    data._write_cache(make_market(hours_old=0.5))
    (tmp_path / "TEST.json").write_text("{not json")
    fresh = make_market(hours_old=0)
    monkeypatch.setattr(data, "_fetch", lambda symbol: fresh)
    assert load_market("TEST") is fresh


@pytest.mark.parametrize(
    ("now", "rows"), [("2024-01-03 15:59", 1), ("2024-01-03 16:00", 2)]
)
def test_a_day_counts_only_once_its_session_has_closed(now, rows):
    zone = "America/New_York"
    index = pd.DatetimeIndex(["2024-01-02", "2024-01-03"], tz=zone)
    session = {
        "start": pd.Timestamp("2024-01-03 09:30", tz=zone),
        "end": pd.Timestamp("2024-01-03 16:00", tz=zone),
    }
    prices = pd.DataFrame({"Close": [1.0, 2.0]}, index)
    now = pd.Timestamp(now, tz=zone).tz_convert("UTC")
    assert len(drop_unfinished_session(prices, session, now)) == rows


@pytest.mark.parametrize(
    ("symbol", "kind", "now", "closed_through"),
    [
        ("^GSPC", "INDEX", "2024-01-04 15:59", "2024-01-03"),
        ("^GSPC", "INDEX", "2024-01-04 16:00", "2024-01-04"),  # No price yet.
        ("GC=F", "ALTSYMBOL", "2024-01-04 16:59", "2024-01-03"),
        ("GC=F", "ALTSYMBOL", "2024-01-04 17:00", "2024-01-04"),  # Yahoo says 23:59.
        ("GCZ24.CMX", "FUTURE", "2024-01-04 17:00", "2024-01-04"),
    ],
)
def test_a_close_counts_as_known_even_before_yahoo_has_it(
    symbol, kind, now, closed_through
):
    zone = "America/New_York"
    start, end = ("09:30", "16:00") if kind == "INDEX" else ("00:00", "23:59")
    session = {
        "start": pd.Timestamp(f"2024-01-04 {start}", tz=zone),
        "end": pd.Timestamp(f"2024-01-04 {end}", tz=zone),
    }
    market = replace(make_market(0), symbol=symbol, kind=kind, session=session)
    now = pd.Timestamp(now, tz=zone).tz_convert("UTC")
    assert str(last_closed_day(market, now)) == closed_through


@pytest.mark.parametrize("session_day", ["2024-01-05", "2024-01-09"])
@pytest.mark.parametrize(
    ("zone", "now", "closed_through"),
    [
        ("America/New_York", "2024-01-08 15:59", "2024-01-07"),
        ("America/New_York", "2024-01-08 16:00", "2024-01-08"),
        ("America/New_York", "2024-01-09 08:00", "2024-01-08"),
        ("America/New_York", "2024-01-09 15:59", "2024-01-08"),
        # Still Monday in UTC, so only the market's own clock shows it.
        ("Asia/Tokyo", "2024-01-09 00:30", "2024-01-08"),
    ],
)
def test_a_close_that_yahoo_lacks_counts_as_known(
    session_day, zone, now, closed_through
):
    # Yahoo's prices stop at Friday the 5th, and Monday's close is missing. Its
    # latest session may be just as old, or already the next one.
    friday = pd.DataFrame({"Close": [1.0]}, pd.DatetimeIndex(["2024-01-05"]))
    session = {
        "start": pd.Timestamp(f"{session_day} 09:30", tz=zone),
        "end": pd.Timestamp(f"{session_day} 16:00", tz=zone),
    }
    market = replace(make_market(0), prices=friday, session=session)
    now = pd.Timestamp(now, tz=zone).tz_convert("UTC")
    assert str(last_closed_day(market, now)) == closed_through


@pytest.mark.parametrize(
    ("start", "end", "now", "closed_through"),
    [
        ("2024-01-04 00:00", "2024-01-05 00:00", "2024-01-04 23:59", "2024-01-03"),
        ("2024-01-04 00:00", "2024-01-05 00:00", "2024-01-05 00:00", "2024-01-04"),
        ("2024-01-04 09:00", "2024-01-05 02:00", "2024-01-05 01:59", "2024-01-03"),
        ("2024-01-04 09:00", "2024-01-05 02:00", "2024-01-05 02:00", "2024-01-04"),
    ],
)
def test_a_session_can_end_at_midnight_or_later(start, end, now, closed_through):
    start, end, now = (pd.Timestamp(t, tz="UTC") for t in (start, end, now))
    prices = pd.DataFrame({"Close": [1.0]}, pd.DatetimeIndex(["2024-01-02"]))
    session = {"start": start, "end": end}
    market = replace(make_market(0), prices=prices, session=session)
    assert str(last_closed_day(market, now)) == closed_through


def test_without_market_hours_today_counts_as_closed():
    now = datetime(2024, 1, 4, 3, 0, tzinfo=timezone.utc)
    assert str(last_closed_day(make_market(0), now)) == "2024-01-04"


def test_two_programs_can_write_the_same_cache_at_once():
    market = make_market(0)
    with ThreadPoolExecutor(4) as threads:
        list(threads.map(lambda _: data._write_cache(market), range(200)))
    assert load_market("TEST").name == market.name
