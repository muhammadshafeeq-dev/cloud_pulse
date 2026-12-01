"""Background instance heartbeat writer (Section 4.2).

Writes `cp:instance:{INSTANCE_ID}` every 5 seconds with a 15-second TTL.
If an instance stops, its key expires after 15 s and `/api/instances` omits it
or reports it offline.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
from datetime import datetime, timezone
from typing import Optional

import psutil
from redis.exceptions import RedisError

from backend.app.api.health import (
    CACHED_EC2_ID,
    CACHED_HOSTNAME,
    PROCESS_START_TIME,
    health_toggle_state,
)
from backend.app.cache.redis_client import get_redis
from backend.app.core.config import settings
from backend.app.monitoring import middleware

logger = logging.getLogger(__name__)

HEARTBEAT_INTERVAL_S = 5.0
HEARTBEAT_TTL_S = 15


def _detect_container_id() -> Optional[str]:
    """Read Docker container ID from /proc/self/cgroup or HOSTNAME if in a container."""
    try:
        with open("/proc/self/cgroup", "r", encoding="utf-8") as fh:
            for line in fh:
                part = line.strip().rsplit("/", 1)[-1]
                if len(part) >= 12 and all(c in "0123456789abcdef" for c in part[:12]):
                    return part[:12]
    except OSError:
        pass
    # Docker sets HOSTNAME to the 12-char container ID by default
    host = os.environ.get("HOSTNAME", "")
    if len(host) == 12 and all(c in "0123456789abcdef" for c in host):
        return host
    return None


CONTAINER_ID = _detect_container_id()


async def sync_health_toggle_once() -> bool:
    """Refresh this instance's local health-toggle state from Redis (`cp:health_toggle:{id}`)."""
    client = get_redis()
    if client is None:
        return False

    key = f"cp:health_toggle:{settings.INSTANCE_ID}"
    try:
        raw = await client.get(key)
        if raw is None:
            health_toggle_state["is_failing"] = False
            health_toggle_state["fail_until"] = 0.0
            return False
        data = json.loads(raw)
        health_toggle_state["is_failing"] = True
        health_toggle_state["fail_until"] = float(data.get("fail_until", time.time() + 60))
        health_toggle_state["reason"] = data.get("reason", "Simulated backend target failure")
        return True
    except (RedisError, OSError, json.JSONDecodeError, ValueError):
        return False


async def run_health_toggle_sync_loop() -> None:
    """Poll `cp:health_toggle:{INSTANCE_ID}` once per second so /api/health stays I/O-free."""
    while True:
        try:
            await sync_health_toggle_once()
            await asyncio.sleep(1.0)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.error("Unexpected health-toggle sync error: %s", exc)
            await asyncio.sleep(1.0)


async def write_heartbeat_once() -> bool:
    """Write this instance's heartbeat JSON to `cp:instance:{id}` with TTL 15s."""
    client = get_redis()
    if client is None:
        return False

    now = time.time()
    is_forced_unhealthy = (
        health_toggle_state["is_failing"] and now < health_toggle_state["fail_until"]
    )
    remaining_s = max(0, int(health_toggle_state["fail_until"] - now)) if is_forced_unhealthy else None
    payload = {
        "id": settings.INSTANCE_ID,
        "hostname": CACHED_HOSTNAME,
        "container_id": CONTAINER_ID,
        "port": settings.PORT,
        "ec2_instance_id": CACHED_EC2_ID,
        "status": "unhealthy_forced" if is_forced_unhealthy else "healthy",
        "uptime_s": round(now - PROCESS_START_TIME, 1),
        "requests_count": middleware.requests_processed,
        "cpu_percent": round(psutil.cpu_percent(interval=None), 1),
        "last_heartbeat": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "health_override": is_forced_unhealthy,
        "remaining_s": remaining_s,
    }

    try:
        await client.set(
            f"cp:instance:{settings.INSTANCE_ID}",
            json.dumps(payload),
            ex=HEARTBEAT_TTL_S,
        )
        return True
    except (RedisError, OSError) as exc:
        logger.warning("Heartbeat write failed: %s", exc)
        return False


async def run_heartbeat_loop() -> None:
    """Prime psutil and write heartbeat every 5 seconds."""
    psutil.cpu_percent(interval=None)
    while True:
        try:
            await write_heartbeat_once()
            await asyncio.sleep(HEARTBEAT_INTERVAL_S)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.error("Unexpected heartbeat error: %s", exc)
            await asyncio.sleep(HEARTBEAT_INTERVAL_S)
