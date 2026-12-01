"""CloudPulse Metrics, Health & Cache Control Endpoints (Section 4.2–4.5 & 5)."""

from __future__ import annotations

import time

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.cache.redis_client import ping_redis
from backend.app.cache.service import CacheService
from backend.app.core.config import settings
from backend.app.core.security import verify_token
from backend.app.database.native import get_pg_native_stats
from backend.app.database.session import get_db
from backend.app.monitoring.reader import (
    RANGE_CONFIG,
    iso_now,
    read_cache_metrics,
    read_database_metrics,
    read_instances,
    read_request_aggregates,
    reset_cp_metrics,
)
from backend.app.schemas.metric import (
    CacheClearResponse,
    CacheHealth,
    CacheSeries,
    DatabaseHealth,
    DbSeries,
    InstanceList,
    MetricsCacheResponse,
    MetricsDatabaseResponse,
    MetricsInstancesResponse,
    MetricsRequestsResponse,
    MetricsResetResponse,
    MetricsResponse,
    RangeLabel,
)

router = APIRouter(
    tags=["Metrics & Telemetry"],
    dependencies=[Depends(verify_token)],
)


@router.get("/metrics", response_model=MetricsResponse, summary="Combined cluster, instance, DB and cache metrics")
async def get_metrics(
    response: Response,
    range: RangeLabel = Query(default="15m"),
    session: AsyncSession = Depends(get_db),
):
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    cluster, _, _, _ = await read_request_aggregates(range)
    instances = await read_instances()
    db_metrics, _, db_status, db_lat = await read_database_metrics(session, range)
    cache_metrics = await read_cache_metrics(range)

    cluster.db_status = db_status  # type: ignore[assignment]
    cluster.db_latency_ms = db_lat

    return MetricsResponse(
        range=range,
        generated_at=iso_now(),
        percentiles_are_approximate=True,
        cluster=cluster,
        instances=InstanceList(items=instances),
        database=db_metrics,
        cache=cache_metrics,
    )


@router.get("/metrics/requests", response_model=MetricsRequestsResponse, summary="Time-series request metrics")
async def get_metrics_requests(
    response: Response,
    range: RangeLabel = Query(default="15m"),
):
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    _, bucket_s = RANGE_CONFIG[range]
    _, series, _, _ = await read_request_aggregates(range)
    return MetricsRequestsResponse(
        range=range,
        generated_at=iso_now(),
        bucket_s=bucket_s,
        percentiles_are_approximate=True,
        items=series,
    )


@router.get("/metrics/instances", response_model=MetricsInstancesResponse, summary="Per-instance request breakdown")
async def get_metrics_instances(
    response: Response,
    range: RangeLabel = Query(default="15m"),
):
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    _, _, inst_stats, _ = await read_request_aggregates(range)
    return MetricsInstancesResponse(
        range=range,
        generated_at=iso_now(),
        percentiles_are_approximate=True,
        items=inst_stats,
    )


@router.get("/metrics/database", response_model=MetricsDatabaseResponse, summary="Database app + native metrics")
async def get_metrics_database(
    response: Response,
    range: RangeLabel = Query(default="15m"),
    session: AsyncSession = Depends(get_db),
):
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    _, bucket_s = RANGE_CONFIG[range]
    db_metrics, series, _, _ = await read_database_metrics(session, range)
    return MetricsDatabaseResponse(
        range=range,
        generated_at=iso_now(),
        bucket_s=bucket_s,
        app=db_metrics.app,
        pg_native=db_metrics.pg_native,
        series=DbSeries(items=series),
    )


@router.get("/metrics/cache", response_model=MetricsCacheResponse, summary="Cache app + Redis native metrics")
async def get_metrics_cache(
    response: Response,
    range: RangeLabel = Query(default="15m"),
):
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    _, bucket_s = RANGE_CONFIG[range]
    _, _, _, cache_series = await read_request_aggregates(range)
    cache_metrics = await read_cache_metrics(range)
    return MetricsCacheResponse(
        range=range,
        generated_at=iso_now(),
        bucket_s=bucket_s,
        app=cache_metrics.app,
        redis_native=cache_metrics.redis_native,
        series=CacheSeries(items=cache_series),
    )


@router.post("/metrics/reset", response_model=MetricsResetResponse, summary="Clear Redis metric keys (cp:* only)")
async def post_metrics_reset(response: Response):
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    deleted = await reset_cp_metrics()
    return MetricsResetResponse(
        deleted_keys=deleted,
        reset_at=iso_now(),
    )


@router.get("/database/health", response_model=DatabaseHealth, summary="Database connectivity & latency")
async def get_database_health(
    response: Response,
    session: AsyncSession = Depends(get_db),
):
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    t0 = time.perf_counter()
    try:
        await session.execute(text("SELECT 1"))
        lat = round((time.perf_counter() - t0) * 1000.0, 2)
        native = await get_pg_native_stats(session)
        return DatabaseHealth(
            status="healthy",
            latency_ms=lat,
            active_connections=native.get("active_connections"),
            checked_at=iso_now(),
        )
    except Exception:
        return DatabaseHealth(
            status="unhealthy",
            latency_ms=None,
            active_connections=None,
            checked_at=iso_now(),
        )


@router.get("/cache/health", response_model=CacheHealth, summary="Redis connectivity & latency")
async def get_cache_health(response: Response):
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    ok, lat = await ping_redis()
    return CacheHealth(
        status="healthy" if ok else "unhealthy",
        latency_ms=lat,
        checked_at=iso_now(),
    )


@router.post("/cache/clear", response_model=CacheClearResponse, summary="Delete cache:* keys only (SCAN)")
async def post_cache_clear(response: Response):
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    deleted = await CacheService.clear_all_cache()
    return CacheClearResponse(
        deleted_keys=deleted,
        cleared_at=iso_now(),
    )
