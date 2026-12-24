"""Video metadata analyzer and downloader supporting yt-dlp platforms, Kuaishou public pages, and direct URLs."""

from __future__ import annotations

import asyncio
import html
import io
import json
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Optional
from urllib.parse import unquote, urljoin, urlparse

import httpx
from PIL import Image
import yt_dlp

from app.config import settings
from app.models.schemas import AnalyzedVideo, PlatformType, QualityOption
from app.services.url_parser import (
    canonicalize_platform_url,
    detect_platform,
    sanitize_filename,
    validate_public_url,
)

ProgressCallback = Callable[[float, str], None]

DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) "
        "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
    ),
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
}

DESKTOP_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
}

PLATFORM_REFERERS: dict[PlatformType, str] = {
    PlatformType.BILIBILI: "https://www.bilibili.com/",
    PlatformType.DOUYIN: "https://www.douyin.com/",
    PlatformType.XIAOHONGSHU: "https://www.xiaohongshu.com/",
    PlatformType.KUAISHOU: "https://www.kuaishou.com/",
}

SHORT_LINK_HOSTS = {
    "b23.tv",
    "bili2233.cn",
    "v.douyin.com",
    "xhslink.com",
    "v.kuaishou.com",
    "v.kuaishouapp.com",
}

BVID_EXTRACT_RE = re.compile(r"(BV[0-9A-Za-z]{8,14})")
_BILI_STREAM_CACHE: dict[str, tuple[float, str, str, Optional[str]]] = {}


def _qn_for_format(format_id: str) -> int:
    if format_id == "max_360":
        return 16
    if format_id == "max_480":
        return 32
    if format_id == "max_720":
        return 64
    return 80  # 1080p / best


async def resolve_bilibili_mp4_stream(
    url: str,
    format_id: str = "best",
) -> Optional[tuple[str, str, Optional[str]]]:
    """Resolve a public Bilibili video/part URL (?p=N) into (mp4_stream_url, title, thumbnail_url)."""
    import time
    from urllib.parse import parse_qs

    match = BVID_EXTRACT_RE.search(url or "")
    if not match:
        return None
    bvid = match.group(1)
    parsed = urlparse(url)
    p_vals = parse_qs(parsed.query).get("p")
    page_num = int(p_vals[0]) if p_vals and p_vals[0].isdigit() else 1
    qn = _qn_for_format(format_id)

    cache_key = f"{bvid}:p{page_num}:qn{qn}"
    cached = _BILI_STREAM_CACHE.get(cache_key)
    if cached and (time.monotonic() - cached[0] < 300.0):
        return cached[1], cached[2], cached[3]

    headers = {
        **DESKTOP_HEADERS,
        "Referer": f"https://www.bilibili.com/video/{bvid}",
        "Origin": "https://www.bilibili.com",
    }

    async with httpx.AsyncClient(
        headers=headers,
        timeout=settings.request_timeout_seconds,
        follow_redirects=True,
    ) as client:
        try:
            await client.get("https://www.bilibili.com/")
        except Exception:
            pass

        cid: Optional[int] = None
        title = bvid
        thumb: Optional[str] = None

        try:
            rv = await client.get(
                "https://api.bilibili.com/x/web-interface/view",
                params={"bvid": bvid},
            )
            if rv.status_code == 200:
                vp = rv.json()
                if vp.get("code") == 0 and isinstance(vp.get("data"), dict):
                    vdata = vp["data"]
                    title = str(vdata.get("title") or bvid).strip()
                    raw_pic = vdata.get("pic")
                    if isinstance(raw_pic, str) and raw_pic:
                        thumb = raw_pic.replace("http://", "https://", 1)
                        if thumb.startswith("//"):
                            thumb = f"https:{thumb}"
                    pages = vdata.get("pages") or []
                    if pages:
                        target_page = next(
                            (p for p in pages if p.get("page") == page_num),
                            pages[min(page_num - 1, len(pages) - 1)],
                        )
                        cid = target_page.get("cid")
                        if len(pages) > 1 and target_page.get("part"):
                            title = f"{title} - P{page_num} {target_page['part']}"
                    else:
                        cid = vdata.get("cid")
        except Exception:
            pass

        if cid is None:
            try:
                rp = await client.get(
                    "https://api.bilibili.com/x/player/pagelist",
                    params={"bvid": bvid},
                )
                if rp.status_code == 200:
                    pp = rp.json()
                    pages = pp.get("data") if pp.get("code") == 0 else []
                    if isinstance(pages, list) and pages:
                        target_page = next(
                            (p for p in pages if p.get("page") == page_num),
                            pages[min(page_num - 1, len(pages) - 1)],
                        )
                        cid = target_page.get("cid")
                        if target_page.get("part"):
                            title = str(target_page["part"]).strip()
            except Exception:
                pass

        if not cid:
            return None

        # Try requested quality first, then fall back to 64/32 if higher qn requires login
        for try_qn in dict.fromkeys([qn, 64, 32, 16]):
            try:
                rplay = await client.get(
                    "https://api.bilibili.com/x/player/playurl",
                    params={
                        "bvid": bvid,
                        "cid": cid,
                        "qn": try_qn,
                        "fnval": 1,
                        "platform": "html5",
                        "high_quality": 1,
                    },
                )
                if rplay.status_code != 200:
                    continue
                pdata = rplay.json()
                durls = ((pdata.get("data") or {}).get("durl") or [])
                if durls and isinstance(durls[0].get("url"), str):
                    stream_url = durls[0]["url"]
                    ok, _ = validate_public_url(stream_url)
                    if ok:
                        _BILI_STREAM_CACHE[cache_key] = (time.monotonic(), stream_url, title, thumb)
                        return stream_url, title, thumb
            except Exception:
                continue

    return None


@dataclass
class PublicExtractedMedia:
    title: str
    video_url: str
    thumbnail: Optional[str] = None
    duration: Optional[float] = None
    uploader: Optional[str] = None


def classify_error(err_msg: str) -> tuple[str, str]:
    """Map technical yt-dlp/HTTP errors to clean error codes and readable messages."""
    lower = (err_msg or "").lower()
    if any(k in lower for k in ("login", "sign in", "cookies", "fresh cookies", "401", "403")):
        return (
            "auth_required",
            "Platform requires authorization or login for this video. Only public/authorized links are supported.",
        )
    if any(
        k in lower
        for k in ("captcha", "verify", "anti-bot", "risk control", "412", "滑块", "验证")
    ):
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


async def resolve_redirect_url(url: str, max_hops: int = 8) -> str:
    """Safely resolve HTTP redirects (e.g., v.kuaishou.com, v.douyin.com, xhslink.com, b23.tv) with SSRF checks."""
    current = url
    async with httpx.AsyncClient(
        follow_redirects=False,
        timeout=settings.request_timeout_seconds,
        headers=DEFAULT_HEADERS,
    ) as client:
        for _ in range(max_hops):
            is_valid, _ = validate_public_url(current)
            if not is_valid:
                break
            try:
                resp = await client.get(current)
            except Exception:
                break

            if resp.status_code in (301, 302, 303, 307, 308):
                location = resp.headers.get("location")
                if not location:
                    break
                next_url = urljoin(current, location.strip())
                ok_next, _ = validate_public_url(next_url)
                if not ok_next:
                    break
                current = next_url
                continue
            break

    return current


async def resolve_and_canonicalize(url: str, platform: PlatformType) -> tuple[str, PlatformType]:
    """Resolve short links and canonicalize mobile/share URLs for reliable extraction."""
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    resolved = url

    if (
        host in SHORT_LINK_HOSTS
        or platform in (PlatformType.KUAISHOU, PlatformType.DOUYIN, PlatformType.XIAOHONGSHU)
        and ("/f/" in parsed.path or "share" in parsed.path or host.startswith("v."))
    ):
        resolved = await resolve_redirect_url(url)

    detected = detect_platform(resolved)
    final_platform = detected if detected != PlatformType.UNKNOWN else platform
    canonical = canonicalize_platform_url(resolved, final_platform)
    return canonical, final_platform


def _decode_json_url(raw: str) -> str:
    cleaned = raw.replace("\\u002F", "/").replace("\\u002f", "/").replace("\\/", "/")
    cleaned = cleaned.replace("\\u0026", "&").replace("&amp;", "&")
    return html.unescape(cleaned).strip()


def parse_kuaishou_public_html(page_html: str) -> tuple[Optional[PublicExtractedMedia], Optional[str]]:
    """Extract public video metadata and stream URL from a Kuaishou public share page.

    Strictly reads public page data; returns an error code if Kuaishou gates access with login or verification.
    """
    if not page_html:
        return None, "download_failed"

    lower = page_html.lower()
    # Detect platform verification / anti-bot gates honestly (never attempt to bypass)
    if any(
        marker in lower
        for marker in ("captcha", "kwai-captcha", "verifycenter", "security verify", "滑块验证")
    ) and "mainmvurls" not in lower and "srcnomark" not in lower and "og:video" not in lower:
        return None, "platform_restricted"

    title = ""
    thumbnail: Optional[str] = None
    duration: Optional[float] = None
    uploader: Optional[str] = None
    video_url: Optional[str] = None

    # 1. Try parsing embedded JSON objects (window.pageData / INIT_STATE / APOLLO_STATE)
    json_patterns = [
        r"window\.pageData\s*=\s*(\{.*?\})\s*;?\s*</script>",
        r"window\.INIT_STATE\s*=\s*(\{.*?\})\s*;?\s*</script>",
        r"window\.__APOLLO_STATE__\s*=\s*(\{.*?\})\s*;?\s*(?:window\.|</script>)",
    ]
    for pattern in json_patterns:
        match = re.search(pattern, page_html, re.DOTALL)
        if not match:
            continue
        raw_json = match.group(1)
        try:
            data = json.loads(raw_json)
            found = _walk_kuaishou_json(data)
            if found:
                return found, None
        except Exception:
            pass

    # 2. Try extracting key fields via targeted regexes on embedded public JSON
    url_patterns = [
        r'"srcNoMark"\s*:\s*"(https?:[^"]+)"',
        r'"mainMvUrls"\s*:\s*\[\s*\{\s*"[^"]*"\s*:\s*"[^"]*"\s*,\s*"url"\s*:\s*"(https?:[^"]+)"',
        r'"mainMvUrls"\s*:\s*\[\s*\{\s*"url"\s*:\s*"(https?:[^"]+)"',
        r'"photoUrl"\s*:\s*"(https?:[^"]+\.mp4[^"]*)"',
        r'"playUrl"\s*:\s*"(https?:[^"]+)"',
        r'<meta[^>]+property=["\']og:video(?::url)?["\'][^>]+content=["\'](https?://[^"\']+)["\']',
        r'<video[^>]+src=["\'](https?://[^"\']+)["\']',
        r'(https?:\\?/\\?/[a-zA-Z0-9._-]*(?:kwaicdn|kwimgs|yximgs)\.com\\?/[^"\'\s<>\\]+\.mp4[^"\'\s<>]*)',
    ]
    for pat in url_patterns:
        m = re.search(pat, page_html, re.IGNORECASE)
        if m:
            candidate = _decode_json_url(m.group(1))
            if candidate.startswith(("http://", "https://")):
                video_url = candidate
                break

    if not video_url:
        if any(marker in lower for marker in ("login", "登录", "请先登录")):
            return None, "auth_required"
        return None, "platform_restricted"

    # Extract title / caption
    for pat in (
        r'"caption"\s*:\s*"([^"]{1,240})"',
        r'<meta[^>]+property=["\']og:title["\'][^>]+content=["\']([^"\']+)["\']',
        r"<title>([^<]+)</title>",
    ):
        m = re.search(pat, page_html, re.IGNORECASE)
        if m:
            title = html.unescape(m.group(1)).strip()
            break

    # Extract thumbnail
    for pat in (
        r'"poster"\s*:\s*"(https?:[^"]+)"',
        r'"coverUrls"\s*:\s*\[\s*\{\s*"url"\s*:\s*"(https?:[^"]+)"',
        r'<meta[^>]+property=["\']og:image["\'][^>]+content=["\'](https?://[^"\']+)["\']',
    ):
        m = re.search(pat, page_html, re.IGNORECASE)
        if m:
            thumbnail = _decode_json_url(m.group(1))
            break

    # Extract author
    m_user = re.search(r'"userName"\s*:\s*"([^"]{1,100})"', page_html)
    if m_user:
        uploader = html.unescape(m_user.group(1)).strip()

    # Extract duration (often milliseconds in Kuaishou JSON)
    m_dur = re.search(r'"duration"\s*:\s*(\d+)', page_html)
    if m_dur:
        raw_dur = int(m_dur.group(1))
        duration = raw_dur / 1000.0 if raw_dur > 1000 else float(raw_dur)

    return (
        PublicExtractedMedia(
            title=title or "Kuaishou Video",
            video_url=video_url,
            thumbnail=thumbnail,
            duration=duration,
            uploader=uploader,
        ),
        None,
    )


def _walk_kuaishou_json(node: object) -> Optional[PublicExtractedMedia]:
    """Recursively search parsed Kuaishou public page JSON for video stream metadata."""
    if isinstance(node, dict):
        # Check for direct photo/video dictionary shapes
        video_url: Optional[str] = None
        if isinstance(node.get("srcNoMark"), str) and node["srcNoMark"].startswith("http"):
            video_url = node["srcNoMark"]
        elif isinstance(node.get("photoUrl"), str) and node["photoUrl"].startswith("http"):
            video_url = node["photoUrl"]
        elif isinstance(node.get("mainMvUrls"), list) and node["mainMvUrls"]:
            first = node["mainMvUrls"][0]
            if isinstance(first, dict) and isinstance(first.get("url"), str):
                video_url = first["url"]
        elif isinstance(node.get("playUrl"), str) and node["playUrl"].startswith("http"):
            video_url = node["playUrl"]

        if video_url:
            title = str(node.get("caption") or node.get("title") or "Kuaishou Video").strip()
            thumb = None
            if isinstance(node.get("poster"), str):
                thumb = node["poster"]
            elif isinstance(node.get("coverUrl"), str):
                thumb = node["coverUrl"]
            elif isinstance(node.get("coverUrls"), list) and node["coverUrls"]:
                c0 = node["coverUrls"][0]
                if isinstance(c0, dict) and isinstance(c0.get("url"), str):
                    thumb = c0["url"]

            dur_val = node.get("duration")
            duration = None
            if isinstance(dur_val, (int, float)) and dur_val > 0:
                duration = float(dur_val) / 1000.0 if dur_val > 1000 else float(dur_val)

            uploader = node.get("userName") if isinstance(node.get("userName"), str) else None
            return PublicExtractedMedia(
                title=title,
                video_url=_decode_json_url(video_url),
                thumbnail=_decode_json_url(thumb) if thumb else None,
                duration=duration,
                uploader=uploader,
            )

        for value in node.values():
            found = _walk_kuaishou_json(value)
            if found:
                return found

    elif isinstance(node, list):
        for item in node:
            found = _walk_kuaishou_json(item)
            if found:
                return found

    return None


async def _fetch_kuaishou_public_media(
    url: str,
) -> tuple[Optional[PublicExtractedMedia], Optional[str]]:
    """Fetch a public Kuaishou share/video URL and parse its embedded public video URL."""
    headers_list = [
        {**DEFAULT_HEADERS, "Referer": PLATFORM_REFERERS[PlatformType.KUAISHOU]},
        {**DESKTOP_HEADERS, "Referer": PLATFORM_REFERERS[PlatformType.KUAISHOU]},
    ]
    last_err: Optional[str] = "platform_restricted"

    for headers in headers_list:
        try:
            async with httpx.AsyncClient(
                follow_redirects=True,
                timeout=settings.request_timeout_seconds,
                headers=headers,
            ) as client:
                resp = await client.get(url)
                if resp.status_code == 404:
                    return None, "not_found"
                if resp.status_code in (401, 403):
                    last_err = "auth_required"
                    continue
                media, err = parse_kuaishou_public_html(resp.text)
                if media:
                    ok_stream, _ = validate_public_url(media.video_url)
                    if ok_stream:
                        return media, None
                    return None, "private_host_blocked"
                if err:
                    last_err = err
        except Exception:
            last_err = "download_failed"

    return None, last_err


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
    base_headers = DESKTOP_HEADERS if platform == PlatformType.BILIBILI else DEFAULT_HEADERS
    ydl_opts = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "skip_download": True,
        "socket_timeout": settings.request_timeout_seconds,
        "http_headers": {
            **base_headers,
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
    """Analyze a single URL safely, resolving short links and returning metadata + formats."""
    is_valid, err_code = validate_public_url(url)
    initial_platform = detect_platform(url)

    if not is_valid:
        return AnalyzedVideo(
            url=url,
            platform=initial_platform,
            title=url,
            supported=False,
            error="Blocked invalid or private network URL.",
            error_code=err_code or "invalid_url",
        )

    resolved_url, platform = await resolve_and_canonicalize(url, initial_platform)

    if platform == PlatformType.DIRECT:
        return await _analyze_direct_url(resolved_url)

    if platform == PlatformType.KUAISHOU:
        media, k_err = await _fetch_kuaishou_public_media(resolved_url)
        if media:
            return AnalyzedVideo(
                url=url,
                platform=PlatformType.KUAISHOU,
                title=media.title,
                thumbnail=media.thumbnail,
                duration=media.duration,
                uploader=media.uploader,
                formats=[
                    QualityOption(
                        format_id="best",
                        label="Original MP4",
                        ext="mp4",
                        is_audio_only=False,
                    )
                ],
                supported=True,
            )
        code, msg = classify_error(k_err or "platform_restricted")
        return AnalyzedVideo(
            url=url,
            platform=PlatformType.KUAISHOU,
            title="Kuaishou Video",
            supported=False,
            error=msg,
            error_code=k_err or code,
        )

    if platform == PlatformType.UNKNOWN:
        direct_probe = await _analyze_direct_url(resolved_url)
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

    analyzed = await asyncio.to_thread(_ytdlp_analyze_sync, resolved_url, platform)
    # Keep original URL key so frontend review selection matches cleanly
    analyzed.url = url
    return analyzed


async def _download_direct_video(
    url: str,
    dest_dir: Path,
    title_hint: Optional[str],
    progress_cb: ProgressCallback,
    cancel_check: Callable[[], bool],
    extra_headers: Optional[dict[str, str]] = None,
) -> tuple[Path, str]:
    """Stream a direct video file to disk while respecting size limits and cancellation."""
    parsed = urlparse(url)
    raw_name = unquote(Path(parsed.path).name) or "video.mp4"
    ext = Path(raw_name).suffix.lstrip(".").lower()
    if ext not in ("mp4", "mov", "webm", "m4v"):
        ext = "mp4"

    safe_name = sanitize_filename(title_hint or Path(raw_name).stem or "video", ext=ext)
    output_path = dest_dir / safe_name
    headers = {**DEFAULT_HEADERS, **(extra_headers or {})}

    async with httpx.AsyncClient(
        follow_redirects=True,
        timeout=httpx.Timeout(connect=20.0, read=60.0, write=30.0, pool=20.0),
        headers=headers,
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


@dataclass
class DownloadResult:
    file_path: Path
    download_name: str
    title: Optional[str] = None
    thumbnail_url: Optional[str] = None
    thumbnail_path: Optional[Path] = None
    thumbnail_name: Optional[str] = None


async def _save_thumbnail_as_jpg(
    thumbnail_url: Optional[str],
    platform: PlatformType,
    dest_dir: Path,
    item_id: str,
    video_download_name: str,
) -> tuple[Optional[Path], Optional[str]]:
    """Download a video's cover thumbnail safely and save it as a standard iOS-friendly JPEG."""
    if not thumbnail_url:
        return None, None

    is_valid, _ = validate_public_url(thumbnail_url)
    if not is_valid:
        return None, None

    headers = dict(DEFAULT_HEADERS)
    if platform in PLATFORM_REFERERS:
        headers["Referer"] = PLATFORM_REFERERS[platform]
    elif "hdslb.com" in thumbnail_url:
        headers["Referer"] = "https://www.bilibili.com/"
    elif "xhscdn.com" in thumbnail_url:
        headers["Referer"] = "https://www.xiaohongshu.com/"

    try:
        async with httpx.AsyncClient(follow_redirects=True, timeout=15.0) as client:
            resp = await client.get(thumbnail_url, headers=headers)
            if resp.status_code >= 400 or len(resp.content) > 8 * 1024 * 1024:
                return None, None

            base_stem = Path(video_download_name).stem or item_id
            safe_thumb_name = sanitize_filename(f"{base_stem}_thumbnail", ext="jpg", fallback=f"{item_id}_thumbnail")
            thumb_path = dest_dir / f"{item_id}_thumb.jpg"

            def _convert_and_write() -> None:
                with Image.open(io.BytesIO(resp.content)) as img:
                    img.convert("RGB").save(thumb_path, format="JPEG", quality=92, optimize=True)

            await asyncio.to_thread(_convert_and_write)
            if thumb_path.exists():
                return thumb_path, safe_thumb_name
    except Exception:
        return None, None

    return None, None


def _embed_thumbnail_in_mp4_sync(mp4_path: Path, thumb_path: Path) -> None:
    """Attach a JPEG cover thumbnail to an MP4 file using FFmpeg without re-encoding video."""
    if not settings.ffmpeg_available:
        return
    if mp4_path.suffix.lower() not in (".mp4", ".m4v", ".m4a"):
        return
    if not mp4_path.exists() or not thumb_path.exists():
        return

    temp_out = mp4_path.with_name(f"{mp4_path.stem}_cover{mp4_path.suffix}")
    cmd = [
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-i",
        str(mp4_path),
        "-i",
        str(thumb_path),
        "-map",
        "0",
        "-map",
        "1",
        "-c",
        "copy",
        "-disposition:v:1",
        "attached_pic",
        str(temp_out),
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, timeout=45, check=False)
        if proc.returncode == 0 and temp_out.exists() and temp_out.stat().st_size > 0:
            temp_out.replace(mp4_path)
        else:
            temp_out.unlink(missing_ok=True)
    except Exception:
        temp_out.unlink(missing_ok=True)


def _ytdlp_download_sync(
    url: str,
    platform: PlatformType,
    dest_dir: Path,
    item_id: str,
    format_id: str,
    title_hint: Optional[str],
    progress_cb: ProgressCallback,
    cancel_check: Callable[[], bool],
) -> tuple[Path, str, str, Optional[str]]:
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
                pct = min(94.0, (downloaded / total) * 94.0)
                progress_cb(pct, "downloading")
        elif status == "finished":
            progress_cb(95.0, "processing")

    outtmpl = str(dest_dir / f"{item_id}.%(ext)s")
    base_headers = DESKTOP_HEADERS if platform == PlatformType.BILIBILI else DEFAULT_HEADERS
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
            **base_headers,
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
        real_title = str(info.get("title") or title_hint or item_id).strip()
        thumb_url = info.get("thumbnail")
        if isinstance(thumb_url, str) and thumb_url.startswith("http://"):
            thumb_url = thumb_url.replace("http://", "https://", 1)

        safe_name = sanitize_filename(real_title, ext=final_ext, fallback=item_id)
        final_path = dest_dir / f"{item_id}_{safe_name}"
        downloaded_file.rename(final_path)
        return final_path, safe_name, real_title, thumb_url if isinstance(thumb_url, str) else None


async def download_video(
    url: str,
    platform: PlatformType,
    dest_dir: Path,
    item_id: str,
    format_id: str,
    title_hint: Optional[str],
    progress_cb: ProgressCallback,
    cancel_check: Callable[[], bool],
    thumbnail_hint: Optional[str] = None,
    include_thumbnail: bool = True,
) -> DownloadResult:
    """Download a permitted video URL (and optionally its cover thumbnail) to dest_dir."""
    is_valid, err_code = validate_public_url(url)
    if not is_valid:
        raise RuntimeError(err_code or "Invalid URL")

    dest_dir.mkdir(parents=True, exist_ok=True)
    resolved_url, final_platform = await resolve_and_canonicalize(url, platform)

    resolved_title = title_hint
    resolved_thumb_url = thumbnail_hint
    file_path: Optional[Path] = None
    safe_name: str = ""

    # Fast, reliable Bilibili HTML5 MP4 stream path (handles exact multi-part ?p=N episodes)
    if final_platform == PlatformType.BILIBILI and format_id != "audio_only":
        bili_stream = await resolve_bilibili_mp4_stream(resolved_url, format_id=format_id)
        if bili_stream:
            stream_url, bili_title, bili_thumb = bili_stream
            resolved_title = title_hint or bili_title
            resolved_thumb_url = thumbnail_hint or bili_thumb
            try:
                file_path, safe_name = await _download_direct_video(
                    url=stream_url,
                    dest_dir=dest_dir,
                    title_hint=resolved_title,
                    progress_cb=progress_cb,
                    cancel_check=cancel_check,
                    extra_headers={
                        **DESKTOP_HEADERS,
                        "Referer": PLATFORM_REFERERS[PlatformType.BILIBILI],
                    },
                )
            except asyncio.CancelledError:
                raise
            except Exception:
                file_path = None

    if file_path is None:
        # Dedicated public Kuaishou handler (since yt-dlp has no built-in Kuaishou extractor)
        if final_platform == PlatformType.KUAISHOU:
            media, k_err = await _fetch_kuaishou_public_media(resolved_url)
            if not media:
                if k_err == "auth_required":
                    raise RuntimeError("login required for this Kuaishou video")
                if k_err == "not_found":
                    raise RuntimeError("404 not found")
                raise RuntimeError("platform risk control / anti-bot verify")
            resolved_title = media.title or title_hint
            resolved_thumb_url = media.thumbnail or thumbnail_hint
            file_path, safe_name = await _download_direct_video(
                url=media.video_url,
                dest_dir=dest_dir,
                title_hint=resolved_title,
                progress_cb=progress_cb,
                cancel_check=cancel_check,
                extra_headers={"Referer": PLATFORM_REFERERS[PlatformType.KUAISHOU]},
            )
        else:
            parsed_path = urlparse(resolved_url).path.lower()
            if final_platform == PlatformType.DIRECT and not parsed_path.endswith(".m3u8"):
                file_path, safe_name = await _download_direct_video(
                    url=resolved_url,
                    dest_dir=dest_dir,
                    title_hint=title_hint,
                    progress_cb=progress_cb,
                    cancel_check=cancel_check,
                )
            else:
                file_path, safe_name, yt_title, yt_thumb = await asyncio.to_thread(
                    _ytdlp_download_sync,
                    resolved_url,
                    final_platform,
                    dest_dir,
                    item_id,
                    format_id,
                    title_hint,
                    progress_cb,
                    cancel_check,
                )
                resolved_title = yt_title or resolved_title
                resolved_thumb_url = yt_thumb or resolved_thumb_url

    thumb_path: Optional[Path] = None
    thumb_name: Optional[str] = None
    if include_thumbnail and resolved_thumb_url and not cancel_check():
        progress_cb(97.0, "processing")
        thumb_path, thumb_name = await _save_thumbnail_as_jpg(
            thumbnail_url=resolved_thumb_url,
            platform=final_platform,
            dest_dir=dest_dir,
            item_id=item_id,
            video_download_name=safe_name,
        )
        if thumb_path is not None:
            await asyncio.to_thread(_embed_thumbnail_in_mp4_sync, file_path, thumb_path)

    progress_cb(100.0, "completed")
    return DownloadResult(
        file_path=file_path,
        download_name=safe_name,
        title=resolved_title,
        thumbnail_url=resolved_thumb_url,
        thumbnail_path=thumb_path,
        thumbnail_name=thumb_name,
    )
