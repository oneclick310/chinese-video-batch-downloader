import type {
  AnalyzeResponse,
  BatchItemInput,
  BatchJobState,
  HealthInfo,
  SearchResponse,
} from '../types/video';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? '';

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const errBody = (await res.json()) as { detail?: string };
      if (errBody.detail) message = errBody.detail;
    } catch {
      // Fallback to HTTP status
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export function getHealth(): Promise<HealthInfo> {
  return requestJson<HealthInfo>('/api/health');
}

export function analyzeLinks(rawText: string): Promise<AnalyzeResponse> {
  return requestJson<AnalyzeResponse>('/api/analyze', {
    method: 'POST',
    body: JSON.stringify({ raw_text: rawText }),
  });
}

export function searchVideos(query: string, limit = 8): Promise<SearchResponse> {
  return requestJson<SearchResponse>(
    `/api/search?q=${encodeURIComponent(query)}&limit=${encodeURIComponent(String(limit))}`,
  );
}

export function createBatch(
  items: BatchItemInput[],
  authorizedConfirmed: boolean,
  includeThumbnails = true,
): Promise<BatchJobState> {
  return requestJson<BatchJobState>('/api/batches', {
    method: 'POST',
    body: JSON.stringify({
      items,
      authorized_confirmed: authorizedConfirmed,
      include_thumbnails: includeThumbnails,
    }),
  });
}

export function getBatchStatus(batchId: string): Promise<BatchJobState> {
  return requestJson<BatchJobState>(`/api/batches/${encodeURIComponent(batchId)}`);
}

export function retryBatchItem(batchId: string, itemId: string): Promise<BatchJobState> {
  return requestJson<BatchJobState>(
    `/api/batches/${encodeURIComponent(batchId)}/items/${encodeURIComponent(itemId)}/retry`,
    { method: 'POST' },
  );
}

export function cancelBatchItem(batchId: string, itemId: string): Promise<BatchJobState> {
  return requestJson<BatchJobState>(
    `/api/batches/${encodeURIComponent(batchId)}/items/${encodeURIComponent(itemId)}/cancel`,
    { method: 'POST' },
  );
}

export function buildMediaUrl(relativePath?: string | null): string {
  if (!relativePath) return '';
  if (relativePath.startsWith('http://') || relativePath.startsWith('https://')) {
    return relativePath;
  }
  return `${API_BASE}${relativePath}`;
}

export function buildThumbnailProxyUrl(thumbnailUrl?: string | null): string | null {
  if (!thumbnailUrl) return null;
  return `${API_BASE}/api/thumbnail?url=${encodeURIComponent(thumbnailUrl)}`;
}
