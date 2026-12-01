"""Schemas for cluster, instance, database, cache and data payloads.

Rule: a value the server does not know is None (null on the wire), never 0.
"""

from __future__ import annotations

from datetime import datetime
from typing import List, Literal, Optional
from uuid import UUID

from backend.app.schemas.common import ContractModel

RangeLabel = Literal["5m", "15m", "1h"]
InstanceStatus = Literal["healthy", "unhealthy", "unhealthy_forced", "offline", "unknown"]
ComponentStatus = Literal["healthy", "unhealthy", "unknown"]
CacheOutcome = Literal["hit", "miss", "bypass"]


# --- Cluster -------------------------------------------------------------

class ClusterMetrics(ContractModel):
    total_requests: Optional[int] = None
    success_requests: Optional[int] = None
    failed_requests: Optional[int] = None
    rps: Optional[float] = None
    avg_latency_ms: Optional[float] = None
    min_latency_ms: Optional[float] = None
    max_latency_ms: Optional[float] = None
    p95_latency_ms: Optional[float] = None
    active_backends_count: Optional[int] = None
    total_backends_count: Optional[int] = None
    db_status: ComponentStatus = "unknown"
    db_latency_ms: Optional[float] = None
    redis_status: ComponentStatus = "unknown"
    redis_latency_ms: Optional[float] = None
    active_load_test: Optional[UUID] = None


# --- Instances -----------------------------------------------------------

class InstanceMetrics(ContractModel):
    id: str
    hostname: Optional[str] = None
    container_id: Optional[str] = None
    port: Optional[int] = None
    ec2_instance_id: Optional[str] = None
    status: InstanceStatus = "unknown"
    uptime_s: Optional[float] = None
    requests_count: Optional[int] = None
    avg_latency_ms: Optional[float] = None
    rps: Optional[float] = None
    cpu_percent: Optional[float] = None
    last_heartbeat: Optional[datetime] = None
    health_override: Optional[bool] = None
    remaining_s: Optional[int] = None


class InstanceList(ContractModel):
    items: List[InstanceMetrics]


class InstancesResponse(ContractModel):
    generated_at: datetime
    items: List[InstanceMetrics]


# --- Database ------------------------------------------------------------

class DbOperations(ContractModel):
    select: Optional[int] = None
    insert: Optional[int] = None
    update: Optional[int] = None
    delete: Optional[int] = None


class SlowQuery(ContractModel):
    ts: datetime
    operation: Optional[str] = None
    duration_ms: float
    sql: str  # truncated by the server, never contains parameter values


class SlowQueryList(ContractModel):
    items: List[SlowQuery]


class DbAppMetrics(ContractModel):
    """Application instrumentation (SQLAlchemy event listeners)."""

    total_queries: Optional[int] = None
    success_count: Optional[int] = None
    failure_count: Optional[int] = None
    avg_duration_ms: Optional[float] = None
    slow_queries_count: Optional[int] = None
    operations: Optional[DbOperations] = None
    slow_queries: Optional[SlowQueryList] = None


class PgNativeMetrics(ContractModel):
    """PostgreSQL native statistics (pg_stat_database / pg_stat_activity)."""

    active_connections: Optional[int] = None
    transactions_committed: Optional[int] = None
    transactions_rolled_back: Optional[int] = None
    blocks_hit: Optional[int] = None
    blocks_read: Optional[int] = None
    cache_hit_ratio_pct: Optional[float] = None
    tuples_returned: Optional[int] = None


class DatabaseMetrics(ContractModel):
    app: Optional[DbAppMetrics] = None
    pg_native: Optional[PgNativeMetrics] = None


class DatabaseHealth(ContractModel):
    status: ComponentStatus
    latency_ms: Optional[float] = None
    active_connections: Optional[int] = None
    checked_at: datetime


# --- Cache ---------------------------------------------------------------

class CacheAppMetrics(ContractModel):
    """Application-level counters (real GET results in the cached endpoint)."""

    hits: Optional[int] = None
    misses: Optional[int] = None
    bypasses: Optional[int] = None
    hit_ratio_pct: Optional[float] = None
    avg_response_time_ms: Optional[float] = None
    cached_keys_count: Optional[int] = None


class RedisNativeMetrics(ContractModel):
    """Redis INFO stats and memory."""

    version: Optional[str] = None
    used_memory_human: Optional[str] = None
    peak_memory_human: Optional[str] = None
    connected_clients: Optional[int] = None
    total_keyspace_hits: Optional[int] = None
    total_keyspace_misses: Optional[int] = None
    evicted_keys: Optional[int] = None


class CacheMetrics(ContractModel):
    app: Optional[CacheAppMetrics] = None
    redis_native: Optional[RedisNativeMetrics] = None


class CacheHealth(ContractModel):
    status: ComponentStatus
    latency_ms: Optional[float] = None
    checked_at: datetime


# --- /api/metrics* -------------------------------------------------------

class MetricsResponse(ContractModel):
    range: RangeLabel
    generated_at: datetime
    percentiles_are_approximate: bool = True
    cluster: Optional[ClusterMetrics] = None
    instances: Optional[InstanceList] = None
    database: Optional[DatabaseMetrics] = None
    cache: Optional[CacheMetrics] = None


class RequestsBucket(ContractModel):
    ts: datetime
    total: Optional[int] = None
    ok: Optional[int] = None
    error: Optional[int] = None
    avg_ms: Optional[float] = None
    p95_ms: Optional[float] = None


class MetricsRequestsResponse(ContractModel):
    range: RangeLabel
    generated_at: datetime
    bucket_s: int
    percentiles_are_approximate: bool = True
    items: List[RequestsBucket]


class InstanceRequestStats(ContractModel):
    instance_id: str
    total: Optional[int] = None
    ok: Optional[int] = None
    error: Optional[int] = None
    avg_ms: Optional[float] = None
    p95_ms: Optional[float] = None
    rps: Optional[float] = None


class MetricsInstancesResponse(ContractModel):
    range: RangeLabel
    generated_at: datetime
    percentiles_are_approximate: bool = True
    items: List[InstanceRequestStats]


class DbBucket(ContractModel):
    ts: datetime
    queries: Optional[int] = None
    failures: Optional[int] = None
    avg_ms: Optional[float] = None


class DbSeries(ContractModel):
    items: List[DbBucket]


class MetricsDatabaseResponse(ContractModel):
    range: RangeLabel
    generated_at: datetime
    bucket_s: int
    app: Optional[DbAppMetrics] = None
    pg_native: Optional[PgNativeMetrics] = None
    series: Optional[DbSeries] = None


class CacheBucket(ContractModel):
    ts: datetime
    hits: Optional[int] = None
    misses: Optional[int] = None
    bypasses: Optional[int] = None


class CacheSeries(ContractModel):
    items: List[CacheBucket]


class MetricsCacheResponse(ContractModel):
    range: RangeLabel
    generated_at: datetime
    bucket_s: int
    app: Optional[CacheAppMetrics] = None
    redis_native: Optional[RedisNativeMetrics] = None
    series: Optional[CacheSeries] = None


class CacheClearResponse(ContractModel):
    deleted_keys: int
    cleared_at: datetime


class MetricsResetResponse(ContractModel):
    deleted_keys: int
    reset_at: datetime


# --- /api/data* ----------------------------------------------------------

class CategoryAggregate(ContractModel):
    category: str
    record_count: int
    avg_value: Optional[float] = None


class DataResponse(ContractModel):
    message: str
    count: int
    execution_ms: float
    cache: CacheOutcome
    categories: List[CategoryAggregate]
