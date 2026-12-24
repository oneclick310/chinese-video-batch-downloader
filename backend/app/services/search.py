"""Search service for discovering public Bilibili videos and generating official platform search shortcuts."""

from __future__ import annotations

import asyncio
from urllib.parse import quote

import yt_dlp

from app.config import settings
from app.models.schemas import (
    ExternalSearchShortcut,
    PlatformType,
    SearchResponse,
    SearchResultItem,
)
from app.services.extractor import DEFAULT_HEADERS


def build_external_shortcuts(query: str) -> list[ExternalSearchShortcut]:
    """Build official search URLs for platforms that do not expose free public cloud search APIs."""
    encoded = quote(query.strip(), safe="")
    return [
        ExternalSearchShortcut(
            platform=PlatformType.DOUYIN,
            label="Douyin",
            search_url=f"https://www.douyin.com/search/{encoded}",
        ),
        ExternalSearchShortcut(
            platform=PlatformType.KUAISHOU,
            label="Kuaishou",
            search_url=f"https://www.kuaishou.com/search/video?searchKey={encoded}",
        ),
        ExternalSearchShortcut(
            platform=PlatformType.XIAOHONGSHU,
            label="Xiaohongshu",
            search_url=f"https://www.xiaohongshu.com/search_result?keyword={encoded}",
        ),
        ExternalSearchShortcut(
            platform=PlatformType.BILIBILI,
            label="Bilibili",
            search_url=f"https://search.bilibili.com/all?keyword={encoded}",
        ),
    ]


def _search_bilibili_sync(query: str, limit: int) -> list[SearchResultItem]:
    """Search public user-uploaded Bilibili videos using yt-dlp bilisearch (skipping VIP/paid items)."""
    fetch_count = min(max(limit + 3, 6), 12)
    ydl_opts = {
        "quiet": True,
        "no_warnings": True,
        "extract_flat": False,
        "skip_download": True,
        "ignoreerrors": True,
        "socket_timeout": settings.request_timeout_seconds,
        "http_headers": {
            **DEFAULT_HEADERS,
            "Referer": "https://www.bilibili.com/",
        },
    }

    results: list[SearchResultItem] = []
    seen_ids: set[str] = set()

    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(f"bilisearch{fetch_count}:{query}", download=False)
        if not info:
            return []

        entries = info.get("entries") or []
        for entry in entries:
            if not entry or not isinstance(entry, dict):
                continue

            raw_url = str(entry.get("webpage_url") or entry.get("url") or "")
            # Only include public user videos (/video/), excluding paid courses (/cheese/) or DRM bangumi
            if "/video/" not in raw_url:
                continue

            vid_id = str(entry.get("id") or "")
            if not vid_id or vid_id in seen_ids:
                continue
            seen_ids.add(vid_id)

            canonical_url = (
                f"https://www.bilibili.com/video/{vid_id}"
                if vid_id.upper().startswith(("BV", "AV"))
                else raw_url.replace("http://", "https://", 1)
            )
            thumb = entry.get("thumbnail")
            if isinstance(thumb, str) and thumb.startswith("http://"):
                thumb = thumb.replace("http://", "https://", 1)

            results.append(
                SearchResultItem(
                    id=vid_id,
                    url=canonical_url,
                    platform=PlatformType.BILIBILI,
                    title=str(entry.get("title") or vid_id).strip(),
                    thumbnail=thumb if isinstance(thumb, str) else None,
                    duration=entry.get("duration"),
                    uploader=entry.get("uploader") or entry.get("channel"),
                )
            )
            if len(results) >= limit:
                break

    return results


async def search_public_videos(query: str, limit: int = 8) -> SearchResponse:
    """Search public Bilibili videos and return official search shortcuts for other Chinese platforms."""
    clean_query = (query or "").strip()
    shortcuts = build_external_shortcuts(clean_query)
    safe_limit = max(1, min(limit, settings.max_batch_size))

    try:
        results = await asyncio.to_thread(_search_bilibili_sync, clean_query, safe_limit)
        note = None
    except Exception:
        results = []
        note = "Bilibili public search is temporarily busy. You can still use the quick search buttons below."

    return SearchResponse(
        query=clean_query,
        results=results,
        shortcuts=shortcuts,
        note=note,
    )
