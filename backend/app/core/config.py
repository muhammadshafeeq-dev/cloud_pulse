"""CloudPulse Application Configuration.

Pydantic Settings for type validation and environment variable parsing.
All secrets and instance identities come from environment variables.
"""

from __future__ import annotations

from typing import List, Optional
from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_EXAMPLE_PLACEHOLDER_TOKENS = {
    "cloudpulse-super-secret-token-change-in-prod",
    "cloudpulse-dev-secret-token",
    "changeme",
}


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Instance Identity (Section 4.1)
    INSTANCE_ID: str = "backend-a"
    HOST: str = "0.0.0.0"
    PORT: int = 8001
    DEBUG: bool = False

    # Security (Section 4.7) — no default token; must be set via environment
    CLOUDPULSE_ACCESS_TOKEN: str = ""
    AUTH_RATE_LIMIT_PER_MIN: int = 10
    CORS_ORIGINS: List[str] = []

    # Data Tier: PostgreSQL & Redis
    DATABASE_URL: str = "postgresql+asyncpg://cloudpulse:cloudpulse_secure_password@postgres:5432/cloudpulse_db"
    DATABASE_POOL_SIZE: int = 10
    DATABASE_MAX_OVERFLOW: int = 5
    SEED_RECORD_COUNT: int = 50_000

    REDIS_URL: str = "redis://:redis_secure_password@redis:6379/0"
    REDIS_MAX_CONNECTIONS: int = 20

    # Load Testing Boundaries & Controller (Section 6)
    LOAD_TEST_TARGET_HOST: str = "http://frontend:80"
    LOCUST_API_URL: str = "http://locust:8089"
    MAX_SIMULATED_USERS: int = 200
    MAX_SPAWN_RATE: int = 20
    MAX_TEST_DURATION_SECONDS: int = 300
    LOAD_TEST_COOLDOWN_SECONDS: int = 5

    # Metrics Pipeline & Retention
    METRICS_RETENTION_HOURS: int = 24
    REQUEST_LOGS_MAX_ROWS: int = 50_000
    REQUEST_LOG_SAMPLE_RATE: float = 0.1
    MAX_LIVE_EVENTS_PER_SECOND: int = 20
    SLOW_QUERY_THRESHOLD_MS: float = 200.0

    # AWS Integration (Section 9)
    AWS_REGION: str = "us-east-1"
    EC2_INSTANCE_IDS: List[str] = []
    ALB_TARGET_GROUP_BACKEND_ARN: Optional[str] = None
    ALB_ARN: Optional[str] = None

    @model_validator(mode="after")
    def _validate_access_token(self) -> "Settings":
        """Refuse to start in non-debug mode if the access token is empty or a placeholder."""
        token = self.CLOUDPULSE_ACCESS_TOKEN.strip()
        if not self.DEBUG:
            if not token:
                raise ValueError(
                    "CLOUDPULSE_ACCESS_TOKEN must be set when DEBUG is false."
                )
            if token in _EXAMPLE_PLACEHOLDER_TOKENS:
                raise ValueError(
                    "CLOUDPULSE_ACCESS_TOKEN must not use the .env.example placeholder when DEBUG is false."
                )
        return self


settings = Settings()
