"""Endpoints for extracting links from messy share text and analyzing video metadata."""

from __future__ import annotations

import asyncio

from fastapi import APIRouter, HTTPException

from app.config import settings
from app.models.schemas import AnalyzeRequest, AnalyzeResponse
from app.services.extractor import analyze_url
from app.services.url_parser import extract_urls_from_text

router = APIRouter(prefix="/api", tags=["analyze"])


@router.post("/analyze", response_model=AnalyzeResponse)
async def analyze_links(payload: AnalyzeRequest) -> AnalyzeResponse:
    """Extract clean URLs from pasted text and inspect each link in parallel."""
    urls, truncated = extract_urls_from_text(
        payload.raw_text, max_count=settings.max_batch_size
    )
    if not urls:
        raise HTTPException(
            status_code=400,
            detail="No valid HTTP/HTTPS video links were found in your text.",
        )

    sem = asyncio.Semaphore(4)

    async def _bounded_analyze(url: str):
        async with sem:
            return await analyze_url(url)

    results = await asyncio.gather(*[_bounded_analyze(u) for u in urls])
    return AnalyzeResponse(
        items=list(results),
        extracted_count=len(urls),
        truncated=truncated,
        max_batch_size=settings.max_batch_size,
    )
