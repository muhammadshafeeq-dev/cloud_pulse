"""CloudPulse Admin Endpoints (Section 4.7a).

Endpoints:
- POST /api/admin/health-toggle: Makes /api/health return 503 for a configurable duration.
  Used to demonstrate ALB target health transitions and live traffic failover.
"""

import time
from typing import Optional
from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field

from backend.app.api.health import health_toggle_state
from backend.app.core.config import settings
from backend.app.core.security import verify_token

router = APIRouter(prefix="/admin", tags=["Admin & Failure Demo"])


class HealthToggleRequest(BaseModel):
    duration_seconds: int = Field(
        default=120,
        ge=0,
        le=600,
        description="Duration in seconds to return 503 from /api/health. Set to 0 to restore health immediately."
    )
    reason: Optional[str] = "Simulated backend target failure"


@router.post(
    "/health-toggle",
    summary="Toggle Target Health Failure (503 Simulation)",
    dependencies=[Depends(verify_token)]
)
async def toggle_health(payload: HealthToggleRequest):
    """Simulate a target failure for ALB/Gateway demonstration.

    Forces /api/health to return HTTP 503 until duration expires or is reverted.
    """
    now = time.time()

    if payload.duration_seconds <= 0:
        health_toggle_state["is_failing"] = False
        health_toggle_state["fail_until"] = 0.0
        return {
            "status": "healthy",
            "message": f"Target {settings.INSTANCE_ID} health restored to normal (200 OK)",
            "instance_id": settings.INSTANCE_ID
        }

    health_toggle_state["is_failing"] = True
    health_toggle_state["fail_until"] = now + payload.duration_seconds
    health_toggle_state["reason"] = payload.reason

    return {
        "status": "failing_simulated",
        "message": f"Target {settings.INSTANCE_ID} /api/health will return 503 for {payload.duration_seconds}s",
        "duration_seconds": payload.duration_seconds,
        "instance_id": settings.INSTANCE_ID,
        "expires_at": round(health_toggle_state["fail_until"], 1)
    }
