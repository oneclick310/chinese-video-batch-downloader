"""Search endpoint for Chinese keyword lookup of public Bilibili videos and platform shortcuts."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query

from app.models.schemas import SearchResponse
from app.services.search import search_public_videos

router = APIRouter(prefix="/api", tags=["search"])


@router.get("/search", response_model=SearchResponse)
async def search_videos(
    q: str = Query(..., min_length=1, max_length=120),
    limit: int = Query(default=8, ge=1, le=10),
) -> SearchResponse:
    """Search public Bilibili videos by keyword and return quick search links for other platforms."""
    query = q.strip()
    if not query:
        raise HTTPException(status_code=400, detail="Please enter a search keyword.")
    return await search_public_videos(query=query, limit=limit)
