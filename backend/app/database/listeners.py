"""SQLAlchemy event listeners for application-level DB metrics & slow-query detection (Section 4.5)."""

from __future__ import annotations

import logging
import time
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncEngine

from backend.app.core.config import settings
from backend.app.monitoring.middleware import (
    DbQueryMetricEvent,
    enqueue_db_metric,
    request_db_dur_ms,
    request_db_queries,
    request_db_status,
)

logger = logging.getLogger(__name__)

# Process-local counters (kept for quick debugging; Redis is the shared source of truth)
query_counts: dict[str, int] = {
    "SELECT": 0,
    "INSERT": 0,
    "UPDATE": 0,
    "DELETE": 0,
    "OTHER": 0,
}
total_query_duration_ms: float = 0.0
slow_query_count: int = 0

_TIMING_KEY = "_cloudpulse_query_start"


def _query_type(statement: str) -> str:
    token = statement.strip().split(None, 1)[0].upper() if statement else "OTHER"
    return token if token in ("SELECT", "INSERT", "UPDATE", "DELETE") else "OTHER"


def register_listeners(engine: AsyncEngine) -> None:
    """Attach before/after/error cursor-execute listeners to the sync engine once."""
    sync_engine = engine.sync_engine
    if getattr(sync_engine, "_cp_listeners_attached", False):
        return
    setattr(sync_engine, "_cp_listeners_attached", True)

    @event.listens_for(sync_engine, "before_cursor_execute")
    def _before(
        conn: Any,
        cursor: Any,
        statement: str,
        parameters: Any,
        context: Any,
        executemany: bool,
    ) -> None:
        conn.info[_TIMING_KEY] = time.perf_counter()

    @event.listens_for(sync_engine, "after_cursor_execute")
    def _after(
        conn: Any,
        cursor: Any,
        statement: str,
        parameters: Any,
        context: Any,
        executemany: bool,
    ) -> None:
        global total_query_duration_ms, slow_query_count

        start = conn.info.pop(_TIMING_KEY, None)
        if start is None:
            return

        duration_ms = round((time.perf_counter() - start) * 1000.0, 2)
        qtype = _query_type(statement)
        query_counts[qtype] += 1
        total_query_duration_ms += duration_ms

        is_slow = duration_ms > settings.SLOW_QUERY_THRESHOLD_MS
        if is_slow:
            slow_query_count += 1
            logger.warning(
                "Slow query (%.1f ms, threshold %.1f ms): %s",
                duration_ms,
                settings.SLOW_QUERY_THRESHOLD_MS,
                statement[:200],
            )
            request_db_status.set("slow")
        elif request_db_status.get() == "none":
            request_db_status.set("ok")

        request_db_queries.set(request_db_queries.get() + 1)
        request_db_dur_ms.set(request_db_dur_ms.get() + duration_ms)

        now = datetime.now(timezone.utc)
        enqueue_db_metric(
            DbQueryMetricEvent(
                ts_epoch=int(now.timestamp()),
                ts_iso=now.strftime("%Y-%m-%dT%H:%M:%SZ"),
                operation=qtype,
                duration_ms=duration_ms,
                success=True,
                is_slow=is_slow,
                # Never include parameter values in stored slow SQL
                sql_truncated=statement[:200] if is_slow else None,
            )
        )

    @event.listens_for(sync_engine, "handle_error")
    def _on_error(exception_context: Any) -> None:
        conn = getattr(exception_context, "connection", None)
        start = conn.info.pop(_TIMING_KEY, None) if conn is not None else None
        duration_ms = round((time.perf_counter() - start) * 1000.0, 2) if start else 0.0
        statement = getattr(exception_context, "statement", "") or ""
        qtype = _query_type(statement)

        request_db_status.set("error")
        now = datetime.now(timezone.utc)
        enqueue_db_metric(
            DbQueryMetricEvent(
                ts_epoch=int(now.timestamp()),
                ts_iso=now.strftime("%Y-%m-%dT%H:%M:%SZ"),
                operation=qtype,
                duration_ms=duration_ms,
                success=False,
                is_slow=False,
                sql_truncated=None,
            )
        )
