"""Tests for /api/data, /api/data/cached, /api/data/uncached and Redis cache behaviour."""

from __future__ import annotations

import pytest

from backend.app.cache import redis_client
from backend.app.models.test_record import TestRecord
from backend.tests.conftest import auth_headers


@pytest.mark.asyncio
async def test_cached_endpoint_miss_then_hit_and_uncached_bypass(client, test_db_session, fake_redis):
    # Seed a few rows in the test DB
    async with test_db_session() as session:
        session.add_all(
            [
                TestRecord(name="r1", description="d1", value=10.0, category="Compute", source="seed"),
                TestRecord(name="r2", description="d2", value=20.0, category="Compute", source="seed"),
                TestRecord(name="r3", description="d3", value=30.0, category="Cache", source="seed"),
            ]
        )
        await session.commit()

    # 1. First cached call -> miss, populates cache:data:v1 with TTL 30s
    r1 = await client.get("/api/data/cached")
    assert r1.status_code == 200
    assert r1.headers.get("X-Cache-Status") == "miss"
    body1 = r1.json()
    assert body1["cache"] == "miss"
    assert body1["count"] == 3
    assert len(body1["categories"]) == 2
    assert "cache:data:v1" in fake_redis.store
    assert fake_redis.ttls["cache:data:v1"] == 30
    assert fake_redis.store.get("cp:cache_misses") == "1"

    # 2. Second cached call -> hit
    r2 = await client.get("/api/data/cached")
    assert r2.status_code == 200
    assert r2.headers.get("X-Cache-Status") == "hit"
    body2 = r2.json()
    assert body2["cache"] == "hit"
    assert body2["count"] == 3
    assert fake_redis.store.get("cp:cache_hits") == "1"

    # 3. Uncached call -> bypass (does not increment hits/misses)
    r3 = await client.get("/api/data/uncached")
    assert r3.status_code == 200
    assert r3.headers.get("X-Cache-Status") == "bypass"
    assert r3.json()["cache"] == "bypass"
    assert fake_redis.store.get("cp:cache_hits") == "1"
    assert fake_redis.store.get("cp:cache_misses") == "1"


@pytest.mark.asyncio
async def test_cached_endpoint_falls_back_to_db_when_redis_down(client, test_db_session):
    async with test_db_session() as session:
        session.add(TestRecord(name="r1", description="d1", value=5.0, category="Network", source="seed"))
        await session.commit()

    # Simulate Redis unavailable
    prev = redis_client._redis_client
    redis_client._redis_client = None
    try:
        resp = await client.get("/api/data/cached")
        assert resp.status_code == 200
        assert resp.headers.get("X-Cache-Status") == "bypass"
        assert resp.json()["cache"] == "bypass"
        assert resp.json()["count"] == 1
    finally:
        redis_client._redis_client = prev
