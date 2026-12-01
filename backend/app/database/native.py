"""Native PostgreSQL statistics via pg_stat_database / pg_stat_activity (Section 4.5)."""

from __future__ import annotations

import json
import logging
from typing import Any, Dict, Optional

from redis.exceptions import RedisError
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.cache.redis_client import get_redis

logger = logging.getLogger(__name__)

PG_NATIVE_CACHE_KEY = "cp:pg_native_stats"
PG_NATIVE_CACHE_TTL_S = 5


async def get_pg_native_stats(session: AsyncSession) -> Dict[str, Optional[Any]]:
    """Query pg_stat_database and pg_stat_activity, cached for 5s in Redis.

    Returns contract-aligned `PgNativeMetrics` fields (all None if unavailable, e.g. on SQLite).
    """
    client = get_redis()
    if client is not None:
        try:
            cached = await client.get(PG_NATIVE_CACHE_KEY)
            if cached is not None:
                return json.loads(cached)
        except (RedisError, OSError, json.JSONDecodeError):
            pass

    empty: Dict[str, Optional[Any]] = {
        "active_connections": None,
        "transactions_committed": None,
        "transactions_rolled_back": None,
        "blocks_hit": None,
        "blocks_read": None,
        "cache_hit_ratio_pct": None,
        "tuples_returned": None,
    }

    try:
        db_stats_row = await session.execute(
            text(
                "SELECT numbackends, xact_commit, xact_rollback, "
                "       blks_hit, blks_read, tup_returned "
                "FROM pg_stat_database "
                "WHERE datname = current_database()"
            )
        )
        row = db_stats_row.mappings().first()

        activity_row = await session.execute(
            text(
                "SELECT count(*) AS connection_count "
                "FROM pg_stat_activity "
                "WHERE datname = current_database()"
            )
        )
        conn_count = int(activity_row.scalar_one())
    except SQLAlchemyError:
        # Non-PostgreSQL engine (e.g., SQLite in unit tests) or transient DB error
        return empty

    if row is None:
        empty["active_connections"] = conn_count
        return empty

    blks_hit = int(row["blks_hit"] or 0)
    blks_read = int(row["blks_read"] or 0)
    total_blks = blks_hit + blks_read
    hit_ratio = round((blks_hit / total_blks) * 100.0, 2) if total_blks > 0 else None

    stats: Dict[str, Optional[Any]] = {
        "active_connections": conn_count,
        "transactions_committed": int(row["xact_commit"] or 0),
        "transactions_rolled_back": int(row["xact_rollback"] or 0),
        "blocks_hit": blks_hit,
        "blocks_read": blks_read,
        "cache_hit_ratio_pct": hit_ratio,
        "tuples_returned": int(row["tup_returned"] or 0),
    }

    if client is not None:
        try:
            await client.set(PG_NATIVE_CACHE_KEY, json.dumps(stats), ex=PG_NATIVE_CACHE_TTL_S)
        except (RedisError, OSError):
            pass

    return stats
