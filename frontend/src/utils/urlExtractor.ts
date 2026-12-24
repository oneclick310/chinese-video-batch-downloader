import type { ExtractedLinkPreview, PlatformType } from '../types/video';

const URL_REGEX = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'*+,;=%]+/gi;
const TRAILING_PUNCTUATION = /[.,;:!?'"\])+]+$/;
const DIRECT_VIDEO_EXTS = ['.mp4', '.mov', '.webm', '.m4v', '.m3u8'];

const PLATFORM_DOMAINS: Record<Exclude<PlatformType, 'direct' | 'unknown'>, string[]> = {
  bilibili: ['bilibili.com', 'b23.tv', 'bili2233.cn'],
  douyin: ['douyin.com', 'iesdouyin.com'],
  xiaohongshu: ['xiaohongshu.com', 'xhslink.com'],
  kuaishou: ['kuaishou.com', 'kuaishouapp.com', 'chenzhongtech.com', 'gifshow.com'],
};

export function detectPlatform(url: string): PlatformType {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();

    for (const [platform, domains] of Object.entries(PLATFORM_DOMAINS) as Array<
      [Exclude<PlatformType, 'direct' | 'unknown'>, string[]]
    >) {
      if (domains.some((d) => host === d || host.endsWith(`.${d}`))) {
        return platform;
      }
    }

    if (DIRECT_VIDEO_EXTS.some((ext) => path.endsWith(ext))) {
      return 'direct';
    }
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

export function extractLinksPreview(
  rawText: string,
  maxCount = 10,
): { links: ExtractedLinkPreview[]; truncated: boolean } {
  const matches = rawText.match(URL_REGEX) ?? [];
  const seen = new Set<string>();
  const links: ExtractedLinkPreview[] = [];

  for (const raw of matches) {
    const cleaned = raw.trim().replace(TRAILING_PUNCTUATION, '');
    if (!cleaned || seen.has(cleaned)) continue;
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      seen.add(cleaned);
      links.push({ url: cleaned, platform: detectPlatform(cleaned) });
    } catch {
      // Ignore malformed URLs
    }
  }

  return {
    links: links.slice(0, maxCount),
    truncated: links.length > maxCount,
  };
}

export function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(value >= 10 || idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatDuration(seconds?: number | null): string {
  if (!seconds || seconds <= 0) return '';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}
