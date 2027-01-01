"""Run the sample model and print its risk estimate and its track record.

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
    check_warnings,
    run_backtest,
    score_risk,
    summarize,
)
from src.cash import interest_for  # noqa: E402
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
        help="warn when the risk of a sharp fall reaches this (default 0.30)",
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
        interest = interest_for(market)
    except MarketError as error:
        print(error, file=sys.stderr)
        return 1

    day, risk = forecast.risk.index[-1], forecast.risk.iloc[-1]
    fall = f"{forecast.fall_size:.0%} fall"
    print(f"{market.name}, after the close on {day:%Y-%m-%d}")
    print(
        f"  Chance of a {fall} within a month: {risk:.0%} "
        f"(usually {forecast.usual.iloc[-1]:.0%})"
    )
    warning = "Warning" if risk >= args.limit else "No warning"
    print(f"  {warning}: it warns at {args.limit:.0%}\n")

    print(f"Why (an average day starts at {forecast.starting.iloc[-1]:.0%})")
    for feature in FEATURES:
        push = forecast.pushes[feature.key].iloc[-1] * 100
        value = forecast.signals[feature.key].iloc[-1]
        print(f"  {feature.label:<38}{value:>+8.1%}   {push:>+5.1f} points")

    found = check_warnings(forecast, args.limit)
    print(f"\nIt warned on {found['warned']:.0%} of days")
    for label, rate in (
        ("After a warning", found["after"]),
        ("On other days", found["otherwise"]),
    ):
        if rate is not None:
            print(f"  {label:<16} a {fall} followed {rate:.0%} of the time")
    if found["luck"]:
        print(
            f"  Warnings came in {found['stretches']} separate stretches, so any "
            "gap could still be luck."
        )

    result = run_backtest(forecast, args.limit, args.cost, interest)
    print(f"\n$10,000 since {forecast.close.index[0]:%Y-%m-%d}")
    for label, value in (
        ("In cash during warnings", result.model),
        (f"Always {result.share:.0%} invested", result.same_share),
        ("Just holding", result.holding),
    ):
        stats = summarize(value)
        print(
            f"  {label:<24} ${stats['final']:>12,.0f}   {stats['yearly']:>+6.1%} a year"
            f"   worst drop {stats['worst_drop']:.0%}"
        )
    print(
        "Cash earns the Treasury bill rate."
        if interest is not None
        else "Cash earns nothing, as the market isn't priced in dollars."
    )
    print(
        f"\nRisk estimates: {score_risk(forecast)['skill']:+.1%} compared with "
        "always quoting the usual rate (0% means no better)."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
