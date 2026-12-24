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
  uploader?: string | null;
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
