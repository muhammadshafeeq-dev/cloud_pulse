"""CLI entry point for one-shot database schema creation and seeding."""

from __future__ import annotations

import asyncio
import logging
import sys

from backend.app.database.init_db import init_database
from backend.app.database.session import close_engine_pool

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)


async def _main() -> None:
    seed_override = int(sys.argv[1]) if len(sys.argv) > 1 else None
    try:
        await init_database(seed_count=seed_override)
    finally:
        await close_engine_pool()


if __name__ == "__main__":
    asyncio.run(_main())
