import { AlertCircle, ExternalLink, Film, Loader2, Star } from 'lucide-react';
import type { Translations } from '../i18n';
import { buildThumbnailProxyUrl } from '../services/api';
import type { SearchResponse, SearchResultItem } from '../types/video';

export interface GenreFilterOption {
  id: string;
  keyword: string;
  labelKey:
    | 'genreAll'
    | 'genreDrama'
    | 'genreUrban'
    | 'genreAncient'
    | 'genreAi'
    | 'genreComedy'
    | 'genreDoc';
}

export const GENRE_FILTERS: GenreFilterOption[] = [
  { id: 'all', keyword: '短剧 合集 分集', labelKey: 'genreAll' },
  { id: 'drama', keyword: '短剧 全集 分集', labelKey: 'genreDrama' },
  { id: 'urban', keyword: '都市 短剧 合集', labelKey: 'genreUrban' },
  { id: 'ancient', keyword: '古风 短剧 合集', labelKey: 'genreAncient' },
  { id: 'ai', keyword: 'AI短剧 合集 分集', labelKey: 'genreAi' },
  { id: 'comedy', keyword: '搞笑 短剧 合集', labelKey: 'genreComedy' },
  { id: 'doc', keyword: '纪录片 全集 合集', labelKey: 'genreDoc' },
];

interface SearchPanelProps {
  t: Translations;
  pageTitle: string;
  activeGenre: string;
  durationFilter: number;
  searching: boolean;
  loadingDetailId: string | null;
  searchResult: SearchResponse | null;
  errorMessage: string | null;
  onSelectGenre: (genre: GenreFilterOption) => void;
  onChangeDuration: (duration: number) => void;
  onSelectCard: (item: SearchResultItem) => void;
}

function formatViews(count?: number | null): string {
  if (!count || count <= 0) return 'Public';
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return String(count);
}

export function SearchPanel({
  t,
  pageTitle,
  activeGenre,
  durationFilter,
  searching,
  loadingDetailId,
  searchResult,
  errorMessage,
  onSelectGenre,
  onChangeDuration,
  onSelectCard,
}: SearchPanelProps) {
  const results = searchResult?.results ?? [];
  const busy = searching || loadingDetailId !== null;

  const durationOptions: Array<{ value: number; label: string }> = [
    { value: 0, label: t.filterDurAll },
    { value: 1, label: t.filterDurShort },
    { value: 2, label: t.filterDurMid },
    { value: 3, label: t.filterDurLong },
    { value: 4, label: t.filterDurExtra },
  ];

  return (
    <section aria-label={pageTitle} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="stage-header">
        <h1 className="stage-title">{pageTitle}</h1>
      </div>

      {/* Genre & Duration Filter Pill Rows (photo-1) */}
      <div className="filter-pills-row" aria-label="Genre filters">
        {GENRE_FILTERS.map((genre) => (
          <button
            key={genre.id}
            type="button"
            className={`filter-pill ${activeGenre === genre.id ? 'active' : ''}`}
            onClick={() => onSelectGenre(genre)}
            disabled={busy}
          >
            {t[genre.labelKey]}
          </button>
        ))}
      </div>

      <div className="filter-pills-row" aria-label="Duration filters">
        {durationOptions.map((opt) => (
          <button
            key={opt.value}
            type="button"
            className={`filter-pill ${durationFilter === opt.value ? 'active' : ''}`}
            onClick={() => onChangeDuration(opt.value)}
            disabled={busy}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {errorMessage && (
        <div className="alert-box error" role="alert" style={{ marginTop: 0 }}>
          <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{errorMessage}</span>
        </div>
      )}

      {loadingDetailId && (
        <div className="alert-box info" role="status" style={{ marginTop: 0 }}>
          <Loader2 size={16} className="spin" style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{t.loadingDetail}</span>
        </div>
      )}

      {/* Loading skeleton grid */}
      {searching && results.length === 0 && (
        <div className="poster-grid" aria-busy="true">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="poster-skeleton" />
          ))}
        </div>
      )}

      {/* Photo-1 style Poster Grid (image + badge + title & views/tag cleanly below) */}
      {results.length > 0 && (
        <div className="poster-grid">
          {results.map((item) => {
            const thumbSrc = buildThumbnailProxyUrl(item.thumbnail);
            const isLoadingThis = loadingDetailId === item.id;
            const primaryTag = item.tags?.[0] || item.uploader || 'Bilibili';

            return (
              <button
                key={item.id}
                type="button"
                className="media-poster-card"
                onClick={() => onSelectCard(item)}
                disabled={busy}
                aria-label={item.title}
              >
                <div className="media-poster-thumb-box">
                  {thumbSrc ? (
                    <img
                      src={thumbSrc}
                      alt={item.title}
                      className="media-poster-img"
                      loading="lazy"
                    />
                  ) : (
                    <div className="media-poster-placeholder">
                      <Film size={28} />
                    </div>
                  )}
                  <span className="media-poster-badge">
                    {isLoadingThis ? (
                      <Loader2 size={11} className="spin" />
                    ) : (
                      `${item.episode_count || 1} ${item.episode_count === 1 ? 'ep' : 'eps'}`
                    )}
                  </span>
                </div>

                <h3 className="media-poster-title">{item.title}</h3>
                <div className="media-poster-meta">
                  <Star size={12} className="media-star" fill="currentColor" />
                  <span>{formatViews(item.play_count)}</span>
                  <span>·</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {primaryTag}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {!searching && searchResult && results.length === 0 && (
        <div className="alert-box info">
          <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{searchResult.note || t.searchNoResults}</span>
        </div>
      )}

      {searchResult && searchResult.shortcuts.length > 0 && (
        <div className="shortcut-box">
          <p className="shortcut-title">{t.searchShortcutsTitle}</p>
          <p className="shortcut-hint">{t.searchShortcutsHint}</p>
          <div className="shortcut-row">
            {searchResult.shortcuts.map((sc) => (
              <a
                key={sc.platform}
                href={sc.search_url}
                target="_blank"
                rel="noopener noreferrer"
                className="shortcut-link"
              >
                <span>{sc.label}</span>
                <ExternalLink size={13} />
              </a>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
