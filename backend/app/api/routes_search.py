"""Search and series detail endpoints for Chinese keyword discovery and multi-part episode selection."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query

from app.models.schemas import SearchResponse, SeriesDetailResponse
from app.services.search import get_bilibili_series_detail, search_public_videos

router = APIRouter(prefix="/api", tags=["search"])


@router.get("/search", response_model=SearchResponse)
async def search_videos(
    q: str = Query(..., min_length=1, max_length=120),
    order: str = Query(default="totalrank"),
    duration: int = Query(default=0, ge=0, le=4),
    limit: int = Query(default=16, ge=1, le=20),
    prefer_series: bool = Query(default=True),
) -> SearchResponse:
    """Search public Bilibili series/videos with real episode counts and platform shortcuts."""
    query = q.strip()
    if not query:
        raise HTTPException(status_code=400, detail="Please enter a search keyword.")
    return await search_public_videos(
        query=query,
        order=order,
        duration=duration,
        limit=limit,
        prefer_series=prefer_series,
    )


@router.get("/series/detail", response_model=SeriesDetailResponse)
async def series_detail(
    url: str = Query(..., min_length=5, max_length=2048),
    tags: str = Query(default=""),
) -> SeriesDetailResponse:
    """Return full public series details, synopsis, seasons, episodes, and quality pills."""
    tag_list = [t.strip() for t in tags.split(",") if t.strip()]
    detail = await get_bilibili_series_detail(url, fallback_tags=tag_list)
    if not detail:
        raise HTTPException(
            status_code=404,
            detail="Could not load series details for this video.",
        )
    return detail
