"""SQLAlchemy event listeners for query metrics and slow-query detection."""

from __future__ import annotations

import logging
import time
from typing import Any

from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncEngine

from backend.app.core.config import settings

logger = logging.getLogger(__name__)

# Module-level counters (read by the monitoring layer)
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
    """Attach before/after cursor-execute listeners to the sync engine."""
    sync_engine = engine.sync_engine

    @event.listens_for(sync_engine, "before_cursor_execute")
    def _before(conn: Any, cursor: Any, statement: str, parameters: Any,
                context: Any, executemany: bool) -> None:
        conn.info[_TIMING_KEY] = time.perf_counter()

    @event.listens_for(sync_engine, "after_cursor_execute")
    def _after(conn: Any, cursor: Any, statement: str, parameters: Any,
               context: Any, executemany: bool) -> None:
        global total_query_duration_ms, slow_query_count

        start = conn.info.pop(_TIMING_KEY, None)
        if start is None:
            return

        duration_ms = (time.perf_counter() - start) * 1000.0
        qtype = _query_type(statement)
        query_counts[qtype] += 1
        total_query_duration_ms += duration_ms

        if duration_ms > settings.SLOW_QUERY_THRESHOLD_MS:
            slow_query_count += 1
            logger.warning(
                "Slow query (%.1f ms, threshold %.1f ms): %s",
                duration_ms,
                settings.SLOW_QUERY_THRESHOLD_MS,
                statement[:200],
            )
