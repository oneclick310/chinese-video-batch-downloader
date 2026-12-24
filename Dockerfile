# Stage 1: Build mobile-first React PWA frontend
FROM node:22-slim AS frontend-builder
WORKDIR /build/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Python FastAPI + yt-dlp + FFmpeg single-container server
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8000 \
    SERVE_FRONTEND=true \
    FRONTEND_DIST_DIR=/app/frontend_dist

# Install FFmpeg for merging iOS-compatible MP4 (H.264/AAC) streams
RUN apt-get update && \
    apt-get install -y --no-install-recommends ffmpeg ca-certificates && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY backend/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/app ./app
COPY --from=frontend-builder /build/frontend/dist ./frontend_dist

# Non-root user for security on free cloud tiers (Cloud Run / Render / HF Spaces)
RUN useradd -m -u 1000 appuser && \
    mkdir -p /tmp/cvbd_downloads && \
    chown -R appuser:appuser /app /tmp/cvbd_downloads
USER appuser

EXPOSE 8000

CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
