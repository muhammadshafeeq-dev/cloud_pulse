"""Native PostgreSQL statistics via pg_stat_database / pg_stat_activity."""

from __future__ import annotations

from typing import Any, Dict

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


async def get_pg_native_stats(session: AsyncSession) -> Dict[str, Any]:
    """Query pg_stat_database and pg_stat_activity for the current DB.

    Returns a dict with connection count and core database counters.
    """
    # pg_stat_database for the current database
    db_stats_row = await session.execute(
        text(
            "SELECT numbackends, xact_commit, xact_rollback, "
            "       blks_hit, blks_read, tup_returned "
            "FROM pg_stat_database "
            "WHERE datname = current_database()"
        )
    )
    row = db_stats_row.mappings().first()

    # pg_stat_activity — active connection count
    activity_row = await session.execute(
        text(
            "SELECT count(*) AS connection_count "
            "FROM pg_stat_activity "
            "WHERE datname = current_database()"
        )
    )
    conn_count = activity_row.scalar_one()

    if row is None:
        return {"connection_count": conn_count}

    return {
        "connection_count": conn_count,
        "numbackends": row["numbackends"],
        "xact_commit": row["xact_commit"],
        "xact_rollback": row["xact_rollback"],
        "blks_hit": row["blks_hit"],
        "blks_read": row["blks_read"],
        "tup_returned": row["tup_returned"],
    }
