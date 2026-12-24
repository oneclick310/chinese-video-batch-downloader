"""In-memory async batch download queue manager designed for free-tier cloud servers."""

from __future__ import annotations

import asyncio
import shutil
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

from app.config import settings
from app.models.schemas import (
    BatchJobState,
    BatchItemState,
    BatchStatus,
    CreateBatchRequest,
    ItemStatus,
)
from app.services.extractor import DownloadResult, classify_error, download_video
from app.services.url_parser import detect_platform
from app.services.zip_packager import create_batch_zip


@dataclass
class _ManagedItem:
    state: BatchItemState
    file_path: Optional[Path] = None
    thumbnail_path: Optional[Path] = None
    thumbnail_name: Optional[str] = None
    cancelled: bool = False
    task: Optional[asyncio.Task] = None


@dataclass
class _ManagedBatch:
    batch_id: str
    created_at: datetime
    expires_at: datetime
    work_dir: Path
    include_thumbnails: bool = True
    batch_title: Optional[str] = None
    batch_thumbnail: Optional[str] = None
    quality_label: Optional[str] = None
    items: list[_ManagedItem] = field(default_factory=list)
    zip_path: Optional[Path] = None
    zip_dirty: bool = True

    def item_by_id(self, item_id: str) -> Optional[_ManagedItem]:
        for item in self.items:
            if item.state.id == item_id:
                return item
        return None


class BatchManager:
    """Coordinates concurrent video downloads, progress reporting, retries, thumbnails, and ZIP packaging."""

    def __init__(self) -> None:
        self._batches: dict[str, _ManagedBatch] = {}
        self._semaphore = asyncio.Semaphore(settings.max_concurrent_downloads)

    def create_batch(self, request: CreateBatchRequest) -> BatchJobState:
        now = datetime.now(timezone.utc)
        batch_id = uuid.uuid4().hex[:12]
        work_dir = settings.temp_path / batch_id
        work_dir.mkdir(parents=True, exist_ok=True)

        managed_items: list[_ManagedItem] = []
        for idx, item_in in enumerate(request.items[: settings.max_batch_size], start=1):
            item_id = f"v{idx}_{uuid.uuid4().hex[:6]}"
            platform = item_in.platform or detect_platform(item_in.url)
            title = (item_in.title or "").strip() or f"Video {idx}"
            item_state = BatchItemState(
                id=item_id,
                url=item_in.url,
                platform=platform,
                title=title,
                thumbnail=item_in.thumbnail,
                format_id=item_in.format_id or "best",
                status=ItemStatus.QUEUED,
                progress=0.0,
            )
            managed_items.append(_ManagedItem(state=item_state))

        batch = _ManagedBatch(
            batch_id=batch_id,
            created_at=now,
            expires_at=now + timedelta(seconds=settings.file_ttl_seconds),
            work_dir=work_dir,
            include_thumbnails=request.include_thumbnails,
            batch_title=request.batch_title
            or (managed_items[0].state.title if managed_items else None),
            batch_thumbnail=request.batch_thumbnail
            or (managed_items[0].state.thumbnail if managed_items else None),
            quality_label=request.quality_label,
            items=managed_items,
        )
        self._batches[batch_id] = batch

        for managed_item in batch.items:
            managed_item.task = asyncio.create_task(self._process_item(batch, managed_item))

        return self._build_state(batch)

    async def _process_item(self, batch: _ManagedBatch, managed: _ManagedItem) -> None:
        if managed.cancelled:
            managed.state.status = ItemStatus.CANCELLED
            return

        async with self._semaphore:
            if managed.cancelled:
                managed.state.status = ItemStatus.CANCELLED
                return

            managed.state.status = ItemStatus.DOWNLOADING
            managed.state.error = None
            managed.state.error_code = None
            managed.state.progress = 2.0

            def on_progress(pct: float, phase: str) -> None:
                if managed.cancelled:
                    return
                managed.state.progress = round(max(0.0, min(100.0, pct)), 1)
                if phase == "processing":
                    managed.state.status = ItemStatus.PROCESSING
                elif phase == "downloading":
                    managed.state.status = ItemStatus.DOWNLOADING

            try:
                result = await download_video(
                    url=managed.state.url,
                    platform=managed.state.platform,
                    dest_dir=batch.work_dir,
                    item_id=managed.state.id,
                    format_id=managed.state.format_id,
                    title_hint=managed.state.title,
                    progress_cb=on_progress,
                    cancel_check=lambda: managed.cancelled,
                    thumbnail_hint=managed.state.thumbnail,
                    include_thumbnail=batch.include_thumbnails,
                )

                # Support legacy tuple return values in tests as well as DownloadResult
                if isinstance(result, DownloadResult):
                    file_path = result.file_path
                    safe_name = result.download_name
                    if result.title:
                        managed.state.title = result.title
                    if result.thumbnail_url:
                        managed.state.thumbnail = result.thumbnail_url
                    managed.thumbnail_path = result.thumbnail_path
                    managed.thumbnail_name = result.thumbnail_name
                else:
                    file_path, safe_name = result

                if managed.cancelled:
                    file_path.unlink(missing_ok=True)
                    if managed.thumbnail_path:
                        managed.thumbnail_path.unlink(missing_ok=True)
                    managed.state.status = ItemStatus.CANCELLED
                    return

                managed.file_path = file_path
                managed.state.filename = safe_name
                managed.state.filesize = file_path.stat().st_size if file_path.exists() else None
                managed.state.progress = 100.0
                managed.state.status = ItemStatus.COMPLETED
                managed.state.download_url = f"/api/downloads/{batch.batch_id}/{managed.state.id}"
                if managed.thumbnail_path and managed.thumbnail_path.exists():
                    managed.state.thumbnail_filename = (
                        managed.thumbnail_name or managed.thumbnail_path.name
                    )
                    managed.state.thumbnail_download_url = (
                        f"/api/downloads/{batch.batch_id}/{managed.state.id}/thumbnail"
                    )
                batch.zip_dirty = True

            except asyncio.CancelledError:
                managed.state.status = ItemStatus.CANCELLED
                managed.state.error = "Cancelled by user."
                managed.state.error_code = "cancelled"
            except Exception as exc:
                if "__CANCELLED__" in str(exc) or managed.cancelled:
                    managed.state.status = ItemStatus.CANCELLED
                    managed.state.error = "Cancelled by user."
                    managed.state.error_code = "cancelled"
                else:
                    code, msg = classify_error(str(exc))
                    managed.state.status = ItemStatus.FAILED
                    managed.state.error = msg
                    managed.state.error_code = code

    def get_batch(self, batch_id: str) -> Optional[BatchJobState]:
        batch = self._batches.get(batch_id)
        if not batch:
            return None
        return self._build_state(batch)

    def retry_item(self, batch_id: str, item_id: str) -> Optional[BatchJobState]:
        batch = self._batches.get(batch_id)
        if not batch:
            return None
        managed = batch.item_by_id(item_id)
        if not managed:
            return None
        if managed.state.status in (ItemStatus.DOWNLOADING, ItemStatus.PROCESSING, ItemStatus.QUEUED):
            return self._build_state(batch)

        managed.cancelled = False
        managed.state.status = ItemStatus.QUEUED
        managed.state.progress = 0.0
        managed.state.error = None
        managed.state.error_code = None
        managed.state.download_url = None
        managed.state.thumbnail_download_url = None
        managed.task = asyncio.create_task(self._process_item(batch, managed))
        return self._build_state(batch)

    def cancel_item(self, batch_id: str, item_id: str) -> Optional[BatchJobState]:
        batch = self._batches.get(batch_id)
        if not batch:
            return None
        managed = batch.item_by_id(item_id)
        if not managed:
            return None

        managed.cancelled = True
        if managed.state.status == ItemStatus.QUEUED:
            managed.state.status = ItemStatus.CANCELLED
        if managed.task and not managed.task.done():
            managed.task.cancel()
        return self._build_state(batch)

    def get_item_file(self, batch_id: str, item_id: str) -> Optional[tuple[Path, str]]:
        batch = self._batches.get(batch_id)
        if not batch:
            return None
        managed = batch.item_by_id(item_id)
        if not managed or not managed.file_path or not managed.file_path.exists():
            return None
        return managed.file_path, managed.state.filename or managed.file_path.name

    def get_item_thumbnail(self, batch_id: str, item_id: str) -> Optional[tuple[Path, str]]:
        batch = self._batches.get(batch_id)
        if not batch:
            return None
        managed = batch.item_by_id(item_id)
        if not managed or not managed.thumbnail_path or not managed.thumbnail_path.exists():
            return None
        return managed.thumbnail_path, managed.thumbnail_name or managed.thumbnail_path.name

    async def get_or_build_zip(self, batch_id: str) -> Optional[tuple[Path, str]]:
        batch = self._batches.get(batch_id)
        if not batch:
            return None

        files_to_bundle: list[tuple[Path, str]] = []
        for item in batch.items:
            if (
                item.state.status == ItemStatus.COMPLETED
                and item.file_path is not None
                and item.file_path.exists()
            ):
                files_to_bundle.append(
                    (item.file_path, item.state.filename or item.file_path.name)
                )
                if (
                    batch.include_thumbnails
                    and item.thumbnail_path is not None
                    and item.thumbnail_path.exists()
                ):
                    files_to_bundle.append(
                        (
                            item.thumbnail_path,
                            item.thumbnail_name or item.thumbnail_path.name,
                        )
                    )

        if not files_to_bundle:
            return None

        zip_path = batch.work_dir / f"batch_{batch.batch_id}.zip"
        if batch.zip_dirty or not zip_path.exists():
            await asyncio.to_thread(create_batch_zip, files_to_bundle, zip_path)
            batch.zip_path = zip_path
            batch.zip_dirty = False

        return zip_path, f"chinese-videos-{batch.batch_id}.zip"

    def cleanup_expired(self) -> int:
        """Delete expired batch directories and remove their metadata from memory."""
        now = datetime.now(timezone.utc)
        expired_ids = [
            bid for bid, batch in self._batches.items() if batch.expires_at <= now
        ]
        for bid in expired_ids:
            batch = self._batches.pop(bid, None)
            if batch:
                for item in batch.items:
                    if item.task and not item.task.done():
                        item.cancelled = True
                        item.task.cancel()
                shutil.rmtree(batch.work_dir, ignore_errors=True)
        return len(expired_ids)

    def _build_state(self, batch: _ManagedBatch) -> BatchJobState:
        total = len(batch.items)
        completed = sum(1 for i in batch.items if i.state.status == ItemStatus.COMPLETED)
        failed = sum(1 for i in batch.items if i.state.status == ItemStatus.FAILED)
        cancelled = sum(1 for i in batch.items if i.state.status == ItemStatus.CANCELLED)
        active = sum(
            1
            for i in batch.items
            if i.state.status in (ItemStatus.QUEUED, ItemStatus.DOWNLOADING, ItemStatus.PROCESSING)
        )

        if active > 0:
            any_started = any(i.state.status != ItemStatus.QUEUED for i in batch.items)
            batch_status = BatchStatus.RUNNING if any_started else BatchStatus.QUEUED
        elif completed == total and total > 0:
            batch_status = BatchStatus.COMPLETED
        elif completed > 0:
            batch_status = BatchStatus.PARTIAL
        elif cancelled == total and total > 0:
            batch_status = BatchStatus.CANCELLED
        else:
            batch_status = BatchStatus.FAILED

        overall_progress = (
            round(sum(i.state.progress for i in batch.items) / total, 1) if total > 0 else 0.0
        )
        zip_ready = completed > 0

        first_thumb = batch.batch_thumbnail or next(
            (i.state.thumbnail for i in batch.items if i.state.thumbnail), None
        )
        return BatchJobState(
            batch_id=batch.batch_id,
            status=batch_status,
            created_at=batch.created_at,
            expires_at=batch.expires_at,
            total_items=total,
            completed_items=completed,
            failed_items=failed,
            overall_progress=overall_progress,
            include_thumbnails=batch.include_thumbnails,
            batch_title=batch.batch_title,
            batch_thumbnail=first_thumb,
            quality_label=batch.quality_label,
            zip_ready=zip_ready,
            zip_url=f"/api/downloads/{batch.batch_id}/zip" if zip_ready else None,
            items=[i.state for i in batch.items],
        )


batch_manager = BatchManager()
