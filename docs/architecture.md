# CloudPulse Architecture Deep-Dive

## 1. Three-Tier Design & Local vs. AWS Mapping

CloudPulse separates **Presentation**, **Application**, and **Data** tiers so that every bottleneck and scaling boundary is observable:

- **Local (Docker Compose):** `frontend` (Nginx `gateway` variant on port `80`) serves static files and proxies `/api/*` and `/ws/*` round-robin across `backend-a:8001` and `backend-b:8002`. PostgreSQL, Redis, and Locust are reachable only on the internal `cloudpulse-net` bridge.
- **AWS (3-EC2 + ALB):** An internet-facing ALB routes `/` to `EC2-1` (`frontend` `static` variant) and `/api/*` + `/ws/*` to `tg-backend` (`EC2-2` registered twice on `:8001` and `:8002`). `EC2-3` runs PostgreSQL and Redis with no public IP.

---

## 2. Asynchronous Metrics & Real-Time Pipeline

1. **Zero-overhead hot path:** `RequestMetricsMiddleware` times every request with `time.perf_counter()`, reads `request_db_status` from a `ContextVar`, and calls `put_nowait()` on a bounded `asyncio.Queue(maxsize=10000)`. If the queue fills, `metrics_dropped` increments without slowing the response.
2. **Infra exclusion:** Requests to `/api/health*`, `/api/metrics*`, `/api/instances`, `/ws*`, and `/` are tagged `is_infra = True` and excluded from workload buckets.
3. **1-second batch flush:** `collector.py` drains up to 2,000 events per second and writes via a Redis pipeline:
   - `cp:m:{instance_id}:{epoch_s}` hashes (`total`, `ok`, `err`, `lat_sum`, `lat_min`, `lat_max`, `b_5..b_inf`, `cache_hit/miss/bypass`), TTL `3600s`.
   - `cp:events` capped Redis Stream (`MAXLEN ~ 5000`).
   - `cp:run:{run_id}:meta` and `cp:run:{run_id}:inst` when `X-CloudPulse-Run-Id` is present.
   - `cp:live` Redis Pub/Sub channel carrying up to `MAX_LIVE_EVENTS_PER_SECOND` (20) sampled events per instance per second.
4. **Cross-backend WebSocket fan-out:** `WsHub` subscribes to `cp:live` and pushes 1-second `metrics`, `instances`, and `requests_sample` frames to per-client bounded queues (`maxsize=64`, drop-oldest). A browser connected to `backend-a` therefore sees traffic handled by `backend-b`.

---

## 3. Redis Namespace Partitioning

| Prefix | Purpose | Eviction / Clear Behaviour |
| --- | --- | --- |
| `cache:*` | Application query cache (e.g. `cache:data:v1`, 30s TTL) | Purged by `POST /api/cache/clear` via `SCAN` + `UNLINK` (never `FLUSHALL`). |
| `cp:*` | Metrics buckets, `cp:instance:*` heartbeats (15s TTL), `cp:health_toggle:*`, distributed locks | Purged by `POST /api/metrics/reset` (never touches `cache:*` or PostgreSQL history). |

Redis is configured with `maxmemory 128mb` and `maxmemory-policy volatile-lru` so only TTL-bearing keys can be evicted.

---

## 4. Database Instrumentation vs. PostgreSQL Native Stats

- **Application instrumentation:** SQLAlchemy `before_cursor_execute`, `after_cursor_execute`, and `handle_error` listeners measure query duration, operation counts (`SELECT`/`INSERT`/`UPDATE`/`DELETE`), and truncated slow SQL (`> 200ms`, never parameter values).
- **PostgreSQL native statistics:** `get_pg_native_stats` queries `pg_stat_database` and `pg_stat_activity` (cached 5s in Redis). Both are displayed in separate blocks so server-wide buffer hits and background activity are never confused with per-app query counts.
- **Retention:** `retention.py` persists sampled workload logs (`REQUEST_LOG_SAMPLE_RATE=0.1`) plus all errors and slow requests, and enforces `METRICS_RETENTION_HOURS` / `REQUEST_LOGS_MAX_ROWS` under a Redis lock (`SET cp:lock:cleanup NX EX 300`).
