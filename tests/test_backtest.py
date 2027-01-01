from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from src.backtest import (
    STARTING_MONEY,
    by_year,
    check_warnings,
    run_backtest,
    score_risk,
    summarize,
)
from src.model import walk_forward


def make_forecast(close, risk):
    index = pd.bdate_range("2024-01-01", periods=len(close))
    return SimpleNamespace(close=pd.Series(close, index), risk=pd.Series(risk, index))


def test_a_call_is_traded_at_the_next_days_close():
    # Calm on day 0 and risky from day 2. So it buys at day 1's close (110),
    # and sells at day 3's close (99), missing day 1's rise and day 4's crash.
    forecast = make_forecast([100, 110, 121, 99, 50], [0.1, 0.1, 0.9, 0.9, 0.9])
    result = run_backtest(forecast, limit=0.5, cost=0)
    assert result.held.tolist() == [False, False, True, True, False]
    assert result.model.iloc[-1] == pytest.approx(STARTING_MONEY * 99 / 110)
    assert result.holding.iloc[-1] == pytest.approx(STARTING_MONEY * 50 / 110)
    assert len(result.trades) == 1
    assert result.trades.gain[0] == pytest.approx(99 / 110 - 1)


def test_every_trade_pays_the_cost():
    forecast = make_forecast([100] * 6, [0.1, 0.9, 0.1, 0.9, 0.9, 0.9])
    result = run_backtest(forecast, limit=0.5, cost=0.01)
    assert result.model.iloc[-1] == pytest.approx(STARTING_MONEY * 0.99**4)
    assert result.holding.iloc[-1] == pytest.approx(STARTING_MONEY * 0.99)


def test_risk_exactly_at_the_limit_means_cash():
    assert not run_backtest(make_forecast([1, 2], [0.3, 0.3]), 0.3).wanted.any()


@pytest.fixture(scope="module")
def forecast(close):
    return walk_forward(close)


@pytest.fixture(scope="module")
def interest(close):
    """A different amount every day, so that no day can be mixed up."""
    return pd.Series(np.linspace(0.0001, 0.0009, len(close)), close.index)


@pytest.mark.parametrize("limit", [0.15, 0.3, 0.45])
def test_matches_a_day_by_day_simulation(forecast, limit):
    cost = 0.001
    result = run_backtest(forecast, limit, cost)
    prices, risk = forecast.close.tolist(), forecast.risk.tolist()
    cash, shares, values = float(STARTING_MONEY), 0.0, [float(STARTING_MONEY)]
    for day in range(1, len(prices)):
        own = risk[day - 1] < limit  # Yesterday's call, traded at today's close.
        if own and not shares:
            cash, shares = 0.0, cash * (1 - cost) / prices[day]
        elif not own and shares:
            cash, shares = shares * prices[day] * (1 - cost), 0.0
        values.append(cash + shares * prices[day])
    np.testing.assert_allclose(result.model, values)
    # The list of trades and the yearly table must tell the same story.
    final = values[-1] / STARTING_MONEY
    assert (1 + result.trades.gain).prod() == pytest.approx(final)
    assert (1 + by_year(result).model).prod() == pytest.approx(final)


@pytest.mark.parametrize("limit", [0.25, 0.3, 0.45])
def test_every_comparison_matches_moving_real_money(forecast, interest, limit):
    """Hold actual cash and shares, and trade back to the target every day."""
    cost = 0.002
    result = run_backtest(forecast, limit, cost, interest)
    prices, earned = forecast.close.tolist(), interest[forecast.close.index].tolist()
    follows = (forecast.risk < limit).tolist()
    days = len(prices)
    # What each one wants in the market after trading at each day's close.
    targets = {
        "model": [0.0] + [float(own) for own in follows[:-1]],
        "same_share": [0.0] + [result.share] * (days - 1),
        "holding": [0.0] + [1.0] * (days - 1),
    }
    assert 0 < result.share < 1
    assert result.share == pytest.approx(np.mean(targets["model"][1:-1]))
    for name, target in targets.items():
        cash, shares, values = float(STARTING_MONEY), 0.0, [float(STARTING_MONEY)]
        for day in range(1, days):
            cash *= 1 + earned[day]
            value = cash + shares * prices[day]
            value -= cost * abs(target[day] * value - shares * prices[day])
            shares = target[day] * value / prices[day]
            cash = value - shares * prices[day]
            values.append(value)
        np.testing.assert_allclose(getattr(result, name), values, err_msg=name)


def test_without_any_warnings_everyone_just_holds(forecast, interest):
    result = run_backtest(forecast, 1, 0.001, interest)
    assert result.share == 1
    pd.testing.assert_series_equal(result.model, result.holding)
    pd.testing.assert_series_equal(result.same_share, result.holding)


def test_always_in_cash_only_earns_interest(forecast, interest):
    result = run_backtest(forecast, 0, 0.001, interest)
    assert result.share == 0
    earned = (1 + interest[forecast.close.index[1:]]).prod()
    assert result.model.iloc[-1] == pytest.approx(STARTING_MONEY * earned)
    pd.testing.assert_series_equal(result.same_share, result.model)


def make_outcomes(risk, fell):
    days = pd.bdate_range("2010-01-01", periods=len(risk))
    fell = pd.Series(fell, days, dtype=float)
    return SimpleNamespace(risk=pd.Series(risk, days), worst=-0.1 * fell, fell=fell)


def test_warnings_are_compared_with_the_other_days():
    # A risk exactly at the limit is a warning. The last day isn't over yet.
    found = check_warnings(
        make_outcomes([0.3, 0.9, 0.1, 0.1, 0.2, 0.9], [1, 0, 1, 0, 0, None]), 0.3
    )
    assert found["warned"] == pytest.approx(2 / 5)
    assert found["after"] == pytest.approx(1 / 2)
    assert found["otherwise"] == pytest.approx(1 / 3)
    assert found["caught"] == pytest.approx(1 / 2)
    assert found["stretches"] == 1


def test_days_that_never_came_up_have_no_answer():
    outcomes = make_outcomes([0.1, 0.2], [0, 0])
    never, always = check_warnings(outcomes, 1), check_warnings(outcomes, 0)
    nobody = {"caught": None, "luck": None}
    assert never == {"warned": 0, "after": None, "otherwise": 0, "stretches": 0, **nobody}
    assert always == {"warned": 1, "after": 0, "otherwise": None, "stretches": 1, **nobody}


def test_a_gap_that_rests_on_a_few_stretches_could_be_luck():
    quarter, count = 65, 40  # About ten years.
    warned = np.zeros((count, quarter), dtype=bool)
    warned[:, :20] = True
    steady = warned & (np.arange(quarter) % 2 == 0)
    once = np.zeros_like(warned)
    once[7, :20] = True  # Every fall came in the same quarter.

    def luck(fell):
        risk = np.where(warned, 0.9, 0.1).ravel()
        found = check_warnings(make_outcomes(risk, fell.ravel().astype(float)))
        assert found["after"] > found["otherwise"] and found["stretches"] == count
        return found["luck"]

    assert not luck(steady)
    assert luck(once)


@pytest.mark.parametrize("warns", ["rarely", "nearly always"])
@pytest.mark.parametrize(("quarters", "luck"), [(3, True), (9, True), (10, False)])
def test_a_few_quarters_that_all_agree_could_be_luck(quarters, luck, warns):
    # No fall ever followed the rare kind of day, so no resample can disagree.
    days = pd.bdate_range("2010-01-01", "2019-12-31")
    quarter = pd.Series(days.to_period("Q"), days)
    rare = quarter.isin(quarter.unique()[:quarters])
    fell = ~rare & (np.arange(len(days)) % 4 == 0)
    warned = rare if warns == "rarely" else ~rare
    found = check_warnings(
        SimpleNamespace(
            risk=warned * 0.9, worst=-0.1 * fell, fell=fell.astype(float)
        )
    )
    rates = [found["after"], found["otherwise"]]
    assert min(rates) == 0 and max(rates) > 0.2
    assert found["luck"] is luck


def test_summary_of_known_values():
    index = pd.DatetimeIndex(["2020-01-01", "2021-01-01", "2022-01-01"])
    stats = summarize(pd.Series([10_000, 20_000, 12_100], index))
    assert stats["final"] == 12_100
    assert stats["yearly"] == pytest.approx(0.10, abs=1e-3)
    assert stats["worst_drop"] == pytest.approx(-0.395)


def test_score_is_zero_for_the_usual_rate_and_one_for_perfect():
    fell = np.tile([1.0, 0.0, 0.0, 0.0], 50)
    worst = pd.Series(np.where(fell == 1, -0.1, 0.0))
    usual = pd.Series(0.25, worst.index)

    def score(risk):
        return score_risk(
            SimpleNamespace(
                worst=worst, fell=pd.Series(fell), risk=pd.Series(risk), usual=usual
            )
        )["skill"]

    assert score(usual.to_numpy()) == pytest.approx(0)
    assert score(fell) == pytest.approx(1)
    assert score(1 - fell) < 0
