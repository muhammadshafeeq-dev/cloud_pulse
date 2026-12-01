"""WebSocket /ws/metrics endpoint (Section 4.2 & 4.7)."""

from __future__ import annotations

import asyncio
import json
import logging
import secrets

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from backend.app.core.config import settings
from backend.app.monitoring.reader import iso_now
from backend.app.monitoring.ws_hub import ws_hub
from backend.app.schemas.ws import (
    WS_AUTH_TIMEOUT_S,
    WS_CLOSE_UNAUTHORIZED,
    WsAuthOk,
    WsPong,
)

logger = logging.getLogger(__name__)

router = APIRouter(tags=["WebSocket"])


def _token_matches(provided: str) -> bool:
    expected = settings.CLOUDPULSE_ACCESS_TOKEN
    if not expected or not provided:
        return False
    return secrets.compare_digest(provided.encode("utf-8"), expected.encode("utf-8"))


@router.websocket("/ws/metrics")
async def ws_metrics_endpoint(websocket: WebSocket) -> None:
    """Authenticate via first frame `{type:"auth", token}` within 5s, then stream live telemetry."""
    await websocket.accept()

    # Step 1: First-message authentication within WS_AUTH_TIMEOUT_S (never read token from URL)
    try:
        raw_auth = await asyncio.wait_for(websocket.receive_text(), timeout=WS_AUTH_TIMEOUT_S)
        auth_msg = json.loads(raw_auth)
    except (asyncio.TimeoutError, json.JSONDecodeError, WebSocketDisconnect):
        try:
            await websocket.close(code=WS_CLOSE_UNAUTHORIZED)
        except Exception:
            pass
        return

    if (
        not isinstance(auth_msg, dict)
        or auth_msg.get("type") != "auth"
        or not isinstance(auth_msg.get("token"), str)
        or not _token_matches(auth_msg["token"])
    ):
        await websocket.close(code=WS_CLOSE_UNAUTHORIZED)
        return

    auth_ok = WsAuthOk(
        type="auth_ok",
        ts=iso_now(),
        instance_id=settings.INSTANCE_ID,
    )
    await websocket.send_text(auth_ok.model_dump_json())

    # Step 2: Register bounded queue and run receiver/sender concurrently
    queue = ws_hub.register()

    async def _receiver() -> None:
        while True:
            raw = await websocket.receive_text()
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                continue
            if isinstance(msg, dict) and msg.get("type") == "ping":
                pong = WsPong(type="pong", ts=iso_now())
                ws_hub._push_bounded(queue, pong.model_dump_json())

    async def _sender() -> None:
        while True:
            payload = await queue.get()
            await websocket.send_text(payload)

    recv_task = asyncio.create_task(_receiver())
    send_task = asyncio.create_task(_sender())
    try:
        done, pending = await asyncio.wait(
            {recv_task, send_task},
            return_when=asyncio.FIRST_COMPLETED,
        )
        for t in pending:
            t.cancel()
        await asyncio.gather(*pending, return_exceptions=True)
        for t in done:
            exc = t.exception()
            if exc and not isinstance(exc, (WebSocketDisconnect, asyncio.CancelledError)):
                logger.debug("WS task exited: %s", exc)
    except WebSocketDisconnect:
        pass
    finally:
        ws_hub.unregister(queue)
