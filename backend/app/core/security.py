"""CloudPulse Security & Authentication.

Implements token verification with constant-time comparison (Section 4.7).
Protects admin, load test, and telemetry endpoints.
"""

import secrets
from typing import Optional
from fastapi import Depends, HTTPException, Security, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from backend.app.core.config import settings

security_bearer = HTTPBearer(auto_error=False)


def verify_token(
    credentials: Optional[HTTPAuthorizationCredentials] = Security(security_bearer)
) -> bool:
    """Validate Bearer token using constant-time comparison to prevent timing attacks."""
    if not credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing authorization token. Provide 'Authorization: Bearer <token>'",
            headers={"WWW-Authenticate": "Bearer"}
        )

    provided = credentials.credentials.encode("utf-8")
    expected = settings.CLOUDPULSE_ACCESS_TOKEN.encode("utf-8")

    if not secrets.compare_digest(provided, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid access token",
            headers={"WWW-Authenticate": "Bearer"}
        )

    return True
