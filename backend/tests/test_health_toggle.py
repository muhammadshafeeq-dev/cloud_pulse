"""Tests for Phase 3E Redis-backed targeted health toggle."""

from __future__ import annotations

import pytest

from backend.app.api.health import health_toggle_state
from backend.app.monitoring.heartbeat import sync_health_toggle_once, write_heartbeat_once
from backend.tests.conftest import auth_headers


@pytest.mark.asyncio
async def test_health_toggle_requires_auth_and_rejects_unknown_target(client, fake_redis):
    # Requires auth
    r_unauth = await client.post("/api/admin/health-toggle", json={"target": "backend-test", "duration_s": 60})
    assert r_unauth.status_code == 401

    # Unknown target returns 404
    await write_heartbeat_once()
    r_unknown = await client.post(
        "/api/admin/health-toggle",
        headers=auth_headers(),
        json={"target": "backend-nonexistent", "duration_s": 60},
    )
    assert r_unknown.status_code == 404


@pytest.mark.asyncio
async def test_health_toggle_ttl_503_and_duration_zero_clears(client, fake_redis):
    try:
        await write_heartbeat_once()

        # Enable 503 on backend-test
        r_on = await client.post(
            "/api/admin/health-toggle",
            headers=auth_headers(),
            json={"target": "backend-test", "duration_s": 120, "reason": "demo test"},
        )
        assert r_on.status_code == 200
        body = r_on.json()
        assert body["status"] == "failing_simulated"
        assert body["target"] == "backend-test"
        assert body["acted_by"] == "backend-test"
        assert "cp:health_toggle:backend-test" in fake_redis.store
        assert fake_redis.ttls["cp:health_toggle:backend-test"] == 120

        # Sync and verify /api/health returns 503
        assert await sync_health_toggle_once() is True
        h_fail = await client.get("/api/health")
        assert h_fail.status_code == 503
        assert h_fail.json()["status"] == "unhealthy"

        # Heartbeat reports unhealthy_forced with remaining_s
        await write_heartbeat_once()
        inst = await client.get("/api/instances", headers=auth_headers())
        assert inst.status_code == 200
        item = inst.json()["items"][0]
        assert item["status"] == "unhealthy_forced"
        assert item["health_override"] is True
        assert item["remaining_s"] is not None and item["remaining_s"] > 0

        # duration_s=0 clears the key and restores 200
        r_off = await client.post(
            "/api/admin/health-toggle",
            headers=auth_headers(),
            json={"target": "backend-test", "duration_s": 0},
        )
        assert r_off.status_code == 200
        assert r_off.json()["status"] == "healthy"
        assert "cp:health_toggle:backend-test" not in fake_redis.store

        assert await sync_health_toggle_once() is False
        h_ok = await client.get("/api/health")
        assert h_ok.status_code == 200
        assert h_ok.json()["status"] == "healthy"
    finally:
        health_toggle_state["is_failing"] = False
        health_toggle_state["fail_until"] = 0.0
