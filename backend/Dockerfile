# Multi-stage secure build for CloudPulse FastAPI Backend
FROM python:3.12-slim AS builder

WORKDIR /build

# Install build dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir --prefix=/install -r requirements.txt

# Final runtime image
FROM python:3.12-slim

# Create a non-root system user and group (Section 11)
RUN groupadd -r cloudpulse && useradd -r -g cloudpulse -d /home/cloudpulse -m -s /bin/bash cloudpulse

WORKDIR /app

# Copy installed packages from builder
COPY --from=builder /install /usr/local

# Copy application code
COPY app/ /app/backend/app/

# Environment defaults
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PORT=8001 \
    INSTANCE_ID=backend-a

# Set ownership
RUN chown -R cloudpulse:cloudpulse /app

USER cloudpulse

# Container Health Check (Section 11)
HEALTHCHECK --interval=15s --timeout=3s --retries=3 \
  CMD python -c "import urllib.request, os; port = os.environ.get('PORT', '8001'); urllib.request.urlopen(f'http://127.0.0.1:{port}/api/health')" || exit 1

EXPOSE 8001 8002

CMD ["sh", "-c", "uvicorn backend.app.main:app --host 0.0.0.0 --port ${PORT} --ws-ping-interval 20"]
