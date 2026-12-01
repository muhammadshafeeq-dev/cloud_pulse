"""Tests for Phase 3C WebSocket /ws/metrics, auth 4401, ping/pong, bounded queue, and Pub/Sub fan-out."""

from __future__ import annotations

import asyncio
import json

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from backend.app.main import app
from backend.app.monitoring.ws_hub import CLIENT_QUEUE_MAXSIZE, WsHub, ws_hub
from backend.tests.conftest import TEST_TOKEN


def test_ws_rejects_bad_token_with_4401(test_db_session, fake_redis):
    with TestClient(app) as tc:
        with tc.websocket_connect("/ws/metrics") as ws:
            ws.send_text(json.dumps({"type": "auth", "token": "wrong-token"}))
            with pytest.raises(WebSocketDisconnect) as exc_info:
                ws.receive_text()
            assert exc_info.value.code == 4401


def test_ws_auth_ok_and_ping_pong(test_db_session, fake_redis):
    with TestClient(app) as tc:
        with tc.websocket_connect("/ws/metrics") as ws:
            ws.send_text(json.dumps({"type": "auth", "token": TEST_TOKEN}))
            first = json.loads(ws.receive_text())
            assert first["type"] == "auth_ok"
            assert first["instance_id"] == "backend-test"

            ws.send_text(json.dumps({"type": "ping", "ts": "2026-12-01T00:00:00Z"}))
            # Drain until pong arrives (1s broadcaster frames may interleave)
            for _ in range(5):
                msg = json.loads(ws.receive_text())
                if msg.get("type") == "pong":
                    assert "ts" in msg
                    break
            else:
                pytest.fail("Did not receive pong response")


def test_ws_hub_bounded_queue_drops_oldest():
    hub = WsHub()
    q = hub.register()
    for i in range(CLIENT_QUEUE_MAXSIZE + 10):
        hub.broadcast_json(json.dumps({"seq": i}))

    assert q.qsize() == CLIENT_QUEUE_MAXSIZE
    oldest = json.loads(q.get_nowait())
    assert oldest["seq"] == 10


@pytest.mark.asyncio
async def test_ws_hub_pubsub_fanout_cross_backend(test_db_session, fake_redis):
    hub = WsHub()
    q = hub.register()

    # Simulate events published by backend-a and backend-b over cp:live
    hub.handle_pubsub_message(
        json.dumps(
            {
                "type": "events_batch",
                "instance_id": "backend-b",
                "total_in_batch": 2,
                "items": [
                    {
                        "request_id": "req-1",
                        "ts": "2026-12-01T00:00:00Z",
                        "method": "GET",
                        "path": "/api/data/cached",
                        "status": 200,
                        "duration_ms": 2.1,
                        "instance_id": "backend-b",
                        "cache_status": "hit",
                        "db_status": None,
                        "run_id": None,
                    }
                ],
            }
        )
    )

    await hub.broadcast_snapshot_once()

    frames = []
    while not q.empty():
        frames.append(json.loads(q.get_nowait()))

    types = [f["type"] for f in frames]
    assert "metrics" in types
    assert "instances" in types
    assert "requests_sample" in types

    sample_frame = next(f for f in frames if f["type"] == "requests_sample")
    assert sample_frame["sampled"] is True
    assert sample_frame["shown"] == 1
    assert sample_frame["items"][0]["instance_id"] == "backend-b"
