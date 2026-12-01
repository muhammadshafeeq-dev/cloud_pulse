"""FastAPI request-metrics middleware and bounded queues (Section 4.2 & 4.3).

Measures every request on the hot path and places a lightweight dataclass onto
bounded asyncio queues so request latency is never blocked by Redis or Postgres.
"""

from __future__ import annotations

import asyncio
import random
import time
import uuid
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Optional

from fastapi import Request, Response
from starlette.middleware.base import BaseHTTPMiddleware

from backend.app.core.config import settings

# Per-request DB status & counters updated by SQLAlchemy listeners
request_db_status: ContextVar[str] = ContextVar("request_db_status", default="none")
request_db_queries: ContextVar[int] = ContextVar("request_db_queries", default=0)
request_db_dur_ms: ContextVar[float] = ContextVar("request_db_dur_ms", default=0.0)

INFRA_PREFIXES = (
    "/api/health",
    "/api/metrics",
    "/api/instances",
    "/ws",
)


@dataclass(slots=True)
class RequestMetricEvent:
    request_id: str
    ts_epoch: int
    ts_iso: str
    method: str
    route: str
    status: int
    duration_ms: float
    instance_id: str
    cache_status: str
    db_status: str
    run_id: Optional[str]
    is_infra: bool
    db_queries: int = 0
    db_dur_ms: float = 0.0


@dataclass(slots=True)
class DbQueryMetricEvent:
    ts_epoch: int
    ts_iso: str
    operation: str
    duration_ms: float
    success: bool
    is_slow: bool
    sql_truncated: Optional[str]


# Bounded queues (never block the request path)
metrics_queue: asyncio.Queue[RequestMetricEvent] = asyncio.Queue(maxsize=10_000)
db_metrics_queue: asyncio.Queue[DbQueryMetricEvent] = asyncio.Queue(maxsize=10_000)
retention_queue: asyncio.Queue[RequestMetricEvent] = asyncio.Queue(maxsize=5_000)

# Process-local counters (for fail-open observability and heartbeat)
metrics_dropped: int = 0
db_metrics_dropped: int = 0
retention_dropped: int = 0
requests_processed: int = 0


def is_infra_path(path: str) -> bool:
    """Tag monitoring/health/WebSocket routes as `infra` so they do not inflate workload totals."""
    if path == "/":
        return True
    return any(path.startswith(prefix) for prefix in INFRA_PREFIXES)


def enqueue_db_metric(event: DbQueryMetricEvent) -> None:
    """Enqueue a DB query event without blocking."""
    global db_metrics_dropped
    try:
        db_metrics_queue.put_nowait(event)
    except asyncio.QueueFull:
        db_metrics_dropped += 1


class RequestMetricsMiddleware(BaseHTTPMiddleware):
    """Measure HTTP requests and push telemetry to bounded queues."""

    async def dispatch(self, request: Request, call_next) -> Response:
        global metrics_dropped, retention_dropped, requests_processed

        token = request_db_status.set("none")
        q_token = request_db_queries.set(0)
        d_token = request_db_dur_ms.set(0.0)
        start = time.perf_counter()
        status_code = 500
        response: Optional[Response] = None

        try:
            response = await call_next(request)
            status_code = response.status_code
            return response
        finally:
            duration_ms = round((time.perf_counter() - start) * 1000.0, 2)
            db_stat = request_db_status.get()
            db_q_count = request_db_queries.get()
            db_q_dur = request_db_dur_ms.get()
            request_db_status.reset(token)
            request_db_queries.reset(q_token)
            request_db_dur_ms.reset(d_token)

            requests_processed += 1

            route_obj = request.scope.get("route")
            route_template = getattr(route_obj, "path", None) or request.url.path
            raw_path = request.url.path
            infra = is_infra_path(raw_path)

            cache_status = "bypass"
            if response is not None:
                cache_status = (response.headers.get("X-Cache-Status") or "bypass").lower()

            now = datetime.now(timezone.utc)
            event = RequestMetricEvent(
                request_id=str(uuid.uuid4()),
                ts_epoch=int(now.timestamp()),
                ts_iso=now.strftime("%Y-%m-%dT%H:%M:%SZ"),
                method=request.method,
                route=route_template,
                status=status_code,
                duration_ms=duration_ms,
                instance_id=settings.INSTANCE_ID,
                cache_status=cache_status,
                db_status=db_stat,
                run_id=request.headers.get("X-CloudPulse-Run-Id"),
                is_infra=infra,
                db_queries=db_q_count,
                db_dur_ms=db_q_dur,
            )

            try:
                metrics_queue.put_nowait(event)
            except asyncio.QueueFull:
                metrics_dropped += 1

            # Persist sampled workload logs + ALL failures and slow requests
            if not infra:
                is_failure = status_code >= 400
                is_slow = duration_ms > settings.SLOW_QUERY_THRESHOLD_MS
                should_sample = random.random() < settings.REQUEST_LOG_SAMPLE_RATE
                if is_failure or is_slow or should_sample:
                    try:
                        retention_queue.put_nowait(event)
                    except asyncio.QueueFull:
                        retention_dropped += 1
