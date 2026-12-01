"""CloudPulse Admin Endpoints (Section 4.7a).

Endpoints:
- POST /api/admin/health-toggle: Writes a Redis-backed flag (`cp:health_toggle:{target}`)
  so the targeted backend instance returns 503 on `/api/health` for a chosen duration.
"""

from __future__ import annotations

import json
import time
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Response, status
from redis.exceptions import RedisError

from backend.app.api.health import health_toggle_state
from backend.app.cache.redis_client import get_redis
from backend.app.core.config import settings
from backend.app.core.security import verify_token
from backend.app.schemas.health import HealthToggleRequest, HealthToggleResponse

router = APIRouter(prefix="/admin", tags=["Admin & Failure Demo"])

HEALTH_TOGGLE_PREFIX = "cp:health_toggle:"


@router.post(
    "/health-toggle",
    summary="Toggle Target Health Failure (503 Simulation)",
    response_model=HealthToggleResponse,
    dependencies=[Depends(verify_token)],
)
async def toggle_health(payload: HealthToggleRequest, response: Response):
    """Simulate a target failure on a specific backend instance via Redis.

    Whichever backend receives this request validates `target` against live
    heartbeats and writes `cp:health_toggle:{target}` with `EX=duration_s`.
    """
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    target = (payload.target or settings.INSTANCE_ID).strip()
    client = get_redis()

    # Validate explicit target against live heartbeats in Redis
    if payload.target is not None and client is not None:
        try:
            hb = await client.get(f"cp:instance:{target}")
        except (RedisError, OSError):
            hb = None
        if hb is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Target instance '{target}' is unknown or offline.",
            )

    toggle_key = f"{HEALTH_TOGGLE_PREFIX}{target}"
    now = time.time()

    if payload.duration_s <= 0:
        if client is not None:
            try:
                await client.unlink(toggle_key)
            except (RedisError, OSError):
                pass
        if target == settings.INSTANCE_ID:
            health_toggle_state["is_failing"] = False
            health_toggle_state["fail_until"] = 0.0
        return HealthToggleResponse(
            status="healthy",
            message=f"Target {target} health restored to normal (200 OK)",
            instance_id=settings.INSTANCE_ID,
            target=target,
            acted_by=settings.INSTANCE_ID,
            duration_s=None,
            expires_at=None,
        )

    fail_until = now + payload.duration_s
    reason = payload.reason or "Simulated backend target failure"
    if client is not None:
        try:
            await client.set(
                toggle_key,
                json.dumps({"reason": reason, "fail_until": fail_until}),
                ex=payload.duration_s,
            )
        except (RedisError, OSError):
            pass

    if target == settings.INSTANCE_ID:
        health_toggle_state["is_failing"] = True
        health_toggle_state["fail_until"] = fail_until
        health_toggle_state["reason"] = reason

    return HealthToggleResponse(
        status="failing_simulated",
        message=f"Target {target} /api/health will return 503 for {payload.duration_s}s",
        instance_id=settings.INSTANCE_ID,
        target=target,
        acted_by=settings.INSTANCE_ID,
        duration_s=payload.duration_s,
        expires_at=datetime.fromtimestamp(fail_until, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    )
