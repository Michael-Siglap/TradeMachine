"""What would have happened if you had followed the model?

The rules are deliberately cautious. A call is made after the close, and the
trade happens at the *next* day's close, so the test never trades on a price
it needed in order to decide. Every trade pays a cost, and cash earns nothing.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

from src.model import Forecast

DEFAULT_LIMIT = 0.30  # Move to cash when a sharp fall is this likely.
DEFAULT_COST = 0.0005  # 0.05% of the money traded, each time it trades.
STARTING_MONEY = 10_000


@dataclass(frozen=True)
class Backtest:
    """The result of following the model, next to simply holding the market.

    wanted: the model's call at each close (True means own the market).
    held: whether the market was owned over the day ending at each close.
    model, holding: value of $10,000 at each close.
    trades: one row per purchase, with its sale if there has been one.
    """

    wanted: pd.Series
    held: pd.Series
    model: pd.Series
    holding: pd.Series
    trades: pd.DataFrame


def run_backtest(
    forecast: Forecast,
    limit: float = DEFAULT_LIMIT,
    cost: float = DEFAULT_COST,
) -> Backtest:
    """Trade the forecast: own the market while the risk is below ``limit``."""
    return follow(forecast.close, forecast.risk < limit, cost)


def follow(close: pd.Series, wanted: pd.Series, cost: float) -> Backtest:
    """Trade a list of daily calls, where True means own the market."""
    daily = close.pct_change(fill_method=None).fillna(0)

    # owned[t]: what is owned after trading at the close of day t, which acts
    # on the call from day t-1. held[t] is what was owned during day t.
    owned = wanted.shift(1, fill_value=False)
    held = owned.shift(1, fill_value=False)
    traded = owned != held
    model = ((1 + daily * held) * (1 - cost * traded)).cumprod()

    # Holding buys once, at the first close the model could have bought at.
    holding_return = daily.copy()
    holding_return.iloc[:2] = 0
    holding = (1 + holding_return).cumprod()
    holding.iloc[1:] *= 1 - cost

    return Backtest(
        wanted=wanted,
        held=held,
        model=model * STARTING_MONEY,
        holding=holding * STARTING_MONEY,
        trades=_list_trades(close, owned, held, cost),
    )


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
    """Return for each calendar year, for the model and for holding."""
    values = pd.DataFrame({"model": result.model, "holding": result.holding})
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
