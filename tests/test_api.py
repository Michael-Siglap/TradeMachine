import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import datetime, timezone

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from src import api, paper
from src.backtest import DEFAULT_LIMIT, check_warnings, run_backtest
from src.cash import BILLS, daily_interest
from src.data import COLUMNS, Market, UnknownMarketError, YahooUnavailableError
from src.model import walk_forward
from tests.conftest import session_on


@pytest.fixture
def bills(close) -> pd.Series:
    return pd.Series(4.0, close.index, name="Close")


@pytest.fixture
def client(close, bills, monkeypatch):
    def load(symbol):
        if symbol == "NOPE":
            raise UnknownMarketError("No such market.")
        if symbol == "DOWN":
            raise YahooUnavailableError("Yahoo is down.")
        values = bills if symbol == BILLS else close
        prices = values.to_frame().reindex(columns=COLUMNS)
        if symbol == "NEW":
            prices = prices.iloc[:300]
        currency = "JPY" if symbol == "YEN" else "USD"
        now = datetime.now(timezone.utc)
        return Market(symbol, "Test", "INDEX", currency, prices, now)

    monkeypatch.setattr(api, "load_market", load)
    monkeypatch.setattr(api, "_loaded", {})
    monkeypatch.setattr(api, "_markets", {})
    return TestClient(api.app)


def test_forecast_lines_up_by_day(client, close):
    body = client.get("/api/markets/test/forecast").json()
    days = len(body["dates"])
    assert body["dates"][-1] == str(close.index[-1].date())
    for key in ("close", "risk", "usual", "starting", "worst"):
        assert len(body[key]) == days
    assert body["worst"][-1] is None
    for day in (0, days // 2, -1):
        pushes = sum(signal["pushes"][day] for signal in body["signals"])
        assert body["starting"][day] + pushes == pytest.approx(body["risk"][day], abs=1e-3)


@pytest.mark.parametrize(("symbol", "earns"), [("TEST", True), ("YEN", False)])
def test_backtest_matches_the_python_result(client, close, bills, symbol, earns):
    body = client.get(f"/api/markets/{symbol}/backtest").json()
    forecast = walk_forward(close)
    interest = daily_interest(bills, close.index) if earns else None
    expected = run_backtest(forecast, interest=interest)
    for name in ("model", "same_share", "holding"):
        value = getattr(expected, name).iloc[-1]
        assert body[name][-1] == pytest.approx(value, abs=0.01)
        assert body["summary"][name]["final"] == pytest.approx(value)
    assert len(body["trades"]) == len(expected.trades)
    assert body["share"] == pytest.approx(expected.share)
    assert body["interest"] is earns
    found = check_warnings(forecast)
    assert body["warnings"] == pytest.approx({"limit": DEFAULT_LIMIT, **found})


def test_a_limit_of_zero_always_warns_and_never_buys(client):
    body = client.get("/api/markets/YEN/backtest?limit=0").json()
    assert body["trades"] == [] and body["model"][-1] == 10_000
    found = body["warnings"]
    assert found["limit"] == 0 and found["warned"] == 1 and found["otherwise"] is None


def test_the_model_is_trained_once_per_market(client, monkeypatch):
    runs = []
    monkeypatch.setattr(
        api, "walk_forward", lambda close: runs.append(1) or walk_forward(close)
    )
    paths = ("forecast", "backtest", "backtest?limit=0.2", "glance", "paper")
    for path in paths:
        assert client.get(f"/api/markets/TEST/{path}").status_code == 200
    assert len(runs) == 1

    # An hour later the prices are fetched again, but they haven't changed.
    for symbol, (market, _) in api._markets.items():
        api._markets[symbol] = market, market.fetched_at
    fetched = api._markets["TEST"][0]
    for path in paths:
        assert client.get(f"/api/markets/TEST/{path}").status_code == 200
    assert api._markets["TEST"][0].fetched_at > fetched.fetched_at
    assert len(runs) == 1


def test_new_prices_train_the_model_again(client, close, monkeypatch):
    before = client.get("/api/markets/TEST/forecast").json()["dates"]
    market, _ = api._markets["TEST"]
    api._markets["TEST"] = market, market.fetched_at
    shorter = replace(market, prices=market.prices.iloc[:-1])
    monkeypatch.setattr(api, "load_market", lambda symbol: shorter)
    after = client.get("/api/markets/TEST/forecast").json()["dates"]
    assert after == before[:-1]


def test_a_missing_interest_rate_is_explained(client, monkeypatch):
    load = api.load_market

    def fail(symbol):
        if symbol == BILLS:
            raise YahooUnavailableError("No rates.")
        return load(symbol)

    monkeypatch.setattr(api, "load_market", fail)
    assert client.get("/api/markets/TEST/forecast").status_code == 200
    answer = client.get("/api/markets/TEST/backtest")
    assert answer.status_code == 503
    assert "Treasury bill rate" in answer.json()["message"]


@pytest.fixture
def clashes(monkeypatch):
    """Notes when a second thread starts calculating before the first is done."""
    found, busy = [], threading.Lock()

    def watch(name):
        work = getattr(api, name)

        def watched(*args, **kwargs):
            if not busy.acquire(blocking=False):
                found.append(name)
                return work(*args, **kwargs)
            try:
                time.sleep(0.05)
                return work(*args, **kwargs)
            finally:
                busy.release()

        monkeypatch.setattr(api, name, watched)

    return found, watch


def ask_at_once(client, *paths):
    with ThreadPoolExecutor(len(paths)) as pool:
        answers = list(pool.map(lambda path: client.get(f"/api/markets/{path}"), paths))
    assert [answer.status_code for answer in answers] == [200] * len(paths)


def test_results_for_one_market_are_worked_out_in_turn(client, clashes):
    # Two threads searching the same new pandas index can get an error.
    found, watch = clashes
    for name in ("interest_for", "run_backtest", "check_warnings", "follow_calls"):
        watch(name)
    ask_at_once(client, "TEST/backtest", "test/paper", "TEST/backtest?limit=0.2")
    assert found == []


def test_only_what_needs_the_interest_rate_waits_for_it(client, monkeypatch):
    for symbol in ("TEST", "YEN"):
        client.get(f"/api/markets/{symbol}/forecast")
    load, asked, answer = api.load_market, threading.Event(), threading.Event()

    def slow(symbol):
        if symbol == BILLS:
            asked.set()
            assert answer.wait(20)
        return load(symbol)

    monkeypatch.setattr(api, "load_market", slow)
    with ThreadPoolExecutor(5) as pool:

        def ask(path):
            return pool.submit(client.get, f"/api/markets/{path}")

        waiting = ask("TEST/backtest")
        try:
            assert asked.wait(10)
            others = ("TEST/forecast", "TEST/glance", "YEN/backtest", "YEN/paper")
            for other in [ask(path) for path in others]:
                assert other.result(timeout=10).status_code == 200
            assert not waiting.done()
        finally:
            answer.set()
        assert waiting.result(timeout=10).status_code == 200


def test_markets_take_turns_with_the_interest_rate(client, clashes):
    found, watch = clashes
    for symbol in ("ONE", "TWO", "THREE"):
        client.get(f"/api/markets/{symbol}/forecast")
    watch("interest_for")
    ask_at_once(client, "ONE/backtest", "TWO/paper", "THREE/backtest")
    assert found == []


@pytest.mark.parametrize(
    ("symbol", "status"), [("NOPE", 404), ("DOWN", 503), ("NEW", 422), ("A B", 404), ("A%2FB", 404)]
)
def test_problems_come_back_with_a_message(client, symbol, status):
    response = client.get(f"/api/markets/{symbol}/forecast")
    assert response.status_code == status
    assert response.json()["message"]


def test_defaults_are_shared_with_the_front_end(client):
    body = client.get("/api/markets/TEST/forecast").json()
    assert body["defaults"]["limit"] == DEFAULT_LIMIT


def test_the_short_verdict_agrees_with_the_backtest(client):
    query = {"limit": 0.25, "cost": 0.002}
    full = client.get("/api/markets/TEST/backtest", params=query).json()
    short = client.get("/api/markets/TEST/verdict", params=query).json()
    assert short["symbol"] == "TEST" and short["warnings"] == full["warnings"]
    assert short["share"] == full["share"]
    for name in ("model", "same_share"):
        assert short[name] == full["summary"][name]
    dates = client.get("/api/markets/TEST/forecast").json()["dates"]
    assert short["since"] == dates[0]


def test_paper_trading_lists_the_saved_calls(client, close):
    empty = client.get("/api/markets/TEST/paper").json()
    assert empty["calls"] == [] and empty["model"] == [] and not empty["followed"]

    earlier = close.iloc[:-30]
    prices = earlier.to_frame().reindex(columns=COLUMNS)
    day = earlier.index[-1]
    session = session_on(day)
    now = session["end"]
    market = Market("TEST", "Test", "INDEX", "USD", prices, now, False, session)
    paper.save_call(market, walk_forward(earlier), now)

    body = client.get("/api/markets/test/paper").json()
    assert body["followed"] and len(body["calls"]) == 1
    call = body["calls"][0]
    assert call["day"] == body["dates"][0] == str(day.date())
    month = close.iloc[-30:-9]  # The 21 days after the call.
    assert call["worst"] == pytest.approx(month.min() / earlier.iloc[-1] - 1, abs=1e-3)
    assert call["fell"] is bool(month.min() / earlier.iloc[-1] - 1 <= -call["fall_size"])
    # It was saved in time and its month is over, so it counts.
    assert not call["late"] and body["falls"]["late"] == 0
    assert body["falls"]["warnings"] + body["falls"]["others"] == 1
    assert len(body["dates"]) == len(body["model"]) == len(body["holding"]) == 31
    assert body["missed"] == 29


def test_a_paper_call_saved_a_month_late_shows_nothing(client, close):
    earlier = close.iloc[:-30]
    prices = earlier.to_frame().reindex(columns=COLUMNS)
    now, session = datetime.now(timezone.utc), session_on(earlier.index[-1])
    market = Market("TEST", "Test", "INDEX", "USD", prices, now, False, session)
    paper.save_call(market, walk_forward(earlier))

    body = client.get("/api/markets/TEST/paper").json()
    assert body["calls"][0]["late"] and body["falls"]["late"] == 1
    assert body["falls"]["warnings"] == body["falls"]["others"] == 0
    # Every close was known by then, so the account opens on the last one.
    assert body["dates"] == [str(close.index[-1].date())]
    assert body["model"] == [10_000]


def test_a_paper_account_in_cash_earns_interest(client, close, bills, monkeypatch):
    earlier = close.iloc[:-30]
    prices = earlier.to_frame().reindex(columns=COLUMNS)
    session = session_on(earlier.index[-1])
    now = session["end"]
    market = Market("TEST", "Test", "INDEX", "USD", prices, now, False, session)
    monkeypatch.setattr(paper, "DEFAULT_LIMIT", 0.0)  # So that it stays in cash.
    paper.save_call(market, walk_forward(earlier), now)

    body = client.get("/api/markets/TEST/paper").json()
    earned = (1 + daily_interest(bills, close.index).iloc[-30:]).prod()
    assert body["model"][-1] == pytest.approx(10_000 * earned, abs=0.01)
