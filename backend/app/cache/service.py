"""Redis cache service for CloudPulse (Section 4.4).

Rules:
- Cache keys strictly use the `cache:` prefix (never `cp:`).
- Cache hits/misses are counted at the exact moment of the real GET result.
- If Redis is unavailable, operations fail open (cache miss / bypass) so requests still succeed.
"""

from __future__ import annotations

import json
import logging
from typing import Any, Optional, Tuple

from redis.exceptions import RedisError

from backend.app.cache.redis_client import get_redis

logger = logging.getLogger(__name__)

CACHE_PREFIX = "cache:"
CACHE_HITS_KEY = "cp:cache_hits"
CACHE_MISSES_KEY = "cp:cache_misses"


class CacheService:
    """Async Redis cache helper using the `cache:` namespace."""

    @staticmethod
    def _full_key(key: str) -> str:
        return key if key.startswith(CACHE_PREFIX) else f"{CACHE_PREFIX}{key}"

    @classmethod
    async def get_json(cls, key: str, count_stat: bool = True) -> Tuple[Optional[Any], bool]:
        """Fetch and deserialize JSON from Redis.

        Returns (data_or_none, redis_available).
        Counts hit/miss at the exact moment of the real GET result when `count_stat=True`.
        """
        client = get_redis()
        if client is None:
            return None, False

        full_key = cls._full_key(key)
        try:
            raw = await client.get(full_key)
            if raw is not None:
                if count_stat:
                    await client.incr(CACHE_HITS_KEY)
                return json.loads(raw), True
            if count_stat:
                await client.incr(CACHE_MISSES_KEY)
            return None, True
        except (RedisError, OSError, json.JSONDecodeError) as exc:
            logger.warning("Redis cache GET failed for %s: %s", full_key, exc)
            return None, False

    @classmethod
    async def set_json(cls, key: str, value: Any, ttl_seconds: int = 30) -> bool:
        """Serialize value as JSON and store under `cache:{key}` with TTL."""
        client = get_redis()
        if client is None:
            return False

        full_key = cls._full_key(key)
        try:
            payload = json.dumps(value, default=str)
            await client.set(full_key, payload, ex=ttl_seconds)
            return True
        except (RedisError, OSError, TypeError) as exc:
            logger.warning("Redis cache SET failed for %s: %s", full_key, exc)
            return False

    @classmethod
    async def clear_all_cache(cls) -> int:
        """Delete all `cache:*` keys via SCAN + UNLINK (never FLUSHALL)."""
        client = get_redis()
        if client is None:
            return 0

        deleted = 0
        try:
            cursor = 0
            while True:
                cursor, keys = await client.scan(cursor=cursor, match=f"{CACHE_PREFIX}*", count=200)
                if keys:
                    deleted += await client.unlink(*keys)
                if cursor == 0:
                    break
            return deleted
        except (RedisError, OSError) as exc:
            logger.warning("Redis cache clear failed: %s", exc)
            return deleted
