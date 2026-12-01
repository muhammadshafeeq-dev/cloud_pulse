"""Live WebSocket verification script for CloudPulse (Phase 3C gate).

Usage:
    python scripts/ws_check.py --url ws://localhost:80/ws/metrics --http http://localhost:80 --token <TOKEN>
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys

import httpx
import websockets


async def check_bad_token(ws_url: str) -> None:
    print("[1/3] Checking bad token closes with code 4401...")
    async with websockets.connect(ws_url) as ws:
        await ws.send(json.dumps({"type": "auth", "token": "wrong-token-value"}))
        try:
            await asyncio.wait_for(ws.recv(), timeout=6)
        except websockets.ConnectionClosed as exc:
            assert exc.code == 4401, f"Expected close code 4401, got {exc.code}"
            print(f"  PASS: closed with code {exc.code}")
            return
    raise AssertionError("Connection was not closed with 4401")


async def check_metrics_stream(ws_url: str, token: str) -> None:
    print("[2/3] Authenticating and reading 3 metrics messages...")
    async with websockets.connect(ws_url) as ws:
        await ws.send(json.dumps({"type": "auth", "token": token}))
        auth_ok = json.loads(await asyncio.wait_for(ws.recv(), timeout=5))
        assert auth_ok.get("type") == "auth_ok", f"Unexpected auth response: {auth_ok}"
        print(f"  Connected to instance: {auth_ok.get('instance_id')}")

        seen_metrics = 0
        while seen_metrics < 3:
            msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=5))
            if msg.get("type") == "metrics":
                seen_metrics += 1
                print(f"  metrics #{seen_metrics}: {json.dumps(msg)}")
    print("  PASS: received 3 metrics messages")


async def check_cross_backend_events(ws_url: str, http_url: str, token: str) -> None:
    print("[3/3] Checking cross-backend Pub/Sub fan-out through gateway...")
    seen_instances = set()
    async with websockets.connect(ws_url) as ws:
        await ws.send(json.dumps({"type": "auth", "token": token}))
        auth_ok = json.loads(await asyncio.wait_for(ws.recv(), timeout=5))
        assert auth_ok.get("type") == "auth_ok"

        async with httpx.AsyncClient(base_url=http_url, timeout=5.0) as client:
            for _ in range(20):
                r = await client.get("/api/data/uncached")
                assert r.status_code == 200

        deadline = asyncio.get_event_loop().time() + 10.0
        while asyncio.get_event_loop().time() < deadline and len(seen_instances) < 2:
            msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=5))
            if msg.get("type") == "requests_sample":
                for item in msg.get("items", []):
                    if item.get("instance_id"):
                        seen_instances.add(item["instance_id"])

    assert len(seen_instances) >= 2, f"Expected events from >=2 backends, saw: {seen_instances}"
    print(f"  PASS: observed live events from {sorted(seen_instances)}")


async def main() -> int:
    parser = argparse.ArgumentParser(description="Verify CloudPulse WebSocket /ws/metrics")
    parser.add_argument("--url", default="ws://localhost:80/ws/metrics")
    parser.add_argument("--http", default="http://localhost:80")
    parser.add_argument("--token", default=os.environ.get("CLOUDPULSE_ACCESS_TOKEN", ""))
    args = parser.parse_args()

    if not args.token:
        print("ERROR: Provide --token or set CLOUDPULSE_ACCESS_TOKEN", file=sys.stderr)
        return 2

    await check_bad_token(args.url)
    await check_metrics_stream(args.url, args.token)
    await check_cross_backend_events(args.url, args.http, args.token)
    print("All WebSocket checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
