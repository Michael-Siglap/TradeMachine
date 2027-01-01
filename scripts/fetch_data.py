"""Download daily prices into the data/ folder.

    python scripts/fetch_data.py              # S&P 500
    python scripts/fetch_data.py AAPL GC=F    # any Yahoo Finance symbols
"""

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.data import DATA_DIR, MarketError, load_market  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="Download daily market prices.")
    parser.add_argument("symbols", nargs="*", default=["^GSPC"], metavar="SYMBOL")
    failed = False
    for symbol in parser.parse_args().symbols:
        try:
            market = load_market(symbol, refresh=True)
        except MarketError as error:
            print(error, file=sys.stderr)
            failed = True
            continue
        if market.stale:
            print(f"{market.name}: Yahoo didn't return new prices; kept the saved copy.")
            failed = True
            continue
        days = market.prices.index
        path = (DATA_DIR / f"{market.symbol}.csv").relative_to(ROOT)
        print(
            f"{market.name}: {len(days):,} days, {days[0]:%Y-%m-%d} to "
            f"{days[-1]:%Y-%m-%d}, saved to {path}"
        )
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
