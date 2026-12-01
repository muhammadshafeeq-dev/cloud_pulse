"""Shared Redis metrics reader for /api/instances, /api/metrics*, and WebSockets."""

from __future__ import annotations

import json
import logging
import time
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from redis.exceptions import RedisError
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.cache.redis_client import get_redis, ping_redis
from backend.app.cache.service import CACHE_HITS_KEY, CACHE_MISSES_KEY, CACHE_PREFIX
from backend.app.database.native import get_pg_native_stats
from backend.app.monitoring.buckets import BUCKET_FIELDS, estimate_percentile, merge_bucket_counts
from backend.app.monitoring.collector import DB_SLOW_LIST_KEY
from backend.app.schemas.metric import (
    CacheAppMetrics,
    CacheBucket,
    CacheMetrics,
    CacheSeries,
    ClusterMetrics,
    DatabaseMetrics,
    DbAppMetrics,
    DbBucket,
    DbOperations,
    DbSeries,
    InstanceList,
    InstanceMetrics,
    InstanceRequestStats,
    PgNativeMetrics,
    RangeLabel,
    RedisNativeMetrics,
    RequestsBucket,
    SlowQuery,
    SlowQueryList,
)

logger = logging.getLogger(__name__)

RANGE_CONFIG: Dict[RangeLabel, Tuple[int, int]] = {
    "5m": (300, 5),
    "15m": (900, 15),
    "1h": (3600, 60),
}


def iso_now() -> datetime:
    return datetime.now(timezone.utc)


def _epoch_to_dt(epoch_s: int) -> datetime:
    return datetime.fromtimestamp(epoch_s, tz=timezone.utc)


async def _scan_keys(client: Any, pattern: str) -> List[str]:
    keys: List[str] = []
    cursor = 0
    while True:
        cursor, batch = await client.scan(cursor=cursor, match=pattern, count=500)
        keys.extend(batch)
        if cursor == 0:
            break
    return keys


async def _fetch_hashes(client: Any, keys: List[str]) -> List[Tuple[str, Dict[str, Any]]]:
    if not keys:
        return []
    pipe = client.pipeline(transaction=False)
    for k in keys:
        pipe.hgetall(k)
    results = await pipe.execute()
    return [(k, r or {}) for k, r in zip(keys, results)]


async def read_instances() -> List[InstanceMetrics]:
    """Read active instance heartbeats (`cp:instance:*`) and enrich with recent RPS/latency."""
    client = get_redis()
    if client is None:
        return []

    try:
        keys = await _scan_keys(client, "cp:instance:*")
        if not keys:
            return []
        raw_values = await client.mget(*keys)
    except (RedisError, OSError) as exc:
        logger.warning("Failed to read instance heartbeats: %s", exc)
        return []

    now_epoch = int(time.time())
    instances: List[InstanceMetrics] = []

    for raw in raw_values:
        if not raw:
            continue
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            continue

        inst_id = data.get("id")
        if not inst_id:
            continue

        # Compute recent 10s RPS & avg latency from cp:m:{id}:{epoch}
        rps: Optional[float] = None
        avg_ms: Optional[float] = None
        try:
            recent_keys = [f"cp:m:{inst_id}:{ep}" for ep in range(now_epoch - 9, now_epoch + 1)]
            hashes = await _fetch_hashes(client, recent_keys)
            tot = sum(int(h.get("total", 0) or 0) for _, h in hashes)
            lat_sum = sum(float(h.get("lat_sum", 0.0) or 0.0) for _, h in hashes)
            rps = round(tot / 10.0, 2)
            if tot > 0:
                avg_ms = round(lat_sum / tot, 2)
        except (RedisError, OSError):
            pass

        instances.append(
            InstanceMetrics(
                id=inst_id,
                hostname=data.get("hostname"),
                container_id=data.get("container_id"),
                port=data.get("port"),
                ec2_instance_id=data.get("ec2_instance_id"),
                status=data.get("status", "unknown"),
                uptime_s=data.get("uptime_s"),
                requests_count=data.get("requests_count"),
                avg_latency_ms=avg_ms,
                rps=rps,
                cpu_percent=data.get("cpu_percent"),
                last_heartbeat=data.get("last_heartbeat"),
                health_override=data.get("health_override"),
                remaining_s=data.get("remaining_s"),
            )
        )

    instances.sort(key=lambda item: item.id)
    return instances


async def read_request_aggregates(
    range_label: RangeLabel = "15m",
) -> Tuple[ClusterMetrics, List[RequestsBucket], List[InstanceRequestStats], List[CacheBucket]]:
    """Aggregate `cp:m:{instance}:{epoch}` hashes across the requested time window."""
    window_s, bucket_s = RANGE_CONFIG[range_label]
    now_epoch = int(time.time())
    start_epoch = now_epoch - window_s + 1

    client = get_redis()
    instances = await read_instances()
    active_count = sum(1 for i in instances if i.status == "healthy")
    total_count = len(instances) if instances else None

    redis_ok, redis_lat = await ping_redis()

    if client is None or not redis_ok:
        cluster = ClusterMetrics(
            active_backends_count=active_count if instances else None,
            total_backends_count=total_count,
            redis_status="unhealthy",
            redis_latency_ms=None,
        )
        return cluster, [], [], []

    try:
        all_keys = await _scan_keys(client, "cp:m:*")
        in_window: List[Tuple[str, str, int]] = []
        for k in all_keys:
            parts = k.split(":")
            if len(parts) != 4:
                continue
            inst_id = parts[2]
            try:
                ep = int(parts[3])
            except ValueError:
                continue
            if start_epoch <= ep <= now_epoch:
                in_window.append((k, inst_id, ep))

        hashes = await _fetch_hashes(client, [item[0] for item in in_window])
    except (RedisError, OSError) as exc:
        logger.warning("Failed to read request metrics from Redis: %s", exc)
        return (
            ClusterMetrics(redis_status="unhealthy"),
            [],
            [],
            [],
        )

    # Global accumulators
    g_total = 0
    g_ok = 0
    g_err = 0
    g_lat_sum = 0.0
    g_min: Optional[float] = None
    g_max: Optional[float] = None
    g_buckets: Dict[str, int] = {}

    # Per-interval accumulators (aligned to bucket_s)
    slot_data: Dict[int, Dict[str, Any]] = {}
    # Per-instance accumulators
    inst_data: Dict[str, Dict[str, Any]] = {}

    for (key, inst_id, ep), (_, h) in zip(in_window, hashes):
        if not h:
            continue
        tot = int(h.get("total", 0) or 0)
        ok = int(h.get("ok", 0) or 0)
        err = int(h.get("err", 0) or 0)
        lsum = float(h.get("lat_sum", 0.0) or 0.0)
        lmin = float(h["lat_min"]) if "lat_min" in h else None
        lmax = float(h["lat_max"]) if "lat_max" in h else None
        c_hit = int(h.get("cache_hit", 0) or 0)
        c_miss = int(h.get("cache_miss", 0) or 0)
        c_byp = int(h.get("cache_bypass", 0) or 0)

        g_total += tot
        g_ok += ok
        g_err += err
        g_lat_sum += lsum
        if lmin is not None:
            g_min = lmin if g_min is None else min(g_min, lmin)
        if lmax is not None:
            g_max = lmax if g_max is None else max(g_max, lmax)
        merge_bucket_counts(g_buckets, h)

        slot_ep = (ep // bucket_s) * bucket_s
        s = slot_data.setdefault(
            slot_ep,
            {"total": 0, "ok": 0, "err": 0, "lat_sum": 0.0, "hits": 0, "misses": 0, "bypasses": 0, "hist": {}},
        )
        s["total"] += tot
        s["ok"] += ok
        s["err"] += err
        s["lat_sum"] += lsum
        s["hits"] += c_hit
        s["misses"] += c_miss
        s["bypasses"] += c_byp
        merge_bucket_counts(s["hist"], h)

        idata = inst_data.setdefault(
            inst_id,
            {"total": 0, "ok": 0, "err": 0, "lat_sum": 0.0, "hist": {}},
        )
        idata["total"] += tot
        idata["ok"] += ok
        idata["err"] += err
        idata["lat_sum"] += lsum
        merge_bucket_counts(idata["hist"], h)

    # Recent 10s RPS for cluster
    recent_cutoff = now_epoch - 9
    recent_total = sum(
        int(h.get("total", 0) or 0)
        for (_, _, ep), (_, h) in zip(in_window, hashes)
        if ep >= recent_cutoff
    )

    cluster = ClusterMetrics(
        total_requests=g_total,
        success_requests=g_ok,
        failed_requests=g_err,
        rps=round(recent_total / 10.0, 2),
        avg_latency_ms=round(g_lat_sum / g_total, 2) if g_total > 0 else None,
        min_latency_ms=round(g_min, 2) if g_min is not None else None,
        max_latency_ms=round(g_max, 2) if g_max is not None else None,
        p95_latency_ms=estimate_percentile(g_buckets, 0.95),
        active_backends_count=active_count if instances else None,
        total_backends_count=total_count,
        redis_status="healthy",
        redis_latency_ms=redis_lat,
    )

    req_series: List[RequestsBucket] = []
    cache_series: List[CacheBucket] = []
    for sep in sorted(slot_data):
        s = slot_data[sep]
        dt = _epoch_to_dt(sep)
        req_series.append(
            RequestsBucket(
                ts=dt,
                total=s["total"],
                ok=s["ok"],
                error=s["err"],
                avg_ms=round(s["lat_sum"] / s["total"], 2) if s["total"] > 0 else None,
                p95_ms=estimate_percentile(s["hist"], 0.95),
            )
        )
        cache_series.append(
            CacheBucket(
                ts=dt,
                hits=s["hits"],
                misses=s["misses"],
                bypasses=s["bypasses"],
            )
        )

    inst_stats: List[InstanceRequestStats] = []
    for iid in sorted(inst_data):
        idata = inst_data[iid]
        tot = idata["total"]
        inst_stats.append(
            InstanceRequestStats(
                instance_id=iid,
                total=tot,
                ok=idata["ok"],
                error=idata["err"],
                avg_ms=round(idata["lat_sum"] / tot, 2) if tot > 0 else None,
                p95_ms=estimate_percentile(idata["hist"], 0.95),
                rps=round(tot / float(window_s), 2),
            )
        )

    return cluster, req_series, inst_stats, cache_series


async def read_database_metrics(
    session: AsyncSession,
    range_label: RangeLabel = "15m",
) -> Tuple[DatabaseMetrics, List[DbBucket], str, Optional[float]]:
    """Read application-level DB metrics from Redis and native stats from PostgreSQL."""
    window_s, bucket_s = RANGE_CONFIG[range_label]
    now_epoch = int(time.time())
    start_epoch = now_epoch - window_s + 1

    # Check DB health + latency
    db_status = "unhealthy"
    db_latency_ms: Optional[float] = None
    t0 = time.perf_counter()
    try:
        await session.execute(text("SELECT 1"))
        db_latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        db_status = "healthy"
    except Exception:
        db_status = "unhealthy"

    native_dict = await get_pg_native_stats(session)
    pg_native = PgNativeMetrics(**native_dict)

    client = get_redis()
    if client is None:
        return DatabaseMetrics(app=DbAppMetrics(), pg_native=pg_native), [], db_status, db_latency_ms

    try:
        keys = await _scan_keys(client, "cp:db:*")
        in_window: List[Tuple[str, int]] = []
        for k in keys:
            if k == DB_SLOW_LIST_KEY:
                continue
            parts = k.split(":")
            if len(parts) != 4:
                continue
            try:
                ep = int(parts[3])
            except ValueError:
                continue
            if start_epoch <= ep <= now_epoch:
                in_window.append((k, ep))

        hashes = await _fetch_hashes(client, [item[0] for item in in_window])
        raw_slow = await client.lrange(DB_SLOW_LIST_KEY, 0, 19) if hasattr(client, "lrange") else []
    except (RedisError, OSError):
        return DatabaseMetrics(app=DbAppMetrics(), pg_native=pg_native), [], db_status, db_latency_ms

    tot_q = 0
    ok_q = 0
    fail_q = 0
    dur_sum = 0.0
    slow_q = 0
    ops = defaultdict(int)
    slots: Dict[int, Dict[str, Any]] = {}

    for (_, ep), (_, h) in zip(in_window, hashes):
        if not h:
            continue
        q = int(h.get("queries", 0) or 0)
        ok = int(h.get("ok", 0) or 0)
        fl = int(h.get("failures", 0) or 0)
        ds = float(h.get("dur_sum", 0.0) or 0.0)
        sc = int(h.get("slow_count", 0) or 0)

        tot_q += q
        ok_q += ok
        fail_q += fl
        dur_sum += ds
        slow_q += sc
        for op_name in ("SELECT", "INSERT", "UPDATE", "DELETE"):
            ops[op_name.lower()] += int(h.get(f"op_{op_name}", 0) or 0)

        sep = (ep // bucket_s) * bucket_s
        s = slots.setdefault(sep, {"queries": 0, "failures": 0, "dur_sum": 0.0})
        s["queries"] += q
        s["failures"] += fl
        s["dur_sum"] += ds

    slow_items: List[SlowQuery] = []
    for raw_sq in raw_slow:
        try:
            sq = json.loads(raw_sq)
            slow_items.append(SlowQuery(**sq))
        except Exception:
            continue

    app_metrics = DbAppMetrics(
        total_queries=tot_q,
        success_count=ok_q,
        failure_count=fail_q,
        avg_duration_ms=round(dur_sum / tot_q, 2) if tot_q > 0 else None,
        slow_queries_count=slow_q,
        operations=DbOperations(
            select=ops["select"],
            insert=ops["insert"],
            update=ops["update"],
            delete=ops["delete"],
        ),
        slow_queries=SlowQueryList(items=slow_items),
    )

    series = [
        DbBucket(
            ts=_epoch_to_dt(sep),
            queries=s["queries"],
            failures=s["failures"],
            avg_ms=round(s["dur_sum"] / s["queries"], 2) if s["queries"] > 0 else None,
        )
        for sep, s in sorted(slots.items())
    ]

    return DatabaseMetrics(app=app_metrics, pg_native=pg_native), series, db_status, db_latency_ms


async def read_cache_metrics(range_label: RangeLabel = "15m") -> CacheMetrics:
    """Read application cache counters and Redis native INFO stats."""
    client = get_redis()
    if client is None:
        return CacheMetrics(app=CacheAppMetrics(), redis_native=RedisNativeMetrics())

    try:
        hits_raw = await client.get(CACHE_HITS_KEY)
        misses_raw = await client.get(CACHE_MISSES_KEY)
        hits = int(hits_raw or 0)
        misses = int(misses_raw or 0)
        denom = hits + misses
        ratio = round((hits / denom) * 100.0, 2) if denom > 0 else None
        cached_keys = await _scan_keys(client, f"{CACHE_PREFIX}*")

        app_cache = CacheAppMetrics(
            hits=hits,
            misses=misses,
            bypasses=None,
            hit_ratio_pct=ratio,
            avg_response_time_ms=None,
            cached_keys_count=len(cached_keys),
        )
    except (RedisError, OSError):
        app_cache = CacheAppMetrics()

    redis_native = RedisNativeMetrics()
    if hasattr(client, "info"):
        try:
            info = await client.info()
            redis_native = RedisNativeMetrics(
                version=info.get("redis_version"),
                used_memory_human=info.get("used_memory_human"),
                peak_memory_human=info.get("used_memory_peak_human"),
                connected_clients=info.get("connected_clients"),
                total_keyspace_hits=info.get("keyspace_hits"),
                total_keyspace_misses=info.get("keyspace_misses"),
                evicted_keys=info.get("evicted_keys"),
            )
        except (RedisError, OSError):
            pass

    return CacheMetrics(app=app_cache, redis_native=redis_native)


async def reset_cp_metrics() -> int:
    """Delete only `cp:*` metric keys via SCAN + UNLINK (never Postgres history, never `cache:*`)."""
    client = get_redis()
    if client is None:
        return 0

    deleted = 0
    try:
        keys = await _scan_keys(client, "cp:*")
        for i in range(0, len(keys), 200):
            batch = keys[i : i + 200]
            if batch:
                deleted += await client.unlink(*batch)
        return deleted
    except (RedisError, OSError) as exc:
        logger.warning("Failed to reset cp:* metrics: %s", exc)
        return deleted
