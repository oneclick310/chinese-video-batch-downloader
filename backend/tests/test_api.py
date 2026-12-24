"""Unit and integration tests for URL parsing, security checks, ZIP bundling, and FastAPI routes."""

from __future__ import annotations

import asyncio
import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models.schemas import PlatformType
from app.services import batch_manager as bm_module
from app.services.extractor import parse_kuaishou_public_html
from app.services.url_parser import (
    canonicalize_platform_url,
    detect_platform,
    extract_urls_from_text,
    sanitize_filename,
    validate_public_url,
)
from app.services.zip_packager import create_batch_zip


def test_extract_urls_from_messy_chinese_share_text():
    raw = """
    3.89 复制打开抖音，看看【旅行vlog】 https://v.douyin.com/iRNBho4/，非常好玩！
    小红书分享：http://xhslink.com/a/abc12345。
    B站视频 https://www.bilibili.com/video/BV1xx411c7mD/
    快手 https://v.kuaishou.com/xyz987
    Direct: https://cdn.example.com/sample/clip.mp4?token=123
    Duplicate: https://v.douyin.com/iRNBho4/
    """
    urls, truncated = extract_urls_from_text(raw, max_count=10)
    assert truncated is False
    assert urls == [
        "https://v.douyin.com/iRNBho4/",
        "http://xhslink.com/a/abc12345",
        "https://www.bilibili.com/video/BV1xx411c7mD/",
        "https://v.kuaishou.com/xyz987",
        "https://cdn.example.com/sample/clip.mp4?token=123",
    ]


def test_detect_platform():
    assert detect_platform("https://www.bilibili.com/video/BV1xx411c7mD") == PlatformType.BILIBILI
    assert detect_platform("https://b23.tv/abcdef") == PlatformType.BILIBILI
    assert detect_platform("https://v.douyin.com/iRNBho4/") == PlatformType.DOUYIN
    assert detect_platform("https://xhslink.com/a/abc123") == PlatformType.XIAOHONGSHU
    assert detect_platform("https://v.kuaishou.com/xyz987") == PlatformType.KUAISHOU
    assert detect_platform("https://cdn.example.com/demo.mp4?foo=1") == PlatformType.DIRECT
    assert detect_platform("https://example.com/page") == PlatformType.UNKNOWN


def test_validate_public_url_blocks_private_addresses():
    ok, code = validate_public_url("http://127.0.0.1:8000/secret.mp4", resolve_dns=False)
    assert not ok and code == "private_host_blocked"

    ok, code = validate_public_url("http://169.254.169.254/latest/meta-data", resolve_dns=False)
    assert not ok and code == "private_host_blocked"

    ok, code = validate_public_url("http://localhost/video.mp4", resolve_dns=False)
    assert not ok and code == "private_host_blocked"

    ok, code = validate_public_url("file:///etc/passwd", resolve_dns=False)
    assert not ok and code == "invalid_scheme"

    ok, code = validate_public_url("https://8.8.8.8/demo.mp4", resolve_dns=False)
    assert ok and code is None


def test_sanitize_filename_preserves_khmer_and_chinese():
    name = sanitize_filename("វីដេអូ ទេសចរណ៍ / 抖音:测试*<>?", ext="mp4")
    assert name.endswith(".mp4")
    assert "/" not in name
    assert ":" not in name
    assert "វីដេអូ" in name
    assert "抖音" in name


def test_create_batch_zip_handles_duplicate_names(tmp_path: Path):
    f1 = tmp_path / "a.mp4"
    f2 = tmp_path / "b.mp4"
    f1.write_bytes(b"video-one")
    f2.write_bytes(b"video-two")

    zip_path = tmp_path / "out.zip"
    create_batch_zip([(f1, "clip.mp4"), (f2, "clip.mp4")], zip_path)

    with zipfile.ZipFile(zip_path, "r") as zf:
        names = sorted(zf.namelist())
        assert names == ["clip.mp4", "clip_2.mp4"]


def test_health_and_validation_endpoints():
    with TestClient(app) as client:
        res = client.get("/api/health")
        assert res.status_code == 200
        body = res.json()
        assert body["status"] == "ok"
        assert body["max_batch_size"] == 10

        # Reject unconfirmed authorization
        res = client.post(
            "/api/batches",
            json={
                "items": [{"url": "https://cdn.example.com/a.mp4"}],
                "authorized_confirmed": False,
            },
        )
        assert res.status_code == 400

        # Reject private SSRF URL
        res = client.post(
            "/api/batches",
            json={
                "items": [{"url": "http://127.0.0.1/a.mp4"}],
                "authorized_confirmed": True,
            },
        )
        assert res.status_code == 400


def test_batch_download_and_zip_flow(monkeypatch, tmp_path: Path):
    async def fake_download_video(
        url, platform, dest_dir, item_id, format_id, title_hint, progress_cb, cancel_check
    ):
        progress_cb(50.0, "downloading")
        out = dest_dir / f"{item_id}_demo.mp4"
        out.write_bytes(b"FAKE_MP4_STREAM_" + item_id.encode())
        progress_cb(100.0, "completed")
        return out, f"{title_hint or item_id}.mp4"

    monkeypatch.setattr(bm_module, "download_video", fake_download_video)
    monkeypatch.setattr("app.api.routes_batch.validate_public_url", lambda u: (True, None))

    with TestClient(app) as client:
        create_res = client.post(
            "/api/batches",
            json={
                "items": [
                    {
                        "url": "https://cdn.example.com/v1.mp4",
                        "title": "វីដេអូទី១",
                        "format_id": "best",
                    },
                    {
                        "url": "https://cdn.example.com/v2.mp4",
                        "title": "វីដេអូទី២",
                        "format_id": "best",
                    },
                ],
                "authorized_confirmed": True,
            },
        )
        assert create_res.status_code == 200
        batch_id = create_res.json()["batch_id"]

        # Poll briefly until background tasks finish
        state = None
        for _ in range(30):
            poll = client.get(f"/api/batches/{batch_id}")
            assert poll.status_code == 200
            state = poll.json()
            if state["status"] == "completed":
                break
            asyncio.run(asyncio.sleep(0.05))

        assert state is not None
        assert state["status"] == "completed"
        assert state["completed_items"] == 2
        assert state["zip_ready"] is True

        # Download single file
        item_url = state["items"][0]["download_url"]
        dl_res = client.get(item_url)
        assert dl_res.status_code == 200
        assert dl_res.content.startswith(b"FAKE_MP4_STREAM_")

        # Download batch ZIP
        zip_res = client.get(state["zip_url"])
        assert zip_res.status_code == 200
        assert zip_res.headers["content-type"] == "application/zip"
        assert len(zip_res.content) > 40


def test_canonicalize_platform_urls():
    assert (
        canonicalize_platform_url(
            "https://m.bilibili.com/video/BV1xx411c7mD?p=2&share_source=copy_link",
            PlatformType.BILIBILI,
        )
        == "https://www.bilibili.com/video/BV1xx411c7mD?p=2"
    )
    assert (
        canonicalize_platform_url(
            "https://www.iesdouyin.com/share/video/7321987654321098765/?region=CN",
            PlatformType.DOUYIN,
        )
        == "https://www.douyin.com/video/7321987654321098765"
    )
    assert (
        canonicalize_platform_url(
            "https://www.xiaohongshu.com/discovery/item/66aabbccdd112233?xsec_token=abc&foo=bar",
            PlatformType.XIAOHONGSHU,
        )
        == "https://www.xiaohongshu.com/explore/66aabbccdd112233?xsec_token=abc"
    )


def test_parse_kuaishou_public_html():
    sample_html = """
    <html><head><title>Kuaishou</title></head><body>
    <script>window.pageData = {"video": {"caption": "快手旅行", "srcNoMark": "https://v2.kwaicdn.com/upic/demo.mp4", "poster": "https://p2.a.kwimgs.com/cover.jpg", "duration": 15200, "userName": "Tester"}};</script>
    </body></html>
    """
    media, err = parse_kuaishou_public_html(sample_html)
    assert err is None
    assert media is not None
    assert media.title == "快手旅行"
    assert media.video_url == "https://v2.kwaicdn.com/upic/demo.mp4"
    assert media.thumbnail == "https://p2.a.kwimgs.com/cover.jpg"
    assert media.duration == pytest.approx(15.2)

    # Captcha/verification gate should report platform_restricted cleanly
    blocked_html = "<html><body><div>kwai-captcha verifycenter 滑块验证</div></body></html>"
    media2, err2 = parse_kuaishou_public_html(blocked_html)
    assert media2 is None
    assert err2 == "platform_restricted"

