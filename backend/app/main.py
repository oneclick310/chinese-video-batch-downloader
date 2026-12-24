"""FastAPI application entrypoint serving REST APIs and built PWA static files."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.api.routes_analyze import router as analyze_router
from app.api.routes_batch import router as batch_router
from app.api.routes_download import router as download_router
from app.api.routes_search import router as search_router
from app.config import settings
from app.models.schemas import HealthResponse
from app.services.cleanup import run_cleanup_loop


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings.temp_path.mkdir(parents=True, exist_ok=True)
    cleanup_task = asyncio.create_task(run_cleanup_loop())
    try:
        yield
    finally:
        cleanup_task.cancel()
        try:
            await cleanup_task
        except asyncio.CancelledError:
            pass


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health", response_model=HealthResponse, tags=["system"])
async def health_check() -> HealthResponse:
    """Return service health and active free-tier limits."""
    return HealthResponse(
        status="ok",
        app_name=settings.app_name,
        version=settings.app_version,
        ffmpeg_available=settings.ffmpeg_available,
        max_batch_size=settings.max_batch_size,
        max_file_size_mb=settings.max_file_size_mb,
        file_ttl_minutes=settings.file_ttl_seconds // 60,
    )


app.include_router(analyze_router)
app.include_router(search_router)
app.include_router(batch_router)
app.include_router(download_router)

# Serve built PWA static files automatically when deployed as a single free container
_frontend_dist = Path(settings.frontend_dist_dir)
if settings.serve_frontend and _frontend_dist.is_dir():
    _assets_dir = _frontend_dist / "assets"
    if _assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=_assets_dir), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_spa(full_path: str):
        requested = (_frontend_dist / full_path).resolve()
        if (
            full_path
            and str(requested).startswith(str(_frontend_dist.resolve()))
            and requested.is_file()
        ):
            return FileResponse(requested)
        return FileResponse(_frontend_dist / "index.html")
