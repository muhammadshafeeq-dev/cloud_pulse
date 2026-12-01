"""Schemas for health, identity and the failure-demo endpoints."""

from __future__ import annotations

from datetime import datetime
from typing import Literal, Optional

from pydantic import AliasChoices, Field

from backend.app.schemas.common import ContractModel


class HealthResponse(ContractModel):
    status: Literal["healthy", "unhealthy"]
    instance_id: str
    ts: datetime
    # Only present while the failure demo is active (HTTP 503).
    error: Optional[str] = None
    remaining_s: Optional[int] = None


class ReadyResponse(ContractModel):
    status: Literal["ready", "not_ready"]
    instance_id: str
    ts: datetime
    database: Literal["connected", "unavailable"]
    redis: Literal["connected", "unavailable"]


class InstanceInfo(ContractModel):
    instance_id: str
    hostname: str
    # Unknown values are null, never a made-up placeholder.
    container_id: Optional[str] = None
    port: int
    uptime_s: float
    started_at: datetime
    ec2_instance_id: Optional[str] = None


class HealthToggleRequest(ContractModel):
    target: Optional[str] = Field(
        default=None,
        max_length=64,
        description="Target instance_id (e.g. backend-a, backend-b). Defaults to handling instance.",
    )
    duration_s: int = Field(
        default=120,
        ge=0,
        le=600,
        validation_alias=AliasChoices("duration_s", "duration_seconds"),
        description="Seconds to return 503 from /api/health. 0 restores health immediately.",
    )
    reason: Optional[str] = Field(default="Simulated backend target failure", max_length=200)


class HealthToggleResponse(ContractModel):
    status: Literal["healthy", "failing_simulated"]
    message: str
    instance_id: str
    target: Optional[str] = None
    acted_by: Optional[str] = None
    duration_s: Optional[int] = None
    expires_at: Optional[datetime] = None
