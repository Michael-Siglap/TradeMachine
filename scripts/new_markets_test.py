"""Does the model work on markets it has never been tried on?

    python scripts/new_markets_test.py          # the test, on eight new markets
    python scripts/new_markets_test.py seen     # the same sums on the app's eight

The model was built while looking at the app's eight markets, so its results
there flatter it. These rules were written before anyone looked at how it did
on any of the new ones.

1. The markets. Like the app's eight they are four indexes, two companies and
   two others:
   - a well-known index of Britain, Germany, Hong Kong and India
   - the two most valuable American companies at the start of 2007, when the
     prices begin. Picking today's winners would be hindsight.
   - copper and natural gas, which depend less on the stock market
   This project had never used any of them. Before the run only their dates,
   gaps and prices of zero or below were checked.
   If Yahoo's prices for one start after March 2007, or the model refuses it, a
   reserve takes its place, whichever one it was: first Canada's TSX, then
   Citigroup, then platinum. No other reason counts. Microsoft was worth more
   than Citigroup in 2007, but it is this project's example of a market to add,
   so somebody may have looked at it.
2. The model is the app's, unchanged: same signals, same settings, one market
   at a time. Every day is predicted from what was known by then. The last day
   is December 31, 2026.
3. The question is whether its risk was higher before sharp falls than before
   other days. In each market: the average risk on the days a fall followed,
   minus the average on the other days. Then the average of the eight, each
   counting the same. Days whose month isn't over are left out.
4. To see whether that hangs on a few bad months, the years are put together
   again 10,000 times from quarters drawn at random, the same ones for every
   market, because markets fall together.
   YES: the difference is above zero in at least 95% of them.
   NO: the difference itself is zero or below.
   CAN'T TELL: anything else.
5. It is run once. Whatever it says goes in the README. If it stops before
   giving an answer, it is started again with the same rules.
6. Shown, but deciding nothing:
   - the warnings at 30%, the error and the money. Copper and natural gas are
     priced by contracts that are replaced every month or so, and the jumps in
     between are money nobody could have made or lost.
   - how often a day before a fall had a higher risk than a day before none,
     where guessing gives 50%. Next to it, the same for the simplest guess there
     is: the typical daily swing over the last month.

What to expect. If the model is as good here as it looked on the app's markets,
YES should come up 8 to 9 times in 10. It probably looked better there than it
is. At two thirds as good that is about 6 times in 10, and at half as good about
1 in 3, so CAN'T TELL would not show that it is useless. If it is useless, YES
should come up about 1 time in 20, or up to 1 in 8 if its risk moves so slowly
that whole years can match by luck.

These markets went through the same crises as the app's, so this is weaker proof
than calls saved in advance. YES would mean that the risk says something. It
would not mean that selling on it pays, or that it beats a simpler guess: on the
app's markets last month's swing alone told the days apart better than the model
in seven of eight.

It was run on January 1, 2027, and the answer was YES: 2.7 points, above zero in
every redraw. Last month's swing told the days apart better in all eight. The
README has the result. These markets have now been seen, so they can't fairly
test another model.
"""

import argparse
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import roc_auc_score

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.backtest import (  # noqa: E402
    check_warnings,
    run_backtest,
    score_risk,
    summarize,
)
from src.cash import interest_for  # noqa: E402
from src.data import MARKETS as SEEN  # noqa: E402
from src.data import Market, UnsuitableMarketError, load_market  # noqa: E402
from src.model import Forecast, walk_forward  # noqa: E402

NEW = {
    "^FTSE": "FTSE 100",
    "^GDAXI": "DAX",
    "^HSI": "Hang Seng",
    "^BSESN": "Sensex",
    "XOM": "Exxon Mobil",
    "GE": "General Electric",
    "HG=F": "Copper",
    "NG=F": "Natural gas",
}
RESERVES = {"^GSPTSE": "Canada's TSX", "C": "Citigroup", "PL=F": "Platinum"}
LATEST_START = "2007-03-31"
LAST_DAY = "2026-12-31"

REDRAWS = 10_000
NEEDED = 95  # Percent of redraws.


def predict(market: Market) -> Forecast | None:
    """The app's model on one market, or None if it refuses."""
    try:
        return walk_forward(market.prices["Close"][:LAST_DAY])
    except UnsuitableMarketError as error:
        print(f"{market.symbol} is left out: {error}")
        return None


def collect(names: dict[str, str], reserves: dict[str, str]) -> dict[str, tuple]:
    """Each market's name, prices and predictions, with reserves as needed."""
    found, waiting = {}, list(reserves.items())
    queue = list(names.items())
    while queue:
        markets = {symbol: load_market(symbol) for symbol, _ in queue}
        with ProcessPoolExecutor(4) as pool:
            forecasts = list(pool.map(predict, markets.values()))
        missing = 0
        for (symbol, name), forecast in zip(queue, forecasts, strict=True):
            start = markets[symbol].prices.index[0]
            late = reserves and start > pd.Timestamp(LATEST_START)
            if late:
                print(f"{symbol} is left out: its prices start on {start.date()}.")
            if late or forecast is None:
                missing += 1
            else:
                found[symbol] = (name, markets[symbol], forecast)
        queue, waiting = waiting[:missing], waiting[missing:]
        if len(queue) < missing:
            raise SystemExit("There are not enough reserves.")
    return found


def totals(forecasts: list[Forecast]) -> np.ndarray:
    """Per quarter and market: risk and days before falls, then before others."""
    tables = []
    for forecast in forecasts:
        fell = forecast.fell.dropna()
        risk = forecast.risk[fell.index]
        sums = pd.DataFrame(
            {"a": risk * fell, "b": fell, "c": risk * (1 - fell), "d": 1 - fell}
        )
        tables.append(sums.groupby(sums.index.to_period("Q")).sum())
    quarters = sorted(set().union(*(table.index for table in tables)))
    return np.stack(
        [table.reindex(quarters, fill_value=0).to_numpy() for table in tables], axis=1
    )


def differences(sums: np.ndarray) -> np.ndarray:
    """How much higher the risk was before falls, for each market."""
    with np.errstate(invalid="ignore"):  # A market may have had no falls.
        return sums[..., 0] / sums[..., 1] - sums[..., 2] / sums[..., 3]


def redraw(sums: np.ndarray) -> np.ndarray:
    """The average difference, if other quarters had come up."""
    count = len(sums)
    times = np.random.default_rng(0).multinomial(
        count, np.full(count, 1 / count), REDRAWS
    )
    drawn = np.einsum("dq,qmk->dmk", times.astype(float), sums)
    return np.nanmean(differences(drawn), axis=1)


def answer(difference: float, above: float) -> str:
    if difference <= 0:
        return "NO"
    return "YES" if above >= NEEDED else "CAN'T TELL"


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("markets", nargs="?", choices=["new", "seen"], default="new")
    seen = parser.parse_args().markets == "seen"
    found = collect(SEEN, {}) if seen else collect(NEW, RESERVES)

    sums = totals([forecast for _, _, forecast in found.values()])
    each = differences(sums.sum(axis=0))
    difference = float(np.nanmean(each))
    drawn = redraw(sums)
    above = float((drawn > 0).mean() * 100)
    low, high = np.percentile(drawn, [5, 95])

    rows = []
    for (name, market, forecast), points in zip(found.values(), each, strict=True):
        result = run_backtest(forecast, interest=interest_for(market))
        warnings = check_warnings(forecast)
        fell = forecast.fell.dropna()
        rows.append(
            {
                "market": name,
                "since": forecast.close.index[0].year,
                "size": f"{forecast.fall_size:.0%}",
                "falls": f"{fell.mean():.0%}",
                "difference": f"{points * 100:+.1f}",
                "told apart": f"{roc_auc_score(fell, forecast.risk[fell.index]):.1%}",
                "by swing": f"{_by_swing(forecast, fell):.1%}",
                "warned": f"{warnings['warned']:.0%}",
                "after": _percent(warnings["after"]),
                "otherwise": _percent(warnings["otherwise"]),
                "less error": f"{score_risk(forecast)['skill'] * 100:+.1f}%",
                **{
                    label: f"{summarize(value)['yearly']:.1%}"
                    for label, value in (
                        ("model", result.model),
                        ("same share", result.same_share),
                        ("holding", result.holding),
                    )
                },
            }
        )
    print(pd.DataFrame(rows).to_string(index=False))
    print(
        f"\nThe risk was {difference * 100:+.1f} points higher before falls than "
        f"before other days\n({low * 100:+.1f} to {high * 100:+.1f} in the middle "
        f"90% of redraws), and above zero in {above:.2f}% of them."
    )
    if seen:
        print("The model was built on these markets, so this proves nothing.")
    else:
        print(answer(difference, above))


def _by_swing(forecast: Forecast, fell: pd.Series) -> float:
    """How often last month's swing alone was higher on the day before a fall."""
    return roc_auc_score(fell, forecast.signals["swings"][fell.index])


def _percent(rate: float | None) -> str:
    return "-" if rate is None else f"{rate:.0%}"


if __name__ == "__main__":
    main()
