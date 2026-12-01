"""Tests for authentication, constant-time token check, rate limiting, and config validation."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from backend.app.core.config import Settings
from backend.tests.conftest import auth_headers


@pytest.mark.asyncio
async def test_public_endpoints_do_not_require_token(client):
    r_health = await client.get("/api/health")
    assert r_health.status_code == 200
    assert r_health.headers.get("X-Instance-ID") == "backend-test"

    r_info = await client.get("/api/instance-info")
    assert r_info.status_code == 200

    r_data = await client.get("/api/data")
    assert r_data.status_code == 200


@pytest.mark.asyncio
async def test_protected_endpoints_reject_missing_and_invalid_token(client):
    r_missing = await client.get("/api/test-records")
    assert r_missing.status_code == 401

    r_bad = await client.get("/api/test-records", headers=auth_headers("wrong-token"))
    assert r_bad.status_code == 401

    r_ready = await client.get("/api/health/ready")
    assert r_ready.status_code == 401


@pytest.mark.asyncio
async def test_auth_rate_limit_returns_429_after_10_failures(client):
    headers = {"X-Forwarded-For": "203.0.113.55", **auth_headers("bad-token")}
    for _ in range(10):
        resp = await client.get("/api/test-records", headers=headers)
        assert resp.status_code == 401

    blocked = await client.get("/api/test-records", headers=headers)
    assert blocked.status_code == 429


def test_config_refuses_empty_or_placeholder_token_when_not_debug():
    with pytest.raises(ValidationError):
        Settings(DEBUG=False, CLOUDPULSE_ACCESS_TOKEN="")

    with pytest.raises(ValidationError):
        Settings(DEBUG=False, CLOUDPULSE_ACCESS_TOKEN="cloudpulse-super-secret-token-change-in-prod")

    ok = Settings(DEBUG=False, CLOUDPULSE_ACCESS_TOKEN="real-random-token-value-98765")
    assert ok.CLOUDPULSE_ACCESS_TOKEN == "real-random-token-value-98765"
