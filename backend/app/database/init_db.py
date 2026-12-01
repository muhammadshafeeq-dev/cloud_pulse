"""Database initialisation — table creation and seed data."""

from __future__ import annotations

import logging
import random

from sqlalchemy import func, select

from backend.app.core.config import settings
from backend.app.database.session import async_session_factory, close_engine_pool, create_engine_pool
from backend.app.models.base import Base
# Import models so metadata knows about them
from backend.app.models.test_record import TestRecord  # noqa: F401
from backend.app.models.request_log import RequestLog  # noqa: F401
from backend.app.models.load_test import LoadTestRun, LoadTestResult  # noqa: F401

logger = logging.getLogger(__name__)

CATEGORIES = [
    "Compute", "Database", "Cache", "Network",
    "Storage", "Security", "Monitoring", "Analytics",
]

BATCH_SIZE = 5_000


async def init_database(seed_count: int | None = None) -> int:
    """Create all tables and seed test_records if empty. Returns rows inserted."""
    target_count = seed_count if seed_count is not None else settings.SEED_RECORD_COUNT
    engine = create_engine_pool()

    # Create tables
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    logger.info("Database tables created / verified.")

    # Seed data
    factory = async_session_factory()
    async with factory() as session:
        result = await session.execute(
            select(func.count()).select_from(TestRecord)
        )
        count = result.scalar_one()

        if count > 0:
            logger.info("test_records already has %d rows — skipping seed.", count)
            return 0

        if target_count <= 0:
            logger.info("SEED_RECORD_COUNT=%d — skipping seed.", target_count)
            return 0

        logger.info("Seeding %d test_records …", target_count)
        rng = random.Random(42)  # deterministic seed

        for batch_start in range(0, target_count, BATCH_SIZE):
            rows = []
            for i in range(batch_start, min(batch_start + BATCH_SIZE, target_count)):
                cat = CATEGORIES[i % len(CATEGORIES)]
                rows.append(
                    {
                        "name": f"{cat.lower()}-metric-{i:06d}",
                        "description": f"Auto-seeded {cat} record #{i}",
                        "value": round(rng.uniform(0.0, 1000.0), 2),
                        "category": cat,
                        "source": "seed",
                    }
                )
            await session.execute(
                TestRecord.__table__.insert(),
                rows,
            )
            await session.flush()

        await session.commit()
        logger.info("Seeded %d test_records successfully.", target_count)
        return target_count
