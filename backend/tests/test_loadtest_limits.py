"""Tests for Phase 3D load-test limits, allowlist, 409 concurrency, stop, and results contract."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

import httpx
import pytest

from backend.app.models.load_test import LoadTestResult, LoadTestRun
from backend.app.services.loadtest import loadtest_service
from backend.tests.conftest import auth_headers


class _MockLocustTransport(httpx.AsyncBaseTransport):
    def __init__(self) -> None:
        self.calls: list[tuple[str, str]] = []
        self.stopped = False

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        self.calls.append((request.method, request.url.path))
        if request.url.path == "/swarm":
            return httpx.Response(200, json={"status": "started"})
        if request.url.path == "/stop":
            self.stopped = True
            return httpx.Response(200, json={"status": "stopped"})
        if request.url.path == "/stats/requests":
            return httpx.Response(
                200,
                json={
                    "state": "stopped" if self.stopped else "running",
                    "user_count": 10,
                    "total_requests": 42,
                    "failed_requests": 0,
                    "current_rps": 21.0,
                    "avg_response_time": 15.2,
                    "min_response_time": 2.1,
                    "max_response_time": 45.0,
                    "p50": 12.0,
                    "p95": 32.0,
                    "p99": 44.0,
                },
            )
        return httpx.Response(404, json={"detail": "Not found"})


@pytest.mark.asyncio
async def test_config_returns_limits_and_allowlist(client):
    resp = await client.get("/api/load-tests/config", headers=auth_headers())
    assert resp.status_code == 200
    body = resp.json()
    assert body["limits"]["max_users"] == 200
    assert body["limits"]["max_spawn_rate"] == 20
    assert body["limits"]["max_duration_s"] == 300
    assert len(body["endpoints"]["items"]) >= 5


@pytest.mark.asyncio
async def test_rejects_over_limit_and_disallowed_endpoint_or_method(client):
    # Over max users (500 > 200)
    r_users = await client.post(
        "/api/load-tests/start",
        headers=auth_headers(),
        json={
            "scenario": "read_heavy",
            "endpoint": "/api/data",
            "method": "GET",
            "users": 500,
            "spawn_rate": 10,
            "duration_s": 30,
        },
    )
    assert r_users.status_code == 422

    # Disallowed endpoint
    r_ep = await client.post(
        "/api/load-tests/start",
        headers=auth_headers(),
        json={
            "scenario": "read_heavy",
            "endpoint": "/api/admin/health-toggle",
            "method": "POST",
            "users": 10,
            "spawn_rate": 5,
            "duration_s": 30,
        },
    )
    assert r_ep.status_code == 422

    # Disallowed method for /api/data
    r_meth = await client.post(
        "/api/load-tests/start",
        headers=auth_headers(),
        json={
            "scenario": "read_heavy",
            "endpoint": "/api/data",
            "method": "DELETE",
            "users": 10,
            "spawn_rate": 5,
            "duration_s": 30,
        },
    )
    assert r_meth.status_code == 422


@pytest.mark.asyncio
async def test_start_conflict_409_and_stop(client, monkeypatch):
    mock_transport = _MockLocustTransport()
    real_async_client = httpx.AsyncClient

    def _patched_client(*args, **kwargs):
        kwargs["transport"] = mock_transport
        return real_async_client(*args, **kwargs)

    monkeypatch.setattr("backend.app.services.loadtest.httpx.AsyncClient", _patched_client)

    try:
        r1 = await client.post(
            "/api/load-tests/start",
            headers=auth_headers(),
            json={
                "scenario": "read_heavy",
                "endpoint": "/api/data",
                "method": "GET",
                "users": 20,
                "spawn_rate": 5,
                "duration_s": 30,
            },
        )
        assert r1.status_code == 200
        run_id = r1.json()["run_id"]

        # Second start while running returns 409
        r2 = await client.post(
            "/api/load-tests/start",
            headers=auth_headers(),
            json={
                "scenario": "read_heavy",
                "endpoint": "/api/data",
                "method": "GET",
                "users": 10,
                "spawn_rate": 5,
                "duration_s": 30,
            },
        )
        assert r2.status_code == 409

        # Status shows running
        st = await client.get("/api/load-tests/status", headers=auth_headers())
        assert st.status_code == 200
        assert st.json()["running"] is True
        assert st.json()["run"]["id"] == run_id

        # Stop transitions cleanly
        stp = await client.post("/api/load-tests/stop", headers=auth_headers())
        assert stp.status_code == 200
        assert stp.json()["status"] == "stopping"
    finally:
        await loadtest_service.shutdown()


@pytest.mark.asyncio
async def test_results_shape_matches_contract(client, test_db_session):
    run_id = uuid.uuid4()
    async with test_db_session() as session:
        session.add(
            LoadTestRun(
                id=run_id,
                scenario="read_heavy",
                endpoint="/api/data/cached",
                method="GET",
                users=20,
                spawn_rate=5,
                duration_s=60,
                cache_enabled=True,
                status="completed",
                stop_reason="duration_completed",
                started_at=datetime.now(timezone.utc),
                ended_at=datetime.now(timezone.utc),
            )
        )
        session.add(
            LoadTestResult(
                id=uuid.uuid4(),
                run_id=run_id,
                totals=500,
                avg_ms=12.4,
                min_ms=1.2,
                max_ms=80.0,
                p50_ms=10.0,
                p95_ms=28.0,
                p99_ms=65.0,
                rps_avg=8.3,
                rps_peak=15.0,
                per_instance={"backend-a": 250, "backend-b": 250},
                cache_hits=490,
                cache_misses=10,
                db_queries=10,
                db_avg_ms=4.5,
                timeseries={"interval_s": 5, "items": [{"t_s": 5, "users": 20, "rps": 10.0}]},
            )
        )
        await session.commit()

    resp = await client.get("/api/load-tests/results?page=1&limit=10", headers=auth_headers())
    assert resp.status_code == 200
    body = resp.json()
    assert body["total"] == 1
    item = body["items"][0]
    assert item["id"] == str(run_id)
    assert item["result"]["total_requests"] == 500
    assert item["result"]["client_avg_ms"] == 12.4
    assert item["result"]["per_instance"] == {"backend-a": 250, "backend-b": 250}
