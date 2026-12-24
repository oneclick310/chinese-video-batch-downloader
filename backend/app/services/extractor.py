"""Video metadata analyzer and downloader supporting yt-dlp platforms and direct URLs."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Callable, Optional
from urllib.parse import unquote, urlparse

import httpx
import yt_dlp

from app.config import settings
from app.models.schemas import AnalyzedVideo, PlatformType, QualityOption
from app.services.url_parser import detect_platform, sanitize_filename, validate_public_url

ProgressCallback = Callable[[float, str], None]

DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) "
        "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
    ),
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
}

PLATFORM_REFERERS: dict[PlatformType, str] = {
    PlatformType.BILIBILI: "https://www.bilibili.com/",
    PlatformType.DOUYIN: "https://www.douyin.com/",
    PlatformType.XIAOHONGSHU: "https://www.xiaohongshu.com/",
    PlatformType.KUAISHOU: "https://www.kuaishou.com/",
}


def classify_error(err_msg: str) -> tuple[str, str]:
    """Map technical yt-dlp/HTTP errors to clean error codes and readable messages."""
    lower = (err_msg or "").lower()
    if any(k in lower for k in ("login", "sign in", "cookies", "fresh cookies", "401", "403")):
        return (
            "auth_required",
            "Platform requires authorization or login for this video. Only public/authorized links are supported.",
        )
    if any(k in lower for k in ("captcha", "verify", "anti-bot", "risk control", "412")):
        return (
            "platform_restricted",
            "Platform temporarily restricted automated access for this link.",
        )
    if any(k in lower for k in ("404", "not found", "deleted", "removed", "unavailable")):
        return ("not_found", "Video was not found or is no longer publicly available.")
    if any(k in lower for k in ("geo", "region", "country", "area")):
        return ("geo_blocked", "Video is restricted by region on the source platform.")
    if any(k in lower for k in ("too large", "max-filesize", "exceeds")):
        return (
            "too_large",
            f"Video exceeds the free server limit of {settings.max_file_size_mb} MB.",
        )
    if "unsupported url" in lower:
        return (
            "unsupported",
            "This link is not from a supported platform or direct video file.",
        )
    return ("download_failed", err_msg[:220] if err_msg else "Unable to process this video link.")


def _extract_quality_options(info: dict) -> list[QualityOption]:
    """Build a clean, deduplicated list of iOS-friendly quality options from yt-dlp metadata."""
    options: list[QualityOption] = [
        QualityOption(
            format_id="best",
            label="Best MP4 (Auto)",
            ext="mp4",
            is_audio_only=False,
        )
    ]

    formats = info.get("formats") or []
    seen_heights: set[int] = set()
    video_heights: list[tuple[int, Optional[int]]] = []

    for fmt in formats:
        vcodec = fmt.get("vcodec")
        height = fmt.get("height")
        if not height or vcodec in (None, "none"):
            continue
        if height in seen_heights or height > 2160:
            continue
        seen_heights.add(height)
        size = fmt.get("filesize") or fmt.get("filesize_approx")
        video_heights.append((int(height), size))

    video_heights.sort(key=lambda item: item[0], reverse=True)
    for height, size in video_heights[:4]:
        options.append(
            QualityOption(
                format_id=f"max_{height}",
                label=f"{height}p MP4",
                height=height,
                ext="mp4",
                filesize_approx=size,
                is_audio_only=False,
            )
        )

    options.append(
        QualityOption(
            format_id="audio_only",
            label="Audio Only (M4A)",
            ext="m4a",
            is_audio_only=True,
        )
    )
    return options


async def _analyze_direct_url(url: str) -> AnalyzedVideo:
    """Inspect a direct video URL using HEAD (falling back to lightweight range GET)."""
    parsed = urlparse(url)
    raw_name = unquote(Path(parsed.path).name) or "direct_video.mp4"
    ext = Path(raw_name).suffix.lstrip(".").lower() or "mp4"
    title = Path(raw_name).stem or "Direct Video"

    filesize: Optional[int] = None
    content_type = ""

    try:
        async with httpx.AsyncClient(
            follow_redirects=True,
            timeout=settings.request_timeout_seconds,
            headers=DEFAULT_HEADERS,
        ) as client:
            resp = await client.head(url)
            if resp.status_code >= 400:
                resp = await client.get(url, headers={**DEFAULT_HEADERS, "Range": "bytes=0-1024"})
            if resp.status_code >= 400:
                code, msg = classify_error(f"HTTP {resp.status_code}")
                return AnalyzedVideo(
                    url=url,
                    platform=PlatformType.DIRECT,
                    title=title,
                    supported=False,
                    error=msg,
                    error_code=code,
                )

            content_type = resp.headers.get("content-type", "").lower()
            length_header = resp.headers.get("content-length")
            if length_header and length_header.isdigit():
                filesize = int(length_header)
                if filesize > settings.max_file_size_bytes:
                    code, msg = classify_error("too large")
                    return AnalyzedVideo(
                        url=url,
                        platform=PlatformType.DIRECT,
                        title=title,
                        supported=False,
                        error=msg,
                        error_code=code,
                    )
    except Exception as exc:
        code, msg = classify_error(str(exc))
        return AnalyzedVideo(
            url=url,
            platform=PlatformType.DIRECT,
            title=title,
            supported=False,
            error=msg,
            error_code=code,
        )

    if content_type and not (
        content_type.startswith("video/")
        or "mpegurl" in content_type
        or "octet-stream" in content_type
    ):
        return AnalyzedVideo(
            url=url,
            platform=PlatformType.DIRECT,
            title=title,
            supported=False,
            error="URL did not return a downloadable video stream.",
            error_code="unsupported",
        )

    return AnalyzedVideo(
        url=url,
        platform=PlatformType.DIRECT,
        title=title,
        formats=[
            QualityOption(
                format_id="best",
                label=f"Original ({ext.upper()})",
                ext=ext if ext in ("mp4", "mov", "webm", "m4v") else "mp4",
                filesize_approx=filesize,
            )
        ],
        supported=True,
    )


def _ytdlp_analyze_sync(url: str, platform: PlatformType) -> AnalyzedVideo:
    """Run yt-dlp metadata extraction synchronously inside a worker thread."""
    ydl_opts = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "skip_download": True,
        "socket_timeout": settings.request_timeout_seconds,
        "http_headers": {
            **DEFAULT_HEADERS,
            **({"Referer": PLATFORM_REFERERS[platform]} if platform in PLATFORM_REFERERS else {}),
        },
    }
    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=False)
            if not info:
                return AnalyzedVideo(
                    url=url,
                    platform=platform,
                    title=url,
                    supported=False,
                    error="Could not read video metadata.",
                    error_code="download_failed",
                )
            if "entries" in info and info["entries"]:
                info = info["entries"][0]

            title = info.get("title") or info.get("id") or "Untitled Video"
            return AnalyzedVideo(
                url=url,
                platform=platform,
                title=title,
                thumbnail=info.get("thumbnail"),
                duration=info.get("duration"),
                uploader=info.get("uploader") or info.get("channel"),
                formats=_extract_quality_options(info),
                supported=True,
            )
    except Exception as exc:
        code, msg = classify_error(str(exc))
        return AnalyzedVideo(
            url=url,
            platform=platform,
            title=url,
            supported=False,
            error=msg,
            error_code=code,
        )


async def analyze_url(url: str) -> AnalyzedVideo:
    """Analyze a single URL safely, returning metadata and available quality options."""
    is_valid, err_code = validate_public_url(url)
    platform = detect_platform(url)

    if not is_valid:
        return AnalyzedVideo(
            url=url,
            platform=platform,
            title=url,
            supported=False,
            error="Blocked invalid or private network URL.",
            error_code=err_code or "invalid_url",
        )

    if platform == PlatformType.DIRECT:
        return await _analyze_direct_url(url)

    if platform == PlatformType.UNKNOWN:
        # Check if URL directly serves a video/* content-type before rejecting
        direct_probe = await _analyze_direct_url(url)
        if direct_probe.supported:
            return direct_probe
        return AnalyzedVideo(
            url=url,
            platform=PlatformType.UNKNOWN,
            title=url,
            supported=False,
            error=(
                "Unsupported source. Please use Bilibili, Douyin, Xiaohongshu, "
                "Kuaishou, or a direct video URL (.mp4/.mov/.webm/.m3u8)."
            ),
            error_code="unsupported",
        )

    return await asyncio.to_thread(_ytdlp_analyze_sync, url, platform)


async def _download_direct_video(
    url: str,
    dest_dir: Path,
    title_hint: Optional[str],
    progress_cb: ProgressCallback,
    cancel_check: Callable[[], bool],
) -> tuple[Path, str]:
    """Stream a direct video file to disk while respecting size limits and cancellation."""
    parsed = urlparse(url)
    raw_name = unquote(Path(parsed.path).name) or "video.mp4"
    ext = Path(raw_name).suffix.lstrip(".").lower()
    if ext not in ("mp4", "mov", "webm", "m4v"):
        ext = "mp4"

    safe_name = sanitize_filename(title_hint or Path(raw_name).stem or "video", ext=ext)
    output_path = dest_dir / safe_name

    async with httpx.AsyncClient(
        follow_redirects=True,
        timeout=httpx.Timeout(connect=20.0, read=60.0, write=30.0, pool=20.0),
        headers=DEFAULT_HEADERS,
    ) as client:
        async with client.stream("GET", url) as resp:
            if resp.status_code >= 400:
                raise RuntimeError(f"HTTP {resp.status_code}")

            total = int(resp.headers.get("content-length") or 0)
            if total > settings.max_file_size_bytes:
                raise RuntimeError("File exceeds maximum allowed size")

            downloaded = 0
            with output_path.open("wb") as fh:
                async for chunk in resp.aiter_bytes(chunk_size=128 * 1024):
                    if cancel_check():
                        fh.close()
                        output_path.unlink(missing_ok=True)
                        raise asyncio.CancelledError("Download cancelled by user")

                    downloaded += len(chunk)
                    if downloaded > settings.max_file_size_bytes:
                        fh.close()
                        output_path.unlink(missing_ok=True)
                        raise RuntimeError("File exceeds maximum allowed size")

                    fh.write(chunk)
                    if total > 0:
                        pct = min(99.0, (downloaded / total) * 100.0)
                        progress_cb(pct, "downloading")

    progress_cb(100.0, "completed")
    return output_path, safe_name


def _build_format_selector(format_id: str) -> tuple[str, str]:
    """Select an iPhone-compatible yt-dlp format string based on user choice and FFmpeg availability."""
    has_ffmpeg = settings.ffmpeg_available

    if format_id == "audio_only":
        return ("bestaudio[ext=m4a]/bestaudio/best", "m4a")

    if format_id.startswith("max_"):
        try:
            max_h = int(format_id.split("_", 1)[1])
        except ValueError:
            max_h = 1080
        if has_ffmpeg:
            return (
                f"bestvideo[height<={max_h}][ext=mp4]+bestaudio[ext=m4a]/"
                f"bestvideo[height<={max_h}]+bestaudio/"
                f"best[height<={max_h}][ext=mp4]/best[height<={max_h}]/best",
                "mp4",
            )
        return (
            f"best[height<={max_h}][ext=mp4]/best[height<={max_h}]/best",
            "mp4",
        )

    if has_ffmpeg:
        return (
            "bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best[ext=mp4]/best",
            "mp4",
        )
    return ("best[ext=mp4]/best", "mp4")


def _ytdlp_download_sync(
    url: str,
    platform: PlatformType,
    dest_dir: Path,
    item_id: str,
    format_id: str,
    title_hint: Optional[str],
    progress_cb: ProgressCallback,
    cancel_check: Callable[[], bool],
) -> tuple[Path, str]:
    """Download a video via yt-dlp synchronously inside a worker thread."""
    format_selector, target_ext = _build_format_selector(format_id)

    def progress_hook(data: dict) -> None:
        if cancel_check():
            raise RuntimeError("__CANCELLED__")
        status = data.get("status")
        if status == "downloading":
            total = data.get("total_bytes") or data.get("total_bytes_estimate") or 0
            downloaded = data.get("downloaded_bytes") or 0
            if total > 0:
                pct = min(95.0, (downloaded / total) * 95.0)
                progress_cb(pct, "downloading")
        elif status == "finished":
            progress_cb(96.0, "processing")

    outtmpl = str(dest_dir / f"{item_id}.%(ext)s")
    ydl_opts: dict = {
        "format": format_selector,
        "outtmpl": outtmpl,
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "max_filesize": settings.max_file_size_bytes,
        "socket_timeout": settings.request_timeout_seconds,
        "progress_hooks": [progress_hook],
        "http_headers": {
            **DEFAULT_HEADERS,
            **({"Referer": PLATFORM_REFERERS[platform]} if platform in PLATFORM_REFERERS else {}),
        },
    }

    if settings.ffmpeg_available and target_ext == "mp4":
        ydl_opts["merge_output_format"] = "mp4"

    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(url, download=True)
        if not info:
            raise RuntimeError("No downloadable stream found")
        if "entries" in info and info["entries"]:
            info = info["entries"][0]

        downloaded_file: Optional[Path] = None
        requested = info.get("requested_downloads") or []
        if requested and requested[0].get("filepath"):
            candidate = Path(requested[0]["filepath"])
            if candidate.exists():
                downloaded_file = candidate

        if downloaded_file is None:
            matches = sorted(dest_dir.glob(f"{item_id}.*"))
            if matches:
                downloaded_file = matches[0]

        if downloaded_file is None or not downloaded_file.exists():
            raise RuntimeError("Output file was not created")

        final_ext = downloaded_file.suffix.lstrip(".") or target_ext
        display_title = title_hint or info.get("title") or item_id
        safe_name = sanitize_filename(display_title, ext=final_ext, fallback=item_id)
        final_path = dest_dir / f"{item_id}_{safe_name}"
        downloaded_file.rename(final_path)
        progress_cb(100.0, "completed")
        return final_path, safe_name


async def download_video(
    url: str,
    platform: PlatformType,
    dest_dir: Path,
    item_id: str,
    format_id: str,
    title_hint: Optional[str],
    progress_cb: ProgressCallback,
    cancel_check: Callable[[], bool],
) -> tuple[Path, str]:
    """Download a permitted video URL to dest_dir and return (file_path, safe_download_name)."""
    is_valid, err_code = validate_public_url(url)
    if not is_valid:
        raise RuntimeError(err_code or "Invalid URL")

    dest_dir.mkdir(parents=True, exist_ok=True)

    # HLS (.m3u8) needs yt-dlp/ffmpeg; plain direct MP4/MOV/WEBM streams via httpx directly
    parsed_path = urlparse(url).path.lower()
    if platform == PlatformType.DIRECT and not parsed_path.endswith(".m3u8"):
        return await _download_direct_video(
            url=url,
            dest_dir=dest_dir,
            title_hint=title_hint,
            progress_cb=progress_cb,
            cancel_check=cancel_check,
        )

    return await asyncio.to_thread(
        _ytdlp_download_sync,
        url,
        platform,
        dest_dir,
        item_id,
        format_id,
        title_hint,
        progress_cb,
        cancel_check,
    )
