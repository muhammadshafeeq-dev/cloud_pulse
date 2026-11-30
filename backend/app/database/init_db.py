"""Database initialisation — table creation and seed data."""

from __future__ import annotations

import logging
import random

from sqlalchemy import func, select, text

from backend.app.database.session import create_engine_pool, async_session_factory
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

SEED_COUNT = 50_000
BATCH_SIZE = 5_000


async def init_database() -> None:
    """Create all tables and seed test_records if empty."""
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
            return

        logger.info("Seeding %d test_records …", SEED_COUNT)
        rng = random.Random(42)  # deterministic seed

        for batch_start in range(0, SEED_COUNT, BATCH_SIZE):
            rows = []
            for i in range(batch_start, min(batch_start + BATCH_SIZE, SEED_COUNT)):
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
        logger.info("Seeded %d test_records successfully.", SEED_COUNT)
