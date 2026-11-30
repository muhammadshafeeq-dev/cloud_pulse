"""Pydantic schemas for load-test API requests and responses."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Optional
from uuid import UUID

from pydantic import BaseModel


class LoadTestStartRequest(BaseModel):
    scenario: str
    endpoint: str
    method: str = "GET"
    users: int = 10
    spawn_rate: int = 5
    duration_s: int = 60
    cache_enabled: bool = True


class LoadTestRunResponse(BaseModel):
    id: UUID
    scenario: str
    endpoint: str
    method: str
    users: int
    spawn_rate: int
    duration_s: int
    cache_enabled: bool
    comparison_group_id: Optional[UUID] = None
    status: str
    stop_reason: Optional[str] = None
    started_at: datetime
    ended_at: Optional[datetime] = None
    config: Optional[Dict[str, Any]] = None

    model_config = {"from_attributes": True}


class LoadTestResultResponse(BaseModel):
    id: UUID
    run_id: UUID
    totals: int
    avg_ms: float
    min_ms: float
    max_ms: float
    p50_ms: float
    p95_ms: float
    p99_ms: float
    rps_avg: float
    rps_peak: float
    per_instance: Optional[Dict[str, Any]] = None
    cache_hits: int
    cache_misses: int
    db_queries: int
    db_avg_ms: float
    timeseries: Optional[Any] = None

    model_config = {"from_attributes": True}
