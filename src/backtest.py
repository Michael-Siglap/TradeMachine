"""Are the model's warnings any good, and would acting on them have paid?

The rules are deliberately cautious. A call is made after the close, and the
trade happens at the *next* day's close, so the test never trades on a price
it needed in order to decide. Every trade pays a cost.

Owning less of a market makes both its losses and its gains smaller, without
any skill. So the fair comparison for the model isn't only holding the market,
but also always owning the same share of it as the model did on average.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

from src.model import Forecast

DEFAULT_LIMIT = 0.30  # Warn, and move to cash, when a sharp fall is this likely.
DEFAULT_COST = 0.0005  # 0.05% of the money traded, each time it trades.
STARTING_MONEY = 10_000
RESAMPLES = 2_000
FEWEST_QUARTERS = 10  # With fewer than this, resampling says too little.


@dataclass(frozen=True)
class Backtest:
    """The result of following the model, next to two ways of ignoring it.

    wanted: the model's call at each close (True means own the market).
    held: whether the market was owned over the day ending at each close.
    share: the average share of the money that was in the market.
    model, same_share, holding: value of $10,000 at each close, if it followed
        the model, always kept ``share`` in the market, or stayed in fully.
    trades: one row per purchase, with its sale if there has been one.
    """

    wanted: pd.Series
    held: pd.Series
    share: float
    model: pd.Series
    same_share: pd.Series
    holding: pd.Series
    trades: pd.DataFrame


def run_backtest(
    forecast: Forecast,
    limit: float = DEFAULT_LIMIT,
    cost: float = DEFAULT_COST,
    interest: pd.Series | None = None,
) -> Backtest:
    """Trade the forecast: own the market while the risk is below ``limit``."""
    return follow(forecast.close, forecast.risk < limit, cost, interest)


def follow(
    close: pd.Series,
    wanted: pd.Series,
    cost: float,
    interest: pd.Series | None = None,
) -> Backtest:
    """Trade a list of daily calls, where True means own the market.

    ``interest`` is what cash earned over the day ending at each close. Without
    it, cash earns nothing.
    """
    daily = close.pct_change(fill_method=None).fillna(0)
    cash = pd.Series(0.0, close.index)
    if interest is not None:
        cash.iloc[1:] = interest.reindex(close.index).iloc[1:]

    # owned[t]: what is owned after trading at the close of day t, which acts
    # on the call from day t-1. held[t] is what was owned during day t.
    owned = wanted.shift(1, fill_value=False)
    held = owned.shift(1, fill_value=False)

    # Everyone starts at the first close the model could have bought at.
    started = pd.Series(1.0, close.index)
    started.iloc[0] = 0
    share = float(held.iloc[2:].mean()) if len(close) > 2 else 0.0

    return Backtest(
        wanted=wanted,
        held=held,
        share=share,
        model=_grow(owned.astype(float), daily, cash, cost),
        same_share=_grow(started * share, daily, cash, cost),
        holding=_grow(started, daily, cash, cost),
        trades=_list_trades(close, owned, held, cost),
    )


def _grow(
    target: pd.Series, daily: pd.Series, cash: pd.Series, cost: float
) -> pd.Series:
    """Value of $10,000 that is moved to a target share at every close.

    daily, cash: what the market and cash returned over the day to each close.
    """
    share = target.shift(1, fill_value=0.0)
    growth = 1 + share * daily + (1 - share) * cash
    # Prices move the share during the day. Only the way back is traded.
    traded = (target - share * (1 + daily) / growth).abs()
    return (growth * (1 - cost * traded)).cumprod() * STARTING_MONEY


def summarize(value: pd.Series) -> dict[str, float]:
    """Final value, yearly growth and worst drop for a run of values."""
    years = (value.index[-1] - value.index[0]).days / 365.25
    growth = value.iloc[-1] / STARTING_MONEY
    return {
        "final": float(value.iloc[-1]),
        "yearly": float(growth ** (1 / years) - 1),
        "worst_drop": float((value / value.cummax() - 1).min()),
    }


def by_year(result: Backtest) -> pd.DataFrame:
    """Return for each calendar year, for the model and both comparisons."""
    values = pd.DataFrame(
        {
            "model": result.model,
            "same_share": result.same_share,
            "holding": result.holding,
        }
    )
    year_end = values.groupby(values.index.year).last()
    return year_end / year_end.shift(1, fill_value=STARTING_MONEY) - 1


def score_risk(forecast: Forecast, bins: int = 5) -> dict:
    """Check the risk estimates themselves, before any trading rule.

    ``skill`` compares the model's squared error with that of someone who
    always quotes how often sharp falls had happened so far. Zero means no
    better than that, and negative means worse.
    """
    known = forecast.worst.notna()
    fell, risk = forecast.fell[known], forecast.risk[known]
    error = ((risk - fell) ** 2).mean()
    usual_error = ((forecast.usual[known] - fell) ** 2).mean()

    groups = pd.qcut(risk, bins, duplicates="drop")
    table = pd.DataFrame({"said": risk, "fell": fell}).groupby(groups, observed=True)
    return {
        "skill": float(1 - error / usual_error),
        "groups": [
            {
                "said": float(group["said"].mean()),
                "happened": float(group["fell"].mean()),
                "days": int(len(group)),
            }
            for _, group in table
        ],
    }


def check_warnings(forecast: Forecast, limit: float = DEFAULT_LIMIT) -> dict:
    """Did sharp falls follow the warnings more often than the other days?

    The latest month is left out, since its outcome isn't known yet.

    warned: share of days with a warning.
    after, otherwise: how often a sharp fall followed a day with a warning, and
        a day without one. None if there were no such days.
    caught: share of the days before a sharp fall that had a warning. None if
        the market never fell that far.
    stretches: how many separate runs of days the warnings came in.
    luck: whether the gap between after and otherwise could be down to chance.
        None if there is nothing to compare.
    """
    known = forecast.worst.notna()
    fell = forecast.fell[known] == 1
    warned = forecast.risk[known] >= limit
    both = warned.any() and not warned.all()

    def share(days: pd.Series) -> float | None:
        return float(days.mean()) if len(days) else None

    return {
        "warned": share(warned),
        "after": share(fell[warned]),
        "otherwise": share(fell[~warned]),
        "caught": share(warned[fell]),
        "stretches": int((warned & ~warned.shift(1, fill_value=False)).sum()),
        "luck": _could_be_luck(fell, warned) if both else None,
    }


def _could_be_luck(fell: pd.Series, warned: pd.Series) -> bool:
    """Would the gap often vanish or flip if other quarters had come up?

    Warnings and falls both come in clusters, so neighbouring days say much the
    same thing. Drawing whole quarters keeps those clusters together.

    That fails when only a few quarters had a warning. If they all went the same
    way, so does nearly every draw, however easily it could have been chance.
    """
    counts = (
        pd.DataFrame(
            {
                "fell_after": warned & fell,
                "after": warned,
                "fell_otherwise": ~warned & fell,
                "otherwise": ~warned,
            }
        )
        .groupby(fell.index.to_period("Q"))
        .sum()
        .to_numpy(float)
    )

    if min((counts[:, 1] > 0).sum(), (counts[:, 3] > 0).sum()) < FEWEST_QUARTERS:
        return True

    def gap(sums: np.ndarray) -> np.ndarray:
        with np.errstate(invalid="ignore"):  # A draw may have no warnings.
            return sums[..., 0] / sums[..., 1] - sums[..., 2] / sums[..., 3]

    random = np.random.default_rng(0)
    draws = random.integers(len(counts), size=(RESAMPLES, len(counts)))
    same = np.sign(gap(counts[draws].sum(axis=1))) == np.sign(gap(counts.sum(axis=0)))
    return bool(same.mean() < 0.95)


def _list_trades(
    close: pd.Series, owned: pd.Series, held: pd.Series, cost: float
) -> pd.DataFrame:
    buys = np.flatnonzero(owned & ~held)
    sells = np.flatnonzero(~owned & held)
    rows = []
    for i, buy in enumerate(buys):
        sold = i < len(sells)
        end = sells[i] if sold else len(close) - 1
        sides = 2 if sold else 1
        rows.append(
            {
                "bought": close.index[buy],
                "sold": close.index[end] if sold else None,
                "buy_price": close.iloc[buy],
                "sell_price": close.iloc[end] if sold else None,
                "gain": close.iloc[end] / close.iloc[buy] * (1 - cost) ** sides - 1,
            }
        )
    return pd.DataFrame(
        rows, columns=["bought", "sold", "buy_price", "sell_price", "gain"]
    )
