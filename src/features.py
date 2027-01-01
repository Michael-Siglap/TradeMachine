"""The eight price signals the model looks at.

Each signal is a percentage that uses only closing prices up to and including
the day it describes, so none of them can see the future.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

import pandas as pd

WEEK, MONTH, HALF_YEAR, YEAR = 5, 21, 126, 252  # In trading days.


@dataclass(frozen=True)
class Feature:
    """One signal: a stable key, a plain-language label and its formula."""

    key: str
    label: str
    compute: Callable[[pd.Series], pd.Series]


def daily_swing(close: pd.Series, days: int) -> pd.Series:
    """Typical size of a daily move (standard deviation) over a window."""
    return close.pct_change(fill_method=None).rolling(days).std()


def _swing_change(close: pd.Series) -> pd.Series:
    usual = daily_swing(close, HALF_YEAR)
    # A price that never moved for six months has no change to report.
    return (daily_swing(close, MONTH) / usual - 1).mask(usual == 0, 0)


FEATURES = (
    Feature(
        "trend_200",
        "Distance from 200-day average",
        lambda close: close / close.rolling(200).mean() - 1,
    ),
    Feature(
        "trend_50",
        "Distance from 50-day average",
        lambda close: close / close.rolling(50).mean() - 1,
    ),
    Feature(
        "past_year",
        "Past year, before last month",
        lambda close: close.shift(MONTH) / close.shift(YEAR) - 1,
    ),
    Feature(
        "past_month",
        "Past month",
        lambda close: close / close.shift(MONTH) - 1,
    ),
    Feature(
        "past_week",
        "Past week",
        lambda close: close / close.shift(WEEK) - 1,
    ),
    Feature(
        "below_high",
        "Distance from one-year high",
        lambda close: close / close.rolling(YEAR).max() - 1,
    ),
    Feature(
        "swings",
        "Typical daily swing",
        lambda close: daily_swing(close, MONTH),
    ),
    Feature(
        "swings_change",
        "Swings vs past six months",
        _swing_change,
    ),
)


def build_features(close: pd.Series) -> pd.DataFrame:
    """Return one column per signal, indexed like ``close``."""
    return pd.DataFrame({f.key: f.compute(close) for f in FEATURES})
