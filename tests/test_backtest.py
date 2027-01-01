from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from src.backtest import STARTING_MONEY, by_year, run_backtest, score_risk, summarize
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


@pytest.mark.parametrize("limit", [0.15, 0.3, 0.45])
def test_matches_a_day_by_day_simulation(close, limit):
    forecast, cost = walk_forward(close), 0.001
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
