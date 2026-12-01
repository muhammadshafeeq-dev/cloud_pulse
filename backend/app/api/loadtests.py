"""CloudPulse Load-Testing Control & History Endpoints (Section 5 & 6)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Response

from backend.app.core.config import settings
from backend.app.core.security import verify_token
from backend.app.schemas.loadtest import (
    LoadTestConfigResponse,
    LoadTestResultsResponse,
    LoadTestStartRequest,
    LoadTestStartResponse,
    LoadTestStatusResponse,
    LoadTestStopResponse,
)
from backend.app.services.loadtest import loadtest_service

router = APIRouter(
    prefix="/load-tests",
    tags=["Load Testing"],
    dependencies=[Depends(verify_token)],
)


@router.get("/config", response_model=LoadTestConfigResponse, summary="Allowed endpoints, scenarios & server limits")
async def get_loadtest_config(response: Response):
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    return loadtest_service.get_config()


@router.post("/start", response_model=LoadTestStartResponse, summary="Start a bounded Locust load test")
async def start_loadtest(payload: LoadTestStartRequest, response: Response):
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    return await loadtest_service.start_run(payload)


@router.post("/compare", response_model=LoadTestStartResponse, summary="Run sequential uncached vs cached comparison")
async def compare_loadtest(payload: LoadTestStartRequest, response: Response):
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    return await loadtest_service.start_compare(payload)


@router.post("/stop", response_model=LoadTestStopResponse, summary="Stop the active load test")
async def stop_loadtest(response: Response):
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    return await loadtest_service.stop_run()


@router.get("/status", response_model=LoadTestStatusResponse, summary="Current load test execution status")
async def get_loadtest_status(response: Response):
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    return loadtest_service.get_status()


@router.get("/results", response_model=LoadTestResultsResponse, summary="Paginated load test history")
async def get_loadtest_results(
    response: Response,
    page: int = Query(default=1, ge=1, le=10000),
    limit: int = Query(default=10, ge=1, le=100),
):
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    return await loadtest_service.get_results(page=page, limit=limit)
