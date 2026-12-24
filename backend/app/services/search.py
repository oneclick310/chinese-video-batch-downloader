"""Fast public Bilibili multi-episode search and series detail service with in-memory detail caching."""

from __future__ import annotations

import asyncio
import html
import re
import time
from typing import Optional
from urllib.parse import quote

import httpx
import yt_dlp

from app.config import settings
from app.models.schemas import (
    EpisodeItem,
    ExternalSearchShortcut,
    PlatformType,
    QualityOption,
    SearchResponse,
    SearchResultItem,
    SeasonInfo,
    SeriesDetailResponse,
)
from app.services.extractor import DESKTOP_HEADERS

HTML_TAG_RE = re.compile(r"<[^>]+>")
BVID_RE = re.compile(r"(BV[0-9A-Za-z]{8,14})")

# Short-lived in-memory cache so tapping a poster card opens the Detail Modal instantaneously
_DETAIL_CACHE: dict[str, tuple[float, SeriesDetailResponse]] = {}
_DETAIL_CACHE_TTL_SECONDS = 600.0
_DETAIL_CACHE_MAX_SIZE = 120


def _cache_put(bvid: str, detail: SeriesDetailResponse) -> None:
    now = time.monotonic()
    if len(_DETAIL_CACHE) >= _DETAIL_CACHE_MAX_SIZE:
        expired = [k for k, (ts, _) in _DETAIL_CACHE.items() if now - ts > _DETAIL_CACHE_TTL_SECONDS]
        for k in expired:
            _DETAIL_CACHE.pop(k, None)
        if len(_DETAIL_CACHE) >= _DETAIL_CACHE_MAX_SIZE:
            oldest = next(iter(_DETAIL_CACHE))
            _DETAIL_CACHE.pop(oldest, None)
    _DETAIL_CACHE[bvid] = (now, detail)


def _cache_get(bvid: str) -> Optional[SeriesDetailResponse]:
    entry = _DETAIL_CACHE.get(bvid)
    if not entry:
        return None
    ts, detail = entry
    if time.monotonic() - ts > _DETAIL_CACHE_TTL_SECONDS:
        _DETAIL_CACHE.pop(bvid, None)
        return None
    return detail


def _strip_html(raw: Optional[str]) -> str:
    if not raw:
        return ""
    return html.unescape(HTML_TAG_RE.sub("", str(raw))).strip()


def _normalize_thumb(raw: Optional[str]) -> Optional[str]:
    if not raw or not isinstance(raw, str):
        return None
    val = raw.strip()
    if val.startswith("//"):
        return f"https:{val}"
    if val.startswith("http://"):
        return val.replace("http://", "https://", 1)
    return val if val.startswith("https://") else None


def _parse_duration_str(raw: object) -> tuple[Optional[float], Optional[str]]:
    """Parse Bilibili duration strings like '14:24' or '73:0' into seconds and zero-padded text."""
    if isinstance(raw, (int, float)) and raw > 0:
        total = int(raw)
        mins, secs = divmod(total, 60)
        hrs, mins = divmod(mins, 60)
        text = f"{hrs}:{mins:02d}:{secs:02d}" if hrs else f"{mins}:{secs:02d}"
        return float(total), text

    if not isinstance(raw, str) or not raw.strip():
        return None, None
    text = raw.strip()
    parts = [p for p in text.split(":") if p.isdigit()]
    if not parts:
        return None, text
    seconds = 0
    for part in parts:
        seconds = seconds * 60 + int(part)
    mins, secs = divmod(seconds, 60)
    hrs, mins = divmod(mins, 60)
    formatted = f"{hrs}:{mins:02d}:{secs:02d}" if hrs else f"{mins}:{secs:02d}"
    return float(seconds), formatted


def _estimate_quality_options(total_duration_sec: float) -> list[QualityOption]:
    """Generate iOS-friendly quality pills with approximate file size estimates from video duration."""
    dur = max(30.0, total_duration_sec or 180.0)
    presets = [
        ("max_1080", "1080p", 1080, "mp4", 260_000, False),
        ("max_720", "720p", 720, "mp4", 140_000, False),
        ("max_480", "480p", 480, "mp4", 82_000, False),
        ("max_360", "360p", 360, "mp4", 50_000, False),
        ("audio_only", "M4A", None, "m4a", 18_000, True),
    ]
    return [
        QualityOption(
            format_id=fid,
            label=label,
            height=height,
            ext=ext,
            filesize_approx=int(dur * bps),
            is_audio_only=is_audio,
        )
        for fid, label, height, ext, bps, is_audio in presets
    ]


def _build_detail_from_view_data(
    bvid: str,
    data: dict,
    fallback_tags: Optional[list[str]] = None,
) -> SeriesDetailResponse:
    """Convert a Bilibili /x/web-interface/view payload into a SeriesDetailResponse."""
    title = str(data.get("title") or bvid).strip()
    desc = str(data.get("desc") or "").strip() or None
    thumb = _normalize_thumb(data.get("pic"))
    owner = data.get("owner") if isinstance(data.get("owner"), dict) else {}
    uploader = str(owner.get("name") or "").strip() or None

    tags: list[str] = list(fallback_tags or [])
    tname = str(data.get("tname") or "").strip()
    if tname and tname not in tags:
        tags.insert(0, tname)
    tname_v2 = str(data.get("tname_v2") or "").strip()
    if tname_v2 and tname_v2 not in tags:
        tags.append(tname_v2)

    seasons: list[SeasonInfo] = []
    episodes: list[EpisodeItem] = []

    ugc_season = data.get("ugc_season")
    if (
        isinstance(ugc_season, dict)
        and isinstance(ugc_season.get("sections"), list)
        and ugc_season["sections"]
    ):
        season_title = str(ugc_season.get("title") or title).strip()
        for s_idx, sec in enumerate(ugc_season["sections"]):
            raw_eps = sec.get("episodes") or []
            if not raw_eps:
                continue
            sec_title = str(sec.get("title") or f"Season {s_idx + 1}").strip()
            seasons.append(
                SeasonInfo(
                    index=s_idx,
                    label=f"S{s_idx + 1}",
                    title=sec_title,
                    episode_count=len(raw_eps),
                )
            )
            for ep_num, ep in enumerate(raw_eps, start=1):
                ep_bvid = str(ep.get("bvid") or bvid)
                ep_arc = ep.get("arc") if isinstance(ep.get("arc"), dict) else {}
                ep_title = str(ep.get("title") or ep_arc.get("title") or f"Episode {ep_num}").strip()
                ep_dur = ep_arc.get("duration")
                ep_thumb = _normalize_thumb(ep_arc.get("pic")) or thumb
                episodes.append(
                    EpisodeItem(
                        number=ep_num,
                        season_index=s_idx,
                        title=ep_title,
                        url=f"https://www.bilibili.com/video/{ep_bvid}",
                        duration=float(ep_dur) if isinstance(ep_dur, (int, float)) else None,
                        thumbnail=ep_thumb,
                    )
                )
        if season_title and len(episodes) > 1:
            title = season_title
    else:
        pages = data.get("pages") if isinstance(data.get("pages"), list) else []
        if pages:
            seasons.append(
                SeasonInfo(
                    index=0,
                    label="S1",
                    title=title,
                    episode_count=len(pages),
                )
            )
            for idx, page in enumerate(pages, start=1):
                part_title = str(page.get("part") or f"Part {idx}").strip()
                part_dur = page.get("duration")
                page_url = (
                    f"https://www.bilibili.com/video/{bvid}"
                    if len(pages) == 1
                    else f"https://www.bilibili.com/video/{bvid}?p={idx}"
                )
                episodes.append(
                    EpisodeItem(
                        number=idx,
                        season_index=0,
                        title=part_title if len(pages) > 1 else title,
                        url=page_url,
                        duration=float(part_dur) if isinstance(part_dur, (int, float)) else None,
                        thumbnail=thumb,
                    )
                )
        else:
            seasons.append(SeasonInfo(index=0, label="S1", title=title, episode_count=1))
            episodes.append(
                EpisodeItem(
                    number=1,
                    season_index=0,
                    title=title,
                    url=f"https://www.bilibili.com/video/{bvid}",
                    duration=float(data.get("duration"))
                    if isinstance(data.get("duration"), (int, float))
                    else None,
                    thumbnail=thumb,
                )
            )

    total_duration = sum(ep.duration or 0.0 for ep in episodes) or (
        float(data.get("duration")) if isinstance(data.get("duration"), (int, float)) else 0.0
    )

    return SeriesDetailResponse(
        id=bvid,
        url=f"https://www.bilibili.com/video/{bvid}",
        platform=PlatformType.BILIBILI,
        title=title,
        thumbnail=thumb,
        description=desc,
        uploader=uploader,
        tags=tags[:8],
        total_duration=total_duration or None,
        episode_count=len(episodes),
        seasons=seasons,
        episodes=episodes,
        formats=_estimate_quality_options(total_duration),
    )


def build_external_shortcuts(query: str) -> list[ExternalSearchShortcut]:
    """Build official search URLs for platforms without free public cloud search APIs."""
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


async def _search_bilibili_web_api(
    query: str,
    order: str = "totalrank",
    duration: int = 0,
    limit: int = 16,
    prefer_series: bool = True,
) -> list[SearchResultItem]:
    """Query Bilibili's public search API and enrich results in parallel with real episode counts."""
    headers = {
        **DESKTOP_HEADERS,
        "Referer": "https://search.bilibili.com/",
        "Origin": "https://search.bilibili.com",
    }
    valid_order = order if order in ("totalrank", "click", "pubdate") else "totalrank"
    valid_duration = duration if duration in (0, 1, 2, 3, 4) else 0
    candidate_size = min(28, max(limit + 10, 22)) if prefer_series else max(6, min(limit, 20))

    async with httpx.AsyncClient(
        headers=headers,
        timeout=settings.request_timeout_seconds,
        follow_redirects=True,
    ) as client:
        # Acquire standard public guest cookies (buvid3/b_nut)
        await client.get("https://www.bilibili.com/")
        resp = await client.get(
            "https://api.bilibili.com/x/web-interface/search/type",
            params={
                "search_type": "video",
                "keyword": query,
                "order": valid_order,
                "duration": valid_duration,
                "page": 1,
                "page_size": candidate_size,
            },
        )
        if resp.status_code != 200:
            return []
        payload = resp.json()
        if payload.get("code") != 0:
            return []

        raw_items = (payload.get("data") or {}).get("result") or []
        base_items: list[SearchResultItem] = []
        seen: set[str] = set()

        for item in raw_items:
            if not isinstance(item, dict):
                continue
            bvid = str(item.get("bvid") or "").strip()
            if not bvid or bvid in seen:
                continue
            seen.add(bvid)

            title = _strip_html(item.get("title")) or bvid
            desc = _strip_html(item.get("description"))
            raw_tags = str(item.get("tag") or "")
            tags = [t.strip() for t in raw_tags.split(",") if t.strip()][:6]
            typename = str(item.get("typename") or "").strip()
            if typename and typename not in tags:
                tags.insert(0, typename)

            dur_sec, dur_txt = _parse_duration_str(item.get("duration"))
            play_val = item.get("play")
            play_count = int(play_val) if isinstance(play_val, int) else None

            base_items.append(
                SearchResultItem(
                    id=bvid,
                    url=f"https://www.bilibili.com/video/{bvid}",
                    platform=PlatformType.BILIBILI,
                    title=title,
                    thumbnail=_normalize_thumb(item.get("pic")),
                    duration=dur_sec,
                    duration_text=dur_txt,
                    uploader=str(item.get("author") or "").strip() or None,
                    description=desc or None,
                    tags=tags[:6],
                    play_count=play_count,
                    episode_count=1,
                    season_count=1,
                )
            )

        if not base_items:
            return []

        # Enrich each candidate in parallel to obtain real episode_count & season_count and warm cache
        sem = asyncio.Semaphore(8)

        async def _enrich_item(entry: SearchResultItem) -> SearchResultItem:
            cached = _cache_get(entry.id)
            if cached is not None:
                entry.episode_count = cached.episode_count
                entry.season_count = max(1, len(cached.seasons))
                if cached.episode_count > 1 and cached.title:
                    entry.title = cached.title
                return entry

            async with sem:
                try:
                    rv = await client.get(
                        "https://api.bilibili.com/x/web-interface/view",
                        params={"bvid": entry.id},
                        timeout=8.0,
                    )
                    if rv.status_code == 200:
                        vpayload = rv.json()
                        if vpayload.get("code") == 0 and isinstance(vpayload.get("data"), dict):
                            detail = _build_detail_from_view_data(
                                entry.id, vpayload["data"], fallback_tags=entry.tags
                            )
                            _cache_put(entry.id, detail)
                            entry.episode_count = detail.episode_count
                            entry.season_count = max(1, len(detail.seasons))
                            if detail.episode_count > 1 and detail.title:
                                entry.title = detail.title
                            return entry
                except Exception:
                    pass
                return entry

        enriched = list(await asyncio.gather(*[_enrich_item(it) for it in base_items]))

        if prefer_series:
            multi_ep = [it for it in enriched if it.episode_count >= 2]
            single_ep = [it for it in enriched if it.episode_count < 2]
            # Sort multi-episode series cleanly by highest episode count first (for browse)
            if valid_order == "totalrank":
                multi_ep.sort(key=lambda x: (x.episode_count, x.play_count or 0), reverse=True)
            if len(multi_ep) >= 4:
                return multi_ep[:limit]
            return (multi_ep + single_ep)[:limit]

        return enriched[:limit]


def _search_bilibili_ytdlp_fallback(query: str, limit: int) -> list[SearchResultItem]:
    """Fallback to yt-dlp bilisearch if the web search endpoint is temporarily unavailable."""
    fetch_count = min(max(limit, 6), 10)
    ydl_opts = {
        "quiet": True,
        "no_warnings": True,
        "extract_flat": False,
        "skip_download": True,
        "ignoreerrors": True,
        "socket_timeout": settings.request_timeout_seconds,
        "http_headers": {**DESKTOP_HEADERS, "Referer": "https://www.bilibili.com/"},
    }
    results: list[SearchResultItem] = []
    seen_ids: set[str] = set()

    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(f"bilisearch{fetch_count}:{query}", download=False)
        for entry in (info or {}).get("entries") or []:
            if not isinstance(entry, dict):
                continue
            raw_url = str(entry.get("webpage_url") or entry.get("url") or "")
            if "/video/" not in raw_url:
                continue
            vid_id = str(entry.get("id") or "")
            if not vid_id or vid_id in seen_ids:
                continue
            seen_ids.add(vid_id)
            dur_sec, dur_txt = _parse_duration_str(entry.get("duration"))
            results.append(
                SearchResultItem(
                    id=vid_id,
                    url=f"https://www.bilibili.com/video/{vid_id}"
                    if vid_id.upper().startswith(("BV", "AV"))
                    else raw_url.replace("http://", "https://", 1),
                    platform=PlatformType.BILIBILI,
                    title=str(entry.get("title") or vid_id).strip(),
                    thumbnail=_normalize_thumb(entry.get("thumbnail")),
                    duration=dur_sec,
                    duration_text=dur_txt,
                    uploader=entry.get("uploader") or entry.get("channel"),
                    episode_count=1,
                    season_count=1,
                )
            )
            if len(results) >= limit:
                break
    return results


async def search_public_videos(
    query: str,
    order: str = "totalrank",
    duration: int = 0,
    limit: int = 16,
    prefer_series: bool = True,
) -> SearchResponse:
    """Search public Bilibili series/videos with real episode counts and platform shortcuts."""
    clean_query = (query or "").strip()
    shortcuts = build_external_shortcuts(clean_query)
    safe_limit = max(1, min(limit, 20))

    results: list[SearchResultItem] = []
    note: Optional[str] = None

    try:
        results = await _search_bilibili_web_api(
            query=clean_query,
            order=order,
            duration=duration,
            limit=safe_limit,
            prefer_series=prefer_series,
        )
    except Exception:
        results = []

    if not results:
        try:
            results = await asyncio.to_thread(
                _search_bilibili_ytdlp_fallback, clean_query, min(safe_limit, 8)
            )
        except Exception:
            results = []
            note = "Bilibili public search is temporarily busy. You can still use the quick search buttons below."

    return SearchResponse(
        query=clean_query,
        results=results,
        shortcuts=shortcuts,
        note=note,
    )


async def get_bilibili_series_detail(
    bvid_or_url: str,
    fallback_tags: Optional[list[str]] = None,
) -> Optional[SeriesDetailResponse]:
    """Fetch complete public series details, synopsis, seasons (ugc_season), and all episodes."""
    match = BVID_RE.search(bvid_or_url or "")
    if not match:
        return None
    bvid = match.group(1)

    cached = _cache_get(bvid)
    if cached is not None:
        return cached

    headers = {
        **DESKTOP_HEADERS,
        "Referer": f"https://www.bilibili.com/video/{bvid}",
        "Origin": "https://www.bilibili.com",
    }

    data: Optional[dict] = None
    pagelist_fallback: list[dict] = []

    async with httpx.AsyncClient(
        headers=headers,
        timeout=settings.request_timeout_seconds,
        follow_redirects=True,
    ) as client:
        try:
            await client.get("https://www.bilibili.com/")
        except Exception:
            pass

        try:
            resp = await client.get(
                "https://api.bilibili.com/x/web-interface/view",
                params={"bvid": bvid},
            )
            if resp.status_code == 200:
                payload = resp.json()
                if payload.get("code") == 0 and isinstance(payload.get("data"), dict):
                    data = payload["data"]
        except Exception:
            data = None

        if data is None:
            try:
                rp = await client.get(
                    "https://api.bilibili.com/x/player/pagelist",
                    params={"bvid": bvid},
                )
                if rp.status_code == 200:
                    p_payload = rp.json()
                    if p_payload.get("code") == 0 and isinstance(p_payload.get("data"), list):
                        pagelist_fallback = p_payload["data"]
            except Exception:
                pagelist_fallback = []

    if data is not None:
        detail = _build_detail_from_view_data(bvid, data, fallback_tags=fallback_tags)
        _cache_put(bvid, detail)
        return detail

    if not pagelist_fallback:
        return None

    pages = pagelist_fallback
    episodes = [
        EpisodeItem(
            number=idx,
            season_index=0,
            title=str(p.get("part") or f"Episode {idx}").strip(),
            url=f"https://www.bilibili.com/video/{bvid}"
            if len(pages) == 1
            else f"https://www.bilibili.com/video/{bvid}?p={idx}",
            duration=float(p.get("duration"))
            if isinstance(p.get("duration"), (int, float))
            else None,
        )
        for idx, p in enumerate(pages, start=1)
    ]
    total_dur = sum(ep.duration or 0.0 for ep in episodes)
    detail = SeriesDetailResponse(
        id=bvid,
        url=f"https://www.bilibili.com/video/{bvid}",
        platform=PlatformType.BILIBILI,
        title=episodes[0].title if episodes else bvid,
        tags=list(fallback_tags or [])[:8],
        total_duration=total_dur or None,
        episode_count=len(episodes),
        seasons=[SeasonInfo(index=0, label="S1", title=bvid, episode_count=len(episodes))],
        episodes=episodes,
        formats=_estimate_quality_options(total_dur),
    )
    _cache_put(bvid, detail)
    return detail
