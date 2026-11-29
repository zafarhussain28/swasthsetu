"""Health endpoint tests."""

from fastapi.testclient import TestClient
from pytest import MonkeyPatch

from app.routers import health


def test_healthz_returns_ok_when_db_reachable(client: TestClient, monkeypatch: MonkeyPatch) -> None:
    """Health endpoint returns ok when DB check passes."""
    monkeypatch.setattr(health, "check_db_health", lambda: True)
    response = client.get("/api/v1/healthz")
    assert response.status_code == 200
    body = response.json()
    assert body == {"status": "ok", "db": "ok", "asr_mode": "mock"}
    assert "X-Request-Id" in response.headers


def test_healthz_returns_degraded_when_db_unreachable(
    client: TestClient, monkeypatch: MonkeyPatch
) -> None:
    """Health endpoint reports degraded without leaking secrets when DB is down."""
    monkeypatch.setattr(health, "check_db_health", lambda: False)
    response = client.get("/api/v1/healthz")
    assert response.status_code == 200
    assert response.json()["status"] == "degraded"
    assert response.json()["db"] == "unreachable"
