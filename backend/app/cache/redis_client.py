"""Async Redis connection pool and health helpers for CloudPulse."""

from __future__ import annotations

import logging
import time
from typing import Optional, Tuple

import redis.asyncio as aioredis
from redis.exceptions import RedisError

from backend.app.core.config import settings

logger = logging.getLogger(__name__)

_redis_client: Optional[aioredis.Redis] = None


def create_redis_pool() -> aioredis.Redis:
    """Create (or return existing) async Redis client backed by a connection pool."""
    global _redis_client
    if _redis_client is None:
        _redis_client = aioredis.from_url(
            settings.REDIS_URL,
            max_connections=settings.REDIS_MAX_CONNECTIONS,
            decode_responses=True,
            socket_connect_timeout=2.0,
            socket_timeout=2.0,
        )
    return _redis_client


async def close_redis_pool() -> None:
    """Close the async Redis connection pool."""
    global _redis_client
    if _redis_client is not None:
        await _redis_client.aclose()
        _redis_client = None


def get_redis() -> Optional[aioredis.Redis]:
    """Return the active Redis client, or None if not initialized."""
    return _redis_client


async def ping_redis() -> Tuple[bool, Optional[float]]:
    """Ping Redis and return (is_connected, latency_ms)."""
    client = get_redis()
    if client is None:
        return False, None
    start = time.perf_counter()
    try:
        ok = await client.ping()
        latency_ms = round((time.perf_counter() - start) * 1000.0, 2)
        return bool(ok), latency_ms
    except (RedisError, OSError) as exc:
        logger.warning("Redis ping failed: %s", exc)
        return False, None
