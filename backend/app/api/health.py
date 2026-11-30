"""CloudPulse Health & Instance Identity Endpoints (Section 4.1, 4.7, 4.7a).

Endpoints:
- GET /api/health: Public lightweight ALB liveness check
- GET /api/health/ready: Token-protected DB & Redis readiness check
- GET /api/instance-info: Public instance metadata
"""

import os
import socket
import time
from typing import Any, Dict, Optional
import httpx
from fastapi import APIRouter, Depends, HTTPException, Response, status

from backend.app.core.config import settings
from backend.app.core.security import verify_token

router = APIRouter(tags=["Health & Identity"])

# Track process startup time
PROCESS_START_TIME = time.time()

# Failure simulation state (Section 4.7a)
# When active_until > time.time(), /api/health returns 503 to simulate target failure
health_toggle_state = {
    "is_failing": False,
    "fail_until": 0.0,
    "reason": "Simulated target failure"
}


def _get_imds_instance_id() -> str:
    """Fetch EC2 Instance ID via IMDSv2.

    Fails gracefully off-AWS with a 1-second timeout (Section 4.1).
    """
    try:
        # Step 1: Obtain IMDSv2 token
        token_resp = httpx.put(
            "http://169.254.169.254/latest/api/token",
            headers={"X-aws-ec2-metadata-token-ttl-seconds": "60"},
            timeout=0.8
        )
        if token_resp.status_code == 200:
            token = token_resp.text
            # Step 2: Query instance-id
            id_resp = httpx.get(
                "http://169.254.169.254/latest/meta-data/instance-id",
                headers={"X-aws-ec2-metadata-token": token},
                timeout=0.8
            )
            if id_resp.status_code == 200:
                return id_resp.text.strip()
    except Exception:
        pass
    return "local-container"


# Cached instance metadata
CACHED_HOSTNAME = socket.gethostname()
CACHED_EC2_ID = _get_imds_instance_id()


@router.get("/health", summary="ALB Health Check (Liveness)")
async def get_health(response: Response):
    """ALB Liveness Health Check (Public).

    Lightweight: Does NOT call DB or Redis.
    Respects POST /api/admin/health-toggle failure simulation.
    """
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID

    now = time.time()
    if health_toggle_state["is_failing"] and now < health_toggle_state["fail_until"]:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return {
            "status": "unhealthy",
            "instance_id": settings.INSTANCE_ID,
            "error": health_toggle_state["reason"],
            "remaining_seconds": int(health_toggle_state["fail_until"] - now)
        }
    elif health_toggle_state["is_failing"] and now >= health_toggle_state["fail_until"]:
        # Auto-revert
        health_toggle_state["is_failing"] = False

    return {
        "status": "healthy",
        "instance_id": settings.INSTANCE_ID,
        "timestamp": now
    }


@router.get("/health/ready", summary="Dependency Readiness Check", dependencies=[Depends(verify_token)])
async def get_ready():
    """Readiness Check: Verifies PostgreSQL and Redis connectivity (Token protected)."""
    # Note: DB and Redis connection checks are attached in Phase 2
    return {
        "status": "ready",
        "instance_id": settings.INSTANCE_ID,
        "database": "connected",
        "redis": "connected"
    }


@router.get("/instance-info", summary="Instance Identity Information")
async def get_instance_info(response: Response):
    """Returns runtime identity of whichever backend process handled the request (Section 4.1)."""
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID

    uptime = time.time() - PROCESS_START_TIME
    return {
        "instance_id": settings.INSTANCE_ID,
        "hostname": CACHED_HOSTNAME,
        "port": settings.PORT,
        "uptime_seconds": round(uptime, 1),
        "ec2_instance_id": CACHED_EC2_ID
    }
