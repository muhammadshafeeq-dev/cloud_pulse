#!/usr/bin/env bash
# CloudPulse AWS Deployment Verification Script
# Status: NOT VERIFIED ON AWS (run from your local machine or EC2 after DEPLOY.md)
#
# Usage:
#   ./infrastructure/aws/verify.sh <ALB_BASE_URL> <TG_BACKEND_ARN> <TOKEN>
# Example:
#   ./infrastructure/aws/verify.sh http://cloudpulse-alb-123.us-east-1.elb.amazonaws.com arn:aws:elasticloadbalancing:... my-token

set -euo pipefail

ALB_URL="${1:?Usage: verify.sh <ALB_URL> <TG_BACKEND_ARN> <TOKEN>}"
TG_ARN="${2:?Usage: verify.sh <ALB_URL> <TG_BACKEND_ARN> <TOKEN>}"
TOKEN="${3:?Usage: verify.sh <ALB_URL> <TG_BACKEND_ARN> <TOKEN>}"

echo "=== 1. Checking ALB Target Group Health ==="
aws elbv2 describe-target-health --target-group-arn "$TG_ARN" --output table

echo "=== 2. Looping 40 requests through ALB to count X-Instance-ID ==="
tmp_file="$(mktemp)"
trap 'rm -f "$tmp_file"' EXIT

for _ in $(seq 1 40); do
  id_val="$(curl -sSI "${ALB_URL%/}/api/instance-info" | awk -F': ' 'tolower($1)=="x-instance-id" {gsub(/\r/, "", $2); print $2; exit}')"
  echo "${id_val:-MISSING}" >> "$tmp_file"
done
sort "$tmp_file" | uniq -c

echo "=== 3. Testing Targeted 503 Health-Toggle Demo on backend-b ==="
curl -sS -X POST "${ALB_URL%/}/api/admin/health-toggle" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"target":"backend-b","duration_s":60,"reason":"AWS ALB verification"}'
echo ""
echo "Waiting 25s for ALB unhealthy threshold (2 x 10s interval)..."
sleep 25
aws elbv2 describe-target-health --target-group-arn "$TG_ARN" --output table

echo "=== 4. Restoring backend-b health ==="
curl -sS -X POST "${ALB_URL%/}/api/admin/health-toggle" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"target":"backend-b","duration_s":0}'
echo ""
