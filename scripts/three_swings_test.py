"""Is a simpler model, with three signals instead of eight, a better one?

    python scripts/three_swings_test.py          # the test, on unseen prices
    python scripts/three_swings_test.py choose   # how the design was chosen

The test on eight new markets hinted that most of what the first model knows is
that rough months follow rough months. So this model looks at nothing but how
much prices have swung: over the past week, month and six months, as
logarithms. Everything else about it is the same as in the first model, the
app's, which has eight signals. Both set what counts as a sharp fall from a
market's first four years or so.

These rules were written before anyone looked at how either model did on any of
the prices below.

1. The design was chosen on the sixteen markets this project has already used,
   2011 to 2026. Of seven simpler designs it had the least error on average, and
   less than the first model in 15 of the 16: a gain of 1.4 points. That flatters
   it, so those results decide nothing here. Counting earlier rounds, about 30
   designs have been tried, and this one isn't new. In the VIX test, on 1993 to
   2006, it gained only 0.4 points. When it learned from all markets together it
   did no better than the first model on 2019 to 2026.
2. It is tested on two groups of prices, twelve markets in each:
   - RECENT, predictions from 2011 to 2026. The main share index of the six
     largest economies of 2007 that weren't used yet. The three most valuable
     American companies of early 2007 that weren't used yet, leaving out
     Microsoft: it is this project's example of a market to add, so somebody may
     have looked at it. And three farm products, picked by hand from the
     commodities with complete prices: soybeans, sugar and live cattle. Silver
     was on the list until an earlier copy of its prices turned up.
     These are new markets, but the years are those the design was chosen on.
   - OLD, predictions up to 1992. The nine companies of the 1962 Dow Jones
     average whose prices Yahoo still has from that year, and three indexes
     picked by hand: America's S&P 500 from 1928 and Nasdaq Composite from 1971,
     and Japan's Nikkei 225 from 1965. Yahoo also has the NYSE Composite, which
     is nearly the S&P 500, and the FTSE 100, Hang Seng and All Ordinaries, but
     those only start between 1984 and 1986.
     Four of the twelve (S&P 500, Nikkei, General Electric and Exxon) are among
     the sixteen above, in other years. No prediction was ever scored on these
     years. The VIX test did use American indexes from July 1988 to learn from.
     This is mostly a test on American companies, and on those that survived.
     Before 1966 there is only the S&P 500.
   Only dates, gaps and days without a change were checked beforehand. Old share
   prices moved in eighths of a dollar, so they often stand still, and Yahoo's
   Nikkei does so for 20 days in April 1972.
   No market is replaced. One is left out only if the model refuses it, and the
   averages are then over the rest. If Yahoo doesn't return one, or its prices
   don't start and end when they should or have a hole of more than two weeks,
   nothing is saved for it and the run stops before showing anything.
3. Both models predict the same days from the same past. The score is how much
   less squared error a model has than always quoting how often sharp falls had
   happened so far. The gain is the new model's score minus the first model's.
   It is averaged over the markets of a group, each counting the same, and then
   over the two groups.
4. To see whether the gain hangs on a few bad months, the years are put together
   again 10,000 times from quarters drawn at random, the same ones for every
   market in a group, because markets fall together.
5. It PASSES if all of these are true. Otherwise it DOES NOT PASS.
   - the gain is above zero in each of the two groups
   - the gain of both groups together is above zero in at least 95% of redraws
   - the gain in OLD, the only new years, is above zero in at least 90% of them
   - the new model's own score is above zero in each of the two groups
6. Passing would mean that its percentages are probably better. The app is about
   warnings, so those have to hold up too: how much more often a fall followed a
   warning at 30% than followed other days, averaged like the gain. Only markets
   where both models warned on between 2% and 98% of days count. If it passes and
   this is no smaller for the new model, it replaces the first one in the app.
   If it doesn't pass, or this is smaller, or a group has no market to count, the
   first model stays.
7. It is run once, and the prices are saved first. Whatever it says goes in the
   README. If it stops before giving an answer, it is started again with the
   same rules and the saved prices. The file was locked with a checksum before
   the run, but there is no proof of that for anyone outside the project.
8. Everything else that is shown decides nothing: how often each model tells a
   day before a fall from a day before none, and the results of last month's
   swing alone. Passing would not show that three swings are better than that.

What to expect of rule 5, estimated from made-up prices and the sixteen markets:
if the new model is no better, it should pass about 1 time in 30, or 1 in 14 if
the gain seen so far was luck of the years since 2011, which RECENT shares. If
it is better only in those years, about 1 in 8. If half of the 1.4 points is
real, about 1 in 2, at two thirds about 7 in 10, and if all of it is, about 19
in 20. So DOES NOT PASS would not show that it is no better. If its warnings are
exactly as good as the first model's, rule 6 is a coin flip.

Whoever chose the design knew about the crises in all of these years. Only calls
saved in advance can settle it.

It was run on January 2, 2027, and it DID NOT PASS: a gain of 0.4 points, above
zero in 88% of redraws, and in 66% for OLD alone. Its warnings fell short too: 9.0
points against 9.8. The README has the result. These prices have now been seen,
so they can't fairly test another model. Only this paragraph was added after the
run.
"""

import argparse
import sys
from concurrent.futures import ProcessPoolExecutor
from functools import partial
from pathlib import Path

import numpy as np
import pandas as pd
import yfinance as yf
from sklearn.metrics import roc_auc_score

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.backtest import check_warnings, score_risk  # noqa: E402
from src.data import DATA_DIR, UnsuitableMarketError  # noqa: E402
from src.features import (  # noqa: E402
    HALF_YEAR,
    MONTH,
    WEEK,
    YEAR,
    build_features,
    daily_swing,
)
from src.model import Forecast, walk_forward  # noqa: E402

RECENT = {
    "000001.SS": "Shanghai Composite",
    "^FCHI": "CAC 40",
    "FTSEMIB.MI": "FTSE MIB",
    "^IBEX": "IBEX 35",
    "^GSPTSE": "Canada's TSX",
    "^BVSP": "Bovespa",
    "C": "Citigroup",
    "BAC": "Bank of America",
    "T": "AT&T",
    "ZS=F": "Soybeans",
    "SB=F": "Sugar",
    "LE=F": "Live cattle",
}
OLD = {
    "^GSPC": "S&P 500",
    "^IXIC": "Nasdaq Composite",
    "^N225": "Nikkei 225",
    "AA": "Alcoa",
    "HON": "Allied Chemical",
    "GE": "General Electric",
    "GT": "Goodyear",
    "IP": "International Paper",
    "PG": "Procter & Gamble",
    "CVX": "Standard Oil of California",
    "XOM": "Standard Oil (New Jersey)",
    "RTX": "United Aircraft",
}
SEEN = {
    "^GSPC": "S&P 500",
    "^NDX": "Nasdaq-100",
    "^RUT": "Russell 2000",
    "^N225": "Nikkei 225",
    "AAPL": "Apple",
    "NVDA": "Nvidia",
    "GC=F": "Gold",
    "BTC-USD": "Bitcoin",
    "^FTSE": "FTSE 100",
    "^GDAXI": "DAX",
    "^HSI": "Hang Seng",
    "^BSESN": "Sensex",
    "XOM": "Exxon Mobil",
    "GE": "General Electric",
    "HG=F": "Copper",
    "NG=F": "Natural gas",
}
# When each market's prices start, as checked beforehand.
STARTS = {
    "recent": dict.fromkeys(RECENT, "2007-01-03")
    | dict.fromkeys(["^FCHI", "FTSEMIB.MI", "^IBEX", "^GSPTSE"], "2007-01-02")
    | {"000001.SS": "2007-01-04", "^BVSP": "2007-01-02", "LE=F": "2007-01-02"},
    "old": dict.fromkeys(OLD, "1962-01-02")
    | {"^GSPC": "1928-01-03", "^IXIC": "1971-02-05", "^N225": "1965-01-05"}
    | {"RTX": "1962-04-02"},
}
LONGEST_GAP = 14  # Days. The longest real one is 12, when banks closed in 1933.

# Each group's markets, first price and last day.
GROUPS = {
    "test": {
        "recent": (RECENT, "2007-01-01", "2026-12-31"),
        "old": (OLD, "1928-01-01", "1992-12-31"),
    },
    "choose": {"seen": (SEEN, "2007-01-01", "2026-12-31")},
}

FIRST, NEW, ONE = "first model", "three swings", "last month's swing"
# A price that stands still has no swing, and zero has no logarithm.
SMALLEST_SWING = 0.0001

REDRAWS = 10_000
NEEDED = 95  # Percent of redraws, for both groups together.
NEEDED_OLD = 90
FEWEST_WARNINGS = 0.02  # Of all days, to judge a market's warnings. At most 98%.

SAVED = DATA_DIR / "three_swings_test"


def designs(close: pd.Series) -> dict[str, pd.DataFrame]:
    """Every set of signals that was compared, one row per day."""
    eight = build_features(close)
    week, month, half_year = (
        np.log(daily_swing(close, days).clip(lower=SMALLEST_SWING)).rename(f"{days}")
        for days in (WEEK, MONTH, HALF_YEAR)
    )
    squared = close.pct_change(fill_method=None) ** 2
    fading = np.sqrt(squared.ewm(alpha=0.06, min_periods=MONTH).mean())
    return {
        FIRST: eight,
        NEW: pd.concat([week, month, half_year], axis=1),
        ONE: month.to_frame(),
        "month and half year": pd.concat([month, half_year], axis=1),
        "fading swing": np.log(fading.clip(lower=SMALLEST_SWING)).to_frame("fading"),
        "month, not as a log": eight[["swings"]],
        "month and its change": eight[["swings", "swings_change"]],
        "month and below high": eight[["swings", "below_high"]],
    }


def prices(symbol: str, group: str, first: str, last: str) -> pd.Series:
    """A market's closes, from the saved copy if there is one.

    Yahoo's answers differ slightly from one download to the next, and its
    "all there is" starts a day later every day, so the start is fixed.
    """
    path = SAVED / f"{symbol} {group}.csv"
    if not path.exists():
        yf.config.debug.hide_exceptions = False  # Stop if a download fails.
        history = yf.Ticker(symbol).history(start=first)["Close"].dropna()
        history.index = pd.DatetimeIndex(history.index.date, name="Date")
        history = history[~history.index.duplicated(keep="last")][:last]
        if group in STARTS:
            check(symbol, history.index, STARTS[group][symbol], last)
        SAVED.mkdir(parents=True, exist_ok=True)
        # Written under another name first, so a broken copy is never used.
        partial = path.with_suffix(".partial")
        history.to_csv(partial)
        partial.replace(path)
    return pd.read_csv(path, index_col="Date", parse_dates=["Date"])["Close"]


def check(symbol: str, days: pd.DatetimeIndex, first: str, last: str) -> None:
    """Stop if Yahoo sent other years than the ones that were checked."""
    right = (
        len(days) > 0
        and days[0] == pd.Timestamp(first)
        and (pd.Timestamp(last) - days[-1]).days < 7
        and days.to_series().diff().dt.days.max() <= LONGEST_GAP
    )
    if not right:
        raise SystemExit(f"Yahoo sent the wrong days for {symbol}. Nothing was shown.")


def predict(close: pd.Series, names: list[str] | None) -> dict[str, Forecast] | str:
    """Walk each design forward over the same days, or say why it can't be done."""
    tables = designs(close)
    # Everyone starts to learn on the same day, once a year of prices is known.
    try:
        return {
            name: walk_forward(close, table.iloc[YEAR:].reindex(close.index))
            for name, table in tables.items()
            if names is None or name in names
        }
    except UnsuitableMarketError as error:
        return str(error)


def collect(
    group: str, markets: dict[str, str], first: str, last: str, names: list[str] | None
) -> dict[str, dict[str, Forecast]]:
    closes = [prices(symbol, group, first, last) for symbol in markets]
    with ProcessPoolExecutor(6) as pool:
        results = list(pool.map(partial(predict, names=names), closes))
    found = {}
    for name, result in zip(markets.values(), results, strict=True):
        if isinstance(result, str):
            print(f"{name} is left out: {result}")
        else:
            found[name] = result
    return found


def skills(results: dict[str, dict[str, Forecast]]) -> pd.DataFrame:
    """Less error than always quoting the usual rate, in percent."""
    return pd.DataFrame(
        {
            market: {
                name: score_risk(forecast)["skill"] * 100
                for name, forecast in forecasts.items()
            }
            for market, forecasts in results.items()
        }
    ).T


def redrawn_gain(
    results: dict[str, dict[str, Forecast]], new: str, seed: int
) -> np.ndarray:
    """The average gain over the first model, if other quarters had come up."""
    tables = []
    for forecasts in results.values():
        fell = forecasts[new].fell.dropna()
        errors = {
            name: (forecasts[name].risk[fell.index] - fell) ** 2
            for name in (FIRST, new)
        }
        usual = (forecasts[new].usual[fell.index] - fell) ** 2
        sums = pd.DataFrame({"less": errors[FIRST] - errors[new], "usual": usual})
        tables.append(sums.groupby(sums.index.to_period("Q")).sum())
    quarters = sorted(set().union(*(table.index for table in tables)))
    sums = np.stack(
        [table.reindex(quarters, fill_value=0).to_numpy() for table in tables], axis=1
    )
    count = len(quarters)
    times = np.random.default_rng(seed).multinomial(
        count, np.full(count, 1 / count), REDRAWS
    )
    less, usual = np.einsum("dq,qmk->kdm", times.astype(float), sums)
    return np.nanmean(less / usual, axis=1) * 100


def table(results: dict[str, dict[str, Forecast]]) -> str:
    """One row per market, and three columns per measure: eight, three and one."""
    scores = skills(results)
    rows = {}
    for market, forecasts in results.items():
        fell = forecasts[NEW].fell.dropna()
        days = forecasts[NEW].close.index
        row = {
            ("", "years"): f"{days[0].year}-{days[-1].year}",
            ("", "size"): f"{forecasts[NEW].fall_size:.0%}",
            ("", "falls"): f"{fell.mean():.0%}",
        }
        for name, short in ((FIRST, "eight"), (NEW, "three"), (ONE, "one")):
            risk = forecasts[name].risk[fell.index]
            warnings = check_warnings(forecasts[name])
            row["score", short] = f"{scores.loc[market, name]:+.1f}"
            row["told apart", short] = f"{roc_auc_score(fell, risk):.0%}"
            row["warned", short] = f"{warnings['warned']:.0%}"
            row["after", short] = _percent(warnings["after"])
            row["otherwise", short] = _percent(warnings["otherwise"])
        rows[market] = row
    columns = ["", "score", "told apart", "warned", "after", "otherwise"]
    rows = pd.DataFrame.from_dict(rows, orient="index")
    return rows.reindex(columns=columns, level=0).to_string()


def _percent(rate: float | None) -> str:
    return "-" if rate is None else f"{rate:.0%}"


def verdict(groups: dict[str, dict[str, dict[str, Forecast]]]) -> tuple[bool, str]:
    """Apply rule 5, and say how each part of it went."""
    passed, gains, drawn, lines = True, [], [], []
    for seed, (group, results) in enumerate(groups.items()):
        scores = skills(results)
        mean = scores.mean()
        gain = scores[NEW] - scores[FIRST]
        gains.append(gain.mean())
        drawn.append(redrawn_gain(results, NEW, seed))
        sure = (drawn[-1] > 0).mean() * 100
        good = gain.mean() > 0 and mean[NEW] > 0
        if group == "old":
            good = good and sure >= NEEDED_OLD
        passed = passed and bool(good)
        lines.append(
            f"{group}: {mean[FIRST]:.1f}% with eight signals, {mean[NEW]:.1f}% with "
            f"three, {mean[ONE]:.1f}% with last month's swing alone. A gain of "
            f"{gain.mean():+.1f} points (the middle market {gain.median():+.1f}), "
            f"above zero in {sure:.2f}% of redraws. Better in {(gain > 0).sum()} of "
            f"{len(gain)} markets: {'yes' if good else 'no'}"
        )
    both = np.mean(drawn, axis=0)
    sure = (both > 0).mean() * 100
    low, high = np.percentile(both, [5, 95])
    good = bool(sure >= NEEDED)
    lines.append(
        f"together: a gain of {np.mean(gains):+.1f} points ({low:+.1f} to {high:+.1f} "
        f"in the middle 90% of redraws), above zero in {sure:.2f}% of them: "
        f"{'yes' if good else 'no'}"
    )
    return passed and good, "\n".join(lines)


def warnings_hold(
    groups: dict[str, dict[str, dict[str, Forecast]]],
) -> tuple[bool, str]:
    """Apply rule 6: are the new model's warnings no worse?"""
    means, lines = [], []
    for group, results in groups.items():
        gaps = []
        for forecasts in results.values():
            checks = [check_warnings(forecasts[name]) for name in (FIRST, NEW)]
            if all(
                FEWEST_WARNINGS <= c["warned"] <= 1 - FEWEST_WARNINGS for c in checks
            ):
                gaps.append([c["after"] - c["otherwise"] for c in checks])
        if not gaps:
            return False, f"{group}: no market has enough warnings to judge: no"
        means.append(np.mean(gaps, axis=0) * 100)
        lines.append(
            f"{group}: a fall followed {means[-1][0]:.1f} points more often after a "
            f"warning than on other days with eight signals, {means[-1][1]:.1f} with "
            f"three, in {len(gaps)} markets"
        )
    first, new = np.mean(means, axis=0)
    good = bool(new >= first)
    lines.append(f"together: {first:.1f} and {new:.1f}: {'yes' if good else 'no'}")
    return good, "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("what", nargs="?", choices=GROUPS, default="test")
    what = parser.parse_args().what
    names = None if what == "choose" else [FIRST, NEW, ONE]
    groups = {
        group: collect(group, *details, names)
        for group, details in GROUPS[what].items()
    }
    # Work everything out before showing any of it.
    lines = [f"{group}\n{table(results)}\n" for group, results in groups.items()]
    passed, why = verdict(groups)
    hold, how = warnings_hold(groups)
    if what == "choose":
        scores = skills(groups["seen"])
        for name in scores.columns:
            better = int((scores[name] > scores[FIRST]).sum())
            lines.append(f"{name}: {scores[name].mean():.2f}%, better in {better}")
    lines += ["\nAre its percentages better?", why]
    if what == "test":
        lines.append("PASSED" if passed else "DID NOT PASS")
    lines += ["\nAre its warnings no worse?", how]
    if what == "choose":
        lines.append("The design was chosen on these markets, so this proves nothing.")
    elif passed and hold:
        lines.append("It replaces the first model.")
    else:
        lines.append("The first model stays.")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
