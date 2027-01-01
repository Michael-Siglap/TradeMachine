from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

from src import api, paper
from src.backtest import DEFAULT_LIMIT, run_backtest
from src.data import COLUMNS, Market, UnknownMarketError, YahooUnavailableError
from src.model import walk_forward
from tests.conftest import session_on


@pytest.fixture
def client(close, monkeypatch):
    def load(symbol):
        if symbol == "NOPE":
            raise UnknownMarketError("No such market.")
        if symbol == "DOWN":
            raise YahooUnavailableError("Yahoo is down.")
        prices = close.to_frame().reindex(columns=COLUMNS)
        if symbol == "NEW":
            prices = prices.iloc[:300]
        return Market(symbol, "Test", "INDEX", "USD", prices, datetime.now(timezone.utc))

    monkeypatch.setattr(api, "load_market", load)
    monkeypatch.setattr(api, "_loaded", {})
    return TestClient(api.app)


def test_forecast_lines_up_by_day(client, close):
    body = client.get("/api/markets/test/forecast").json()
    days = len(body["dates"])
    assert body["dates"][-1] == str(close.index[-1].date())
    for key in ("close", "risk", "starting", "worst"):
        assert len(body[key]) == days
    assert body["worst"][-1] is None
    for day in (0, days // 2, -1):
        pushes = sum(signal["pushes"][day] for signal in body["signals"])
        assert body["starting"][day] + pushes == pytest.approx(body["risk"][day], abs=1e-3)


def test_backtest_matches_the_python_result(client, close):
    body = client.get("/api/markets/TEST/backtest").json()
    expected = run_backtest(walk_forward(close))
    assert body["model"][-1] == pytest.approx(expected.model.iloc[-1], abs=0.01)
    assert len(body["trades"]) == len(expected.trades)
    never = client.get("/api/markets/TEST/backtest?limit=0").json()
    assert never["trades"] == [] and never["model"][-1] == 10_000


def test_the_model_is_trained_once_per_market(client, monkeypatch):
    runs = []
    monkeypatch.setattr(
        api, "walk_forward", lambda close: runs.append(1) or walk_forward(close)
    )
    for path in ("forecast", "backtest", "backtest?limit=0.2", "glance"):
        assert client.get(f"/api/markets/TEST/{path}").status_code == 200
    assert len(runs) == 1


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


def test_paper_trading_lists_the_saved_calls(client, close):
    empty = client.get("/api/markets/TEST/paper").json()
    assert empty["calls"] == [] and empty["model"] == [] and not empty["followed"]

    earlier = close.iloc[:-30]
    prices = earlier.to_frame().reindex(columns=COLUMNS)
    now, day = datetime.now(timezone.utc), earlier.index[-1]
    session = session_on(day)
    market = Market("TEST", "Test", "INDEX", "USD", prices, now, False, session)
    paper.save_call(market, walk_forward(earlier))

    body = client.get("/api/markets/test/paper").json()
    assert body["followed"] and len(body["calls"]) == 1
    call = body["calls"][0]
    assert call["day"] == body["dates"][0] == str(day.date())
    month = close.iloc[-30:-9]  # The 21 days after the call.
    assert call["worst"] == pytest.approx(month.min() / earlier.iloc[-1] - 1, abs=1e-3)
    assert len(body["dates"]) == len(body["model"]) == len(body["holding"]) == 31
    assert body["missed"] == 29
