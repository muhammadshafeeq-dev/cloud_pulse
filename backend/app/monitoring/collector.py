"""Background metrics batch collector flushing to Redis pipelines (Section 4.2).

Drains `metrics_queue` and `db_metrics_queue` every 1 second and writes:
- Per-instance, per-second hashes `cp:m:{instance}:{epoch}` (TTL 3600 s)
- Capped Redis Stream `cp:events` (MAXLEN ~ 5000)
- Per-instance, per-second DB hashes `cp:db:{instance}:{epoch}` (TTL 3600 s)
- Capped slow-query list `cp:db:slow` (100 entries, TTL 3600 s)

Fails open if Redis is unavailable: drops the batch, increments `metrics_dropped`,
and never crashes or blocks HTTP requests.
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections import defaultdict
from typing import Any, Dict, List, Tuple

from redis.exceptions import RedisError

from backend.app.cache.redis_client import get_redis
from backend.app.core.config import settings
from backend.app.monitoring import middleware
from backend.app.monitoring.buckets import BUCKET_FIELDS, bucket_field_for_ms

logger = logging.getLogger(__name__)

METRIC_TTL_S = 3600
EVENTS_STREAM_KEY = "cp:events"
EVENTS_MAXLEN = 5000
DB_SLOW_LIST_KEY = "cp:db:slow"
LIVE_PUBSUB_CHANNEL = "cp:live"

# Small local cache of (min, max) per (instance_id, epoch) for the last few seconds
_minmax_cache: Dict[Tuple[str, int], Tuple[float, float]] = {}


def _drain_queue(q: asyncio.Queue, max_items: int = 2000) -> List[Any]:
    items: List[Any] = []
    for _ in range(max_items):
        try:
            items.append(q.get_nowait())
        except asyncio.QueueEmpty:
            break
    return items


async def flush_metrics_once() -> int:
    """Drain one batch from queues and flush to Redis. Returns number of request events flushed."""
    req_batch = _drain_queue(middleware.metrics_queue)
    db_batch = _drain_queue(middleware.db_metrics_queue)

    if not req_batch and not db_batch:
        return 0

    client = get_redis()
    if client is None:
        middleware.metrics_dropped += len(req_batch)
        middleware.db_metrics_dropped += len(db_batch)
        return 0

    # Aggregate request metrics per (instance_id, ts_epoch) in Python
    req_agg: Dict[Tuple[str, int], Dict[str, Any]] = {}
    workload_events: List[middleware.RequestMetricEvent] = []
    infra_count = 0

    for ev in req_batch:
        if ev.is_infra:
            infra_count += 1
            continue

        workload_events.append(ev)
        key = (ev.instance_id, ev.ts_epoch)
        bucket = req_agg.get(key)
        if bucket is None:
            bucket = {
                "total": 0,
                "ok": 0,
                "err": 0,
                "lat_sum": 0.0,
                "lat_min": ev.duration_ms,
                "lat_max": ev.duration_ms,
                "cache_hit": 0,
                "cache_miss": 0,
                "cache_bypass": 0,
                "hist": defaultdict(int),
            }
            req_agg[key] = bucket

        bucket["total"] += 1
        if ev.status < 400:
            bucket["ok"] += 1
        else:
            bucket["err"] += 1
        bucket["lat_sum"] += ev.duration_ms
        if ev.duration_ms < bucket["lat_min"]:
            bucket["lat_min"] = ev.duration_ms
        if ev.duration_ms > bucket["lat_max"]:
            bucket["lat_max"] = ev.duration_ms

        c_field = f"cache_{ev.cache_status}"
        if c_field in bucket:
            bucket[c_field] += 1

        bucket["hist"][bucket_field_for_ms(ev.duration_ms)] += 1

    # Aggregate DB query metrics per ts_epoch
    db_agg: Dict[int, Dict[str, Any]] = {}
    slow_queries: List[middleware.DbQueryMetricEvent] = []
    for db_ev in db_batch:
        ep = db_ev.ts_epoch
        b = db_agg.get(ep)
        if b is None:
            b = {
                "queries": 0,
                "ok": 0,
                "failures": 0,
                "dur_sum": 0.0,
                "slow_count": 0,
                "ops": defaultdict(int),
            }
            db_agg[ep] = b
        b["queries"] += 1
        if db_ev.success:
            b["ok"] += 1
        else:
            b["failures"] += 1
        b["dur_sum"] += db_ev.duration_ms
        if db_ev.is_slow:
            b["slow_count"] += 1
            slow_queries.append(db_ev)
        b["ops"][f"op_{db_ev.operation}"] += 1

    try:
        pipe = client.pipeline(transaction=False)

        if infra_count > 0:
            pipe.incrby("cp:infra:total", infra_count)
            pipe.expire("cp:infra:total", METRIC_TTL_S)

        for (inst_id, epoch), data in req_agg.items():
            rkey = f"cp:m:{inst_id}:{epoch}"
            prev_min, prev_max = _minmax_cache.get((inst_id, epoch), (data["lat_min"], data["lat_max"]))
            new_min = min(prev_min, data["lat_min"])
            new_max = max(prev_max, data["lat_max"])
            _minmax_cache[(inst_id, epoch)] = (new_min, new_max)

            pipe.hincrby(rkey, "total", data["total"])
            if data["ok"]:
                pipe.hincrby(rkey, "ok", data["ok"])
            if data["err"]:
                pipe.hincrby(rkey, "err", data["err"])
            pipe.hincrbyfloat(rkey, "lat_sum", round(data["lat_sum"], 4))
            pipe.hset(rkey, mapping={"lat_min": str(new_min), "lat_max": str(new_max)})

            for c_field in ("cache_hit", "cache_miss", "cache_bypass"):
                if data[c_field]:
                    pipe.hincrby(rkey, c_field, data[c_field])

            for bfield, bcount in data["hist"].items():
                pipe.hincrby(rkey, bfield, bcount)

            pipe.expire(rkey, METRIC_TTL_S)

        for ev in workload_events[-100:]:  # bound single-flush stream additions
            pipe.xadd(
                EVENTS_STREAM_KEY,
                {
                    "request_id": ev.request_id,
                    "ts": ev.ts_iso,
                    "method": ev.method,
                    "path": ev.route,
                    "status": str(ev.status),
                    "duration_ms": str(ev.duration_ms),
                    "instance_id": ev.instance_id,
                    "cache_status": ev.cache_status,
                    "db_status": ev.db_status,
                    "run_id": ev.run_id or "",
                },
                maxlen=EVENTS_MAXLEN,
                approximate=True,
            )

        for ep, db_data in db_agg.items():
            dkey = f"cp:db:{settings.INSTANCE_ID}:{ep}"
            pipe.hincrby(dkey, "queries", db_data["queries"])
            if db_data["ok"]:
                pipe.hincrby(dkey, "ok", db_data["ok"])
            if db_data["failures"]:
                pipe.hincrby(dkey, "failures", db_data["failures"])
            pipe.hincrbyfloat(dkey, "dur_sum", round(db_data["dur_sum"], 4))
            if db_data["slow_count"]:
                pipe.hincrby(dkey, "slow_count", db_data["slow_count"])
            for op_key, op_val in db_data["ops"].items():
                pipe.hincrby(dkey, op_key, op_val)
            pipe.expire(dkey, METRIC_TTL_S)

        for sq in slow_queries[-20:]:
            pipe.lpush(
                DB_SLOW_LIST_KEY,
                json.dumps(
                    {
                        "ts": sq.ts_iso,
                        "operation": sq.operation,
                        "duration_ms": sq.duration_ms,
                        "sql": sq.sql_truncated or "",
                    }
                ),
            )
        if slow_queries:
            pipe.ltrim(DB_SLOW_LIST_KEY, 0, 99)
            pipe.expire(DB_SLOW_LIST_KEY, METRIC_TTL_S)

        if workload_events:
            # Per-run counters when X-CloudPulse-Run-Id is present
            run_agg: Dict[str, Dict[str, Any]] = {}
            for ev in workload_events:
                if not ev.run_id:
                    continue
                ra = run_agg.setdefault(
                    ev.run_id,
                    {
                        "total": 0,
                        "ok": 0,
                        "err": 0,
                        "lat_sum": 0.0,
                        "cache_hits": 0,
                        "cache_misses": 0,
                        "db_queries": 0,
                        "db_dur_sum": 0.0,
                        "inst": defaultdict(int),
                    },
                )
                ra["total"] += 1
                if ev.status < 400:
                    ra["ok"] += 1
                else:
                    ra["err"] += 1
                ra["lat_sum"] += ev.duration_ms
                if ev.cache_status == "hit":
                    ra["cache_hits"] += 1
                elif ev.cache_status == "miss":
                    ra["cache_misses"] += 1
                ra["db_queries"] += ev.db_queries
                ra["db_dur_sum"] += ev.db_dur_ms
                ra["inst"][ev.instance_id] += 1

            for rid, ra in run_agg.items():
                rmeta = f"cp:run:{rid}:meta"
                rinst = f"cp:run:{rid}:inst"
                pipe.hincrby(rmeta, "total", ra["total"])
                if ra["ok"]:
                    pipe.hincrby(rmeta, "ok", ra["ok"])
                if ra["err"]:
                    pipe.hincrby(rmeta, "err", ra["err"])
                pipe.hincrbyfloat(rmeta, "lat_sum", round(ra["lat_sum"], 4))
                if ra["cache_hits"]:
                    pipe.hincrby(rmeta, "cache_hits", ra["cache_hits"])
                if ra["cache_misses"]:
                    pipe.hincrby(rmeta, "cache_misses", ra["cache_misses"])
                if ra["db_queries"]:
                    pipe.hincrby(rmeta, "db_queries", ra["db_queries"])
                if ra["db_dur_sum"] > 0:
                    pipe.hincrbyfloat(rmeta, "db_dur_sum", round(ra["db_dur_sum"], 4))
                pipe.expire(rmeta, 86400)

                for iid, icount in ra["inst"].items():
                    pipe.hincrby(rinst, iid, icount)
                pipe.expire(rinst, 86400)

            cap = max(1, settings.MAX_LIVE_EVENTS_PER_SECOND)
            sampled_slice = workload_events[-cap:]
            live_payload = {
                "type": "events_batch",
                "instance_id": settings.INSTANCE_ID,
                "total_in_batch": len(workload_events),
                "items": [
                    {
                        "request_id": ev.request_id,
                        "ts": ev.ts_iso,
                        "method": ev.method,
                        "path": ev.route,
                        "status": ev.status,
                        "duration_ms": ev.duration_ms,
                        "instance_id": ev.instance_id,
                        "cache_status": ev.cache_status if ev.cache_status in ("hit", "miss", "bypass") else None,
                        "db_status": ev.db_status if ev.db_status in ("ok", "slow", "error") else None,
                        "run_id": ev.run_id or None,
                    }
                    for ev in sampled_slice
                ],
            }
            pipe.publish(LIVE_PUBSUB_CHANNEL, json.dumps(live_payload))

        await pipe.execute()

        # Prune stale _minmax_cache entries older than 30 seconds
        if len(_minmax_cache) > 200:
            cutoff = max(e for _, e in _minmax_cache) - 30
            for k in [k for k in _minmax_cache if k[1] < cutoff]:
                _minmax_cache.pop(k, None)

        return len(workload_events)
    except (RedisError, OSError) as exc:
        middleware.metrics_dropped += len(req_batch)
        middleware.db_metrics_dropped += len(db_batch)
        logger.warning("Metrics flush failed open (dropped %d): %s", len(req_batch), exc)
        return 0


async def run_collector_loop() -> None:
    """Periodic 1-second background collector task."""
    while True:
        try:
            await asyncio.sleep(1.0)
            await flush_metrics_once()
        except asyncio.CancelledError:
            await flush_metrics_once()
            raise
        except Exception as exc:
            logger.error("Unexpected collector error: %s", exc)
