"""CloudPulse Health & Instance Identity Endpoints (Section 4.1, 4.7, 4.7a).

Endpoints:
- GET /api/health: Public lightweight ALB liveness check
- GET /api/health/ready: Token-protected DB & Redis readiness check
- GET /api/instance-info: Public instance metadata
"""

import os
import socket
import time
from datetime import datetime, timezone
from typing import Any, Dict, Optional
import httpx
from fastapi import APIRouter, Depends, Response, status
from sqlalchemy import text

from backend.app.cache.redis_client import ping_redis
from backend.app.core.config import settings
from backend.app.core.security import verify_token
from backend.app.database.session import async_session_factory
from backend.app.schemas.health import ReadyResponse

router = APIRouter(tags=["Health & Identity"])

# Track process startup time
PROCESS_START_TIME = time.time()


def _iso_now() -> str:
    """ISO-8601 UTC with a trailing Z (contract: timestamps)."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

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
    # Unknown off-AWS: null on the wire, never a made-up placeholder.
    return None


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
            "ts": _iso_now(),
            "error": health_toggle_state["reason"],
            "remaining_s": int(health_toggle_state["fail_until"] - now)
        }
    elif health_toggle_state["is_failing"] and now >= health_toggle_state["fail_until"]:
        # Auto-revert
        health_toggle_state["is_failing"] = False

    return {
        "status": "healthy",
        "instance_id": settings.INSTANCE_ID,
        "ts": _iso_now(),
        "error": None,
        "remaining_s": None
    }


@router.get(
    "/health/ready",
    summary="Dependency Readiness Check",
    response_model=ReadyResponse,
    dependencies=[Depends(verify_token)],
)
async def get_ready(response: Response):
    """Readiness Check: Verifies PostgreSQL and Redis connectivity (Token protected)."""
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID

    db_ok = False
    try:
        factory = async_session_factory()
        async with factory() as session:
            await session.execute(text("SELECT 1"))
            db_ok = True
    except Exception:
        db_ok = False

    redis_ok, _ = await ping_redis()

    all_ready = db_ok and redis_ok
    if not all_ready:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE

    return ReadyResponse(
        status="ready" if all_ready else "not_ready",
        instance_id=settings.INSTANCE_ID,
        ts=_iso_now(),
        database="connected" if db_ok else "unavailable",
        redis="connected" if redis_ok else "unavailable",
    )


@router.get("/instance-info", summary="Instance Identity Information")
async def get_instance_info(response: Response):
    """Returns runtime identity of whichever backend process handled the request (Section 4.1)."""
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID

    uptime = time.time() - PROCESS_START_TIME
    return {
        "instance_id": settings.INSTANCE_ID,
        "hostname": CACHED_HOSTNAME,
        "container_id": None,  # filled in a later phase; null = unknown
        "port": settings.PORT,
        "uptime_s": round(uptime, 1),
        "started_at": datetime.fromtimestamp(PROCESS_START_TIME, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "ec2_instance_id": CACHED_EC2_ID
    }
