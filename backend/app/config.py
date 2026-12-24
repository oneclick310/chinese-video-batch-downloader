"""Application configuration loaded from environment variables."""

from __future__ import annotations

import shutil
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Central configuration with free-tier friendly defaults."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Chinese Video Batch Downloader"
    app_version: str = "1.0.0"

    # Free-tier safety & resource limits
    max_batch_size: int = 10
    max_concurrent_downloads: int = 2
    max_file_size_mb: int = 250
    file_ttl_seconds: int = 1800  # 30 minutes
    cleanup_interval_seconds: int = 300  # 5 minutes
    request_timeout_seconds: int = 25

    # Paths
    temp_dir: str = "/tmp/cvbd_downloads"
    serve_frontend: bool = True
    frontend_dist_dir: str = str(
        Path(__file__).resolve().parents[2] / "frontend" / "dist"
    )

    # CORS (comma-separated origins or "*")
    allowed_origins: str = "*"

    @property
    def temp_path(self) -> Path:
        path = Path(self.temp_dir)
        path.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def max_file_size_bytes(self) -> int:
        return self.max_file_size_mb * 1024 * 1024

    @property
    def cors_origins_list(self) -> list[str]:
        raw = self.allowed_origins.strip()
        if raw == "*":
            return ["*"]
        return [origin.strip() for origin in raw.split(",") if origin.strip()]

    @property
    def ffmpeg_available(self) -> bool:
        return shutil.which("ffmpeg") is not None


settings = Settings()
