"""The sample trading model: how likely is a sharp fall in the next month?

The same signals were first asked whether a market would rise over the next
week. On all eight built-in markets that was no better than quoting how often
the market usually rises. Sharp falls are more predictable, because turbulent
days come in clusters, so that is what this model estimates.

It is a logistic regression, chosen because every prediction splits exactly
into one contribution per signal. That lets the app show why each call was
made rather than asking anyone to trust a black box.

The model is tested the way it would have been used. It walks forward through
history, retraining once a month on nothing but the past, so every prediction
was made without seeing what came next.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from threadpoolctl import threadpool_limits

from src.data import UnsuitableMarketError
from src.features import MONTH, YEAR, build_features, daily_swing

HORIZON = MONTH  # Look for a fall within the next 21 trading days.
MIN_TRAINING_DAYS = 3 * YEAR
MIN_TEST_DAYS = YEAR
RETRAIN_EVERY = MONTH

# A "sharp" fall is the size closest to a typical month's move in that market.
FALL_SIZES = (0.01, 0.02, 0.03, 0.05, 0.10, 0.15, 0.20, 0.30)

# Strong shrinkage: daily prices are mostly noise, and month-long outcomes
# overlap, so there is far less to learn from than the row count suggests.
REGULARIZATION = 0.01
# Cap signals at three standard deviations so a crash can't produce wild odds.
SIGNAL_CAP = 3.0


@dataclass(frozen=True)
class Forecast:
    """Walk-forward predictions, one row per day, all indexed by date.

    fall_size: what counts as a sharp fall here, such as 0.05 for 5%.
    risk: chance of closing at least that far down within ``HORIZON`` days.
    usual: how often that had happened in the training data at the time.
    starting: the model's risk when every signal is at its average.
    signals: each signal's value that day.
    pushes: how far each signal moved the risk. starting + pushes == risk.
    worst: lowest close of the following month relative to that day's close,
        or NaN while the month is still unfolding.
    """

    fall_size: float
    close: pd.Series
    risk: pd.Series
    usual: pd.Series
    starting: pd.Series
    signals: pd.DataFrame
    pushes: pd.DataFrame
    worst: pd.Series

    @property
    def fell(self) -> pd.Series:
        """1.0 if a sharp fall followed, 0.0 if not, NaN if not yet known."""
        return _fell(self.worst, self.fall_size)


def walk_forward(close: pd.Series, signals: pd.DataFrame | None = None) -> Forecast:
    """Predict every day after the first training window, oldest first.

    ``signals`` replaces the usual eight, to try out others. It needs a row per
    day, each using only what was known by that day's close. Training starts at
    the first complete row, and every row after that must be complete.
    """
    if (close <= 0).any():
        raise UnsuitableMarketError(
            "This market has traded at zero or below, which the model can't handle."
        )
    if signals is None:
        signals = build_features(close)
    warmup = int(signals.notna().all(axis=1).to_numpy().argmax())
    first = warmup + MIN_TRAINING_DAYS + HORIZON
    needed = first + MIN_TEST_DAYS
    if len(close) < needed:
        raise UnsuitableMarketError(
            f"This market has {len(close):,} days of prices. The model needs "
            f"{needed:,} to train on and then test against."
        )

    fall_size = choose_fall_size(close.iloc[: first + 1])
    worst = worst_drop_ahead(close)
    x, y = signals.to_numpy(), _fell(worst, fall_size).to_numpy()
    if not 0 < y[warmup : first - HORIZON + 1].mean() < 1:
        raise UnsuitableMarketError(
            f"This market never fell {fall_size:.0%} in a month during its first "
            "few years of prices, so the model has nothing to learn from."
        )

    days = len(close) - first
    risk, usual, starting = np.empty(days), np.empty(days), np.empty(days)
    pushes = np.empty((days, signals.shape[1]))

    # Each retraining starts from last month's answer, which is usually close.
    model = LogisticRegression(
        C=REGULARIZATION, solver="newton-cholesky", warm_start=True
    )
    # The matrices are small, so extra maths threads only slow this down.
    with threadpool_limits(1):
        for start in range(first, len(close), RETRAIN_EVERY):
            # On day `start`, month-long outcomes are known only up to here.
            known = slice(warmup, start - HORIZON + 1)
            block = slice(start, min(start + RETRAIN_EVERY, len(close)))
            out = slice(block.start - first, block.stop - first)

            mean, spread = x[known].mean(axis=0), x[known].std(axis=0)
            spread[spread == 0] = 1  # A signal that never moved stays at zero.
            train, test = (
                np.clip((x[rows] - mean) / spread, -SIGNAL_CAP, SIGNAL_CAP)
                for rows in (known, block)
            )
            model.fit(train, y[known])

            parts = test * model.coef_[0]
            base = model.intercept_[0]
            usual[out] = y[known].mean()
            starting[out] = _to_odds(base)
            # Rounded here, so that what is shown, saved and compared with the
            # warning level is always the same number.
            risk[out] = _to_odds(base + parts.sum(axis=1)).round(4)
            pushes[out] = _in_points(parts, base)

    index = close.index[first:]
    return Forecast(
        fall_size=fall_size,
        close=close.iloc[first:],
        risk=pd.Series(risk, index),
        usual=pd.Series(usual, index),
        starting=pd.Series(starting, index),
        signals=signals.iloc[first:],
        pushes=pd.DataFrame(pushes, index, signals.columns),
        worst=worst.iloc[first:],
    )


def choose_fall_size(close: pd.Series) -> float:
    """Pick the round number nearest to a typical month's move."""
    typical = daily_swing(close, MONTH).median() * np.sqrt(MONTH)
    return min(FALL_SIZES, key=lambda size: abs(size - typical))


def worst_drop_ahead(close: pd.Series) -> pd.Series:
    """Lowest close over the next ``HORIZON`` days, relative to today's."""
    lowest = close[::-1].rolling(HORIZON).min()[::-1].shift(-1)
    return lowest / close - 1


def _fell(worst: pd.Series, fall_size: float) -> pd.Series:
    return (worst <= -fall_size).astype(float).where(worst.notna())


def _to_odds(score: np.ndarray | float) -> np.ndarray | float:
    return 1 / (1 + np.exp(-score))


def _in_points(parts: np.ndarray, base: float) -> np.ndarray:
    """Convert log-odds contributions to probability, keeping the sum exact.

    All of a day's contributions are scaled by the same factor: the slope of
    the logistic curve between the starting risk and the final risk.
    """
    total = parts.sum(axis=1, keepdims=True)
    start = _to_odds(base)
    flat = np.abs(total) < 1e-9
    slope = np.where(
        flat,
        start * (1 - start),
        (_to_odds(base + total) - start) / np.where(flat, 1, total),
    )
    return parts * slope
