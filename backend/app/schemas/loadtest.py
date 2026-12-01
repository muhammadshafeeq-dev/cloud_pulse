"""Pydantic schemas for load-test API requests and responses.

Latency naming: client_* is measured by Locust, server_* by the FastAPI
middleware. They differ because of network and queueing.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Literal, Optional
from uuid import UUID

from pydantic import AliasChoices, ConfigDict, Field

from backend.app.schemas.common import ContractModel

Scenario = Literal["health_baseline", "read_heavy", "cached_vs_uncached", "crud_mixed"]
HttpMethod = Literal["GET", "POST", "PUT", "DELETE"]
RunStatus = Literal["pending", "starting", "running", "stopping", "completed", "stopped", "failed"]


class LoadTestStartRequest(ContractModel):
    # Upper limits (users, spawn rate, duration) come from env and are enforced
    # server-side against GET /api/load-tests/config; the host is never sent.
    scenario: Scenario
    endpoint: str = Field(min_length=1, max_length=200)
    method: HttpMethod = "GET"
    users: int = Field(default=10, ge=1)
    spawn_rate: int = Field(default=5, ge=1)
    duration_s: int = Field(default=60, ge=1)
    cache_enabled: bool = True


class LoadTestStartResponse(ContractModel):
    run_id: UUID
    status: Literal["starting", "running"]
    started_at: datetime


class LoadTestStopResponse(ContractModel):
    run_id: UUID
    status: Literal["stopping", "stopped"]
    stop_reason: Optional[str] = None


# --- Live run (status endpoint and WebSocket loadtest_update) --------------

class LoadTestLiveRun(ContractModel):
    id: UUID
    status: RunStatus
    scenario: Optional[Scenario] = None
    endpoint: Optional[str] = None
    method: Optional[HttpMethod] = None
    users: Optional[int] = None
    spawn_rate: Optional[int] = None
    duration_s: Optional[int] = None
    cache_enabled: Optional[bool] = None
    comparison_group_id: Optional[UUID] = None
    started_at: Optional[datetime] = None
    elapsed_s: Optional[float] = None
    current_users: Optional[int] = None
    current_rps: Optional[float] = None
    total_requests: Optional[int] = None
    successful_requests: Optional[int] = None
    failed_requests: Optional[int] = None
    client_avg_ms: Optional[float] = None
    server_avg_ms: Optional[float] = None
    cache_hits: Optional[int] = None
    cache_misses: Optional[int] = None


class LoadTestStatusResponse(ContractModel):
    running: bool
    run: Optional[LoadTestLiveRun] = None


# --- Stored result ---------------------------------------------------------

class TimeseriesPoint(ContractModel):
    t_s: int  # seconds since the run started
    users: Optional[int] = None
    rps: Optional[float] = None
    client_avg_ms: Optional[float] = None
    server_avg_ms: Optional[float] = None
    failures: Optional[int] = None


class LoadTestTimeseries(ContractModel):
    interval_s: int
    items: List[TimeseriesPoint]


class LoadTestResultResponse(ContractModel):
    """Stored summary. AliasChoices map the current DB column names (totals,
    avg_ms, ...) onto the contract names, so the ORM row validates unchanged."""

    model_config = ConfigDict(extra="forbid", from_attributes=True)

    id: UUID
    run_id: UUID
    total_requests: int = Field(validation_alias=AliasChoices("total_requests", "totals"))
    # No DB column yet (Phase 4): stays null until it exists.
    failed_requests: Optional[int] = None
    client_avg_ms: float = Field(validation_alias=AliasChoices("client_avg_ms", "avg_ms"))
    client_min_ms: float = Field(validation_alias=AliasChoices("client_min_ms", "min_ms"))
    client_max_ms: float = Field(validation_alias=AliasChoices("client_max_ms", "max_ms"))
    client_p50_ms: float = Field(validation_alias=AliasChoices("client_p50_ms", "p50_ms"))
    client_p95_ms: float = Field(validation_alias=AliasChoices("client_p95_ms", "p95_ms"))
    client_p99_ms: float = Field(validation_alias=AliasChoices("client_p99_ms", "p99_ms"))
    server_avg_ms: Optional[float] = None
    rps_avg: float
    rps_peak: float
    per_instance: Optional[Dict[str, int]] = None
    cache_hits: int
    cache_misses: int
    db_queries: int
    db_avg_ms: float
    timeseries: Optional[LoadTestTimeseries] = None


class LoadTestRunResponse(ContractModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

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
    result: Optional[LoadTestResultResponse] = None


class LoadTestResultsResponse(ContractModel):
    items: List[LoadTestRunResponse]
    total: int
    page: int
    limit: int


# --- Config (limits and allowlist) -----------------------------------------

class AllowedEndpoint(ContractModel):
    endpoint: str
    methods: List[HttpMethod]


class AllowedEndpointList(ContractModel):
    items: List[AllowedEndpoint]


class LoadTestLimits(ContractModel):
    max_users: int
    max_spawn_rate: int
    max_duration_s: int
    max_concurrent_runs: int
    cooldown_s: int


class LoadTestDefaults(ContractModel):
    users: int
    spawn_rate: int
    duration_s: int
    cache_enabled: bool


class LoadTestConfigResponse(ContractModel):
    target_host: Optional[str] = None  # read-only; comes from LOAD_TEST_TARGET_HOST
    scenarios: List[Scenario]
    endpoints: AllowedEndpointList
    limits: LoadTestLimits
    defaults: LoadTestDefaults
