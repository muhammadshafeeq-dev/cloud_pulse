"""Pydantic schemas for CloudWatch / AWS integration.

Every number here comes from AWS (CloudWatch or DescribeTargetHealth), not from
the FastAPI middleware, and may lag by minutes.
"""

from __future__ import annotations

from datetime import datetime
from typing import List, Optional

from pydantic import Field

from backend.app.schemas.common import ContractModel


class CloudWatchSummary(ContractModel):
    cpu_utilization: Optional[float] = None
    request_count: Optional[int] = None
    target_response_time_s: Optional[float] = None
    network_out_bytes: Optional[float] = None


class CloudWatchTarget(ContractModel):
    instance_id: Optional[str] = None
    port: Optional[int] = None
    state: Optional[str] = None  # healthy | unhealthy | initial | draining | unused ...
    reason: Optional[str] = None
    health_check_path: Optional[str] = None


class CloudWatchTargetList(ContractModel):
    items: List[CloudWatchTarget] = []


class CloudWatchResponse(ContractModel):
    is_aws: bool = False
    region: Optional[str] = None
    generated_at: datetime
    period_s: Optional[int] = None
    summary: Optional[CloudWatchSummary] = None
    targets: CloudWatchTargetList = Field(default_factory=CloudWatchTargetList)
