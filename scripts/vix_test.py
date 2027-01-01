"""Does the VIX make the model's risk estimates better?

    python scripts/vix_test.py            # the test, on 1993 to 2006
    python scripts/vix_test.py choose     # how the design was chosen

The VIX is the swing that options traders expect in the S&P 500 over the next
month. Every other signal comes from a market's own past prices.

These rules were written before anyone looked at how any model did on the test
years.

1. The design was chosen on 2011 to 2018: three swings (how much prices moved
   over the past week, month and six months) plus the VIX, one market at a time.
2. It is compared with the first model, and with the same three swings without
   the VIX. Otherwise the swings could earn the VIX credit it didn't deserve.
3. It passes if, against each of those two, its average score over the three
   markets is higher, its score is higher in at least two markets, and the gain
   is above zero in at least 90% of resamples. Its average must also be above
   zero, which is the score for always quoting how often sharp falls happen.
4. Trading results are shown but don't decide anything. Following a model is
   compared with always owning the same share of the market, because owning less
   makes losses smaller without any skill.
5. 2019 to 2026 has been seen before, so it can't count for the design, only
   against it. If the design passes, it must also score at least as well as the
   first model on those years before it goes into the app.

It did not pass, so rule 5 was never used. The README has the result. These
years have now been seen, so they can't fairly test another model on these
three markets.
"""

import argparse
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import yfinance as yf

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.backtest import run_backtest, score_risk  # noqa: E402
from src.features import (  # noqa: E402
    HALF_YEAR,
    MONTH,
    WEEK,
    YEAR,
    build_features,
    daily_swing,
)
from src.model import Forecast, walk_forward  # noqa: E402

# The VIX measures American shares, so these are the markets it should help.
MARKETS = {"^GSPC": "S&P 500", "^NDX": "Nasdaq-100", "^RUT": "Russell 2000"}

NEW, FIRST, WITHOUT = "three swings + VIX", "first model", "three swings"
NEEDED = 90  # Percent of resamples.

# First price, first day to learn from, and last day. Predictions start about
# three years after the first day to learn from.
PERIODS = {
    "choose": ("2007-01-01", "2007-01-01", "2018-12-31"),
    "test": ("1988-07-01", "1990-01-02", "2006-12-31"),
}


def download(symbol: str) -> pd.Series:
    yf.config.debug.hide_exceptions = False  # Stop if a download fails.
    history = yf.Ticker(symbol).history(period="max")["Close"]
    history.index = pd.DatetimeIndex(history.index.date, name="Date")
    return history[~history.index.duplicated(keep="last")].dropna()


def designs(close: pd.Series, vix: pd.Series) -> dict[str, pd.DataFrame]:
    """Every set of signals to compare, one row per day."""
    eight = build_features(close)
    swings = pd.DataFrame(
        {f"swing_{n}": np.log(daily_swing(close, n)) for n in (WEEK, MONTH, HALF_YEAR)}
    )
    fear = np.log(vix).rename("vix").to_frame()
    # How much more traders expect than the market has just been swinging.
    actual = daily_swing(close, MONTH) * np.sqrt(YEAR) * 100
    gap = (fear["vix"] - np.log(actual)).rename("vix_gap")
    return {
        "first model": eight,
        "first model + VIX": eight.join(fear),
        "first model + VIX + gap": eight.join(fear).join(gap),
        "three swings": swings,
        "three swings + VIX": swings.join(fear),
        "VIX alone": fear,
    }


def predict(
    period: str, names: list[str] | None = None
) -> dict[str, dict[str, Forecast]]:
    """Walk every design forward through the period, on the same days."""
    first_price, first_day, last_day = PERIODS[period]
    fear = download("^VIX")[:last_day]
    results = {}
    for symbol in MARKETS:
        close = download(symbol)[first_price:last_day]
        vix = fear.reindex(close.index, method="ffill", limit=3)
        tables = designs(close, vix)
        # Everyone learns from the same days: those where every design is ready.
        ready = pd.concat(tables, axis=1).notna().all(axis=1)
        ready &= ready.index >= first_day
        results[symbol] = {
            name: walk_forward(close, table.where(ready))
            for name, table in tables.items()
            if names is None or name in names
        }
    return results


def skills(results: dict[str, dict[str, Forecast]]) -> pd.DataFrame:
    """Less error than always quoting the usual rate, in percent."""
    return pd.DataFrame(
        {
            MARKETS[symbol]: {
                name: score_risk(forecast)["skill"] * 100
                for name, forecast in forecasts.items()
            }
            for symbol, forecasts in results.items()
        }
    ).assign(Average=lambda table: table.mean(axis=1))


def resampled_gain(
    results: dict[str, dict[str, Forecast]], new: str, old: str, times: int = 10_000
) -> np.ndarray:
    """The average gain in skill, in points, if other quarters had come up.

    Turbulent days come in clusters, so whole quarters are drawn, and the same
    ones for every market because the markets move together.
    """
    gains = 0
    random = np.random.default_rng(0)
    draws = None
    for forecasts in results.values():
        fell = forecasts[new].fell.dropna()
        errors = pd.DataFrame(
            {
                "new": (forecasts[new].risk - fell) ** 2,
                "old": (forecasts[old].risk - fell) ** 2,
                "usual": (forecasts[new].usual - fell) ** 2,
            }
        ).dropna()
        sums = errors.groupby(errors.index.to_period("Q")).sum()
        if draws is None:
            draws = random.integers(len(sums), size=(times, len(sums)))
        new_, old_, usual = sums.to_numpy()[draws].sum(axis=1).T
        gains = gains + (old_ - new_) / usual * 100 / len(results)
    return gains


def trading(results: dict[str, dict[str, Forecast]], period: str) -> pd.DataFrame:
    """Follow each design, next to always owning the same share of the market.

    Unlike in the app, cash earns the three-month Treasury bill rate here. It
    was about 4% in the 1990s, too much to leave out.
    """
    rates = download("^IRX")[: PERIODS[period][-1]] / 100 / YEAR
    rows = []
    for symbol, forecasts in results.items():
        for name, forecast in forecasts.items():
            result = run_backtest(forecast)
            daily = forecast.close.pct_change().fillna(0)
            cash = rates.reindex(daily.index, method="ffill").shift(1).fillna(0)
            held = result.held.astype(float)
            costs = (1 + result.model.pct_change().fillna(0)) / (1 + daily * held)
            share = held.mean()
            values = {
                name: (1 + daily * held + cash * (1 - held)) * costs,
                f"{name}: same share, always": 1 + daily * share + cash * (1 - share),
                "holding": 1 + daily,
            }
            years = (daily.index[-1] - daily.index[0]).days / 365.25
            for label, growth in values.items():
                value = growth.cumprod()
                extra = growth - 1 - cash
                rows.append(
                    {
                        "rule": label,
                        "market": symbol,
                        "yearly": (value.iloc[-1] ** (1 / years) - 1) * 100,
                        "worst drop": (value / value.cummax() - 1).min() * 100,
                        "steadiness": extra.mean() / extra.std() * np.sqrt(YEAR),
                        "owned": (held.mean() if label != "holding" else 1) * 100,
                    }
                )
    table = pd.DataFrame(rows).drop_duplicates(["rule", "market"])
    return table.drop(columns="market").groupby("rule", sort=False).mean()


def verdict(results: dict[str, dict[str, Forecast]]) -> bool:
    """Apply rule 3, and print how each part of it went."""
    table = skills(results)
    markets = table.drop(columns="Average")
    passed = table.Average[NEW] > 0
    for other in (FIRST, WITHOUT):
        gains = resampled_gain(results, NEW, other)
        gain = table.Average[NEW] - table.Average[other]
        better = int((markets.loc[NEW] > markets.loc[other]).sum())
        sure = (gains > 0).mean() * 100
        low, high = np.percentile(gains, [5, 95])
        good = gain > 0 and better >= 2 and sure >= NEEDED
        passed &= good
        print(
            f"against {other + ':':<14} {gain:+.1f} points ({low:+.1f} to {high:+.1f}), "
            f"better in {better} of 3 markets, above zero in {sure:.0f}% of "
            f"resamples: {'yes' if good else 'no'}"
        )
    return bool(passed)


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("period", nargs="?", choices=PERIODS, default="test")
    period = parser.parse_args().period
    results = predict(period, None if period == "choose" else [NEW, FIRST, WITHOUT])
    days = next(iter(results.values()))[NEW].risk.index

    print(f"Predictions from {days[0].date()} to {days[-1].date()}")
    print("\nLess error than always quoting the usual rate, in percent")
    print(skills(results).round(1).to_string())
    print(f"\nIs {NEW} better?")
    passed = verdict(results)
    if period == "test":
        print("PASSED" if passed else "DID NOT PASS")
    print("\nFollowing the calls, averaged over the three markets")
    print(trading(results, period).round(2).to_string())


if __name__ == "__main__":
    main()
