"""Save today's call for each market and show how its paper trading is going.

    python scripts/paper_trade.py            # every market being followed
    python scripts/paper_trade.py MSFT       # start following another one

Run it once a day, in the New York morning before the stock market opens, or
leave scripts/serve.py running, which does the same by itself. In the evening
there, Yahoo hasn't finished gold's day yet, so gold's calls would be a day late.
It never places a real trade.
"""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.cash import interest_for  # noqa: E402
from src.data import MarketError, load_market  # noqa: E402
from src.paper import (  # noqa: E402
    count_falls,
    follow_calls,
    followed,
    judge_calls,
    read_calls,
    save_todays_call,
)


def main() -> int:
    parser = argparse.ArgumentParser(description="Save today's paper trading calls.")
    parser.add_argument("symbols", nargs="*", metavar="SYMBOL")
    failed, late = False, []
    print(
        f"{'':<22}{'Call':<22}{'Risk':>5}{'Days':>7}{'Model':>11}{'Holding':>11}"
        f"{'Falls after: warnings':>24}{'other days':>13}"
    )
    for symbol in parser.parse_args().symbols or followed():
        try:
            new = save_todays_call(symbol)
            market = load_market(symbol)
        except MarketError as error:
            print(error, file=sys.stderr)
            failed = True
            continue
        try:
            interest = interest_for(market)
        except MarketError as error:
            # The call is saved, which is what matters. Only the figures suffer.
            print(f"{error} Until then, cash earns nothing.", file=sys.stderr)
            interest = None
        calls = read_calls(symbol)
        account = follow_calls(market.prices["Close"], calls, interest)
        falls = count_falls(calls, judge_calls(market.prices["Close"], calls))
        if falls["late"]:
            late.append(f"{symbol} {falls['late']}")
        last = calls.iloc[-1]
        call = f"{'own it' if last.own else 'stay in cash'}{' (new)' if new else ''}"
        print(
            f"{market.name[:20]:<22}{call:<22}{last.risk:>5.0%}"
            f"{len(account.result.model) - 1:>7}"
            f"{account.result.model.iloc[-1]:>11,.0f}"
            f"{account.result.holding.iloc[-1]:>11,.0f}"
            f"{falls['falls_after']:>18} of {falls['warnings']:<2}"
            f"{falls['falls_otherwise']:>7} of {falls['others']:<2}"
        )
    if late:
        print(f"Saved late, so their falls aren't counted: {', '.join(late)}")
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
