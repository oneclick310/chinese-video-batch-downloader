"""Endpoints for streaming completed videos, batch ZIPs, and safe thumbnail previews."""

from __future__ import annotations

import mimetypes
from urllib.parse import quote

import httpx
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse, Response

from app.services.batch_manager import batch_manager
from app.services.extractor import DEFAULT_HEADERS, PLATFORM_REFERERS
from app.services.url_parser import detect_platform, validate_public_url

router = APIRouter(prefix="/api", tags=["downloads"])


def _build_content_disposition(filename: str) -> str:
    """Build an RFC 5987 UTF-8 Content-Disposition header compatible with iOS Safari."""
    ascii_fallback = "".join(c if 32 <= ord(c) < 127 and c not in '"\\' else "_" for c in filename)
    if not ascii_fallback.strip("_"):
        ascii_fallback = "video.mp4"
    encoded = quote(filename, safe="")
    return f"attachment; filename=\"{ascii_fallback}\"; filename*=UTF-8''{encoded}"


@router.get("/downloads/{batch_id}/zip")
async def download_batch_zip(batch_id: str) -> FileResponse:
    """Stream all completed videos in a batch as a single ZIP archive for iOS Files."""
    result = await batch_manager.get_or_build_zip(batch_id)
    if not result:
        raise HTTPException(
            status_code=404,
            detail="No completed videos available to bundle into ZIP.",
        )

    zip_path, zip_name = result
    return FileResponse(
        path=zip_path,
        media_type="application/zip",
        headers={
            "Content-Disposition": _build_content_disposition(zip_name),
            "Cache-Control": "no-store",
        },
    )


@router.get("/downloads/{batch_id}/{item_id}/thumbnail")
async def download_single_thumbnail(batch_id: str, item_id: str) -> FileResponse:
    """Stream the downloaded JPEG cover thumbnail for a completed video item."""
    result = batch_manager.get_item_thumbnail(batch_id, item_id)
    if not result:
        raise HTTPException(
            status_code=404,
            detail="Thumbnail image not found or expired.",
        )

    thumb_path, download_name = result
    return FileResponse(
        path=thumb_path,
        media_type="image/jpeg",
        headers={
            "Content-Disposition": _build_content_disposition(download_name),
            "Cache-Control": "no-store",
        },
    )


@router.get("/downloads/{batch_id}/{item_id}")
async def download_single_item(batch_id: str, item_id: str) -> FileResponse:
    """Stream a single downloaded video file with iOS-friendly headers."""
    result = batch_manager.get_item_file(batch_id, item_id)
    if not result:
        raise HTTPException(
            status_code=404,
            detail="Video file not found or expired.",
        )

    file_path, download_name = result
    media_type, _ = mimetypes.guess_type(download_name)
    return FileResponse(
        path=file_path,
        media_type=media_type or "video/mp4",
        headers={
            "Content-Disposition": _build_content_disposition(download_name),
            "Cache-Control": "no-store",
        },
    )


@router.get("/thumbnail")
async def proxy_thumbnail(url: str = Query(..., min_length=8, max_length=2048)) -> Response:
    """Safely proxy platform video thumbnails so iOS Safari displays them without Referer blocks."""
    is_valid, err_code = validate_public_url(url)
    if not is_valid:
        raise HTTPException(status_code=400, detail=f"Invalid thumbnail URL ({err_code}).")

    platform = detect_platform(url)
    headers = dict(DEFAULT_HEADERS)
    if platform in PLATFORM_REFERERS:
        headers["Referer"] = PLATFORM_REFERERS[platform]
    elif "hdslb.com" in url:
        headers["Referer"] = "https://www.bilibili.com/"
    elif "xhscdn.com" in url:
        headers["Referer"] = "https://www.xiaohongshu.com/"

    try:
        async with httpx.AsyncClient(follow_redirects=True, timeout=10.0) as client:
            resp = await client.get(url, headers=headers)
            if resp.status_code >= 400:
                raise HTTPException(status_code=404, detail="Thumbnail unavailable.")
            ctype = resp.headers.get("content-type", "").split(";")[0].strip().lower()
            if not ctype.startswith("image/"):
                raise HTTPException(status_code=400, detail="URL is not an image.")
            if len(resp.content) > 5 * 1024 * 1024:
                raise HTTPException(status_code=413, detail="Thumbnail too large.")
            return Response(
                content=resp.content,
                media_type=ctype,
                headers={"Cache-Control": "public, max-age=3600"},
            )
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=502, detail="Failed to fetch thumbnail.")
