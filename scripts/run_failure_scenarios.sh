#!/usr/bin/env bash
# Automated runner for CloudPulse failure scenarios (Phase 6B)
# Status: IMPLEMENTED, NOT VERIFIED (requires Docker Compose running locally)
#
# Usage:
#   ./scripts/run_failure_scenarios.sh <BASE_URL> <TOKEN>

set -euo pipefail

BASE_URL="${1:-http://localhost:80}"
TOKEN="${2:?Usage: run_failure_scenarios.sh <BASE_URL> <TOKEN>}"
COMPOSE_FILE="infrastructure/docker-compose.yml"

echo "=== Scenario 1: Redis down ==="
docker compose -f "$COMPOSE_FILE" stop redis
code_data=$(curl -s -o /dev/null -w "%{http_code}" "${BASE_URL}/api/data/cached")
code_ready=$(curl -s -o /dev/null -w "%{http_code}" -H "Authorization: Bearer $TOKEN" "${BASE_URL}/api/health/ready")
echo "  /api/data/cached -> HTTP $code_data (expect 200)"
echo "  /api/health/ready -> HTTP $code_ready (expect 503)"
docker compose -f "$COMPOSE_FILE" start redis
sleep 5

echo "=== Scenario 2: Postgres down ==="
docker compose -f "$COMPOSE_FILE" stop postgres
code_health=$(curl -s -o /dev/null -w "%{http_code}" "${BASE_URL}/api/health")
code_rec=$(curl -s -o /dev/null -w "%{http_code}" -H "Authorization: Bearer $TOKEN" "${BASE_URL}/api/test-records")
echo "  /api/health -> HTTP $code_health (expect 200)"
echo "  /api/test-records -> HTTP $code_rec (expect 503)"
docker compose -f "$COMPOSE_FILE" start postgres
sleep 5

echo "=== Scenario 3: Backend-b stopped ==="
docker compose -f "$COMPOSE_FILE" stop backend-b
for i in $(seq 1 5); do
  code=$(curl -s -o /dev/null -w "%{http_code}" "${BASE_URL}/api/health")
  echo "  request $i -> HTTP $code"
done
docker compose -f "$COMPOSE_FILE" start backend-b
sleep 5

echo "=== Scenario 5: Metrics reset ==="
curl -sS -X POST -H "Authorization: Bearer $TOKEN" "${BASE_URL}/api/metrics/reset"
echo ""
echo "Automated failure scenarios complete."
