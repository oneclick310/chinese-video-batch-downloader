"""Smart URL extraction, platform detection, canonicalization, filename sanitization, and SSRF protection."""

from __future__ import annotations

import ipaddress
import re
import socket
from urllib.parse import parse_qs, urlencode, urlparse, urlunparse

from app.models.schemas import PlatformType

# Matches RFC 3986 ASCII HTTP(S) URLs embedded inside messy share text (Chinese/Khmer/English)
URL_REGEX = re.compile(r"https?://[A-Za-z0-9\-._~:/?#\[\]@!$&'*+,;=%]+", re.IGNORECASE)

# Trailing punctuation commonly attached when copying Chinese share text
TRAILING_PUNCTUATION = ".,;:!?，。；：！？、)】》」』'\""

PLATFORM_DOMAINS: dict[PlatformType, tuple[str, ...]] = {
    PlatformType.BILIBILI: ("bilibili.com", "b23.tv", "bili2233.cn"),
    PlatformType.DOUYIN: ("douyin.com", "iesdouyin.com"),
    PlatformType.XIAOHONGSHU: ("xiaohongshu.com", "xhslink.com"),
    PlatformType.KUAISHOU: (
        "kuaishou.com",
        "kuaishouapp.com",
        "chenzhongtech.com",
        "gifshow.com",
        "kwai.com",
    ),
}

DIRECT_VIDEO_EXTENSIONS = (".mp4", ".mov", ".webm", ".m4v", ".m3u8")


def extract_urls_from_text(raw_text: str, max_count: int = 10) -> tuple[list[str], bool]:
    """Extract clean, unique HTTP(S) URLs from messy pasted share text.

    Returns (urls, truncated) where truncated is True if more than max_count URLs were found.
    """
    matches = URL_REGEX.findall(raw_text or "")
    seen: set[str] = set()
    cleaned: list[str] = []

    for raw in matches:
        url = raw.strip().rstrip(TRAILING_PUNCTUATION)
        if not url:
            continue
        parsed = urlparse(url)
        if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
            continue
        if url not in seen:
            seen.add(url)
            cleaned.append(url)

    truncated = len(cleaned) > max_count
    return cleaned[:max_count], truncated


def detect_platform(url: str) -> PlatformType:
    """Identify the video platform or direct video URL type from a URL."""
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    path = (parsed.path or "").lower()

    for platform, domains in PLATFORM_DOMAINS.items():
        for domain in domains:
            if host == domain or host.endswith(f".{domain}"):
                return platform

    if any(path.endswith(ext) for ext in DIRECT_VIDEO_EXTENSIONS):
        return PlatformType.DIRECT

    return PlatformType.UNKNOWN


def canonicalize_platform_url(url: str, platform: PlatformType) -> str:
    """Normalize mobile/share redirect URLs into canonical URLs that extractors recognize."""
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    path = parsed.path or ""
    query = parse_qs(parsed.query)

    if platform == PlatformType.BILIBILI:
        # Convert m.bilibili.com/video/BV... -> www.bilibili.com/video/BV...
        if host == "m.bilibili.com" and "/video/" in path:
            kept_query = {}
            if "p" in query:
                kept_query["p"] = query["p"][0]
            return urlunparse(
                ("https", "www.bilibili.com", path, "", urlencode(kept_query), "")
            )
        return url

    if platform == PlatformType.DOUYIN:
        # Handle iesdouyin.com/share/video/<id>, douyin.com/note/<id>, or ?modal_id=<id>
        modal_ids = query.get("modal_id")
        if modal_ids and modal_ids[0].isdigit():
            return f"https://www.douyin.com/video/{modal_ids[0]}"
        match = re.search(r"/(?:share/video|video|note|slides)/(\d+)", path)
        if match:
            return f"https://www.douyin.com/video/{match.group(1)}"
        return url

    if platform == PlatformType.XIAOHONGSHU:
        # Normalize /discovery/item/<id> or /explore/<id> on www.xiaohongshu.com, preserving xsec_token
        match = re.search(r"/(?:discovery/item|explore)/([0-9a-fA-F]+)", path)
        if match:
            note_id = match.group(1)
            kept = {}
            for key in ("xsec_token", "xsec_source"):
                if key in query and query[key]:
                    kept[key] = query[key][0]
            return urlunparse(
                (
                    "https",
                    "www.xiaohongshu.com",
                    f"/explore/{note_id}",
                    "",
                    urlencode(kept),
                    "",
                )
            )
        return url

    return url


def _is_disallowed_ip(ip_str: str) -> bool:
    """Return True if an IP address is private, loopback, link-local, or otherwise non-public."""
    try:
        ip_obj = ipaddress.ip_address(ip_str)
    except ValueError:
        return True
    return (
        ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_reserved
        or ip_obj.is_unspecified
    )


def validate_public_url(url: str, resolve_dns: bool = True) -> tuple[bool, str | None]:
    """Validate that a URL uses HTTP(S) and does not point to internal/private network addresses."""
    try:
        parsed = urlparse(url)
    except Exception:
        return False, "invalid_url"

    if parsed.scheme.lower() not in ("http", "https"):
        return False, "invalid_scheme"

    hostname = (parsed.hostname or "").strip().lower()
    if not hostname:
        return False, "invalid_host"

    if hostname in ("localhost", "localhost.localdomain") or hostname.endswith(".local"):
        return False, "private_host_blocked"

    # If hostname is a literal IP, inspect directly
    try:
        ipaddress.ip_address(hostname)
        if _is_disallowed_ip(hostname):
            return False, "private_host_blocked"
        return True, None
    except ValueError:
        pass

    if resolve_dns:
        try:
            addr_info = socket.getaddrinfo(hostname, parsed.port or 443, type=socket.SOCK_STREAM)
            for entry in addr_info:
                ip_str = entry[4][0]
                if _is_disallowed_ip(ip_str):
                    return False, "private_host_blocked"
        except socket.gaierror:
            # Let downstream HTTP/extractor handle unreachable domains cleanly
            pass

    return True, None


def sanitize_filename(title: str, ext: str = "mp4", fallback: str = "video") -> str:
    """Create a safe cross-platform filename preserving readable Unicode letters."""
    clean_ext = re.sub(r"[^a-zA-Z0-9]", "", ext or "mp4").lower() or "mp4"
    # Remove path separators and unsafe characters
    cleaned = re.sub(r'[\\/:*?"<>|\r\n\t]+', " ", title or "").strip()
    cleaned = re.sub(r"\s+", " ", cleaned)
    cleaned = cleaned.strip(". ")
    if not cleaned:
        cleaned = fallback
    # Limit length safely for iOS Files app and ZIP archives
    if len(cleaned) > 80:
        cleaned = cleaned[:80].rstrip(". ")
    return f"{cleaned}.{clean_ext}"
