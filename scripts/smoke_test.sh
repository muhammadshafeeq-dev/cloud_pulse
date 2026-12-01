#!/usr/bin/env bash
# CloudPulse Gateway Smoke Test (Phase 3E)
# Sends N requests (default 200) through the Nginx gateway / ALB and verifies
# that both backend-a and backend-b answer with X-Instance-ID.
#
# Usage:
#   ./scripts/smoke_test.sh [BASE_URL] [COUNT]
# Example:
#   ./scripts/smoke_test.sh http://localhost:80 200

set -euo pipefail

BASE_URL="${1:-http://localhost:80}"
COUNT="${2:-200}"
ENDPOINT="${BASE_URL%/}/api/instance-info"

echo "Running CloudPulse smoke test: ${COUNT} requests to ${ENDPOINT}"

tmp_file="$(mktemp)"
trap 'rm -f "$tmp_file"' EXIT

for _ in $(seq 1 "$COUNT"); do
  id_val="$(curl -sSI "$ENDPOINT" | awk -F': ' 'tolower($1)=="x-instance-id" {gsub(/\r/, "", $2); print $2; exit}')"
  if [[ -z "$id_val" ]]; then
    echo "FAIL: response missing X-Instance-ID header" >&2
    exit 1
  fi
  echo "$id_val" >> "$tmp_file"
done

echo "Distribution across X-Instance-ID:"
sort "$tmp_file" | uniq -c

unique_count="$(sort -u "$tmp_file" | wc -l | tr -d ' ')"
if [[ "$unique_count" -lt 2 ]]; then
  echo "FAIL: expected at least 2 distinct X-Instance-ID values, got ${unique_count}" >&2
  exit 1
fi

echo "PASS: ${unique_count} backend instances answered across ${COUNT} requests."
