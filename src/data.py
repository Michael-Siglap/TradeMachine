"""Daily market prices from Yahoo Finance, cached in the data/ folder."""

from __future__ import annotations

import json
import os
import re
import threading
from dataclasses import dataclass, replace
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import pandas as pd
import yfinance as yf
from yfinance.exceptions import YFTickerMissingError

DATA_DIR = Path(__file__).resolve().parents[1] / "data"
# Fixed, not "20 years ago". The model learns what a sharp fall is from the first
# years, so if those dropped off one day at a time, it would change by itself.
FIRST_DAY = "2007-01-01"
CACHE_LIFETIME = timedelta(hours=1)
COLUMNS = ["Open", "High", "Low", "Close", "Volume"]

# Symbols become file names, so nothing that could be a path gets through.
SYMBOL_PATTERN = re.compile(r"[A-Z0-9^][A-Z0-9^.=\-]{0,19}")

# Yahoo names futures after the current contract ("Gold Feb 27"), which is
# misleading for a long history, so the built-in markets have fixed names.
MARKETS = {
    "^GSPC": "S&P 500",
    "^NDX": "Nasdaq-100",
    "^RUT": "Russell 2000",
    "^N225": "Nikkei 225",
    "AAPL": "Apple",
    "NVDA": "Nvidia",
    "GC=F": "Gold",
    "BTC-USD": "Bitcoin",
}


class MarketError(Exception):
    """A market can't be shown. The message is written for the user."""


class UnknownMarketError(MarketError):
    """The symbol is malformed, or Yahoo Finance does not know it."""


class YahooUnavailableError(MarketError):
    """Yahoo Finance did not return prices, and there is no saved copy."""


class UnsuitableMarketError(MarketError):
    """The prices loaded, but the model can't be trained on them."""


@dataclass(frozen=True)
class Market:
    """A market and its daily prices, adjusted for splits and dividends."""

    symbol: str
    name: str
    kind: str  # Yahoo's type, such as INDEX, EQUITY or CRYPTOCURRENCY.
    currency: str
    prices: pd.DataFrame
    fetched_at: datetime
    stale: bool = False  # True when Yahoo failed and an older copy was used.
    # Yahoo's latest trading session, as its "start" and "end". Not cached.
    session: dict | None = None


def load_market(symbol: str, refresh: bool = False) -> Market:
    """Return a market's prices, using the cached copy if it is recent.

    If Yahoo cannot be reached, or suddenly doesn't know the symbol, an older
    cached copy is returned with ``stale`` set, so that a bad connection or a
    bad answer does not take the app down.
    """
    symbol = normalize_symbol(symbol)
    cached = _read_cache(symbol)
    if cached and not refresh and _is_recent(cached):
        return cached
    try:
        market = _fetch(symbol)
    except (UnknownMarketError, YahooUnavailableError):
        if cached is None:
            raise
        return replace(cached, stale=True)
    _write_cache(market)
    return market


def normalize_symbol(symbol: str) -> str:
    """Return the symbol in Yahoo's upper-case form, or raise if malformed."""
    cleaned = symbol.strip().upper()
    if not SYMBOL_PATTERN.fullmatch(cleaned):
        raise UnknownMarketError(
            f'"{symbol.strip()[:20]}" isn\'t a valid Yahoo Finance symbol. '
            "Try one like AAPL or ^GSPC."
        )
    return cleaned


def drop_unfinished_session(
    prices: pd.DataFrame, session: dict | None, now: pd.Timestamp
) -> pd.DataFrame:
    """Drop the last row if its trading session is still running.

    Yahoo includes today's price so far as if it were a full day. The model
    only works with completed days, so that row would skew its call.
    """
    if not session or prices.empty:
        return prices
    start, end = session["start"], session["end"]
    still_open = now < end and prices.index[-1].date() == start.date()
    return prices.iloc[:-1] if still_open else prices


def last_closed_day(market: Market, now: datetime) -> date:
    """Return the last day whose closing price could already be known.

    That is usually the last day in the market's prices, which are all
    completed days. It is a later day if that one has closed since the prices
    were loaded, or if it has closed but Yahoo hasn't published its price. It
    can be a day without trading, such as a Sunday.
    """
    last = market.prices.index[-1].date()
    session = market.session
    if not session:
        # Nothing says when this market closes, so today may be over already.
        return max(last, now.astimezone(timezone.utc).date())
    # Take only the hours from Yahoo, and the day from the market's own clock.
    # When Yahoo lacks a day's price, its latest session may be too old as well.
    start, end = (session[key].tz_localize(None) for key in ("start", "end"))
    closes = end - start.normalize()  # Hours after the day began.
    # Yahoo labels some futures ALTSYMBOL, so look at the symbol too.
    if market.kind == "FUTURE" or market.symbol.endswith("=F"):
        # Yahoo says futures trade until midnight. In fact they stop at 17:00.
        closes = min(closes, pd.Timedelta(hours=17))
    clock = pd.Timestamp(now).tz_convert(session["end"].tz).tz_localize(None)
    return max(last, (clock - closes).date())


def _fetch(symbol: str) -> Market:
    ticker = yf.Ticker(symbol)
    try:
        prices = ticker.history(start=FIRST_DAY, raise_errors=True)
        details = ticker.history_metadata or {}
    except YFTickerMissingError as error:
        raise UnknownMarketError(
            f'Yahoo Finance has no prices for "{symbol}". Check the symbol.'
        ) from error
    except Exception as error:  # yfinance surfaces many network error types.
        raise YahooUnavailableError(
            f"Yahoo Finance didn't return prices for {symbol}. "
            "Try again in a minute."
        ) from error

    session = (details.get("currentTradingPeriod") or {}).get("regular")
    prices = drop_unfinished_session(prices, session, pd.Timestamp.now("UTC"))
    prices = prices[COLUMNS].dropna(subset=["Close"])
    prices = prices[~prices.index.duplicated(keep="last")]
    # Keep the exchange's own calendar date and drop the clock time.
    prices.index = pd.DatetimeIndex(prices.index.date, name="Date")

    return Market(
        symbol=symbol,
        name=MARKETS.get(symbol) or (details.get("shortName") or symbol).strip(),
        kind=details.get("instrumentType") or "",
        currency=details.get("currency") or "",
        prices=prices,
        fetched_at=datetime.now(timezone.utc),
        session=session,
    )


def _is_recent(market: Market) -> bool:
    return datetime.now(timezone.utc) - market.fetched_at < CACHE_LIFETIME


def _read_cache(symbol: str) -> Market | None:
    try:
        details = json.loads((DATA_DIR / f"{symbol}.json").read_text())
        prices = pd.read_csv(
            DATA_DIR / f"{symbol}.csv", index_col="Date", parse_dates=["Date"]
        )
        return Market(
            symbol=symbol,
            name=details["name"],
            kind=details["kind"],
            currency=details["currency"],
            prices=prices,
            fetched_at=datetime.fromisoformat(details["fetched_at"]),
        )
    except (OSError, ValueError, KeyError):
        return None  # Missing or damaged cache: fetch again.


def _write_cache(market: Market) -> None:
    DATA_DIR.mkdir(exist_ok=True)
    details = {
        "name": market.name,
        "kind": market.kind,
        "currency": market.currency,
        "fetched_at": market.fetched_at.isoformat(),
    }
    # Write then rename, so a crash never leaves a half-written file behind.
    # The name is unique, as the paper trading thread may be saving this too.
    writer = f"{os.getpid()}-{threading.get_ident()}"
    for suffix, text in (
        ("csv", market.prices.to_csv()),
        ("json", json.dumps(details, indent=2)),
    ):
        partial = DATA_DIR / f"{market.symbol}.{suffix}.{writer}.partial"
        partial.write_text(text)
        partial.replace(DATA_DIR / f"{market.symbol}.{suffix}")
