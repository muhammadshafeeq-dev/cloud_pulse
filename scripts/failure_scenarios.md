# CloudPulse Manual Failure Scenarios (Phase 6B)

Run these five scenarios locally with Docker Compose (`infrastructure/docker-compose.yml`) before your supervisor demo, and capture screenshots for your presentation.

| # | Scenario | Command | Expected Result | What to Screenshot |
| --- | --- | --- | --- | --- |
| 1 | **Redis down** | `docker compose -f infrastructure/docker-compose.yml stop redis` | `/api/data/cached` still returns `200` (cache bypassed, `cache: "bypass"`); `/api/health/ready` returns `503` with `redis: "unavailable"`; dashboard shows Redis unhealthy and `-` for unknown values (no invented numbers). Restart with `start redis`. | Overview / Cache view showing Redis unhealthy + `-`, and `curl` showing `200` on `/api/data/cached`. |
| 2 | **Postgres down** | `docker compose -f infrastructure/docker-compose.yml stop postgres` | `/api/health` stays `200` (liveness has no DB call); `/api/test-records` returns generic `503` error; dashboard shows DB unhealthy. Restart with `start postgres`. | Overview / Database view showing DB unhealthy + inline error with Retry button, and `200` on `/api/health`. |
| 3 | **Backend stopped** | `docker compose -f infrastructure/docker-compose.yml stop backend-b` | Nginx gateway keeps serving via `backend-a` (passive failover); within ~15s, `backend-b` heartbeat expires and disappears or shows offline. Restart with `start backend-b`. | Instances view showing only `backend-a` active, plus `smoke_test` or `curl` still returning `200`. |
| 4 | **Locust stopped mid-run** | Start a 60s load test, then run `docker compose -f infrastructure/docker-compose.yml stop locust` | Monitor loop marks the run `failed` (`stop_reason: "locust_unreachable"`), releases `cp:lock:loadtest`, and clears `RUNNING` in the UI. Restart with `start locust`. | Load Testing history row showing `failed` / `locust_unreachable` and Idle status in the UI. |
| 5 | **Metrics reset** | Click **Reset Metrics** in Load Testing (or `POST /api/metrics/reset`) | Only `cp:*` keys are deleted; `cache:*` keys and PostgreSQL `load_test_runs` history remain intact. | History table still populated after reset while live counters reset. |
