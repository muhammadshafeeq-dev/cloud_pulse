# CloudPulse Test & Verification Report

**Date:** 2026-12-01  
**Environment:** Windows 11, Python 3.12.10 (`.venv`), Node.js v24.20.0 (Docker, `shellcheck`, and Chrome DevTools remote debugging are not installed in this environment).

---

## 1. Summary

| Check Category | Status | Evidence |
| --- | --- | --- |
| **Backend Automated Suite (`pytest`)** | **VERIFIED** | `.\.venv\Scripts\python.exe -m pytest backend/tests -q` → `117 passed, 4 warnings in 6.97s` (uses in-memory `aiosqlite` + `FakeRedis` + `botocore.stub.Stubber` + mocked Locust transport) |
| **Frontend JS Syntax (`node --check`)** | **VERIFIED** | `node --check` on all 16 JS files (`frontend/js/*.js`, `frontend/js/views/*.js`, `frontend/dev/mock-api.js`) → `JS_SYNTAX_OK` (exit code 0) |
| **Compose YAML Syntax** | **VERIFIED** | `yaml.safe_load` on all 4 `docker-compose.yml` files → `YAML OK` (exit code 0) |
| **Docker Compose Runtime & Port Isolation** | **IMPLEMENTED, NOT VERIFIED** | `docker` not installed here; run `docker compose -f infrastructure/docker-compose.yml up -d --build` and `nc -zv localhost 5432 6379 8089` locally |
| **Live Browser UI & Mobile/CSP/A11y Checks** | **IMPLEMENTED, NOT VERIFIED** | Chrome remote debugging not running here; verify XSS, `?demo=1`, `390px` viewport, Tab/Esc modal, and enforcing CSP in browser |
| **5 Manual Failure Scenarios** | **IMPLEMENTED, NOT VERIFIED** | Documented in `scripts/failure_scenarios.md` and `scripts/run_failure_scenarios.sh`; requires Docker Compose |
| **AWS 3-EC2 + ALB + CloudWatch Deployment** | **AWS-ONLY, TO BE VERIFIED BY USER** | Documented in `infrastructure/aws/DEPLOY.md` and `verify.sh` |

---

## 2. Detailed Automated Test Coverage (`117 passed`)

| Test File | Tests | What Is Verified |
| --- | --- | --- |
| `backend/tests/test_schemas.py` | 92 | All 40 examples in `docs/api-contract.md` validate against `backend/app/schemas/*.py`, `snake_case` enforcement, `null` preservation, pagination/error shapes, WS constants |
| `backend/tests/test_auth.py` | 4 | Public routes allow anonymous access; protected routes return `401`; 11th failed attempt returns `429`; `Settings(DEBUG=False)` rejects empty/placeholder tokens |
| `backend/tests/test_records.py` | 2 | `POST`/`GET`/`PUT`/`DELETE` round-trip and `422` validation detail array |
| `backend/tests/test_cache.py` | 2 | `/api/data/cached` `miss` → `hit` (`cache:data:v1`, 30s TTL), `/api/data/uncached` `bypass`, and DB fallback when Redis is down |
| `backend/tests/test_metrics_pipeline.py` | 5 | Histogram bucket mapping & percentile math, `infra` traffic exclusion, bounded queue overflow (`metrics_dropped`), Redis-down fail-open, `cp:*` vs `cache:*` reset isolation |
| `backend/tests/test_ws.py` | 4 | `/ws/metrics` closes with `4401` on bad token, `auth_ok` + `ping`/`pong`, bounded per-client queue drop-oldest, `cp:live` Pub/Sub fan-out |
| `backend/tests/test_loadtest_limits.py` | 4 | `/api/load-tests/config`, over-limit/allowlist `422` rejection, `409` concurrent conflict + `stop`, `LoadTestResultsResponse` contract shape |
| `backend/tests/test_health_toggle.py` | 2 | `401` auth, `404` unknown target, Redis TTL key `cp:health_toggle:*`, `/api/health` returning `503`, `unhealthy_forced` heartbeat, `duration_s=0` recovery |
| `backend/tests/test_cloudwatch.py` | 2 | Off-AWS `{is_aws: false}` empty state; on-AWS `GetMetricData` + `DescribeTargetHealth` + 60s Redis cache via `botocore.stub.Stubber` |
