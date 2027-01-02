from dataclasses import replace
from datetime import datetime, timedelta, timezone

import numpy as np
import pandas as pd
import pytest

from scripts import paper_trade
from src import paper
from src.backtest import DEFAULT_COST, STARTING_MONEY, run_backtest
from src.data import (
    COLUMNS,
    Market,
    MarketError,
    UnknownMarketError,
    YahooUnavailableError,
)
from src.model import walk_forward
from tests.conftest import session_on


def make_market(close: pd.Series, **changes) -> Market:
    market = Market(
        symbol="TEST",
        name="Test",
        kind="INDEX",
        currency="USD",
        prices=close.to_frame().reindex(columns=COLUMNS),
        fetched_at=datetime.now(timezone.utc),
        session=session_on(close.index[-1]),
    )
    return replace(market, **changes)


def save_calls(own: list[bool], days: pd.DatetimeIndex, trade_after=None) -> None:
    """Write calls as if they had been saved on the given days."""
    paper.PAPER_DIR.mkdir(exist_ok=True)
    rows = pd.DataFrame(
        {
            "day": days,
            "trade_after": days if trade_after is None else trade_after,
            "saved_at": "2024-01-01T22:00:00+00:00",
            "close": 1.0,
            "risk": [0.1 if o else 0.9 for o in own],
            "fall_size": 0.05,
            "own": own,
        }
    )
    rows.to_csv(paper.PAPER_DIR / "TEST.csv", index=False)


def days(count: int) -> pd.DatetimeIndex:
    return pd.bdate_range("2024-01-01", periods=count, name="Date")


@pytest.fixture
def yahoo(monkeypatch, close):
    """Stands in for Yahoo. Change ``yahoo["market"]`` to change its answer."""
    answer = {"market": make_market(close)}

    def load(symbol, refresh=False):
        assert refresh, "A saved copy can't show that the next close is unknown."
        if isinstance(answer["market"], Exception):
            raise answer["market"]
        return answer["market"]

    monkeypatch.setattr(paper, "load_market", load)
    return answer


def test_a_saved_call_is_never_changed(yahoo, close, monkeypatch):
    assert paper.save_todays_call("TEST")
    saved = (paper.PAPER_DIR / "TEST.csv").read_bytes()
    # The same day again, this time with a model that would say the opposite.
    monkeypatch.setattr(paper, "DEFAULT_LIMIT", 0.0)
    assert not paper.save_todays_call("TEST")
    # Yahoo briefly going back a day must not add anything either.
    yahoo["market"] = make_market(close.iloc[:-1])
    assert not paper.save_todays_call("TEST")
    assert (paper.PAPER_DIR / "TEST.csv").read_bytes() == saved


def test_each_new_day_adds_a_call(yahoo, close):
    for known in (close.iloc[:-1], close):
        yahoo["market"] = make_market(known)
        assert paper.save_todays_call("TEST")
    assert paper.read_calls("TEST")["day"].tolist() == close.index[-2:].tolist()


def test_saving_every_day_gives_the_same_result_as_the_backtest(close):
    first = len(close) - 40
    for end in range(first, len(close) + 1):
        known = close.iloc[:end]
        evening = session_on(known.index[-1])["end"] + pd.Timedelta(hours=1)
        market = make_market(known, fetched_at=evening)
        paper.save_call(market, walk_forward(known), evening)
    account = paper.follow_calls(close, paper.read_calls("TEST"))

    forecast = walk_forward(close)
    start = close.index[first - 1]
    same_days = replace(
        forecast, close=forecast.close[start:], risk=forecast.risk[start:]
    )
    expected = run_backtest(same_days)
    pd.testing.assert_series_equal(account.result.model, expected.model)
    pd.testing.assert_series_equal(account.result.holding, expected.holding)
    assert account.missed == 0


def test_a_paper_account_earns_interest_on_its_cash():
    close = pd.Series([100.0, 100, 100, 100], days(4))
    save_calls([False], close.index[:1])
    interest = pd.Series([0.5, 0.01, 0.02, 0.03], close.index)
    account = paper.follow_calls(close, paper.read_calls("TEST"), interest)
    # It opens at the first close, so that day's interest isn't its own.
    earned = STARTING_MONEY * 1.01 * 1.02 * 1.03
    assert account.result.model.iloc[-1] == pytest.approx(earned)


def test_the_daily_script_works_without_an_interest_rate(
    yahoo, close, monkeypatch, capsys
):
    def no_rate(market):
        raise YahooUnavailableError("No rate.")

    monkeypatch.setattr(paper_trade, "load_market", lambda symbol: make_market(close))
    monkeypatch.setattr(paper_trade, "interest_for", no_rate)
    monkeypatch.setattr("sys.argv", ["paper_trade.py", "TEST"])
    assert paper_trade.main() == 0  # Or the daily job would keep trying again.
    output = capsys.readouterr()
    assert "(new)" in output.out and "No rate." in output.err
    assert output.out.count("0 of 0") == 2  # No call's month is over yet.
    assert "Saved late" not in output.out
    assert len(paper.read_calls("TEST")) == 1


def test_the_daily_script_shows_what_followed_the_calls(
    yahoo, close, monkeypatch, capsys
):
    falls = {"late": 6, "warnings": 12, "falls_after": 3}
    falls |= {"others": 51, "falls_otherwise": 4}
    monkeypatch.setattr(paper_trade, "load_market", lambda symbol: make_market(close))
    monkeypatch.setattr(paper_trade, "interest_for", lambda market: None)
    monkeypatch.setattr(paper_trade, "count_falls", lambda *_: falls)
    monkeypatch.setattr("sys.argv", ["paper_trade.py", "TEST"])
    assert paper_trade.main() == 0
    header, row, late = capsys.readouterr().out.splitlines()
    assert header.index("warnings") < header.index("other days")
    assert row.split()[-6:] == ["3", "of", "12", "4", "of", "51"]
    assert late.startswith("Saved late") and late.endswith("TEST 6")


def test_the_daily_script_carries_on_after_a_market_that_fails(
    yahoo, close, monkeypatch, capsys
):
    def load(symbol, **_):
        if symbol == "DOWN":
            raise YahooUnavailableError("Yahoo Finance is down.")
        return make_market(close)

    monkeypatch.setattr(paper, "load_market", load)
    monkeypatch.setattr(paper_trade, "load_market", load)
    monkeypatch.setattr(paper_trade, "interest_for", lambda market: None)
    monkeypatch.setattr("sys.argv", ["paper_trade.py", "DOWN", "TEST"])
    assert paper_trade.main() == 1  # So that the daily job tries again.
    output = capsys.readouterr()
    assert "Yahoo Finance is down." in output.out + output.err
    assert "(new)" in output.out and len(paper.read_calls("TEST")) == 1


def test_falls_are_counted_after_warnings_and_after_other_days():
    index = days(50)
    close = pd.Series(100.0, index, name="Close")
    close.iloc[25:28] = 95.0  # 5% down.
    # The fall is within the next 21 days of days 4 to 24.
    picked = [0, 3, 4, 10, 12, 24, 25, 28, 29, 40]
    own = [True, False, False, True, True, False, True, True, True, False]
    save_calls(own, index[picked])
    calls = paper.read_calls("TEST")
    calls.loc[4, "fall_size"] = 0.1  # For this call, 5% down isn't sharp.
    calls["saved_at"] = (index[picked] + pd.Timedelta(hours=22)).tz_localize("UTC")
    judged = paper.judge_calls(close, calls)
    assert judged["fell"].tolist() == [False, False, True, True, False, True, *[False] * 4]
    # Day 28 has just had its 21 days. Day 29 is one short.
    assert judged["worst"].isna().tolist() == [False] * 8 + [True] * 2
    assert not judged["late"].any()
    assert paper.count_falls(calls, judged) == {
        "late": 0,
        "warnings": 3,
        "falls_after": 2,
        "others": 5,
        "falls_otherwise": 1,
    }


def test_a_fall_is_not_counted_before_its_month_is_over():
    close = pd.Series(100.0, days(10), name="Close")
    close.iloc[5] = 50.0
    save_calls([False], close.index[:1])
    calls = paper.read_calls("TEST")
    judged = paper.judge_calls(close, calls)
    assert judged["worst"].isna().all() and not judged["fell"].any()
    assert sum(paper.count_falls(calls, judged).values()) == 0


def test_a_market_without_calls_has_nothing_to_count():
    calls = paper.read_calls("TEST")
    judged = paper.judge_calls(pd.Series(1.0, days(40)), calls)
    assert judged.empty and sum(paper.count_falls(calls, judged).values()) == 0


@pytest.mark.parametrize(
    ("day", "trade_after", "saved_at", "late"),
    [
        ("2024-01-04", "2024-01-04", "2024-01-04T22:00", False),
        ("2024-01-04", "2024-01-04", "2024-01-05T10:00", False),  # Friday morning.
        ("2024-01-04", "2024-01-05", "2024-01-05T22:00", True),  # Friday has closed.
        ("2024-01-04", "2024-01-04", "2024-01-06T10:00", True),  # Yahoo lacks Friday.
        ("2024-01-05", "2024-01-07", "2024-01-07T10:00", False),  # A weekend.
    ],
)
def test_a_call_is_late_once_a_later_close_was_known(day, trade_after, saved_at, late):
    close = pd.Series(1.0, days(40), name="Close")
    save_calls([False], pd.DatetimeIndex([day]), pd.DatetimeIndex([trade_after]))
    calls = paper.read_calls("TEST")
    calls["saved_at"] = pd.DatetimeIndex([saved_at]).tz_localize("UTC")
    judged = paper.judge_calls(close, calls)
    assert judged["late"].tolist() == [late]
    falls = paper.count_falls(calls, judged)
    assert falls["late"] == late and falls["warnings"] == (not late)


def test_if_a_day_is_saved_twice_at_once_the_first_call_counts():
    day = days(1)[0]
    save_calls([True, False], pd.DatetimeIndex([day, day]))
    assert paper.read_calls("TEST")["own"].tolist() == [True]


def test_two_programs_saving_a_first_call_at_once_leave_a_readable_file():
    save_calls([True], days(1))
    path = paper.PAPER_DIR / "TEST.csv"
    path.write_text(path.read_text() * 2)  # Each wrote its own header.
    calls = paper.read_calls("TEST")
    assert len(calls) == 1
    assert calls["risk"].dtype == float and calls["own"].dtype == bool


def test_a_call_is_traded_at_the_first_close_after_it():
    close = pd.Series([100.0, 110, 121], days(3))
    save_calls([True], close.index[:1])
    account = paper.follow_calls(close, paper.read_calls("TEST"))
    bought_at_110 = STARTING_MONEY * (1 - DEFAULT_COST) * 121 / 110
    assert account.result.model.iloc[-1] == pytest.approx(bought_at_110)


def test_a_call_saved_after_an_unpublished_close_waits_for_the_next_one():
    # Day 1's call was saved once day 2 had closed, before Yahoo had its price.
    # Buying at day 2's close of 100 would be using a price already known.
    close = pd.Series([100.0, 100, 100, 200, 300], days(5))
    save_calls([False, True], close.index[:2], trade_after=close.index[[0, 2]])
    account = paper.follow_calls(close, paper.read_calls("TEST"))
    bought_at_200 = STARTING_MONEY * (1 - DEFAULT_COST) * 300 / 200
    assert account.result.model.iloc[-1] == pytest.approx(bought_at_200)


def test_a_close_yahoo_lacked_is_not_traded_at_even_if_the_record_missed_it():
    # Day 1's call was saved on the morning of day 3. Yahoo lacked day 2, and
    # the call doesn't say that it had closed. Only the clock shows it.
    close = pd.Series([100.0, 100, 100, 200, 300], days(5))
    save_calls([False, True], close.index[:2])
    calls = paper.read_calls("TEST")
    calls.loc[1, "saved_at"] = pd.Timestamp("2024-01-04T10:00", tz="UTC")
    account = paper.follow_calls(close, calls)
    bought_at_200 = STARTING_MONEY * (1 - DEFAULT_COST) * 300 / 200
    assert account.result.model.iloc[-1] == pytest.approx(bought_at_200)
    # The count of falls agrees that a later close was already known.
    assert paper.judge_calls(close, calls)["late"].tolist() == [False, True]


def test_an_account_does_not_open_before_a_close_that_was_already_known():
    close = pd.Series([100.0, 200, 200, 300], days(4))
    save_calls([True], close.index[:1])
    calls = paper.read_calls("TEST")
    calls["saved_at"] = pd.Timestamp("2024-01-03T10:00", tz="UTC")  # Day 2.
    result = paper.follow_calls(close, calls).result
    assert result.model.index[0] == close.index[1]
    bought_at_200 = STARTING_MONEY * (1 - DEFAULT_COST) * 300 / 200
    assert result.model.iloc[-1] == pytest.approx(bought_at_200)


@pytest.mark.parametrize("saved_on", ["2024-01-05", "2024-01-06", "2024-01-07"])
def test_a_call_saved_on_a_weekend_is_traded_on_monday(saved_on):
    # Thursday and Friday, then Monday to Wednesday.
    close = pd.Series([100.0, 100, 110, 121, 121], days(8)[3:])
    calls = close.index[:2]
    save_calls([False, True], calls, trade_after=[calls[0], pd.Timestamp(saved_on)])
    account = paper.follow_calls(close, paper.read_calls("TEST"))
    bought_at_110 = STARTING_MONEY * (1 - DEFAULT_COST) * 121 / 110
    assert account.result.model.iloc[-1] == pytest.approx(bought_at_110)


def test_a_first_call_saved_on_a_weekend_buys_when_holding_does():
    close = pd.Series([100.0, 110, 121], days(7)[4:])  # Friday to Tuesday.
    save_calls([True], close.index[:1], trade_after=[pd.Timestamp("2024-01-06")])
    result = paper.follow_calls(close, paper.read_calls("TEST")).result
    assert result.model.tolist() == result.holding.tolist()
    assert result.model.iloc[-1] > STARTING_MONEY


def test_a_newer_call_wins_even_if_it_can_be_traded_sooner():
    # The first call was saved without market hours, so it waits for day 3.
    # The second was saved later, but with market hours, so day 2 is enough.
    close = pd.Series([100.0, 100, 100, 100, 200], days(5))
    save_calls([True, False], close.index[:2], trade_after=close.index[[2, 1]])
    account = paper.follow_calls(close, paper.read_calls("TEST"))
    assert account.result.model.tolist() == [STARTING_MONEY] * 4


def test_an_account_opens_on_the_last_close_known_at_its_first_call():
    close = pd.Series([100.0, 200, 200, 300], days(4))
    save_calls([True], close.index[:1], trade_after=close.index[1:2])
    account = paper.follow_calls(close, paper.read_calls("TEST"))
    assert account.result.model.index[0] == close.index[1]
    bought_at_200 = STARTING_MONEY * (1 - DEFAULT_COST) * 300 / 200
    assert account.result.holding.iloc[-1] == pytest.approx(bought_at_200)


def test_days_without_a_call_keep_what_was_owned():
    close = pd.Series([100.0, 100, 90, 80, 70, 70], days(6))
    save_calls([True, False], close.index[[0, 3]])
    account = paper.follow_calls(close, paper.read_calls("TEST"))
    assert account.missed == 3  # Days 1, 2 and 4. Today's may still be saved.
    # Bought at day 1 (100), and sold at day 4 (70) on day 3's call.
    assert account.result.held.tolist() == [False, False, True, True, True, False]


def test_a_stock_split_does_not_change_the_result():
    close = pd.Series(np.linspace(100, 150, 10), days(10))
    save_calls([True], close.index[:1])
    calls = paper.read_calls("TEST")
    before = paper.follow_calls(close, calls).result.model
    after = paper.follow_calls(close / 4, calls).result.model
    pd.testing.assert_series_equal(after, before)


def test_one_day_is_enough_to_open_an_account():
    close = pd.Series([100.0], days(1))
    save_calls([True], close.index)
    account = paper.follow_calls(close, paper.read_calls("TEST"))
    assert account.result.model.tolist() == [STARTING_MONEY]
    assert account.result.trades.empty


def test_old_prices_cannot_be_used_for_a_call(yahoo, close):
    yahoo["market"] = make_market(close, stale=True)
    with pytest.raises(YahooUnavailableError):
        paper.save_todays_call("TEST")
    market = make_market(close)
    later = market.fetched_at + timedelta(hours=8)  # The computer slept.
    with pytest.raises(MarketError, match="too old"):
        paper.save_call(market, walk_forward(close), later)
    assert paper.read_calls("TEST").empty


def test_a_market_closing_while_the_model_trains_counts_as_closed(close):
    today = close.index[-1] + pd.offsets.BDay()
    session = session_on(today)
    loaded = session["end"] - pd.Timedelta(seconds=1)
    market = make_market(close, session=session, fetched_at=loaded)
    paper.save_call(market, walk_forward(close), loaded + pd.Timedelta(seconds=2))
    call = paper.read_calls("TEST").iloc[0]
    assert call.day == close.index[-1]
    assert call.trade_after == today


def test_a_market_is_followed_once_it_has_a_call(yahoo):
    assert "TEST" not in paper.followed()
    paper.save_todays_call("TEST")
    assert paper.followed()[-1] == "TEST"
    assert len(paper.followed()) == len(set(paper.followed())) == 9


def test_one_failing_market_does_not_stop_the_others(monkeypatch):
    tried = []

    def save(symbol):
        tried.append(symbol)
        if len(tried) == 1:
            raise UnknownMarketError("gone")
        if len(tried) == 2:
            raise RuntimeError("a bug")
        return True

    def stop(_):
        raise KeyboardInterrupt

    monkeypatch.setattr(paper, "save_todays_call", save)
    monkeypatch.setattr(paper.time, "sleep", stop)
    with pytest.raises(KeyboardInterrupt):
        paper.keep_saving()
    assert tried == paper.followed()
