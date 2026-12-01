"""CloudPulse Workload Data Endpoints (Section 4.4 & 5).

Endpoints:
- GET /api/data?cache=true|false (public)
- GET /api/data/cached (public)
- GET /api/data/uncached (public)

All three execute the exact same aggregate query over `test_records`.
"""

from __future__ import annotations

import logging
import time
from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.cache.service import CacheService
from backend.app.core.config import settings
from backend.app.database.session import get_db
from backend.app.models.test_record import TestRecord
from backend.app.schemas.metric import CacheOutcome, CategoryAggregate, DataResponse

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/data", tags=["Workload Data"])

DATA_CACHE_KEY = "cache:data:v1"
DATA_CACHE_TTL_S = 30


async def _query_category_aggregates(session: AsyncSession) -> tuple[int, List[CategoryAggregate]]:
    """Run the real aggregate query grouped by category over `test_records`."""
    stmt = (
        select(
            TestRecord.category,
            func.count(TestRecord.id).label("record_count"),
            func.avg(TestRecord.value).label("avg_value"),
        )
        .group_by(TestRecord.category)
        .order_by(TestRecord.category)
    )
    result = await session.execute(stmt)
    rows = result.all()

    categories: List[CategoryAggregate] = []
    total_count = 0
    for row in rows:
        cnt = int(row.record_count)
        total_count += cnt
        categories.append(
            CategoryAggregate(
                category=row.category,
                record_count=cnt,
                avg_value=round(float(row.avg_value), 2) if row.avg_value is not None else None,
            )
        )
    return total_count, categories


async def _serve_workload(
    response: Response,
    session: AsyncSession,
    use_cache: bool,
) -> DataResponse:
    """Shared handler for cached, uncached, and configurable workload endpoints."""
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    start = time.perf_counter()

    cache_outcome: CacheOutcome = "bypass"
    if use_cache:
        cached, redis_ok = await CacheService.get_json(DATA_CACHE_KEY, count_stat=True)
        if cached is not None:
            elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)
            response.headers["X-Cache-Status"] = "hit"
            return DataResponse(
                message=f"Loaded {cached['count']} aggregated records from Redis cache",
                count=cached["count"],
                execution_ms=elapsed_ms,
                cache="hit",
                categories=[CategoryAggregate(**c) for c in cached["categories"]],
            )
        cache_outcome = "miss" if redis_ok else "bypass"

    try:
        total_count, categories = await _query_category_aggregates(session)
    except SQLAlchemyError as exc:
        logger.error("Aggregate workload query failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service is temporarily unavailable.",
        )

    if use_cache and cache_outcome == "miss":
        await CacheService.set_json(
            DATA_CACHE_KEY,
            {
                "count": total_count,
                "categories": [c.model_dump() for c in categories],
            },
            ttl_seconds=DATA_CACHE_TTL_S,
        )

    elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)
    response.headers["X-Cache-Status"] = cache_outcome
    return DataResponse(
        message=f"Loaded {total_count} aggregated records from PostgreSQL",
        count=total_count,
        execution_ms=elapsed_ms,
        cache=cache_outcome,
        categories=categories,
    )


@router.get("", response_model=DataResponse, summary="Default workload (cached or uncached)")
async def get_data(
    response: Response,
    cache: bool = Query(default=True, description="Use Redis cache if true, bypass if false"),
    session: AsyncSession = Depends(get_db),
):
    return await _serve_workload(response, session, use_cache=cache)


@router.get("/cached", response_model=DataResponse, summary="Cached aggregate workload")
async def get_data_cached(
    response: Response,
    session: AsyncSession = Depends(get_db),
):
    return await _serve_workload(response, session, use_cache=True)


@router.get("/uncached", response_model=DataResponse, summary="Uncached aggregate workload")
async def get_data_uncached(
    response: Response,
    session: AsyncSession = Depends(get_db),
):
    return await _serve_workload(response, session, use_cache=False)
