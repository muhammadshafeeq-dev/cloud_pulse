"""CloudPulse Test Records CRUD Endpoints (Section 5).

All endpoints require a valid Bearer token (`verify_token`).
"""

from __future__ import annotations

import logging
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.cache.service import CacheService
from backend.app.core.config import settings
from backend.app.core.security import verify_token
from backend.app.database.session import get_db
from backend.app.models.test_record import TestRecord
from backend.app.schemas.record import (
    RecordCreate,
    RecordListResponse,
    RecordResponse,
    RecordUpdate,
)

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/test-records",
    tags=["Test Records CRUD"],
    dependencies=[Depends(verify_token)],
)

RECORDS_CACHE_TTL_S = 15


@router.get("", response_model=RecordListResponse, summary="List paginated test records")
async def list_records(
    response: Response,
    page: int = Query(default=1, ge=1, le=10000),
    limit: int = Query(default=10, ge=1, le=100),
    cache: bool = Query(default=False),
    category: Optional[str] = Query(default=None, max_length=100),
    session: AsyncSession = Depends(get_db),
):
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    cache_key = f"cache:records:p{page}:l{limit}:c{category or 'all'}"

    if cache:
        cached, redis_ok = await CacheService.get_json(cache_key, count_stat=True)
        if cached is not None:
            response.headers["X-Cache-Status"] = "hit"
            return RecordListResponse(**cached)
        response.headers["X-Cache-Status"] = "miss" if redis_ok else "bypass"
    else:
        response.headers["X-Cache-Status"] = "bypass"

    try:
        count_stmt = select(func.count()).select_from(TestRecord)
        items_stmt = select(TestRecord).order_by(TestRecord.id.desc())
        if category:
            count_stmt = count_stmt.where(TestRecord.category == category)
            items_stmt = items_stmt.where(TestRecord.category == category)

        total = int((await session.execute(count_stmt)).scalar_one())
        offset = (page - 1) * limit
        rows = (await session.execute(items_stmt.offset(offset).limit(limit))).scalars().all()
    except SQLAlchemyError as exc:
        logger.error("Failed to list test_records: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service is temporarily unavailable.",
        )

    payload = RecordListResponse(
        items=[RecordResponse.model_validate(r) for r in rows],
        total=total,
        page=page,
        limit=limit,
    )
    if cache and response.headers.get("X-Cache-Status") == "miss":
        await CacheService.set_json(cache_key, payload.model_dump(mode="json"), ttl_seconds=RECORDS_CACHE_TTL_S)

    return payload


@router.post(
    "",
    response_model=RecordResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new test record",
)
async def create_record(
    payload: RecordCreate,
    response: Response,
    session: AsyncSession = Depends(get_db),
):
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    try:
        record = TestRecord(
            name=payload.name,
            description=payload.description,
            value=payload.value,
            category=payload.category,
            source=payload.source,
        )
        session.add(record)
        await session.flush()
        await session.refresh(record)
        return RecordResponse.model_validate(record)
    except SQLAlchemyError as exc:
        logger.error("Failed to create test_record: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service is temporarily unavailable.",
        )


@router.put("/{record_id}", response_model=RecordResponse, summary="Update an existing test record")
async def update_record(
    record_id: int,
    payload: RecordUpdate,
    response: Response,
    session: AsyncSession = Depends(get_db),
):
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    try:
        record = (
            await session.execute(select(TestRecord).where(TestRecord.id == record_id))
        ).scalar_one_or_none()
        if record is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Record not found")

        updates = payload.model_dump(exclude_unset=True)
        for field, val in updates.items():
            setattr(record, field, val)

        await session.flush()
        await session.refresh(record)
        return RecordResponse.model_validate(record)
    except HTTPException:
        raise
    except SQLAlchemyError as exc:
        logger.error("Failed to update test_record %s: %s", record_id, exc)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service is temporarily unavailable.",
        )


@router.delete(
    "/{record_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a test record",
)
async def delete_record(
    record_id: int,
    response: Response,
    session: AsyncSession = Depends(get_db),
):
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    try:
        record = (
            await session.execute(select(TestRecord).where(TestRecord.id == record_id))
        ).scalar_one_or_none()
        if record is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Record not found")

        await session.delete(record)
        await session.flush()
        return Response(status_code=status.HTTP_204_NO_CONTENT, headers={"X-Instance-ID": settings.INSTANCE_ID})
    except HTTPException:
        raise
    except SQLAlchemyError as exc:
        logger.error("Failed to delete test_record %s: %s", record_id, exc)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service is temporarily unavailable.",
        )
