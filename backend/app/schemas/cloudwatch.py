"""Pydantic schemas for CloudWatch / AWS integration."""

from __future__ import annotations

from typing import Any, List, Optional

from pydantic import BaseModel


class CloudWatchSummary(BaseModel):
    is_aws: bool = False
    cpu_utilization: Optional[float] = None
    request_count: Optional[int] = None
    target_response_time: Optional[float] = None
    network_out: Optional[float] = None
    targets: List[Any] = []
