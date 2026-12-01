"""Pytest configuration and shared fixtures for CloudPulse backend tests."""

from __future__ import annotations

import fnmatch
import os
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

# Ensure repository root is on sys.path
ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

# Configure test environment before importing application settings
TEST_TOKEN = "pytest-valid-token-12345"
os.environ.setdefault("CLOUDPULSE_ACCESS_TOKEN", TEST_TOKEN)
os.environ.setdefault("DEBUG", "true")
os.environ.setdefault("INSTANCE_ID", "backend-test")

import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from backend.app.cache import redis_client
from backend.app.database import session as db_session
from backend.app.database.session import get_db
from backend.app.main import app
from backend.app.models.base import Base
from backend.app.monitoring import middleware


class _FakePipeline:
    def __init__(self, redis: "FakeRedis") -> None:
        self._redis = redis
        self._ops: List[Any] = []

    def incrby(self, key: str, amount: int) -> "_FakePipeline":
        self._ops.append(("incrby", key, amount))
        return self

    def hincrby(self, key: str, field: str, amount: int) -> "_FakePipeline":
        self._ops.append(("hincrby", key, field, amount))
        return self

    def hincrbyfloat(self, key: str, field: str, amount: float) -> "_FakePipeline":
        self._ops.append(("hincrbyfloat", key, field, amount))
        return self

    def hset(self, key: str, mapping: Dict[str, str]) -> "_FakePipeline":
        self._ops.append(("hset", key, mapping))
        return self

    def hgetall(self, key: str) -> "_FakePipeline":
        self._ops.append(("hgetall", key))
        return self

    def expire(self, key: str, seconds: int) -> "_FakePipeline":
        self._ops.append(("expire", key, seconds))
        return self

    def xadd(self, key: str, fields: Dict[str, str], maxlen: int = 5000, approximate: bool = True) -> "_FakePipeline":
        self._ops.append(("xadd", key, fields, maxlen))
        return self

    def lpush(self, key: str, value: str) -> "_FakePipeline":
        self._ops.append(("lpush", key, value))
        return self

    def ltrim(self, key: str, start: int, stop: int) -> "_FakePipeline":
        self._ops.append(("ltrim", key, start, stop))
        return self

    def publish(self, channel: str, message: str) -> "_FakePipeline":
        self._ops.append(("publish", channel, message))
        return self

    async def execute(self) -> List[Any]:
        results: List[Any] = []
        for op in self._ops:
            cmd = op[0]
            if cmd == "incrby":
                _, k, amt = op
                val = int(self._redis.store.get(k, "0")) + int(amt)
                self._redis.store[k] = str(val)
                results.append(val)
            elif cmd == "hincrby":
                _, k, f, amt = op
                h = self._redis.hashes.setdefault(k, {})
                h[f] = str(int(h.get(f, "0")) + int(amt))
                results.append(int(h[f]))
            elif cmd == "hincrbyfloat":
                _, k, f, amt = op
                h = self._redis.hashes.setdefault(k, {})
                h[f] = str(float(h.get(f, "0.0")) + float(amt))
                results.append(float(h[f]))
            elif cmd == "hset":
                _, k, mapping = op
                h = self._redis.hashes.setdefault(k, {})
                for mf, mv in mapping.items():
                    h[mf] = str(mv)
                results.append(len(mapping))
            elif cmd == "hgetall":
                _, k = op
                results.append(dict(self._redis.hashes.get(k, {})))
            elif cmd == "expire":
                _, k, sec = op
                self._redis.ttls[k] = sec
                results.append(True)
            elif cmd == "xadd":
                _, k, fields, maxlen = op
                stream = self._redis.streams.setdefault(k, [])
                entry_id = f"{len(stream) + 1}-0"
                stream.append((entry_id, dict(fields)))
                if len(stream) > maxlen:
                    del stream[: len(stream) - maxlen]
                results.append(entry_id)
            elif cmd == "lpush":
                _, k, val = op
                lst = self._redis.lists.setdefault(k, [])
                lst.insert(0, val)
                results.append(len(lst))
            elif cmd == "ltrim":
                _, k, start, stop = op
                lst = self._redis.lists.get(k, [])
                self._redis.lists[k] = lst[start : stop + 1]
                results.append(True)
            elif cmd == "publish":
                _, channel, message = op
                self._redis.published.append((channel, message))
                results.append(1)
        self._ops.clear()
        return results


class FakeRedis:
    """In-memory async Redis double supporting strings, hashes, lists, streams, and pipelines."""

    def __init__(self) -> None:
        self.store: Dict[str, str] = {}
        self.hashes: Dict[str, Dict[str, str]] = {}
        self.lists: Dict[str, List[str]] = {}
        self.streams: Dict[str, List[Tuple[str, Dict[str, str]]]] = {}
        self.ttls: Dict[str, int] = {}
        self.published: List[Tuple[str, str]] = []

    def pipeline(self, transaction: bool = False) -> _FakePipeline:
        return _FakePipeline(self)

    async def ping(self) -> bool:
        return True

    async def get(self, key: str) -> Optional[str]:
        return self.store.get(key)

    async def mget(self, *keys: str) -> List[Optional[str]]:
        return [self.store.get(k) for k in keys]

    async def set(self, key: str, value: Any, nx: bool = False, ex: Optional[int] = None) -> bool:
        if nx and key in self.store:
            return False
        self.store[key] = str(value)
        if ex is not None:
            self.ttls[key] = int(ex)
        return True

    async def incr(self, key: str) -> int:
        val = int(self.store.get(key, "0")) + 1
        self.store[key] = str(val)
        return val

    async def expire(self, key: str, seconds: int) -> bool:
        if key in self.store or key in self.hashes or key in self.lists or key in self.streams:
            self.ttls[key] = seconds
            return True
        return False

    async def lrange(self, key: str, start: int, stop: int) -> List[str]:
        lst = self.lists.get(key, [])
        return lst[start : stop + 1]

    async def hgetall(self, key: str) -> Dict[str, str]:
        return dict(self.hashes.get(key, {}))

    async def publish(self, channel: str, message: str) -> int:
        self.published.append((channel, message))
        return 1

    async def scan(self, cursor: int = 0, match: str = "*", count: int = 100) -> Tuple[int, List[str]]:
        all_keys = (
            set(self.store.keys())
            | set(self.hashes.keys())
            | set(self.lists.keys())
            | set(self.streams.keys())
        )
        matched = sorted(k for k in all_keys if fnmatch.fnmatch(k, match))
        return 0, matched

    async def unlink(self, *keys: str) -> int:
        removed = 0
        for k in keys:
            found = False
            for bucket in (self.store, self.hashes, self.lists, self.streams):
                if k in bucket:
                    del bucket[k]
                    found = True
            if found:
                self.ttls.pop(k, None)
                removed += 1
        return removed

    async def aclose(self) -> None:
        return None


def _drain_all_queues() -> None:
    for q in (middleware.metrics_queue, middleware.db_metrics_queue, middleware.retention_queue):
        while not q.empty():
            try:
                q.get_nowait()
            except Exception:
                break
    middleware.metrics_dropped = 0
    middleware.db_metrics_dropped = 0
    middleware.retention_dropped = 0
    middleware.requests_processed = 0


@pytest_asyncio.fixture
async def test_db_session():
    """Create an isolated in-memory SQLite database per test."""
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)

    async def _override_get_db():
        async with factory() as session:
            try:
                yield session
                await session.commit()
            except Exception:
                await session.rollback()
                raise

    app.dependency_overrides[get_db] = _override_get_db
    prev_engine = db_session._engine
    prev_factory = db_session._session_factory
    db_session._engine = engine
    db_session._session_factory = factory
    try:
        yield factory
    finally:
        app.dependency_overrides.pop(get_db, None)
        db_session._engine = prev_engine
        db_session._session_factory = prev_factory
        await engine.dispose()


@pytest_asyncio.fixture
def fake_redis():
    """Attach an isolated FakeRedis instance and clear monitoring queues."""
    _drain_all_queues()
    client = FakeRedis()
    prev = redis_client._redis_client
    redis_client._redis_client = client
    try:
        yield client
    finally:
        redis_client._redis_client = prev
        _drain_all_queues()


@pytest_asyncio.fixture
async def client(test_db_session, fake_redis):
    """Async HTTP client wired to the FastAPI app with test DB and FakeRedis."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as ac:
        yield ac


def auth_headers(token: str = TEST_TOKEN) -> Dict[str, str]:
    return {"Authorization": f"Bearer {token}"}
