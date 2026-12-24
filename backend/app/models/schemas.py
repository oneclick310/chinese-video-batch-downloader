"""Pydantic schemas for URL analysis, public search, series detail, batch jobs, and download responses."""

from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Optional

from pydantic import BaseModel, Field


class PlatformType(str, Enum):
    BILIBILI = "bilibili"
    DOUYIN = "douyin"
    XIAOHONGSHU = "xiaohongshu"
    KUAISHOU = "kuaishou"
    DIRECT = "direct"
    UNKNOWN = "unknown"


class ItemStatus(str, Enum):
    QUEUED = "queued"
    DOWNLOADING = "downloading"
    PROCESSING = "processing"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


class BatchStatus(str, Enum):
    QUEUED = "queued"
    RUNNING = "running"
    COMPLETED = "completed"
    PARTIAL = "partial"
    FAILED = "failed"
    CANCELLED = "cancelled"


class QualityOption(BaseModel):
    format_id: str
    label: str
    height: Optional[int] = None
    ext: str = "mp4"
    filesize_approx: Optional[int] = None
    is_audio_only: bool = False


class AnalyzedVideo(BaseModel):
    url: str
    platform: PlatformType
    title: str
    thumbnail: Optional[str] = None
    duration: Optional[float] = None
    uploader: Optional[str] = None
    formats: list[QualityOption] = Field(default_factory=list)
    supported: bool = True
    error: Optional[str] = None
    error_code: Optional[str] = None


class AnalyzeRequest(BaseModel):
    raw_text: str = Field(..., min_length=1, max_length=20000)


class AnalyzeResponse(BaseModel):
    items: list[AnalyzedVideo]
    extracted_count: int
    truncated: bool = False
    max_batch_size: int


class SearchResultItem(BaseModel):
    id: str
    url: str
    platform: PlatformType
    title: str
    thumbnail: Optional[str] = None
    duration: Optional[float] = None
    duration_text: Optional[str] = None
    uploader: Optional[str] = None
    description: Optional[str] = None
    tags: list[str] = Field(default_factory=list)
    play_count: Optional[int] = None
    episode_count: int = 1
    season_count: int = 1


class ExternalSearchShortcut(BaseModel):
    platform: PlatformType
    label: str
    search_url: str


class SearchResponse(BaseModel):
    query: str
    results: list[SearchResultItem]
    shortcuts: list[ExternalSearchShortcut]
    note: Optional[str] = None


class EpisodeItem(BaseModel):
    number: int
    season_index: int = 0
    title: str
    url: str
    duration: Optional[float] = None
    thumbnail: Optional[str] = None


class SeasonInfo(BaseModel):
    index: int
    label: str
    title: str
    episode_count: int


class SeriesDetailResponse(BaseModel):
    id: str
    url: str
    platform: PlatformType
    title: str
    thumbnail: Optional[str] = None
    description: Optional[str] = None
    uploader: Optional[str] = None
    tags: list[str] = Field(default_factory=list)
    total_duration: Optional[float] = None
    episode_count: int
    seasons: list[SeasonInfo] = Field(default_factory=list)
    episodes: list[EpisodeItem] = Field(default_factory=list)
    formats: list[QualityOption] = Field(default_factory=list)


class BatchItemInput(BaseModel):
    url: str = Field(..., min_length=5, max_length=2048)
    format_id: str = Field(default="best", max_length=128)
    title: Optional[str] = Field(default=None, max_length=300)
    thumbnail: Optional[str] = Field(default=None, max_length=2048)
    platform: Optional[PlatformType] = None


class CreateBatchRequest(BaseModel):
    items: list[BatchItemInput] = Field(..., min_length=1)
    authorized_confirmed: bool = True
    include_thumbnails: bool = True
    batch_title: Optional[str] = Field(default=None, max_length=200)
    batch_thumbnail: Optional[str] = Field(default=None, max_length=2048)
    quality_label: Optional[str] = Field(default=None, max_length=40)


class BatchItemState(BaseModel):
    id: str
    url: str
    platform: PlatformType
    title: str
    thumbnail: Optional[str] = None
    format_id: str = "best"
    status: ItemStatus = ItemStatus.QUEUED
    progress: float = 0.0
    filename: Optional[str] = None
    filesize: Optional[int] = None
    error: Optional[str] = None
    error_code: Optional[str] = None
    download_url: Optional[str] = None
    thumbnail_filename: Optional[str] = None
    thumbnail_download_url: Optional[str] = None


class BatchJobState(BaseModel):
    batch_id: str
    status: BatchStatus
    created_at: datetime
    expires_at: datetime
    total_items: int
    completed_items: int
    failed_items: int
    overall_progress: float
    include_thumbnails: bool = True
    batch_title: Optional[str] = None
    batch_thumbnail: Optional[str] = None
    quality_label: Optional[str] = None
    zip_ready: bool = False
    zip_url: Optional[str] = None
    items: list[BatchItemState]


class HealthResponse(BaseModel):
    status: str
    app_name: str
    version: str
    ffmpeg_available: bool
    max_batch_size: int
    max_file_size_mb: int
    file_ttl_minutes: int
