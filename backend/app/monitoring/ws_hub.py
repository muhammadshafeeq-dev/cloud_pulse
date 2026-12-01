"""WebSocket broadcast hub and Redis Pub/Sub fan-out (Section 4.2)."""

from __future__ import annotations

import asyncio
import json
import logging
from collections import deque
from typing import Any, Deque, Dict, List, Set

from redis.exceptions import RedisError

from backend.app.cache.redis_client import get_redis
from backend.app.core.config import settings
from backend.app.database.session import async_session_factory
from backend.app.monitoring.collector import LIVE_PUBSUB_CHANNEL
from backend.app.monitoring.reader import (
    iso_now,
    read_cache_metrics,
    read_database_metrics,
    read_instances,
    read_request_aggregates,
)
from backend.app.schemas.ws import (
    RequestSample,
    WsInstances,
    WsMetrics,
    WsRequestsSample,
)

logger = logging.getLogger(__name__)

CLIENT_QUEUE_MAXSIZE = 64


class WsHub:
    """Manages authenticated WebSocket client queues and Redis Pub/Sub fan-out."""

    def __init__(self) -> None:
        self._clients: Set[asyncio.Queue[str]] = set()
        self._pending_events: Deque[Dict[str, Any]] = deque(maxlen=100)

    def register(self) -> asyncio.Queue[str]:
        q: asyncio.Queue[str] = asyncio.Queue(maxsize=CLIENT_QUEUE_MAXSIZE)
        self._clients.add(q)
        return q

    def unregister(self, q: asyncio.Queue[str]) -> None:
        self._clients.discard(q)

    def client_count(self) -> int:
        return len(self._clients)

    @staticmethod
    def _push_bounded(q: asyncio.Queue[str], message: str) -> None:
        """Push to a client queue, dropping the oldest frame if the client is slow."""
        if q.full():
            try:
                q.get_nowait()
            except asyncio.QueueEmpty:
                pass
        try:
            q.put_nowait(message)
        except asyncio.QueueFull:
            pass

    def broadcast_json(self, payload: str) -> None:
        for q in list(self._clients):
            self._push_bounded(q, payload)

    def handle_pubsub_message(self, raw_data: str) -> None:
        """Process one JSON message received on `cp:live`."""
        try:
            data = json.loads(raw_data)
        except json.JSONDecodeError:
            return

        msg_type = data.get("type")
        if msg_type == "events_batch":
            for item in data.get("items") or []:
                self._pending_events.append(item)
        elif msg_type == "loadtest_update":
            self.broadcast_json(raw_data)

    async def broadcast_snapshot_once(self) -> None:
        """Compute 1-second cluster/instances/requests_sample snapshot and fan out."""
        if not self._clients:
            self._pending_events.clear()
            return

        now = iso_now()
        cluster, _, _, _ = await read_request_aggregates("5m")
        instances = await read_instances()
        cache_metrics = await read_cache_metrics("5m")

        db_metrics = None
        try:
            factory = async_session_factory()
            async with factory() as session:
                db_metrics, _, db_status, db_lat = await read_database_metrics(session, "5m")
                cluster.db_status = db_status  # type: ignore[assignment]
                cluster.db_latency_ms = db_lat
        except Exception as exc:
            logger.debug("WS DB metrics read failed: %s", exc)

        ws_metrics = WsMetrics(
            type="metrics",
            ts=now,
            cluster=cluster,
            database=db_metrics,
            cache=cache_metrics,
        )
        self.broadcast_json(ws_metrics.model_dump_json())

        ws_instances = WsInstances(
            type="instances",
            ts=now,
            items=instances,
        )
        self.broadcast_json(ws_instances.model_dump_json())

        if self._pending_events:
            cap = max(1, settings.MAX_LIVE_EVENTS_PER_SECOND)
            drained: List[RequestSample] = []
            while self._pending_events and len(drained) < cap:
                raw_ev = self._pending_events.popleft()
                try:
                    drained.append(RequestSample(**raw_ev))
                except Exception:
                    continue
            if drained:
                ws_req = WsRequestsSample(
                    type="requests_sample",
                    ts=now,
                    items=drained,
                    shown=len(drained),
                    sampled=True,
                    total_global=cluster.total_requests,
                )
                self.broadcast_json(ws_req.model_dump_json())

    async def run_pubsub_loop(self) -> None:
        """Subscribe to Redis Pub/Sub channel `cp:live` and buffer/fan-out events."""
        while True:
            client = get_redis()
            if client is None or not hasattr(client, "pubsub"):
                await asyncio.sleep(2.0)
                continue

            pubsub = client.pubsub()
            try:
                await pubsub.subscribe(LIVE_PUBSUB_CHANNEL)
                while True:
                    msg = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
                    if msg and msg.get("type") == "message":
                        data = msg.get("data")
                        if isinstance(data, bytes):
                            data = data.decode("utf-8", errors="replace")
                        if isinstance(data, str):
                            self.handle_pubsub_message(data)
            except asyncio.CancelledError:
                try:
                    await pubsub.unsubscribe(LIVE_PUBSUB_CHANNEL)
                    await pubsub.aclose()
                except Exception:
                    pass
                raise
            except (RedisError, OSError) as exc:
                logger.warning("Redis Pub/Sub listener reconnecting after error: %s", exc)
                try:
                    await pubsub.aclose()
                except Exception:
                    pass
                await asyncio.sleep(2.0)

    async def run_broadcaster_loop(self) -> None:
        """Push 1-second snapshots to all connected WebSocket clients."""
        while True:
            try:
                await asyncio.sleep(1.0)
                await self.broadcast_snapshot_once()
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.error("Unexpected WS broadcaster error: %s", exc)


ws_hub = WsHub()
