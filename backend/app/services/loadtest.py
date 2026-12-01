"""Load-test controller service driving Locust over private REST API (Section 6)."""

from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple
from uuid import UUID

import httpx
from fastapi import HTTPException, status
from redis.exceptions import RedisError
from sqlalchemy import delete, func, select

from backend.app.cache.redis_client import get_redis
from backend.app.core.config import settings
from backend.app.database.session import async_session_factory
from backend.app.models.load_test import LoadTestResult, LoadTestRun
from backend.app.models.test_record import TestRecord
from backend.app.monitoring.collector import LIVE_PUBSUB_CHANNEL
from backend.app.monitoring.reader import iso_now
from backend.app.schemas.loadtest import (
    AllowedEndpoint,
    AllowedEndpointList,
    LoadTestConfigResponse,
    LoadTestDefaults,
    LoadTestLimits,
    LoadTestLiveRun,
    LoadTestResultsResponse,
    LoadTestRunResponse,
    LoadTestStartRequest,
    LoadTestStartResponse,
    LoadTestStatusResponse,
    LoadTestStopResponse,
    LoadTestTimeseries,
    Scenario,
    TimeseriesPoint,
)

logger = logging.getLogger(__name__)

ALLOWED_ENDPOINTS: Dict[str, List[str]] = {
    "/api/health": ["GET"],
    "/api/data": ["GET"],
    "/api/data/cached": ["GET"],
    "/api/data/uncached": ["GET"],
    "/api/test-records": ["GET", "POST"],
}

SCENARIOS: List[Scenario] = [
    "health_baseline",
    "read_heavy",
    "cached_vs_uncached",
    "crud_mixed",
]

LOCK_KEY = "cp:lock:loadtest"
COOLDOWN_KEY = "cp:cooldown:loadtest"


class LoadTestService:
    """Enforces safety limits, drives Locust, and persists run results."""

    def __init__(self) -> None:
        self._active_run: Optional[LoadTestLiveRun] = None
        self._monitor_task: Optional[asyncio.Task] = None
        self._stop_requested: bool = False
        self._stop_reason: Optional[str] = None
        self._last_stats: Dict[str, Any] = {}
        self._rps_peak: float = 0.0
        self._timeseries: List[TimeseriesPoint] = []
        self._compare_queue: Optional[Tuple[LoadTestStartRequest, UUID]] = None

    def get_config(self) -> LoadTestConfigResponse:
        return LoadTestConfigResponse(
            target_host=settings.LOAD_TEST_TARGET_HOST,
            scenarios=SCENARIOS,
            endpoints=AllowedEndpointList(
                items=[
                    AllowedEndpoint(endpoint=ep, methods=methods)  # type: ignore[arg-type]
                    for ep, methods in ALLOWED_ENDPOINTS.items()
                ]
            ),
            limits=LoadTestLimits(
                max_users=settings.MAX_SIMULATED_USERS,
                max_spawn_rate=settings.MAX_SPAWN_RATE,
                max_duration_s=settings.MAX_TEST_DURATION_SECONDS,
                max_concurrent_runs=1,
                cooldown_s=settings.LOAD_TEST_COOLDOWN_SECONDS,
            ),
            defaults=LoadTestDefaults(
                users=20,
                spawn_rate=5,
                duration_s=60,
                cache_enabled=True,
            ),
        )

    def _validate_request(self, req: LoadTestStartRequest) -> None:
        allowed_methods = ALLOWED_ENDPOINTS.get(req.endpoint)
        if allowed_methods is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Endpoint '{req.endpoint}' is not on the load-test allowlist.",
            )
        if req.method not in allowed_methods:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Method '{req.method}' is not allowed for '{req.endpoint}'. Allowed: {allowed_methods}",
            )
        if req.users > settings.MAX_SIMULATED_USERS:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"users ({req.users}) exceeds server limit ({settings.MAX_SIMULATED_USERS}).",
            )
        if req.spawn_rate > settings.MAX_SPAWN_RATE:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"spawn_rate ({req.spawn_rate}) exceeds server limit ({settings.MAX_SPAWN_RATE}).",
            )
        if req.duration_s > settings.MAX_TEST_DURATION_SECONDS:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"duration_s ({req.duration_s}) exceeds server limit ({settings.MAX_TEST_DURATION_SECONDS}).",
            )

    async def _acquire_lock(self, run_id: UUID, ttl_s: int) -> None:
        if self._active_run is not None and self._active_run.status in ("starting", "running", "stopping"):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A load test is already running. Stop it or wait for completion.",
            )

        client = get_redis()
        if client is not None:
            try:
                if await client.get(COOLDOWN_KEY) is not None:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="Load tester is in cooldown. Please wait a few seconds.",
                    )
                acquired = await client.set(LOCK_KEY, str(run_id), nx=True, ex=ttl_s)
                if not acquired:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="A load test lock is already held by another process.",
                    )
            except HTTPException:
                raise
            except (RedisError, OSError) as exc:
                logger.warning("Load test Redis lock check failed open: %s", exc)

    async def _release_lock(self) -> None:
        client = get_redis()
        if client is not None:
            try:
                await client.unlink(LOCK_KEY)
                if settings.LOAD_TEST_COOLDOWN_SECONDS > 0:
                    await client.set(COOLDOWN_KEY, "1", ex=settings.LOAD_TEST_COOLDOWN_SECONDS)
            except (RedisError, OSError):
                pass

    async def _publish_ws_update(self, run: Optional[LoadTestLiveRun]) -> None:
        client = get_redis()
        if client is None:
            return
        payload = {
            "type": "loadtest_update",
            "ts": iso_now().strftime("%Y-%m-%dT%H:%M:%SZ"),
            "run": run.model_dump(mode="json") if run else None,
        }
        try:
            await client.publish(LIVE_PUBSUB_CHANNEL, json.dumps(payload))
        except (RedisError, OSError):
            pass

    async def _read_run_redis_counters(self, run_id: UUID) -> Dict[str, Any]:
        client = get_redis()
        if client is None:
            return {}
        try:
            meta = await client.hgetall(f"cp:run:{run_id}:meta") or {}
            inst_raw = await client.hgetall(f"cp:run:{run_id}:inst") or {}
            per_inst = {k: int(v) for k, v in inst_raw.items()}
            total = int(meta.get("total", 0) or 0)
            lat_sum = float(meta.get("lat_sum", 0.0) or 0.0)
            db_q = int(meta.get("db_queries", 0) or 0)
            db_dur = float(meta.get("db_dur_sum", 0.0) or 0.0)
            return {
                "server_total": total,
                "server_avg_ms": round(lat_sum / total, 2) if total > 0 else None,
                "cache_hits": int(meta.get("cache_hits", 0) or 0),
                "cache_misses": int(meta.get("cache_misses", 0) or 0),
                "db_queries": db_q,
                "db_avg_ms": round(db_dur / db_q, 2) if db_q > 0 else 0.0,
                "per_instance": per_inst or None,
            }
        except (RedisError, OSError):
            return {}

    async def start_run(
        self,
        req: LoadTestStartRequest,
        comparison_group_id: Optional[UUID] = None,
    ) -> LoadTestStartResponse:
        self._validate_request(req)
        run_id = uuid.uuid4()
        await self._acquire_lock(run_id, ttl_s=req.duration_s + 30)

        now = iso_now()
        try:
            factory = async_session_factory()
            async with factory() as session:
                db_run = LoadTestRun(
                    id=run_id,
                    scenario=req.scenario,
                    endpoint=req.endpoint,
                    method=req.method,
                    users=req.users,
                    spawn_rate=req.spawn_rate,
                    duration_s=req.duration_s,
                    cache_enabled=req.cache_enabled,
                    comparison_group_id=comparison_group_id,
                    status="running",
                    started_at=now,
                    config={
                        "target_host": settings.LOAD_TEST_TARGET_HOST,
                        "scenario": req.scenario,
                        "cache_enabled": req.cache_enabled,
                    },
                )
                session.add(db_run)
                await session.commit()
        except Exception as exc:
            await self._release_lock()
            logger.error("Failed to create LoadTestRun row: %s", exc)
            raise HTTPException(status_code=500, detail="Failed to initialize load test run.")

        # Trigger Locust controller
        try:
            async with httpx.AsyncClient(base_url=settings.LOCUST_API_URL, timeout=5.0) as hc:
                resp = await hc.post(
                    "/swarm",
                    json={
                        "run_id": str(run_id),
                        "scenario": req.scenario,
                        "endpoint": req.endpoint,
                        "method": req.method,
                        "users": req.users,
                        "spawn_rate": req.spawn_rate,
                        "cache_enabled": req.cache_enabled,
                    },
                )
                if resp.status_code >= 400:
                    raise RuntimeError(f"Locust returned {resp.status_code}: {resp.text}")
        except Exception as exc:
            logger.error("Locust /swarm failed: %s", exc)
            await self._mark_run_failed(run_id, "Locust controller unreachable")
            await self._release_lock()
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Load generator (Locust) is unavailable.",
            )

        self._stop_requested = False
        self._stop_reason = None
        self._last_stats = {}
        self._rps_peak = 0.0
        self._timeseries = []
        self._active_run = LoadTestLiveRun(
            id=run_id,
            status="running",
            scenario=req.scenario,
            endpoint=req.endpoint,
            method=req.method,
            users=req.users,
            spawn_rate=req.spawn_rate,
            duration_s=req.duration_s,
            cache_enabled=req.cache_enabled,
            comparison_group_id=comparison_group_id,
            started_at=now,
            elapsed_s=0.0,
            current_users=0,
            current_rps=0.0,
            total_requests=0,
            successful_requests=0,
            failed_requests=0,
        )
        await self._publish_ws_update(self._active_run)

        self._monitor_task = asyncio.create_task(
            self._monitor_loop(run_id, req),
            name=f"cp-loadtest-{run_id}",
        )

        return LoadTestStartResponse(run_id=run_id, status="running", started_at=now)

    async def start_compare(self, req: LoadTestStartRequest) -> LoadTestStartResponse:
        """Start sequential uncached -> cached comparison runs sharing comparison_group_id."""
        self._validate_request(req)
        group_id = uuid.uuid4()
        uncached_req = req.model_copy(update={"cache_enabled": False})
        cached_req = req.model_copy(update={"cache_enabled": True})
        self._compare_queue = (cached_req, group_id)
        try:
            return await self.start_run(uncached_req, comparison_group_id=group_id)
        except Exception:
            self._compare_queue = None
            raise

    async def stop_run(self, reason: str = "manual_stop") -> LoadTestStopResponse:
        if self._active_run is None or self._active_run.status not in ("starting", "running"):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No active load test running.")

        self._stop_requested = True
        self._stop_reason = reason
        self._compare_queue = None  # cancel queued compare run on manual stop
        self._active_run.status = "stopping"
        run_id = self._active_run.id

        try:
            async with httpx.AsyncClient(base_url=settings.LOCUST_API_URL, timeout=5.0) as hc:
                await hc.post("/stop")
        except Exception as exc:
            logger.warning("Locust /stop failed: %s", exc)

        return LoadTestStopResponse(run_id=run_id, status="stopping", stop_reason=reason)

    def get_status(self) -> LoadTestStatusResponse:
        running = self._active_run is not None and self._active_run.status in ("starting", "running", "stopping")
        return LoadTestStatusResponse(running=running, run=self._active_run)

    async def get_results(self, page: int = 1, limit: int = 10) -> LoadTestResultsResponse:
        factory = async_session_factory()
        async with factory() as session:
            total = int((await session.execute(select(func.count()).select_from(LoadTestRun))).scalar_one())
            offset = (page - 1) * limit
            runs = (
                await session.execute(
                    select(LoadTestRun).order_by(LoadTestRun.started_at.desc()).offset(offset).limit(limit)
                )
            ).scalars().all()

            items: List[LoadTestRunResponse] = []
            for r in runs:
                res_obj = r.results[0] if r.results else None
                run_resp = LoadTestRunResponse.model_validate(r)
                if res_obj is not None:
                    run_resp.result = run_resp.result  # populated via schema validation
                    from backend.app.schemas.loadtest import LoadTestResultResponse

                    run_resp.result = LoadTestResultResponse.model_validate(res_obj)
                items.append(run_resp)

            return LoadTestResultsResponse(items=items, total=total, page=page, limit=limit)

    async def _mark_run_failed(self, run_id: UUID, reason: str) -> None:
        factory = async_session_factory()
        async with factory() as session:
            db_run = (await session.execute(select(LoadTestRun).where(LoadTestRun.id == run_id))).scalar_one_or_none()
            if db_run:
                db_run.status = "failed"
                db_run.stop_reason = reason
                db_run.ended_at = iso_now()
                await session.commit()

    async def _monitor_loop(self, run_id: UUID, req: LoadTestStartRequest) -> None:
        t0 = time.monotonic()
        watchdog_limit = req.duration_s + 15.0
        last_ts_sample = -5.0
        final_status = "completed"
        stop_reason = "duration_completed"

        try:
            async with httpx.AsyncClient(base_url=settings.LOCUST_API_URL, timeout=4.0) as hc:
                while True:
                    await asyncio.sleep(2.0)
                    elapsed = time.monotonic() - t0

                    if self._stop_requested:
                        final_status = "stopped"
                        stop_reason = self._stop_reason or "manual_stop"
                        break

                    if elapsed >= req.duration_s:
                        try:
                            await hc.post("/stop")
                        except Exception:
                            pass
                        final_status = "completed"
                        stop_reason = "duration_completed"
                        break

                    if elapsed >= watchdog_limit:
                        try:
                            await hc.post("/stop")
                        except Exception:
                            pass
                        final_status = "stopped"
                        stop_reason = "watchdog_timeout"
                        break

                    try:
                        resp = await hc.get("/stats/requests")
                        if resp.status_code == 200:
                            st = resp.json()
                            self._last_stats = st
                            if st.get("state") in ("stopped", "ready") and elapsed > 4.0:
                                final_status = "stopped"
                                stop_reason = "locust_stopped"
                                break
                    except Exception as exc:
                        logger.warning("Locust stats poll failed: %s", exc)
                        final_status = "failed"
                        stop_reason = "locust_unreachable"
                        break

                    redis_run = await self._read_run_redis_counters(run_id)
                    tot_req = int(self._last_stats.get("total_requests", 0) or 0)
                    fail_req = int(self._last_stats.get("failed_requests", 0) or 0)
                    cur_rps = float(self._last_stats.get("current_rps", 0.0) or 0.0)
                    self._rps_peak = max(self._rps_peak, cur_rps)
                    client_avg = float(self._last_stats.get("avg_response_time", 0.0) or 0.0)
                    server_avg = redis_run.get("server_avg_ms")

                    if self._active_run:
                        self._active_run.elapsed_s = round(elapsed, 1)
                        self._active_run.current_users = int(self._last_stats.get("user_count", 0) or 0)
                        self._active_run.current_rps = cur_rps
                        self._active_run.total_requests = tot_req
                        self._active_run.successful_requests = max(0, tot_req - fail_req)
                        self._active_run.failed_requests = fail_req
                        self._active_run.client_avg_ms = client_avg
                        self._active_run.server_avg_ms = server_avg
                        self._active_run.cache_hits = redis_run.get("cache_hits", 0)
                        self._active_run.cache_misses = redis_run.get("cache_misses", 0)
                        await self._publish_ws_update(self._active_run)

                    if elapsed - last_ts_sample >= 5.0 and len(self._timeseries) < 120:
                        last_ts_sample = elapsed
                        self._timeseries.append(
                            TimeseriesPoint(
                                t_s=int(elapsed),
                                users=int(self._last_stats.get("user_count", 0) or 0),
                                rps=cur_rps,
                                client_avg_ms=client_avg,
                                server_avg_ms=server_avg,
                                failures=fail_req,
                            )
                        )
        except asyncio.CancelledError:
            final_status = "stopped"
            stop_reason = "controller_shutdown"
        finally:
            await self._finalize_run(run_id, req, final_status, stop_reason, time.monotonic() - t0)

    async def _finalize_run(
        self,
        run_id: UUID,
        req: LoadTestStartRequest,
        final_status: str,
        stop_reason: str,
        elapsed_s: float,
    ) -> None:
        # Give collector 1s to flush in-flight run counters
        await asyncio.sleep(1.0)
        redis_run = await self._read_run_redis_counters(run_id)
        ended_at = iso_now()

        tot_req = int(self._last_stats.get("total_requests", 0) or 0)
        dur = max(1.0, elapsed_s)
        ts_payload = LoadTestTimeseries(interval_s=5, items=self._timeseries).model_dump(mode="json")

        try:
            factory = async_session_factory()
            async with factory() as session:
                db_run = (
                    await session.execute(select(LoadTestRun).where(LoadTestRun.id == run_id))
                ).scalar_one_or_none()
                if db_run:
                    db_run.status = final_status
                    db_run.stop_reason = stop_reason
                    db_run.ended_at = ended_at

                db_result = LoadTestResult(
                    run_id=run_id,
                    totals=tot_req,
                    avg_ms=float(self._last_stats.get("avg_response_time", 0.0) or 0.0),
                    min_ms=float(self._last_stats.get("min_response_time", 0.0) or 0.0),
                    max_ms=float(self._last_stats.get("max_response_time", 0.0) or 0.0),
                    p50_ms=float(self._last_stats.get("p50", 0.0) or 0.0),
                    p95_ms=float(self._last_stats.get("p95", 0.0) or 0.0),
                    p99_ms=float(self._last_stats.get("p99", 0.0) or 0.0),
                    rps_avg=round(tot_req / dur, 2),
                    rps_peak=round(self._rps_peak, 2),
                    per_instance=redis_run.get("per_instance"),
                    cache_hits=int(redis_run.get("cache_hits", 0) or 0),
                    cache_misses=int(redis_run.get("cache_misses", 0) or 0),
                    db_queries=int(redis_run.get("db_queries", 0) or 0),
                    db_avg_ms=float(redis_run.get("db_avg_ms", 0.0) or 0.0),
                    timeseries=ts_payload,
                )
                session.add(db_result)

                # Clean up crud_mixed records tagged source=load_test
                if req.scenario == "crud_mixed":
                    await session.execute(delete(TestRecord).where(TestRecord.source == "load_test"))

                await session.commit()
        except Exception as exc:
            logger.error("Failed to persist LoadTestResult for %s: %s", run_id, exc)

        if self._active_run:
            self._active_run.status = final_status  # type: ignore[assignment]
            await self._publish_ws_update(self._active_run)
        self._active_run = None
        await self._release_lock()

        # Trigger second half of sequential compare if queued
        if self._compare_queue is not None and final_status == "completed":
            next_req, group_id = self._compare_queue
            self._compare_queue = None
            try:
                client = get_redis()
                if client is not None:
                    await client.unlink(COOLDOWN_KEY)
                await self.start_run(next_req, comparison_group_id=group_id)
            except Exception as exc:
                logger.error("Failed to start second compare run: %s", exc)

    async def shutdown(self) -> None:
        """Stop active Locust test cleanly when the backend shuts down."""
        self._compare_queue = None
        if self._active_run is not None:
            try:
                await self.stop_run(reason="controller_shutdown")
            except Exception:
                pass
        if self._monitor_task is not None and not self._monitor_task.done():
            self._monitor_task.cancel()
            await asyncio.gather(self._monitor_task, return_exceptions=True)


loadtest_service = LoadTestService()
