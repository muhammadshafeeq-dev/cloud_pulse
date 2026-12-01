# CloudPulse API contract (Phase 2A)

This file is the single source of truth for every JSON shape that crosses the network between the dashboard and the backend.
Backend schemas live in `backend/app/schemas/*.py`. The frontend reads wire payloads only through `frontend/js/normalize.js`.

> **Status:** the contract and schemas are checked by `backend/tests/test_schemas.py`, which validates every `json` example below.
> Most endpoints are **not implemented yet** (Phases 2-5). The examples show **shape only**. Their numbers are illustrative, not measurements.

## 1. Conventions

| Rule | Detail |
| --- | --- |
| Naming | `snake_case` for every key on the wire (REST and WebSocket). |
| Timestamps | ISO-8601 in UTC, ending in `Z`, e.g. `2026-12-01T08:43:12Z`. Keys: `ts`, `*_at`, `last_heartbeat`. |
| Durations | The unit is part of the name: `_ms` (milliseconds) or `_s` (seconds), e.g. `duration_ms`, `uptime_s`. |
| Lists | Never a bare JSON array. A list is wrapped in an object: `{"items": [...]}`. |
| Pagination | `{"items": [...], "total": 0, "page": 1, "limit": 10}`. Query: `page` (from 1), `limit` (1-100). |
| Unknown values | `null`. The server never sends an invented `0`; the frontend renders `null` as `-`. |
| Errors | `{"detail": "text"}` or, for validation errors (HTTP 422), `{"detail": [{"loc": [...], "msg": "...", "type": "..."}]}`. FastAPI may add `input` or `ctx` to each item; clients ignore them. |
| Identity header | Every response carries `X-Instance-ID`. Cached-aware endpoints also carry `X-Cache-Status: hit\|miss\|bypass`. |
| Auth | `Authorization: Bearer <CLOUDPULSE_ACCESS_TOKEN>`. Missing or wrong token gives `401` with `WWW-Authenticate: Bearer`. |

Ranges: `?range=5m|15m|1h` (default `15m`).

Status codes used: `200` OK, `201` created, `202` accepted (load test start), `204` no body, `401` auth, `404` not found, `409` conflict (e.g. a test is already running, or none is running to stop), `422` validation, `429` too many failed auth attempts, `503` unhealthy / not ready.

### Public endpoints (no token)

`GET /api/health`, `GET /api/instance-info`, `GET /api/data`, `GET /api/data/cached`, `GET /api/data/uncached`. Everything else needs the token.

## 2. Endpoint table

Examples are listed in section 3 under the id in the last column.

| # | Method | Path | Auth | Query | Body | Response (schema) | Example |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | `/api/health` | public | - | - | 200 / 503 `HealthResponse` | [E1](#e1), [E1b](#e1b) |
| 2 | GET | `/api/health/ready` | token | - | - | 200 / 503 `ReadyResponse` | [E2](#e2) |
| 3 | GET | `/api/instance-info` | public | - | - | 200 `InstanceInfo` | [E3](#e3) |
| 4 | GET | `/api/instances` | token | - | - | 200 `InstancesResponse` | [E4](#e4) |
| 5 | GET | `/api/database/health` | token | - | - | 200 `DatabaseHealth` | [E5](#e5) |
| 6 | GET | `/api/cache/health` | token | - | - | 200 `CacheHealth` | [E6](#e6) |
| 7 | GET | `/api/data` | public | `cache=true\|false` (default `true`) | - | 200 `DataResponse` | [E7](#e7) |
| 8 | GET | `/api/data/cached` | public | - | - | 200 `DataResponse` | [E7](#e7) |
| 9 | GET | `/api/data/uncached` | public | - | - | 200 `DataResponse` | [E7b](#e7b) |
| 10 | GET | `/api/test-records` | token | `page`, `limit`, `cache=true\|false` | - | 200 `RecordListResponse` | [E10](#e10) |
| 11 | POST | `/api/test-records` | token | - | `RecordCreate` | 201 `RecordResponse` | [E11a](#e11a), [E11b](#e11b) |
| 12 | PUT | `/api/test-records/{id}` | token | - | `RecordUpdate` | 200 `RecordResponse` | [E12](#e12) |
| 13 | DELETE | `/api/test-records/{id}` | token | - | - | 204 (no body) | - |
| 14 | GET | `/api/metrics` | token | `range` | - | 200 `MetricsResponse` | [E14](#e14) |
| 15 | GET | `/api/metrics/requests` | token | `range` | - | 200 `MetricsRequestsResponse` | [E15](#e15) |
| 16 | GET | `/api/metrics/instances` | token | `range` | - | 200 `MetricsInstancesResponse` | [E16](#e16) |
| 17 | GET | `/api/metrics/database` | token | `range` | - | 200 `MetricsDatabaseResponse` | [E17](#e17) |
| 18 | GET | `/api/metrics/cache` | token | `range` | - | 200 `MetricsCacheResponse` | [E18](#e18) |
| 19 | POST | `/api/cache/clear` | token | - | - | 200 `CacheClearResponse` | [E19](#e19) |
| 20 | POST | `/api/metrics/reset` | token | - | - | 200 `MetricsResetResponse` | [E20](#e20) |
| 21 | POST | `/api/load-tests/start` | token | - | `LoadTestStartRequest` | 202 `LoadTestStartResponse` | [E21a](#e21a), [E21b](#e21b) |
| 22 | POST | `/api/load-tests/stop` | token | - | - | 200 `LoadTestStopResponse` | [E22](#e22) |
| 23 | GET | `/api/load-tests/status` | token | - | - | 200 `LoadTestStatusResponse` | [E23](#e23) |
| 24 | GET | `/api/load-tests/results` | token | `page`, `limit` | - | 200 `LoadTestResultsResponse` | [E24](#e24) |
| 25 | GET | `/api/load-tests/config` | token | - | - | 200 `LoadTestConfigResponse` | [E25](#e25) |
| 26 | GET | `/api/cloudwatch/summary` | token | - | - | 200 `CloudWatchResponse` | [E26a](#e26a), [E26b](#e26b) |
| 27 | POST | `/api/admin/health-toggle` | token | - | `HealthToggleRequest` | 200 `HealthToggleResponse` | [E27a](#e27a), [E27b](#e27b) |
| 28 | WS | `/ws/metrics` | token (first frame) | - | see section 4 | see section 4 | [W1-W8](#4-websocket-wsmetrics) |

Notes:

- Endpoint 4 builds each instance from a heartbeat. An instance whose heartbeat has expired is returned with `status: "offline"`.
- Endpoint 14 returns `cluster`, `instances`, `database` and `cache`. A block the server cannot compute is `null`.
- Endpoints 17 and 18 return the two labelled blocks the UI needs: *application* (`app`) and *native* (`pg_native` / `redis_native`). Application counters are never presented as complete server metrics.
- Endpoint 21: limits and the allowed `endpoint` / `method` pairs come from the server (see `GET /api/load-tests/config`). The client cannot choose the target host. A request outside the limits is rejected with `422` (or `409` if a run is already active).
- Endpoint 24 embeds the stored result in each run as `result` (`null` while the run has no stored result).
- `client_*` values are measured by Locust. `server_*` values are measured by the FastAPI middleware. They differ because of network and queueing.
- `/api/health` returns `503` with the body of [E1b](#e1b) while the failure demo is active. That body is the only non-standard error shape.

## 3. Examples

Each example is validated against the schema named in its marker, in `backend/app/schemas/`.

### Health and identity

#### E1
Healthy liveness answer (`HealthResponse`).

<!-- example: health.HealthResponse -->
```json
{
  "status": "healthy",
  "instance_id": "backend-a",
  "ts": "2026-12-01T08:43:12Z",
  "error": null,
  "remaining_s": null
}
```

#### E1b
Failure demo active, HTTP 503 (`HealthResponse`).

<!-- example: health.HealthResponse -->
```json
{
  "status": "unhealthy",
  "instance_id": "backend-a",
  "ts": "2026-12-01T08:44:02Z",
  "error": "Simulated backend target failure",
  "remaining_s": 95
}
```

#### E2
Readiness (`ReadyResponse`).

<!-- example: health.ReadyResponse -->
```json
{
  "status": "ready",
  "instance_id": "backend-a",
  "ts": "2026-12-01T08:43:12Z",
  "database": "connected",
  "redis": "connected"
}
```

#### E3
Instance identity (`InstanceInfo`). `container_id` and `ec2_instance_id` are `null` when unknown (for example, off AWS).

<!-- example: health.InstanceInfo -->
```json
{
  "instance_id": "backend-a",
  "hostname": "cloudpulse-app-a",
  "container_id": null,
  "port": 8001,
  "uptime_s": 7200.4,
  "started_at": "2026-12-01T06:43:12Z",
  "ec2_instance_id": null
}
```

#### E4
Instances from heartbeats (`InstancesResponse`).

<!-- example: metric.InstancesResponse -->
```json
{
  "generated_at": "2026-12-01T08:43:12Z",
  "items": [
    {
      "id": "backend-a",
      "hostname": "cloudpulse-app-a",
      "container_id": null,
      "port": 8001,
      "ec2_instance_id": null,
      "status": "healthy",
      "uptime_s": 7200.4,
      "requests_count": 1520,
      "avg_latency_ms": 18.2,
      "rps": 12.5,
      "cpu_percent": 24.1,
      "last_heartbeat": "2026-12-01T08:43:10Z"
    },
    {
      "id": "backend-b",
      "hostname": "cloudpulse-app-b",
      "container_id": null,
      "port": 8002,
      "ec2_instance_id": null,
      "status": "offline",
      "uptime_s": null,
      "requests_count": null,
      "avg_latency_ms": null,
      "rps": null,
      "cpu_percent": null,
      "last_heartbeat": "2026-12-01T08:41:55Z"
    }
  ]
}
```

#### E5
Database connectivity (`DatabaseHealth`).

<!-- example: metric.DatabaseHealth -->
```json
{
  "status": "healthy",
  "latency_ms": 1.4,
  "active_connections": 3,
  "checked_at": "2026-12-01T08:43:12Z"
}
```

#### E6
Redis connectivity (`CacheHealth`).

<!-- example: metric.CacheHealth -->
```json
{
  "status": "healthy",
  "latency_ms": 0.8,
  "checked_at": "2026-12-01T08:43:12Z"
}
```

### Workload data

#### E7
Cached endpoint, cache hit (`DataResponse`; header `X-Cache-Status: hit`).

<!-- example: metric.DataResponse -->
```json
{
  "message": "Aggregated test_records",
  "count": 50000,
  "execution_ms": 1.8,
  "cache": "hit",
  "categories": [
    { "category": "Compute", "record_count": 12500, "avg_value": 51.3 },
    { "category": "Database", "record_count": 12500, "avg_value": 49.8 }
  ]
}
```

#### E7b
Uncached endpoint (`DataResponse`; header `X-Cache-Status: bypass`).

<!-- example: metric.DataResponse -->
```json
{
  "message": "Aggregated test_records",
  "count": 50000,
  "execution_ms": 124.5,
  "cache": "bypass",
  "categories": [
    { "category": "Compute", "record_count": 12500, "avg_value": 51.3 }
  ]
}
```

### Test records

#### E10
Paginated list (`RecordListResponse`).

<!-- example: record.RecordListResponse -->
```json
{
  "items": [
    {
      "id": 1,
      "name": "Cloud Cluster Alpha",
      "description": "Primary distributed node set",
      "value": 94.2,
      "category": "Compute",
      "source": "seed",
      "created_at": "2026-12-01T08:00:00Z",
      "updated_at": null
    }
  ],
  "total": 50000,
  "page": 1,
  "limit": 10
}
```

#### E11a
Create body (`RecordCreate`).

<!-- example: record.RecordCreate -->
```json
{
  "name": "Manual record",
  "description": "Created from the CRUD demo",
  "value": 12.5,
  "category": "Cache",
  "source": "manual"
}
```

#### E11b
Create response (`RecordResponse`).

<!-- example: record.RecordResponse -->
```json
{
  "id": 50001,
  "name": "Manual record",
  "description": "Created from the CRUD demo",
  "value": 12.5,
  "category": "Cache",
  "source": "manual",
  "created_at": "2026-12-01T08:45:00Z",
  "updated_at": null
}
```

#### E12
Update body (`RecordUpdate`). Only the fields sent are changed.

<!-- example: record.RecordUpdate -->
```json
{
  "value": 20.0
}
```

### Metrics

#### E14
`GET /api/metrics?range=5m` (`MetricsResponse`).

<!-- example: metric.MetricsResponse -->
```json
{
  "range": "5m",
  "generated_at": "2026-12-01T08:43:12Z",
  "cluster": {
    "total_requests": 3040,
    "success_requests": 3031,
    "failed_requests": 9,
    "rps": 25.0,
    "avg_latency_ms": 18.6,
    "min_latency_ms": 1.2,
    "max_latency_ms": 142.0,
    "p95_latency_ms": 28.5,
    "active_backends_count": 1,
    "total_backends_count": 2,
    "db_status": "healthy",
    "db_latency_ms": 1.4,
    "redis_status": "healthy",
    "redis_latency_ms": 0.8,
    "active_load_test": null
  },
  "instances": {
    "items": [
      {
        "id": "backend-a",
        "hostname": "cloudpulse-app-a",
        "container_id": null,
        "port": 8001,
        "ec2_instance_id": null,
        "status": "healthy",
        "uptime_s": 7200.4,
        "requests_count": 1520,
        "avg_latency_ms": 18.2,
        "rps": 12.5,
        "cpu_percent": 24.1,
        "last_heartbeat": "2026-12-01T08:43:10Z"
      }
    ]
  },
  "database": {
    "app": {
      "total_queries": 9735,
      "success_count": 9735,
      "failure_count": 0,
      "avg_duration_ms": 1.9,
      "slow_queries_count": 1,
      "operations": { "select": 9285, "insert": 350, "update": 80, "delete": 20 },
      "slow_queries": {
        "items": [
          {
            "ts": "2026-12-01T08:41:03Z",
            "operation": "select",
            "duration_ms": 231.4,
            "sql": "SELECT category, count(*), avg(value) FROM test_records GROUP BY category"
          }
        ]
      }
    },
    "pg_native": {
      "active_connections": 3,
      "transactions_committed": 51234,
      "transactions_rolled_back": 2,
      "blocks_hit": 880123,
      "blocks_read": 1204,
      "cache_hit_ratio_pct": 99.9,
      "tuples_returned": 4021993
    }
  },
  "cache": {
    "app": {
      "hits": 1800,
      "misses": 45,
      "bypasses": 600,
      "hit_ratio_pct": 97.6,
      "avg_response_time_ms": 1.8,
      "cached_keys_count": 14
    },
    "redis_native": {
      "version": "7.2.4",
      "used_memory_human": "2.10M",
      "peak_memory_human": "2.45M",
      "connected_clients": 4,
      "total_keyspace_hits": 2210,
      "total_keyspace_misses": 120,
      "evicted_keys": 0
    }
  }
}
```

#### E15
Requests over time (`MetricsRequestsResponse`). One bucket per `bucket_s` seconds.

<!-- example: metric.MetricsRequestsResponse -->
```json
{
  "range": "5m",
  "generated_at": "2026-12-01T08:43:12Z",
  "bucket_s": 10,
  "items": [
    {
      "ts": "2026-12-01T08:43:00Z",
      "total": 250,
      "ok": 249,
      "error": 1,
      "avg_ms": 18.9,
      "p95_ms": 29.0
    }
  ]
}
```

#### E16
Requests per instance (`MetricsInstancesResponse`).

<!-- example: metric.MetricsInstancesResponse -->
```json
{
  "range": "5m",
  "generated_at": "2026-12-01T08:43:12Z",
  "items": [
    { "instance_id": "backend-a", "total": 1520, "ok": 1515, "error": 5, "avg_ms": 18.2, "p95_ms": 27.9, "rps": 5.1 },
    { "instance_id": "backend-b", "total": 1520, "ok": 1516, "error": 4, "avg_ms": 19.0, "p95_ms": 29.1, "rps": 5.1 }
  ]
}
```

#### E17
Database metrics with time series (`MetricsDatabaseResponse`). `app` is *Application instrumentation*, `pg_native` is *PostgreSQL native statistics*.

<!-- example: metric.MetricsDatabaseResponse -->
```json
{
  "range": "5m",
  "generated_at": "2026-12-01T08:43:12Z",
  "bucket_s": 10,
  "app": {
    "total_queries": 9735,
    "success_count": 9735,
    "failure_count": 0,
    "avg_duration_ms": 1.9,
    "slow_queries_count": 0,
    "operations": { "select": 9285, "insert": 350, "update": 80, "delete": 20 },
    "slow_queries": { "items": [] }
  },
  "pg_native": {
    "active_connections": 3,
    "transactions_committed": 51234,
    "transactions_rolled_back": 2,
    "blocks_hit": 880123,
    "blocks_read": 1204,
    "cache_hit_ratio_pct": 99.9,
    "tuples_returned": 4021993
  },
  "series": {
    "items": [
      { "ts": "2026-12-01T08:43:00Z", "queries": 320, "failures": 0, "avg_ms": 1.9 }
    ]
  }
}
```

#### E18
Cache metrics with time series (`MetricsCacheResponse`). `app` is *Application counters*, `redis_native` is *Redis native INFO*.

<!-- example: metric.MetricsCacheResponse -->
```json
{
  "range": "5m",
  "generated_at": "2026-12-01T08:43:12Z",
  "bucket_s": 10,
  "app": {
    "hits": 1800,
    "misses": 45,
    "bypasses": 600,
    "hit_ratio_pct": 97.6,
    "avg_response_time_ms": 1.8,
    "cached_keys_count": 14
  },
  "redis_native": {
    "version": "7.2.4",
    "used_memory_human": "2.10M",
    "peak_memory_human": "2.45M",
    "connected_clients": 4,
    "total_keyspace_hits": 2210,
    "total_keyspace_misses": 120,
    "evicted_keys": 0
  },
  "series": {
    "items": [
      { "ts": "2026-12-01T08:43:00Z", "hits": 40, "misses": 2, "bypasses": 15 }
    ]
  }
}
```

#### E19
Clear cache, deletes `cache:*` only (`CacheClearResponse`).

<!-- example: metric.CacheClearResponse -->
```json
{
  "deleted_keys": 14,
  "cleared_at": "2026-12-01T08:45:30Z"
}
```

#### E20
Reset metrics, deletes Redis metric keys only, never Postgres history (`MetricsResetResponse`).

<!-- example: metric.MetricsResetResponse -->
```json
{
  "deleted_keys": 372,
  "reset_at": "2026-12-01T08:46:00Z"
}
```

### Load tests

#### E21a
Start body (`LoadTestStartRequest`). Allowed `scenario`: `health_baseline`, `read_heavy`, `cached_vs_uncached`, `crud_mixed`. Numeric limits come from the server config.

<!-- example: loadtest.LoadTestStartRequest -->
```json
{
  "scenario": "read_heavy",
  "endpoint": "/api/data",
  "method": "GET",
  "users": 20,
  "spawn_rate": 5,
  "duration_s": 60,
  "cache_enabled": true
}
```

#### E21b
Start response, HTTP 202 (`LoadTestStartResponse`).

<!-- example: loadtest.LoadTestStartResponse -->
```json
{
  "run_id": "5f1c2a9e-8f0b-4a53-9a3e-2f6f4d1c7b10",
  "status": "starting",
  "started_at": "2026-12-01T08:47:00Z"
}
```

#### E22
Stop response (`LoadTestStopResponse`).

<!-- example: loadtest.LoadTestStopResponse -->
```json
{
  "run_id": "5f1c2a9e-8f0b-4a53-9a3e-2f6f4d1c7b10",
  "status": "stopping",
  "stop_reason": "user"
}
```

#### E23
Live status while a test runs (`LoadTestStatusResponse`). With no active run: `{"running": false, "run": null}`. The same `run` object is used by the WebSocket `loadtest_update` message.

<!-- example: loadtest.LoadTestStatusResponse -->
```json
{
  "running": true,
  "run": {
    "id": "5f1c2a9e-8f0b-4a53-9a3e-2f6f4d1c7b10",
    "status": "running",
    "scenario": "read_heavy",
    "endpoint": "/api/data",
    "method": "GET",
    "users": 20,
    "spawn_rate": 5,
    "duration_s": 60,
    "cache_enabled": true,
    "comparison_group_id": null,
    "started_at": "2026-12-01T08:47:00Z",
    "elapsed_s": 12.4,
    "current_users": 20,
    "current_rps": 85.3,
    "total_requests": 960,
    "successful_requests": 958,
    "failed_requests": 2,
    "client_avg_ms": 24.6,
    "server_avg_ms": 18.1,
    "cache_hits": 900,
    "cache_misses": 3
  }
}
```

#### E24
Run history with embedded result (`LoadTestResultsResponse`). Latency is split into `client_*` (Locust) and `server_*` (middleware).

<!-- example: loadtest.LoadTestResultsResponse -->
```json
{
  "items": [
    {
      "id": "5f1c2a9e-8f0b-4a53-9a3e-2f6f4d1c7b10",
      "scenario": "read_heavy",
      "endpoint": "/api/data",
      "method": "GET",
      "users": 20,
      "spawn_rate": 5,
      "duration_s": 60,
      "cache_enabled": true,
      "comparison_group_id": null,
      "status": "completed",
      "stop_reason": null,
      "started_at": "2026-12-01T08:47:00Z",
      "ended_at": "2026-12-01T08:48:00Z",
      "config": null,
      "result": {
        "id": "0a7d6c1e-3b52-4e0d-8d41-9c2b7e5f1a22",
        "run_id": "5f1c2a9e-8f0b-4a53-9a3e-2f6f4d1c7b10",
        "total_requests": 5100,
        "failed_requests": 3,
        "client_avg_ms": 24.6,
        "client_min_ms": 3.1,
        "client_max_ms": 310.0,
        "client_p50_ms": 19.0,
        "client_p95_ms": 61.0,
        "client_p99_ms": 140.0,
        "server_avg_ms": 18.1,
        "rps_avg": 85.0,
        "rps_peak": 102.5,
        "per_instance": { "backend-a": 2550, "backend-b": 2550 },
        "cache_hits": 4900,
        "cache_misses": 12,
        "db_queries": 220,
        "db_avg_ms": 2.4,
        "timeseries": {
          "interval_s": 5,
          "items": [
            { "t_s": 5, "users": 20, "rps": 80.2, "client_avg_ms": 25.0, "server_avg_ms": 18.4, "failures": 0 }
          ]
        }
      }
    }
  ],
  "total": 1,
  "page": 1,
  "limit": 10
}
```

#### E25
Server-side limits and allowlist (`LoadTestConfigResponse`). The UI fills its endpoint, method and scenario pickers from this. `target_host` is shown read-only; users cannot change it.

<!-- example: loadtest.LoadTestConfigResponse -->
```json
{
  "target_host": "http://frontend:80",
  "scenarios": ["health_baseline", "read_heavy", "cached_vs_uncached", "crud_mixed"],
  "endpoints": {
    "items": [
      { "endpoint": "/api/health", "methods": ["GET"] },
      { "endpoint": "/api/data", "methods": ["GET"] },
      { "endpoint": "/api/test-records", "methods": ["GET", "POST"] }
    ]
  },
  "limits": {
    "max_users": 200,
    "max_spawn_rate": 20,
    "max_duration_s": 300,
    "max_concurrent_runs": 1,
    "cooldown_s": 10
  },
  "defaults": {
    "users": 10,
    "spawn_rate": 5,
    "duration_s": 60,
    "cache_enabled": true
  }
}
```

### CloudWatch

#### E26a
On AWS (`CloudWatchResponse`). Source: AWS CloudWatch and `DescribeTargetHealth`. These numbers can lag the application metrics by minutes.

<!-- example: cloudwatch.CloudWatchResponse -->
```json
{
  "is_aws": true,
  "region": "us-east-1",
  "generated_at": "2026-12-01T08:43:12Z",
  "period_s": 300,
  "summary": {
    "cpu_utilization": 21.5,
    "request_count": 5100,
    "target_response_time_s": 0.021,
    "network_out_bytes": 1048576.0
  },
  "targets": {
    "items": [
      {
        "instance_id": "i-0abc123def4567890",
        "port": 8001,
        "state": "healthy",
        "reason": null,
        "health_check_path": "/api/health"
      }
    ]
  }
}
```

#### E26b
Outside AWS (`CloudWatchResponse`): the UI shows its "unavailable outside AWS" empty state.

<!-- example: cloudwatch.CloudWatchResponse -->
```json
{
  "is_aws": false,
  "region": null,
  "generated_at": "2026-12-01T08:43:12Z",
  "period_s": null,
  "summary": null,
  "targets": { "items": [] }
}
```

### Admin

#### E27a
Failure demo request (`HealthToggleRequest`). `duration_s: 0` restores health immediately. Range 0-600, default 120.

<!-- example: health.HealthToggleRequest -->
```json
{
  "duration_s": 120,
  "reason": "Simulated backend target failure"
}
```

#### E27b
Failure demo response (`HealthToggleResponse`).

<!-- example: health.HealthToggleResponse -->
```json
{
  "status": "failing_simulated",
  "message": "Target backend-a /api/health will return 503 for 120s",
  "instance_id": "backend-a",
  "duration_s": 120,
  "expires_at": "2026-12-01T08:50:00Z"
}
```

### Errors

#### Err1
Plain error (`ErrorResponse`), e.g. HTTP 401, 404, 409.

<!-- example: common.ErrorResponse -->
```json
{
  "detail": "Invalid access token"
}
```

#### Err2
Validation error, HTTP 422 (`ErrorResponse`).

<!-- example: common.ErrorResponse -->
```json
{
  "detail": [
    { "loc": ["body", "users"], "msg": "Input should be less than or equal to 200", "type": "less_than_equal" }
  ]
}
```

## 4. WebSocket `/ws/metrics`

Every message is a JSON object with an envelope `{ "type": "...", "ts": "<ISO-8601 UTC>", ... }`.

**Handshake**

1. The browser opens `ws(s)://<host>/ws/metrics`. The token is **never** in the URL.
2. The first client frame must be `{"type": "auth", "token": "<token>"}`.
3. On success the server replies `{"type": "auth_ok", ...}`; only then does it send data.
4. If the token is wrong, or no valid `auth` frame arrives within **5 seconds**, the server closes the socket with **close code `4401`**. The client must not retry with the same token.
5. A new token can be sent on an open socket with another `auth` frame.

**Keep-alive.** The server sends WebSocket ping frames. The client also sends `{"type": "ping", "ts": ...}` every 15 s and the server answers `{"type": "pong", "ts": ...}`.

**Server message types:** `auth_ok`, `pong`, `metrics`, `instances`, `requests_sample`, `loadtest_update`. Unknown types are ignored by the client.

Updates are about one per second. Counters are exact. `requests_sample` is capped per second, so the UI shows "showing N of M requests" using `items.length` and `total_global`.

#### W1
Client auth frame (`WsAuth`).

<!-- example: ws.WsAuth -->
```json
{ "type": "auth", "token": "<access-token>" }
```

#### W2
Server auth success (`WsAuthOk`).

<!-- example: ws.WsAuthOk -->
```json
{ "type": "auth_ok", "ts": "2026-12-01T08:43:12Z", "instance_id": "backend-a" }
```

#### W3
Client ping (`WsPing`) and server pong (`WsPong`).

<!-- example: ws.WsPing -->
```json
{ "type": "ping", "ts": "2026-12-01T08:43:27Z" }
```

<!-- example: ws.WsPong -->
```json
{ "type": "pong", "ts": "2026-12-01T08:43:27Z" }
```

#### W4
`metrics`: one-second cluster summary (`WsMetrics`). `database` and `cache` use the same blocks as `GET /api/metrics`; a block that is not part of this update is `null`.

<!-- example: ws.WsMetrics -->
```json
{
  "type": "metrics",
  "ts": "2026-12-01T08:43:12Z",
  "cluster": {
    "total_requests": 3040,
    "success_requests": 3031,
    "failed_requests": 9,
    "rps": 25.0,
    "avg_latency_ms": 18.6,
    "min_latency_ms": 1.2,
    "max_latency_ms": 142.0,
    "p95_latency_ms": 28.5,
    "active_backends_count": 2,
    "total_backends_count": 2,
    "db_status": "healthy",
    "db_latency_ms": 1.4,
    "redis_status": "healthy",
    "redis_latency_ms": 0.8,
    "active_load_test": null
  },
  "database": null,
  "cache": null
}
```

#### W5
`instances`: heartbeat snapshot (`WsInstances`).

<!-- example: ws.WsInstances -->
```json
{
  "type": "instances",
  "ts": "2026-12-01T08:43:12Z",
  "items": [
    {
      "id": "backend-a",
      "hostname": "cloudpulse-app-a",
      "container_id": null,
      "port": 8001,
      "ec2_instance_id": null,
      "status": "healthy",
      "uptime_s": 7200.4,
      "requests_count": 1520,
      "avg_latency_ms": 18.2,
      "rps": 12.5,
      "cpu_percent": 24.1,
      "last_heartbeat": "2026-12-01T08:43:10Z"
    }
  ]
}
```

#### W6
`requests_sample`: sampled request events (`WsRequestsSample`). `cache_status` is `hit|miss|bypass|null`; `db_status` is `ok|slow|error|null`; `run_id` is set for load-test traffic. `total_global` is the exact cluster-wide request count, or `null` when unknown.

<!-- example: ws.WsRequestsSample -->
```json
{
  "type": "requests_sample",
  "ts": "2026-12-01T08:43:12Z",
  "items": [
    {
      "request_id": "d9a1f28b-6a0e-4a76-b3f0-4c3d6c0e9a11",
      "ts": "2026-12-01T08:43:11Z",
      "method": "GET",
      "path": "/api/data/cached",
      "status": 200,
      "duration_ms": 1.8,
      "instance_id": "backend-a",
      "cache_status": "hit",
      "db_status": null,
      "run_id": null
    }
  ],
  "total_global": 3040
}
```

#### W7
`loadtest_update`: live run state (`WsLoadtestUpdate`). `run` is the same object as `LoadTestStatusResponse.run`, or `null` when no run is active.

<!-- example: ws.WsLoadtestUpdate -->
```json
{
  "type": "loadtest_update",
  "ts": "2026-12-01T08:47:13Z",
  "run": {
    "id": "5f1c2a9e-8f0b-4a53-9a3e-2f6f4d1c7b10",
    "status": "running",
    "scenario": "read_heavy",
    "endpoint": "/api/data",
    "method": "GET",
    "users": 20,
    "spawn_rate": 5,
    "duration_s": 60,
    "cache_enabled": true,
    "comparison_group_id": null,
    "started_at": "2026-12-01T08:47:00Z",
    "elapsed_s": 13.0,
    "current_users": 20,
    "current_rps": 85.3,
    "total_requests": 1010,
    "successful_requests": 1008,
    "failed_requests": 2,
    "client_avg_ms": 24.6,
    "server_avg_ms": 18.1,
    "cache_hits": 950,
    "cache_misses": 3
  }
}
```

## 5. Frontend rule

`frontend/js/normalize.js` has one function per payload above. Only `api.js` and `ws.js` import it. Views read the normalized result and never the raw payload. A field the server did not send becomes `null` (or `'unknown'` for a status), never `0`.

## 6. Known gaps (to close in later phases)

- `load_test_results` has no `failed_requests` or `server_avg_ms` column yet. The schema marks both optional and the stored value is `null` until Phase 4 adds them. The model column names `totals`, `avg_ms`, `min_ms`... are mapped to `total_requests`, `client_avg_ms`, `client_min_ms`... by the response schema.
- The ORM relationship `LoadTestRun.results` is a list. Phase 4 must expose its first item as `result` for the response schema.
- FastAPI's default 422 body includes extra keys (`input`, `ctx`). They are allowed by the schema and ignored by the client.
