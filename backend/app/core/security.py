"""CloudPulse Security & Authentication.

Implements constant-time token verification and a Redis-backed failed-attempt
rate limiter (Section 4.7).
"""

from __future__ import annotations

import logging
import secrets
from typing import Optional

from fastapi import HTTPException, Request, Security, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from redis.exceptions import RedisError

from backend.app.cache.redis_client import get_redis
from backend.app.core.config import settings

logger = logging.getLogger(__name__)

security_bearer = HTTPBearer(auto_error=False)


def _client_ip(request: Request) -> str:
    """Extract client IP from X-Forwarded-For (first hop) or peer address."""
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        first = forwarded.split(",")[0].strip()
        if first:
            return first
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


async def _check_rate_limit(ip: str) -> None:
    """Reject requests with 429 if failed auth attempts exceed limit in the last 60s."""
    client = get_redis()
    if client is None:
        return
    key = f"cp:auth_fail:{ip}"
    try:
        raw = await client.get(key)
        if raw is not None and int(raw) >= settings.AUTH_RATE_LIMIT_PER_MIN:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many failed authentication attempts. Try again in a minute.",
            )
    except HTTPException:
        raise
    except (RedisError, OSError, ValueError) as exc:
        logger.warning("Auth rate-limit check failed open: %s", exc)


async def _record_failed_attempt(ip: str) -> None:
    """Increment failed auth attempt counter in Redis with a 60s window."""
    client = get_redis()
    if client is None:
        return
    key = f"cp:auth_fail:{ip}"
    try:
        count = await client.incr(key)
        if count == 1:
            await client.expire(key, 60)
    except (RedisError, OSError) as exc:
        logger.warning("Auth rate-limit increment failed open: %s", exc)


async def verify_token(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Security(security_bearer),
) -> bool:
    """Validate Bearer token using constant-time comparison and per-IP rate limiting."""
    ip = _client_ip(request)
    await _check_rate_limit(ip)

    if not credentials:
        await _record_failed_attempt(ip)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing authorization token. Provide 'Authorization: Bearer <token>'",
            headers={"WWW-Authenticate": "Bearer"},
        )

    expected_token = settings.CLOUDPULSE_ACCESS_TOKEN
    if not expected_token:
        await _record_failed_attempt(ip)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Server access token is not configured",
            headers={"WWW-Authenticate": "Bearer"},
        )

    provided = credentials.credentials.encode("utf-8")
    expected = expected_token.encode("utf-8")

    if not secrets.compare_digest(provided, expected):
        await _record_failed_attempt(ip)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid access token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    return True
