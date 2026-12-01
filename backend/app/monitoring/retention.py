"""Background PostgreSQL batch writer and retention cleanup (Section 4.6).

Persists sampled workload requests plus ALL failures and slow requests into
`request_logs`. Periodic cleanup is guarded by a Redis lock (`SET cp:lock:cleanup NX EX 300`)
so only one backend instance runs retention at a time.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import List

from redis.exceptions import RedisError
from sqlalchemy import delete, func, select
from sqlalchemy.exc import SQLAlchemyError

from backend.app.cache.redis_client import get_redis
from backend.app.core.config import settings
from backend.app.database.session import async_session_factory
from backend.app.models.request_log import RequestLog
from backend.app.monitoring import middleware

logger = logging.getLogger(__name__)

CLEANUP_LOCK_KEY = "cp:lock:cleanup"
CLEANUP_LOCK_TTL_S = 300


def _drain_retention_queue(max_items: int = 500) -> List[middleware.RequestMetricEvent]:
    items: List[middleware.RequestMetricEvent] = []
    for _ in range(max_items):
        try:
            items.append(middleware.retention_queue.get_nowait())
        except asyncio.QueueEmpty:
            break
    return items


async def flush_retention_once() -> int:
    """Write queued sampled/failed/slow requests to `request_logs`."""
    batch = _drain_retention_queue()
    if not batch:
        return 0

    rows = []
    for ev in batch:
        try:
            req_uuid = uuid.UUID(ev.request_id)
        except ValueError:
            req_uuid = uuid.uuid4()

        run_uuid = None
        if ev.run_id:
            try:
                run_uuid = uuid.UUID(ev.run_id)
            except ValueError:
                run_uuid = None

        rows.append(
            {
                "request_id": req_uuid,
                "ts": datetime.fromtimestamp(ev.ts_epoch, tz=timezone.utc),
                "method": ev.method[:10],
                "path": ev.route[:500],
                "status": ev.status,
                "duration_ms": ev.duration_ms,
                "instance_id": ev.instance_id[:50],
                "cache_status": ev.cache_status[:20] if ev.cache_status else None,
                "db_status": ev.db_status[:20] if ev.db_status else None,
                "run_id": run_uuid,
            }
        )

    try:
        factory = async_session_factory()
        async with factory() as session:
            await session.execute(RequestLog.__table__.insert(), rows)
            await session.commit()
        return len(rows)
    except SQLAlchemyError as exc:
        logger.warning("Failed to flush %d request_logs rows: %s", len(rows), exc)
        return 0


async def run_retention_cleanup_once() -> bool:
    """Acquire Redis distributed lock and enforce age + row-count retention."""
    client = get_redis()
    if client is not None:
        try:
            acquired = await client.set(CLEANUP_LOCK_KEY, settings.INSTANCE_ID, nx=True, ex=CLEANUP_LOCK_TTL_S)
            if not acquired:
                return False
        except (RedisError, OSError) as exc:
            logger.warning("Retention lock check failed, skipping cleanup: %s", exc)
            return False

    cutoff = datetime.now(timezone.utc) - timedelta(hours=settings.METRICS_RETENTION_HOURS)
    try:
        factory = async_session_factory()
        async with factory() as session:
            await session.execute(delete(RequestLog).where(RequestLog.ts < cutoff))

            total = int((await session.execute(select(func.count()).select_from(RequestLog))).scalar_one())
            excess = total - settings.REQUEST_LOGS_MAX_ROWS
            if excess > 0:
                oldest_ids = (
                    await session.execute(
                        select(RequestLog.id).order_by(RequestLog.id.asc()).limit(excess)
                    )
                ).scalars().all()
                if oldest_ids:
                    await session.execute(delete(RequestLog).where(RequestLog.id.in_(oldest_ids)))

            await session.commit()
        return True
    except SQLAlchemyError as exc:
        logger.warning("Retention cleanup failed: %s", exc)
        return False


async def run_retention_loop() -> None:
    """Flush sampled request_logs every 5 s and run retention cleanup every 5 min."""
    ticks = 0
    while True:
        try:
            await asyncio.sleep(5.0)
            await flush_retention_once()
            ticks += 1
            if ticks >= 60:
                ticks = 0
                await run_retention_cleanup_once()
        except asyncio.CancelledError:
            await flush_retention_once()
            raise
        except Exception as exc:
            logger.error("Unexpected retention error: %s", exc)
