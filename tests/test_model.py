import numpy as np
import pandas as pd
import pytest

from src.data import UnsuitableMarketError
from src.features import build_features
from src.model import (
    HORIZON,
    MIN_TRAINING_DAYS,
    choose_fall_size,
    walk_forward,
    worst_drop_ahead,
)


@pytest.mark.parametrize("cut", [1300, 1417, 1550])
def test_predictions_ignore_the_future(close, cut):
    """Rewriting every later price must not change any earlier prediction."""
    original = walk_forward(close)
    rewritten = close.copy()
    rewritten.iloc[cut:] = close.iloc[cut - 1] * np.linspace(0.9, 0.2, len(close) - cut)
    changed = walk_forward(rewritten)

    before = original.risk.index[original.risk.index < close.index[cut]]
    assert len(before) > 200
    assert changed.fall_size == original.fall_size
    pd.testing.assert_series_equal(changed.risk[before], original.risk[before])
    pd.testing.assert_frame_equal(changed.pushes.loc[before], original.pushes.loc[before])
    # The rewrite was big enough to matter: later predictions did change.
    assert not np.allclose(changed.risk.iloc[-50:], original.risk.iloc[-50:])


def test_other_signals_can_be_tried(close):
    usual = walk_forward(close)
    same = walk_forward(close, build_features(close))
    pd.testing.assert_series_equal(same.risk, usual.risk)

    # Two signals that are only known from day 300 on.
    other = pd.DataFrame({"a": np.sin(range(len(close))), "b": 1.0}, close.index)
    other.iloc[:300] = np.nan
    forecast = walk_forward(close, other)
    assert list(forecast.pushes) == ["a", "b"]
    assert forecast.risk.index[0] == close.index[300 + MIN_TRAINING_DAYS + HORIZON]


def test_pushes_add_up_to_the_risk(close):
    forecast = walk_forward(close)
    total = forecast.starting + forecast.pushes.sum(axis=1)
    np.testing.assert_allclose(total, forecast.risk, rtol=0, atol=0.000051)
    assert forecast.risk.between(0, 1).all()


def test_the_risk_is_the_same_number_when_it_is_shown_as_when_it_is_used(close):
    # A day at 29.998% would otherwise be shown as 30%, yet not be a warning.
    risk = walk_forward(close).risk
    pd.testing.assert_series_equal(risk, risk.round(4), check_exact=True)


def test_worst_drop_looks_only_at_the_following_month():
    close = pd.Series(100.0, pd.bdate_range("2024-01-01", periods=60))
    close.iloc[30] = 90.0
    worst = worst_drop_ahead(close)
    assert worst.iloc[30 - HORIZON - 1] == 0  # The fall is one day out of range.
    assert worst.iloc[30 - HORIZON] == pytest.approx(-0.10)
    assert worst.iloc[29] == pytest.approx(-0.10)
    assert worst.iloc[30] == pytest.approx(100 / 90 - 1)  # Its own day doesn't count.
    assert worst.iloc[-HORIZON:].isna().all()  # The month isn't over yet.
    assert worst.iloc[:-HORIZON].notna().all()


def test_fall_size_grows_with_the_markets_swings():
    rng = np.random.default_rng(1)
    calm, wild = (
        pd.Series(100 * np.exp(rng.normal(0, size, 800).cumsum()))
        for size in (0.006, 0.04)
    )
    assert choose_fall_size(calm) == 0.03
    assert choose_fall_size(wild) == 0.20


@pytest.mark.parametrize(
    ("change", "message"),
    [
        (lambda c: c.iloc[:900], "days of prices"),
        (lambda c: c - c.min() - 1, "zero or below"),
        (lambda c: pd.Series(np.linspace(100, 110, len(c)), c.index), "never fell"),
        (lambda c: pd.Series(100.0, c.index), "never fell"),
    ],
    ids=["too short", "negative", "only rises", "flat"],
)
def test_unsuitable_markets_are_explained(close, change, message):
    with pytest.raises(UnsuitableMarketError, match=message):
        walk_forward(change(close))
