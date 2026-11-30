# CloudPulse – Google Antigravity Development Prompt

Prepared for Shafeeq · FYP-I · Paste everything from "ROLE AND WORKING RULES" onward into Antigravity.

## ROLE AND WORKING RULES

You are a senior cloud solutions architect and full-stack developer. Build **CloudPulse – Cloud Infrastructure Monitoring & Load Testing Dashboard**, an educational final-year project for a university student learning AWS, Python backend development and cloud architecture. The goal is working cloud behaviour and honest measurement, not enterprise complexity.

Follow these rules strictly:

1. **Plan first.** Before writing code, produce a written plan: architecture, file tree, key decisions, risks. Wait for me to reply "approved". Then build **one phase at a time** (Section 13). At the end of each phase: run the tests, show evidence (command output, and browser screenshots if you can drive a browser), list what is **verified** and what is **not verified**, then stop and wait for "continue".
2. **No fake data.** Every dashboard number must come from a real source: instrumented requests, Redis, PostgreSQL, Locust, or AWS APIs. No random values, no placeholder charts presented as live, no manually alternating backend IDs.
3. **Never claim a feature works until you tested it.** Use "implemented, not yet verified" when you could not test it. Features that can only be checked on AWS must be marked "AWS-only – to be verified by the user".
4. **Do not touch my AWS account.** Never run AWS CLI commands against a real account and never ask for credentials. Produce scripts, user-data files and step-by-step instructions that I run myself.
5. **No secrets in code.** Passwords, tokens, keys and IP addresses come from environment variables. Provide `.env.example` only; `.env` is git-ignored. No secrets in frontend JavaScript.
6. **Keep it simple and modular.** Small files, clear names, short comments that explain *why*. Pin all dependency versions. Do not add frameworks or services beyond those listed. Supporting libraries are allowed (redis-py, asyncpg, psutil, boto3, httpx, pytest).
7. **Explain decisions** briefly in student-friendly language at the end of every phase (what, why, trade-off).

## 1. Project overview

CloudPulse demonstrates, with real traffic, how cloud infrastructure behaves under concurrent load:

- how an Application Load Balancer distributes requests across multiple backend targets;
- how PostgreSQL handles operations under load;
- how Redis caching changes performance (cached vs uncached);
- how to observe all of this live, and compare saved test runs afterwards.

## 2. Fixed technology stack

**Frontend:** HTML5, CSS3, Vanilla JavaScript (ES modules), Chart.js (vendored locally under `assets/vendor/`, pinned version, no CDN), Fetch API, native WebSocket, Nginx. **Forbidden:** React, Next.js, TypeScript, Vite, Tailwind, Axios, Socket.IO.

**Backend:** Python, FastAPI, Uvicorn, SQLAlchemy 2.x (async with asyncpg is preferred), Pydantic. **Data:** PostgreSQL, Redis (redis-py asyncio). **Load testing:** Locust (pin the version). **Cloud:** AWS EC2, ALB, CloudWatch, Security Groups, VPC. **Dev/deploy:** Docker, Docker Compose, Nginx, environment variables, Git.

## 3. Architecture

Three tiers:

- **Presentation:** static dashboard served by Nginx; talks to the backend via REST and WebSocket through the same origin (no CORS needed).
- **Application:** FastAPI backend, run as at least two independently identifiable instances.
- **Data:** PostgreSQL (records, history) and Redis (cache, shared metrics, Pub/Sub). Both private.

```
Browser ──► [ALB / local gateway]
              ├─ /            ──► Frontend (Nginx)
              ├─ /api/*, /ws/* ─┬─► backend-a (:8001)
              │                 └─► backend-b (:8002)
              ▼
   backend-a/b ──► PostgreSQL (private)
               ──► Redis (private)
               ──► Locust API (private)   Locust ──► ALB/gateway (real HTTP traffic)
```

### 3.1 Local (Docker Compose)

Services: `frontend` (Nginx, serves static files **and** acts as the local gateway), `backend-a`, `backend-b` (same image, different `INSTANCE_ID`), `postgres`, `redis`, `locust`, plus a one-shot `db-init` job. The gateway uses an Nginx `upstream` block with both backends (round-robin) and proxies `/api/` and `/ws/` (with WebSocket upgrade headers). This is the local stand-in for the ALB. Only the gateway port is published to the host. Postgres, Redis and Locust are reachable only on the internal Docker network (Locust may optionally bind to `127.0.0.1` for debugging).

### 3.2 AWS: three-EC2 allocation (supervisor's assignment)

| Instance | Role | Runs | Inbound allowed from |
| --- | --- | --- | --- |
| EC2-1 "web-tools" | Presentation + load generator | Nginx frontend container, Locust container | ALB SG on port 80 (frontend); backend SG on Locust port |
| EC2-2 "app" | Application tier | `backend-a` on :8001 and `backend-b` on :8002 (two containers) | ALB SG on 8001 and 8002 only |
| EC2-3 "data" | Data tier | PostgreSQL :5432, Redis :6379 (containers, EBS-backed volume for Postgres) | App SG only; no public ingress |

**ALB design:**

- Internet-facing ALB in two public subnets in two Availability Zones (ALB requires two).
- Target group **tg-backend**: register **EC2-2 twice, on port 8001 and port 8002**. ALB supports registering one instance on multiple ports, and each port is a separate target with its own health check. Health check path `/api/health`.
- Target group **tg-frontend**: EC2-1 on port 80.
- Listener rules: `/api/*` and `/ws/*` → tg-backend; default → tg-frontend.
- Use HTTPS (ACM certificate, HTTP→HTTPS redirect) if I have a domain; otherwise HTTP only for the demo, documented as a limitation. Restrict the ALB security group to my IP where practical.

**Be honest in the README:** two backend containers on one EC2 are two real, independent targets with separate processes and memory, so ALB distribution and per-target health checks are genuinely demonstrated. They do **not** demonstrate host-level fault tolerance (if EC2-2 dies, both die). Document **Option B** as an alternative: EC2-1 = frontend + backend-a, EC2-2 = backend-b + Locust, EC2-3 = data; this gives backends on two different hosts at the cost of mixing tiers. Default to the allocation above and let me choose.

**Network:** one VPC, two public subnets (ALB + EC2-1 + EC2-2). EC2-3 default: public subnet with **no public IP, no internet-facing inbound rules**, reached by SSM Session Manager (no SSH port). Explain the cost trade-off versus a private subnet plus NAT Gateway, and note that Docker image pulls on EC2-3 need outbound access (NAT, VPC endpoints, or doing the setup while it has a temporary public IP). Give EC2-1 an Elastic IP so Locust's traffic to the ALB can be allowed through the ALB security group when that SG is IP-restricted. Use IMDSv2 only, encrypted EBS volumes, IAM instance roles (no access keys).

### 3.3 Concepts the README must explain (short, with a comparison table)

- **Load balancing:** distributing requests across existing targets (ALB, per-request).
- **Auto Scaling:** changing the *number* of instances automatically from metrics; **not** implemented here, only discussed as a next step.
- **Multiple backend processes:** several app processes on one host (what the two-port setup is).
- **Multiple EC2 instances:** separate hosts, giving host-level isolation and fault tolerance.

## 4. Key design decisions (implement exactly this way)

### 4.1 Instance identity

Each backend reads `INSTANCE_ID` (e.g. `backend-a`) from the environment and also reports hostname, container ID, port, process start time and, on AWS, the EC2 instance ID fetched via IMDSv2 (fail gracefully off-AWS). Every response carries an `X-Instance-ID` header, and request records store it. The identity is whatever process actually served the request.

### 4.2 Metrics pipeline (shared across instances)

In-memory counters must not be the source of truth.

- A FastAPI middleware measures every request (method, route template, status, duration, instance ID, timestamp, request ID, optional `X-CloudPulse-Run-Id`, cache status, DB status) and hands it to a bounded in-process queue. A background task flushes batches to Redis using pipelines, so the request path never waits on metrics. If Redis is down, metrics fail open (request still succeeds; a "metrics dropped" counter increments).
- Redis stores per-instance, per-second bucket hashes (total, ok, error, latency sum, min, max, fixed latency-histogram buckets for approximate p50/p95/p99), all with TTL (about 1 hour), plus a capped Redis Stream of recent request events (`MAXLEN ~`).
- **Heartbeat:** each instance writes `instance:{id}` with a short TTL every 5 seconds (host info, requests processed, CPU via psutil, last-seen). `/api/instances` reads these; an instance whose heartbeat expires shows as **offline**. Clarify in the UI that container-reported CPU may reflect the host.
- **Real-time updates:** each instance publishes a one-second summary plus a *sampled* batch of recent request events to a Redis Pub/Sub channel. Every instance subscribes and fans messages out to its own WebSocket clients. This is how a browser connected to backend-a sees traffic handled by backend-b. Counters are exact; the live request table is capped per second and the UI must say "showing N of M requests" when sampled.
- WebSocket specifics: server pings, client reconnect with exponential backoff, REST polling fallback, UI updates throttled to about 1 per second.

### 4.3 Monitoring traffic is separate from workload traffic

Dashboard polling, `/ws`, ALB health checks and `/api/metrics*` must **not** inflate workload counters. Tag them as `infra` and exclude them from workload statistics (keep a separate small counter if useful).

### 4.4 Redis usage separation

Cache keys use prefix `cache:`; metrics use `cp:`. "Clear cache" deletes only `cache:*` (via SCAN, never FLUSHALL). Cache hits/misses are counted at the exact moment of the real `GET` result in the cached endpoint. Metric writes must not be counted as cache operations. Because one Redis serves both, give every key a TTL and configure `maxmemory` with `volatile-lru`. Also show Redis-native stats (`INFO stats` keyspace hits/misses, `INFO memory`) in a panel **labelled separately** from the application-level counters.

### 4.5 Database metrics: application vs native

- **Application-level** (label as such): SQLAlchemy engine event listeners (`before_cursor_execute` / `after_cursor_execute`, plus error handling) record operation type, duration, success/failure; slow queries over a configurable threshold (default 200 ms) are stored with truncated SQL (never parameter values). Aggregated in Redis like request metrics.
- **PostgreSQL-native** (label as such): `pg_stat_database` (numbackends, xact\_commit, xact\_rollback, blks\_hit/blks\_read, tup\_returned, etc.) and `pg_stat_activity` connection counts, read through a periodic, cached query. Optionally `pg_stat_statements` if enabled.
- Never present application counters as complete server metrics. Use small pools (about 10 connections per instance) so two instances stay well under `max_connections`.

### 4.6 Persistence and retention

- No Postgres write on the hot path for every request. Persist only **sampled** request logs, plus all failures and slow requests, through a background batch writer with a bounded queue (drop and count when full).
- Retention: cap `request_logs` by age and row count (configurable, e.g. 24 h / 50,000 rows). Cleanup runs periodically, guarded by a Redis lock (`SET NX EX`) so only one instance cleans.
- Live and recent charts come from Redis buckets; completed load-test runs are stored permanently as aggregates in Postgres.

### 4.7 Security

- A single `CLOUDPULSE_ACCESS_TOKEN` (env var) protects everything except: `GET /api/health`, `GET /api/instance-info`, and the three `GET /api/data*` workload endpoints. All monitoring endpoints, CRUD writes, admin actions, load-test controls and `/ws/metrics` require it.
- The dashboard shows a token prompt at runtime; the token lives in `sessionStorage`, is sent as a Bearer header, and for WebSocket is sent in the first message (never in the URL). Constant-time comparison, light rate limiting on failed attempts.
- Disable or protect `/docs` and `/openapi.json` in the deployed environment.
- Pydantic validation on all inputs, safe generic error messages (log details server-side), security headers on Nginx, no `innerHTML` with untrusted data (use `textContent`) to prevent XSS.
- Redis: `requirepass`, bind to the private interface, protected mode on. Postgres: SCRAM auth, restricted `pg_hba.conf`, `sslmode=require` where feasible (otherwise document the limitation). Ports are never published publicly; security groups are the second layer.

### 4.7a Failure demonstration

Provide `POST /api/admin/health-toggle` (token-protected) that makes one instance's `/api/health` return 503 for a chosen duration (auto-reverts, default 120 s). This is a real health-check failure, so the ALB genuinely marks that target unhealthy and stops routing to it. Also document stopping a container as a second method. `/api/health` itself must be lightweight (liveness, no DB call); add `/api/health/ready` for dependency status.

## 5. Backend API

Clean, versioned-in-spirit REST with OpenAPI docs and consistent JSON errors.

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `GET /api/health` | public | ALB health check |
| `GET /api/health/ready` | token | DB + Redis readiness |
| `GET /api/instance-info` | public (minimal) | which instance answered |
| `GET /api/instances` | token | all instances from heartbeats |
| `GET /api/database/health`, `GET /api/cache/health` | token | connectivity + latency |
| `GET /api/data` | public | default workload (cached or uncached by `?cache=`) |
| `GET /api/data/cached`, `GET /api/data/uncached` | public | same query, with and without Redis |
| `GET/POST /api/test-records`, `PUT/DELETE /api/test-records/{id}` | token | CRUD; GET paginated, supports `?cache=` |
| `GET /api/metrics`, `/requests`, `/instances`, `/database`, `/cache` | token | metrics with `?range=5m\|15m\|1h` |
| `POST /api/cache/clear` | token | delete `cache:*` only |
| `POST /api/load-tests/start`, `/stop`; `GET /status`, `GET /results` | token | load-test control and history |
| `POST /api/metrics/reset` | token | clears Redis metric keys only (never Postgres history) |
| `GET /api/cloudwatch/summary` | token | AWS metrics (Section 9) |
| `POST /api/admin/health-toggle` | token | failure demo |
| `WS /ws/metrics` | token | live updates |

**Cached vs uncached data endpoints:** both run the same real, non-trivial aggregate query over a seeded dataset of at least 50,000 rows in `test_records` (seed script with configurable size). Uncached runs it every time; cached checks Redis first (TTL about 30 s) and stores on miss. No artificial sleeps. Responses include `cache: hit|miss|bypass` and `X-Cache-Status`.

## 6. Load testing design

- A **Locust container** runs on the private network. The Locust web UI/API is never published to the internet and is only reachable from the backend (security group and Docker network).
- The **backend acts as the controller**: it validates the request, then drives Locust through its REST API (`/swarm`, `/stop`, `/stats/requests`) and polls stats. **Pin the Locust version and verify those routes and the custom-argument behaviour against that version's documentation before relying on them.** If unreliable, fall back to a small controller script inside the Locust container, started headless, exposing start/stop/status on the private network, and explain why.
- **Safety rules, enforced server-side:** target host comes only from `LOAD_TEST_TARGET_HOST` (ALB DNS name on AWS, gateway locally); users cannot supply hosts. Endpoint must be on an allowlist with allowed methods. Limits from env (defaults: 200 users, 20 users/s spawn, 300 s duration, one test at a time, short cooldown). Auto-stop at duration, watchdog timeout, stop on controller shutdown. Token required.
- **Scenarios** (Locust user classes): `health_baseline`, `read_heavy`, `cached_vs_uncached`, `crud_mixed` (writes only touch records tagged `source=load_test` and are cleaned up afterwards).
- Every Locust request carries `X-CloudPulse-Run-Id` so the backend can attribute requests, per-instance distribution, cache hits/misses and DB activity to the run.
- **Cache comparison workflow:** a "compare cached vs uncached" action runs two sequential runs with identical parameters, linked by a `comparison_group_id`, and the UI overlays their response-time results.
- Show **client-side** latency (Locust) and **server-side** latency (FastAPI middleware) with clear labels; they differ because of network and queueing.
- On completion or stop, store a summary in `load_test_runs` / `load_test_results`: totals, failures, avg/min/max, p50/p95/p99, peak and average RPS, per-instance counts, cache hits/misses, DB query count and average time, and a capped time series (e.g. one point per 5 s).
- Locally, size the defaults modestly so a laptop is not overwhelmed; on AWS, warn that small instance types (e.g. t3.micro/small) limit realistic concurrency.

## 7. Database schema (PostgreSQL, SQLAlchemy models + Pydantic schemas)

- **test\_records:** id, name, description, value, category, source (`seed|manual|load_test`), created\_at, updated\_at. Purpose: CRUD demo and the dataset for cached/uncached queries.
- **request\_logs:** id (bigserial), request\_id (uuid), ts, method, path, status, duration\_ms, instance\_id, cache\_status, db\_status, run\_id (nullable). Purpose: sampled/failed/slow requests for inspection. Indexes on ts and instance\_id. Subject to retention.
- **load\_test\_runs:** id (uuid), scenario, endpoint, method, users, spawn\_rate, duration\_s, cache\_enabled, comparison\_group\_id, status, stop\_reason, started\_at, ended\_at, config (jsonb).
- **load\_test\_results:** id, run\_id (FK), totals, avg/min/max, p50/p95/p99, rps\_avg, rps\_peak, per\_instance (jsonb), cache\_hits, cache\_misses, db\_queries, db\_avg\_ms, timeseries (jsonb, capped).

Schema creation runs once through a separate `db-init` step (not at each backend startup) to avoid races between two instances. Alembic is optional; if skipped, document how schema changes are handled.

## 8. Frontend specification

Professional dark-navy theme with blue/cyan accents and an optional light theme, built with CSS variables (colours, typography, spacing, radii). Responsive grid, smooth transitions, loading skeletons, empty states, clear error messages, accessible contrast and keyboard focus.

Structure: `css/` (variables, base, layout, components, themes), `js/` ES modules (`api.js`, `ws.js`, `state.js`, `charts.js`, `utils.js`, `views/overview.js`, `loadtest.js`, `requests.js`, `instances.js`, `database.js`, `cache.js`, `analytics.js`, `cloud.js`). Hash-based navigation between sections.

Sections:

- **A. Overview:** total / successful / failed requests, RPS, avg/min/max response time, active backend instances, DB and Redis status, current load test.
- **B. Load testing:** users, duration, spawn rate, endpoint (from the server allowlist), method, cache on/off, scenario; Start / Stop / Reset; live active users, requests, successes, failures, RPS, avg response, progress and status; history list of past runs with side-by-side comparison.
- **C. Live requests:** table with request ID, method, endpoint, status, response time, timestamp, backend instance (colour-coded badge), cache status, DB status. Live updates, search, filters (status, instance), sorting, pagination, "showing N of M" when sampled.
- **D. Backend instances:** card per instance (ID, hostname, health, requests, avg response, RPS, CPU if available, last heartbeat/health check) and a **load-distribution chart** (requests per instance, per-run when a test is active).
- **E. Database:** connection status, active connections, query/success/failure counts, average duration, slow queries, operation counts; CRUD demo panel. Two clearly labelled blocks: *Application instrumentation* and *PostgreSQL native statistics*.
- **F. Redis cache:** status, hits, misses, hit/miss ratio, cache response time, memory (when available), cached and uncached test buttons, Clear cache, health. Two labelled blocks: *Application counters* and *Redis native INFO*.
- **G. Analytics (Chart.js):** requests over time; response time over time; successful vs failed; requests per backend instance; database query performance; cache hits vs misses; requests per second; cached vs uncached response-time comparison. Time-range selector (5 m / 15 m / 1 h), rolling windows with bounded memory, empty states.
- **H. Cloud (AWS-only):** CloudWatch summary and target health, with an "unavailable outside AWS" empty state locally.

## 9. CloudWatch integration

Backend uses boto3 with the **EC2 instance IAM role** (least privilege: `cloudwatch:GetMetricData`, `cloudwatch:ListMetrics`, `elasticloadbalancing:DescribeTargetHealth`, `ec2:DescribeInstances`) and a region from env. Cache results for about 60 s (CloudWatch has latency and API costs).

| Metric | Namespace | Notes |
| --- | --- | --- |
| CPUUtilization, NetworkIn/Out, StatusCheckFailed | AWS/EC2 | Default 5-minute granularity; 1-minute needs detailed monitoring (extra cost) |
| RequestCount, TargetResponseTime, HealthyHostCount, UnHealthyHostCount | AWS/ApplicationELB | Dimensions: LoadBalancer and TargetGroup; can lag a few minutes |
| Memory, disk | CWAgent | Requires installing and configuring the CloudWatch Agent |

Use `DescribeTargetHealth` for immediate per-target health (better for the failure demo, since CloudWatch lags). ALB metrics are per load balancer/target group, so **per-instance request distribution comes from FastAPI metrics, not CloudWatch**. In the UI and README, label every number as **AWS CloudWatch** or **Application (FastAPI)** and explain why they can differ. Provide the CloudWatch Agent setup steps as optional.

## 10. AWS deliverables (documentation and scripts only – I execute them)

Under `infrastructure/aws/`: a step-by-step deployment guide with console steps and equivalent AWS CLI commands; user-data scripts that install Docker and Compose; per-host Compose files (`ec2-web/`, `ec2-app/`, `ec2-data/`); security-group rule table (source SG → port); IAM role/policy JSON; ALB, target-group, listener-rule and health-check configuration (healthy/unhealthy thresholds, interval, matcher 200); ACM/HTTPS steps; CloudWatch alarm suggestions; `.env.example` per host; cost notes (stop or terminate resources after demos); a teardown checklist; and verification commands (for example looping `curl` through the ALB and counting `X-Instance-ID` values, `aws elbv2 describe-target-health`, and the unhealthy-target test). Mark everything "not verified on AWS" until I confirm.

## 11. Docker and local commands

Provide Dockerfiles (multi-stage where useful, non-root user, health checks), Compose with named volumes, `depends_on` with health conditions, and a `Makefile` or documented commands for: start (`up -d`), stop (`down`), logs (`logs -f <service>`), restart one service, rebuild (`up -d --build`), and reset test data (a script that truncates test data/metrics and reseeds without deleting history unless asked). Include a smoke-test script that checks both backends respond with different `X-Instance-ID` values through the gateway.

## 12. Project structure

```
cloudpulse/
  frontend/  index.html, css/, js/ (views/), assets/ (vendor/), nginx/, Dockerfile
  backend/   app/ {main.py, api/, core/, models/, schemas/, services/,
                   monitoring/, database/, cache/}, tests/, requirements.txt, Dockerfile
  locust/    locustfile.py, Dockerfile
  infrastructure/  docker-compose.yml, nginx/, aws/
  docs/      architecture.md, presentation-guide.md
  .env.example  .gitignore  README.md
```

You may refine this, but keep it understandable for a student.

## 13. Implementation phases (stop after each for verification)

**Phase 1 – Foundation.** Structure, Compose skeleton, FastAPI app, Postgres, Redis, Nginx, dashboard shell with theme. *Gate:* `docker compose up` works; frontend loads; `/api/health` responds through Nginx; Postgres and Redis not reachable from the host.

**Phase 2 – Core functionality.** Models, `db-init`, seed script, CRUD, cached/uncached endpoints, instance identity, health endpoints, token auth. *Gate:* pytest for CRUD and validation; cache miss then hit proven against Redis; auth failures return 401.

**Phase 3 – Monitoring.** Middleware, Redis metrics pipeline, heartbeats, DB event listeners, Pub/Sub WebSocket, dashboard sections A, C, D, E, F and Chart.js charts. *Gate:* hit endpoints manually and see exact counts match; infra traffic excluded; metrics survive Redis restart without breaking requests.

**Phase 4 – Load testing.** Locust container, controller, allowlist and limits, run history, cache comparison. *Gate:* a real run produces Locust stats; backend counts for the run agree with Locust totals within a small, explained margin; limit violations are rejected; Locust is unreachable from the host.

**Phase 5 – Multiple backends.** Both backends behind the gateway, per-instance and per-run distribution views, failure demo. *Gate:* under load both `X-Instance-ID` values appear in sensible proportion; dashboard shows requests from both while connected to one; health-toggle on one backend shifts traffic to the other and recovers.

**Phase 6 – AWS deployment (documentation phase).** Everything in Sections 3.2, 9 and 10. *Gate:* `docker compose config` validates, scripts pass `shellcheck`, and I follow the guide on a real account; then I report results.

**Phase 7 – Testing and documentation.** Backend tests (API, DB, cache, auth, limits), manual failure scenarios (Redis down, Postgres down, backend stopped, Locust stopped mid-run), README, architecture doc, presentation guide. *Gate:* a final test report listing verified vs unverified items.

## 14. Documentation requirements

README.md: introduction, objectives, stack, architecture with a **Mermaid diagram**, folder structure, local setup, environment-variable table, Docker commands, API reference, load-testing guide, AWS deployment guide, security considerations, troubleshooting, known limitations (single-host backend targets, sampled live table, CloudWatch lag, HTTP-only if no domain), and a verified-features table.

Also create `docs/presentation-guide.md` for my supervisor presentation:

- a plain-language explanation of the project (no jargon walls);
- a 5–7 minute live-demo script (show traffic through the ALB hitting both backends, cached vs uncached run, force one target unhealthy, show CloudWatch vs application metrics);
- the three-EC2 allocation and why it was chosen;
- 10–15 likely viva questions with short answers (for example: why two ports? what is the difference from Auto Scaling? why Redis for metrics? why are Locust and server latencies different?);
- honest limitations and possible future work.

## 15. Definition of done

The project is done only when all of these are demonstrably true: real data in every metric; two independently identified backends receiving real balanced traffic; real Redis hits and misses; real PostgreSQL operations; Locust-driven tests saved and comparable; live dashboard and Chart.js analytics working; Docker environment reproducible from `.env.example`; AWS guide complete with unverified parts clearly marked; documentation finished. Begin now with the **plan** from rule 1 and do not write code until I reply "approved".
