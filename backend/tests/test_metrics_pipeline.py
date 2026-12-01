"""Tests for Phase 3B metrics pipeline: buckets, percentiles, infra exclusion, queue overflow, fail-open."""

from __future__ import annotations

import asyncio

import pytest

from backend.app.cache import redis_client
from backend.app.monitoring import middleware
from backend.app.monitoring.buckets import bucket_field_for_ms, estimate_percentile
from backend.app.monitoring.collector import flush_metrics_once
from backend.app.monitoring.heartbeat import write_heartbeat_once
from backend.tests.conftest import auth_headers


def test_bucket_mapping_and_percentile_estimate():
    assert bucket_field_for_ms(3.2) == "b_5"
    assert bucket_field_for_ms(10.0) == "b_10"
    assert bucket_field_for_ms(249.9) == "b_250"
    assert bucket_field_for_ms(5000.0) == "b_inf"

    assert estimate_percentile({}, 0.95) is None

    # 90 requests in b_10 (0-10ms), 10 requests in b_100 (50-100ms) -> p95 falls in b_100
    buckets = {"b_10": 90, "b_100": 10}
    p50 = estimate_percentile(buckets, 0.50)
    p95 = estimate_percentile(buckets, 0.95)
    assert p50 is not None and 5.0 <= p50 <= 10.0
    assert p95 is not None and 50.0 <= p95 <= 100.0


@pytest.mark.asyncio
async def test_infra_traffic_excluded_and_workload_counted(client, fake_redis):
    # Hit infra endpoints (should NOT count toward workload totals)
    for _ in range(5):
        assert (await client.get("/api/health")).status_code == 200
        assert (await client.get("/api/instances", headers=auth_headers())).status_code == 200

    # Hit workload endpoint 10 times
    for _ in range(10):
        assert (await client.get("/api/data/uncached")).status_code == 200

    flushed = await flush_metrics_once()
    assert flushed == 10

    resp = await client.get("/api/metrics?range=5m", headers=auth_headers())
    assert resp.status_code == 200
    body = resp.json()
    assert body["percentiles_are_approximate"] is True
    assert body["cluster"]["total_requests"] == 10
    assert body["cluster"]["success_requests"] == 10
    assert body["cluster"]["failed_requests"] == 0


@pytest.mark.asyncio
async def test_queue_overflow_increments_dropped_without_failing_requests(client, fake_redis, monkeypatch):
    # Replace metrics_queue with a tiny queue of size 2
    tiny_q = asyncio.Queue(maxsize=2)
    monkeypatch.setattr(middleware, "metrics_queue", tiny_q)
    middleware.metrics_dropped = 0

    for _ in range(5):
        resp = await client.get("/api/data/uncached")
        assert resp.status_code == 200

    assert tiny_q.qsize() == 2
    assert middleware.metrics_dropped == 3


@pytest.mark.asyncio
async def test_redis_down_fails_open_for_requests_and_collector(client, fake_redis):
    # Send a request while Redis is up so something is queued, then drop Redis
    assert (await client.get("/api/data/uncached")).status_code == 200

    prev = redis_client._redis_client
    redis_client._redis_client = None
    try:
        # Requests still succeed
        r = await client.get("/api/data/uncached")
        assert r.status_code == 200

        # Flushing fails open and counts dropped metrics
        flushed = await flush_metrics_once()
        assert flushed == 0
        assert middleware.metrics_dropped >= 2
    finally:
        redis_client._redis_client = prev


@pytest.mark.asyncio
async def test_heartbeat_and_reset_vs_clear_cache_isolation(client, fake_redis):
    await write_heartbeat_once()
    inst_resp = await client.get("/api/instances", headers=auth_headers())
    assert inst_resp.status_code == 200
    items = inst_resp.json()["items"]
    assert len(items) == 1
    assert items[0]["id"] == "backend-test"
    assert items[0]["status"] == "healthy"

    # Populate both cache:* and cp:* keys
    await client.get("/api/data/cached")
    await flush_metrics_once()
    assert "cache:data:v1" in fake_redis.store

    # POST /api/cache/clear removes cache:* only, keeping cp:*
    clr = await client.post("/api/cache/clear", headers=auth_headers())
    assert clr.status_code == 200
    assert "cache:data:v1" not in fake_redis.store
    assert "cp:instance:backend-test" in fake_redis.store

    # Re-populate cache, then POST /api/metrics/reset removes cp:* only, keeping cache:*
    await client.get("/api/data/cached")
    assert "cache:data:v1" in fake_redis.store
    rst = await client.post("/api/metrics/reset", headers=auth_headers())
    assert rst.status_code == 200
    assert "cache:data:v1" in fake_redis.store
    assert "cp:instance:backend-test" not in fake_redis.store
