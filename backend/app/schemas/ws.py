"""WebSocket message schemas for /ws/metrics (docs/api-contract.md, section 4).

Envelope: {type, ts, ...}. The first client frame is {type:"auth", token}.
Bad or missing token within 5 s => server closes with code 4401.
"""

from __future__ import annotations

from datetime import datetime
from typing import List, Literal, Optional
from uuid import UUID

from backend.app.schemas.common import ContractModel
from backend.app.schemas.loadtest import LoadTestLiveRun
from backend.app.schemas.metric import (
    CacheMetrics,
    CacheOutcome,
    ClusterMetrics,
    DatabaseMetrics,
    InstanceMetrics,
)

WS_CLOSE_UNAUTHORIZED = 4401
WS_AUTH_TIMEOUT_S = 5


# --- client -> server --------------------------------------------------------

class WsAuth(ContractModel):
    type: Literal["auth"]
    token: str


class WsPing(ContractModel):
    type: Literal["ping"]
    ts: datetime


# --- server -> client --------------------------------------------------------

class WsAuthOk(ContractModel):
    type: Literal["auth_ok"]
    ts: datetime
    instance_id: Optional[str] = None


class WsPong(ContractModel):
    type: Literal["pong"]
    ts: datetime


class WsMetrics(ContractModel):
    type: Literal["metrics"]
    ts: datetime
    cluster: Optional[ClusterMetrics] = None
    database: Optional[DatabaseMetrics] = None
    cache: Optional[CacheMetrics] = None


class WsInstances(ContractModel):
    type: Literal["instances"]
    ts: datetime
    items: List[InstanceMetrics]


class RequestSample(ContractModel):
    request_id: str
    ts: datetime
    method: str
    path: str
    status: int
    duration_ms: float
    instance_id: str
    cache_status: Optional[CacheOutcome] = None
    db_status: Optional[Literal["ok", "slow", "error"]] = None
    run_id: Optional[UUID] = None


class WsRequestsSample(ContractModel):
    type: Literal["requests_sample"]
    ts: datetime
    items: List[RequestSample]
    shown: Optional[int] = None
    sampled: bool = True
    total_global: Optional[int] = None


class WsLoadtestUpdate(ContractModel):
    type: Literal["loadtest_update"]
    ts: datetime
    run: Optional[LoadTestLiveRun] = None
