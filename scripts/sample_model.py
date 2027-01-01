"""Run the sample trading model and print its call and its track record.

    python scripts/sample_model.py            # S&P 500
    python scripts/sample_model.py AAPL --limit 0.25
"""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.backtest import (  # noqa: E402
    DEFAULT_COST,
    DEFAULT_LIMIT,
    run_backtest,
    score_risk,
    summarize,
)
from src.data import MarketError, load_market  # noqa: E402
from src.features import FEATURES  # noqa: E402
from src.model import walk_forward  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="Run the sample trading model.")
    parser.add_argument("symbol", nargs="?", default="^GSPC", metavar="SYMBOL")
    parser.add_argument(
        "--limit",
        type=float,
        default=DEFAULT_LIMIT,
        help="move to cash when the risk of a sharp fall reaches this (default 0.30)",
    )
    parser.add_argument(
        "--cost",
        type=float,
        default=DEFAULT_COST,
        help="cost of each trade as a share of the money (default 0.0005)",
    )
    args = parser.parse_args()
    try:
        market = load_market(args.symbol)
        forecast = walk_forward(market.prices["Close"])
    except MarketError as error:
        print(error, file=sys.stderr)
        return 1

    day, risk = forecast.risk.index[-1], forecast.risk.iloc[-1]
    call = "own it" if risk < args.limit else "stay in cash"
    print(f"{market.name}, after the close on {day:%Y-%m-%d}")
    print(f"  Chance of a {forecast.fall_size:.0%} fall within a month: {risk:.0%}")
    print(f"  The model would {call} (its limit is {args.limit:.0%}).\n")

    print(f"Why (an average day starts at {forecast.starting.iloc[-1]:.0%})")
    for feature in FEATURES:
        push = forecast.pushes[feature.key].iloc[-1] * 100
        value = forecast.signals[feature.key].iloc[-1]
        print(f"  {feature.label:<38}{value:>+8.1%}   {push:>+5.1f} points")

    result = run_backtest(forecast, args.limit, args.cost)
    print(f"\n$10,000 since {forecast.close.index[0]:%Y-%m-%d}")
    for label, value in (
        ("Following it", result.model),
        ("Just holding", result.holding),
    ):
        stats = summarize(value)
        print(
            f"  {label}   ${stats['final']:>12,.0f}   {stats['yearly']:>+6.1%} a year"
            f"   worst drop {stats['worst_drop']:.0%}"
        )
    print(
        f"\nRisk estimates: {score_risk(forecast)['skill']:+.1%} compared with "
        "always quoting the usual rate (0% means no better)."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
