"""Made-up prices for the tests, so that none of them need the internet."""

import numpy as np
import pandas as pd
import pytest

from src import paper


def make_prices(days: int = 1700, seed: int = 7) -> pd.Series:
    """Random prices that alternate between calm and stormy months."""
    rng = np.random.default_rng(seed)
    stormy = np.repeat(rng.random(days // 21 + 1) < 0.3, 21)[:days]
    moves = rng.normal(0.0004, np.where(stormy, 0.022, 0.008))
    index = pd.bdate_range("2015-01-01", periods=days, name="Date")
    return pd.Series(100 * np.exp(moves.cumsum()), index, name="Close")


def session_on(day: pd.Timestamp) -> dict[str, pd.Timestamp]:
    """A trading session from 9:30 to 16:00 in New York."""
    midnight = pd.Timestamp(day.date(), tz="America/New_York")
    return {
        "start": midnight + pd.Timedelta(hours=9.5),
        "end": midnight + pd.Timedelta(hours=16),
    }


@pytest.fixture(autouse=True)
def temporary_paper_record(tmp_path, monkeypatch):
    """Keep every test away from the real record, which can't be replaced."""
    monkeypatch.setattr(paper, "PAPER_DIR", tmp_path / "paper")


@pytest.fixture(scope="session")
def close() -> pd.Series:
    return make_prices()
