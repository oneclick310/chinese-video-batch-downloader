export type PlatformType =
  | 'bilibili'
  | 'douyin'
  | 'xiaohongshu'
  | 'kuaishou'
  | 'direct'
  | 'unknown';

export type ItemStatus =
  | 'queued'
  | 'downloading'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type BatchStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'partial'
  | 'failed'
  | 'cancelled';

export interface QualityOption {
  format_id: string;
  label: string;
  height?: number | null;
  ext: string;
  filesize_approx?: number | null;
  is_audio_only: boolean;
}

export interface AnalyzedVideo {
  url: string;
  platform: PlatformType;
  title: string;
  thumbnail?: string | null;
  duration?: number | null;
  uploader?: string | null;
  formats: QualityOption[];
  supported: boolean;
  error?: string | null;
  error_code?: string | null;
}

export interface AnalyzeResponse {
  items: AnalyzedVideo[];
  extracted_count: number;
  truncated: boolean;
  max_batch_size: number;
}

export interface SearchResultItem {
  id: string;
  url: string;
  platform: PlatformType;
  title: string;
  thumbnail?: string | null;
  duration?: number | null;
  duration_text?: string | null;
  uploader?: string | null;
  description?: string | null;
  tags: string[];
  play_count?: number | null;
  episode_count: number;
  season_count: number;
}

export interface ExternalSearchShortcut {
  platform: PlatformType;
  label: string;
  search_url: string;
}

export interface SearchResponse {
  query: string;
  results: SearchResultItem[];
  shortcuts: ExternalSearchShortcut[];
  note?: string | null;
}

export interface EpisodeItem {
  number: number;
  season_index: number;
  title: string;
  url: string;
  duration?: number | null;
  thumbnail?: string | null;
}

export interface SeasonInfo {
  index: number;
  label: string;
  title: string;
  episode_count: number;
}

export interface SeriesDetailResponse {
  id: string;
  url: string;
  platform: PlatformType;
  title: string;
  thumbnail?: string | null;
  description?: string | null;
  uploader?: string | null;
  tags: string[];
  total_duration?: number | null;
  episode_count: number;
  seasons: SeasonInfo[];
  episodes: EpisodeItem[];
  formats: QualityOption[];
}

export interface BatchItemInput {
  url: string;
  format_id: string;
  title?: string;
  thumbnail?: string | null;
  platform?: PlatformType;
}

export interface BatchItemState {
  id: string;
  url: string;
  platform: PlatformType;
  title: string;
  thumbnail?: string | null;
  format_id: string;
  status: ItemStatus;
  progress: number;
  filename?: string | null;
  filesize?: number | null;
  error?: string | null;
  error_code?: string | null;
  download_url?: string | null;
  thumbnail_filename?: string | null;
  thumbnail_download_url?: string | null;
}

export interface BatchJobState {
  batch_id: string;
  status: BatchStatus;
  created_at: string;
  expires_at: string;
  total_items: number;
  completed_items: number;
  failed_items: number;
  overall_progress: number;
  include_thumbnails: boolean;
  batch_title?: string | null;
  batch_thumbnail?: string | null;
  quality_label?: string | null;
  zip_ready: boolean;
  zip_url?: string | null;
  items: BatchItemState[];
}

export interface HealthInfo {
  status: string;
  app_name: string;
  version: string;
  ffmpeg_available: boolean;
  max_batch_size: number;
  max_file_size_mb: number;
  file_ttl_minutes: number;
}

export interface ExtractedLinkPreview {
  url: string;
  platform: PlatformType;
}

export type Language = 'km' | 'en';
export type SearchOrder = 'totalrank' | 'click' | 'pubdate';
