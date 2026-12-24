import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Download,
  Film,
  Image as ImageIcon,
  Loader2,
  Play,
} from 'lucide-react';
import { interpolate, type Translations } from '../i18n';
import { buildThumbnailProxyUrl } from '../services/api';
import type { EpisodeItem, SeriesDetailResponse } from '../types/video';
import { formatBytes, formatDuration } from '../utils/urlExtractor';

interface SeriesDetailViewProps {
  t: Translations;
  detail: SeriesDetailResponse;
  maxBatchSize: number;
  includeThumbnails: boolean;
  authorizedConfirmed: boolean;
  startingBatch: boolean;
  errorMessage: string | null;
  onToggleIncludeThumbnails: (checked: boolean) => void;
  onToggleAuthorized: (checked: boolean) => void;
  onBack: () => void;
  onStartDownload: (params: {
    episodes: EpisodeItem[];
    formatId: string;
    qualityLabel: string;
  }) => void;
}

export function SeriesDetailView({
  t,
  detail,
  maxBatchSize,
  includeThumbnails,
  authorizedConfirmed,
  startingBatch,
  errorMessage,
  onToggleIncludeThumbnails,
  onToggleAuthorized,
  onBack,
  onStartDownload,
}: SeriesDetailViewProps) {
  const [activeSeason, setActiveSeason] = useState<number>(detail.seasons[0]?.index ?? 0);
  const [selectedFormatId, setSelectedFormatId] = useState<string>(
    detail.formats[0]?.format_id || 'max_1080',
  );

  const seasonEpisodes = useMemo(
    () => detail.episodes.filter((ep) => ep.season_index === activeSeason),
    [detail.episodes, activeSeason],
  );

  const [selectedKeys, setSelectedKeys] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    const firstSeasonEps = detail.episodes.filter(
      (ep) => ep.season_index === (detail.seasons[0]?.index ?? 0),
    );
    for (const ep of firstSeasonEps.slice(0, maxBatchSize)) {
      initial[`${ep.season_index}-${ep.number}`] = true;
    }
    return initial;
  });

  const handleSelectSeason = (seasonIndex: number) => {
    setActiveSeason(seasonIndex);
    const eps = detail.episodes.filter((ep) => ep.season_index === seasonIndex);
    const next: Record<string, boolean> = {};
    for (const ep of eps.slice(0, maxBatchSize)) {
      next[`${ep.season_index}-${ep.number}`] = true;
    }
    setSelectedKeys(next);
  };

  const selectedEpisodes = useMemo(
    () => seasonEpisodes.filter((ep) => selectedKeys[`${ep.season_index}-${ep.number}`]),
    [seasonEpisodes, selectedKeys],
  );

  const handleToggleEpisode = (ep: EpisodeItem) => {
    const key = `${ep.season_index}-${ep.number}`;
    setSelectedKeys((prev) => {
      if (prev[key]) {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      }
      const currentCount = seasonEpisodes.filter(
        (item) => prev[`${item.season_index}-${item.number}`],
      ).length;
      if (currentCount >= maxBatchSize) {
        return prev;
      }
      return { ...prev, [key]: true };
    });
  };

  const handleSelectAllInLimit = () => {
    const next: Record<string, boolean> = {};
    for (const ep of seasonEpisodes.slice(0, maxBatchSize)) {
      next[`${ep.season_index}-${ep.number}`] = true;
    }
    setSelectedKeys(next);
  };

  const handleSelectRange = (startIdx: number) => {
    const next: Record<string, boolean> = {};
    for (const ep of seasonEpisodes.slice(startIdx, startIdx + maxBatchSize)) {
      next[`${ep.season_index}-${ep.number}`] = true;
    }
    setSelectedKeys(next);
  };

  const handleClearSelection = () => {
    setSelectedKeys({});
  };

  const thumbSrc = buildThumbnailProxyUrl(detail.thumbnail);
  const totalDurLabel = formatDuration(detail.total_duration);
  const activeFormat =
    detail.formats.find((f) => f.format_id === selectedFormatId) || detail.formats[0];

  // Calculate batch ranges (1-10, 11-20, ...) if a season has more episodes than free-tier maxBatchSize
  const rangeChunks: Array<{ start: number; label: string }> = [];
  if (seasonEpisodes.length > maxBatchSize) {
    for (let start = 0; start < seasonEpisodes.length; start += maxBatchSize) {
      const end = Math.min(seasonEpisodes.length, start + maxBatchSize);
      rangeChunks.push({ start, label: `${start + 1}–${end}` });
    }
  }

  return (
    <section className="surface-card" aria-label={detail.title}>
      <div style={{ marginBottom: 14 }}>
        <button
          id="btn-back-to-browse"
          type="button"
          className="subtle-btn"
          onClick={onBack}
          disabled={startingBatch}
        >
          <ArrowLeft size={15} />
          <span>{t.backToBrowse}</span>
        </button>
      </div>

      {/* Hero Poster + Title + Tags + Synopsis + Play (inspired by photo-2) */}
      <div className="detail-hero">
        <div className="detail-poster-wrap">
          {thumbSrc ? (
            <img src={thumbSrc} alt={detail.title} className="detail-poster-img" />
          ) : (
            <Film size={28} />
          )}
        </div>

        <div className="detail-info">
          <h2 className="detail-title">{detail.title}</h2>
          <div className="detail-stats">
            <strong>{interpolate(t.episodesCountLabel, { count: detail.episode_count })}</strong>
            {totalDurLabel && <span>{totalDurLabel}</span>}
            {detail.uploader && <span>{detail.uploader}</span>}
          </div>

          {detail.tags.length > 0 && (
            <div className="detail-tags">
              {detail.tags.slice(0, 6).map((tag) => (
                <span key={tag} className="detail-tag">
                  {tag}
                </span>
              ))}
            </div>
          )}

          {detail.description && <p className="detail-desc">{detail.description}</p>}

          <a
            href={detail.url}
            target="_blank"
            rel="noopener noreferrer"
            className="play-outline-btn"
          >
            <Play size={14} />
            <span>{t.playOriginalBtn}</span>
          </a>
        </div>
      </div>

      {/* Seasons Pills (photo-2 & photo-5) */}
      {detail.seasons.length > 0 && (
        <div className="detail-block">
          <div className="detail-block-header">
            <div className="detail-block-title">
              <span>{t.seasonsTitle}</span>
              <span className="detail-block-sub">
                {interpolate(t.seasonsCount, { count: detail.seasons.length })}
              </span>
            </div>
          </div>

          <div className="seasons-row">
            {detail.seasons.map((season) => (
              <button
                key={season.index}
                type="button"
                className={`season-pill ${activeSeason === season.index ? 'active' : ''}`}
                onClick={() => handleSelectSeason(season.index)}
                disabled={startingBatch}
              >
                {season.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Segmented Quality Pill Bar (photo-5) */}
      {detail.formats.length > 0 && (
        <div className="detail-block">
          <div className="quality-pill-bar" role="radiogroup" aria-label={t.qualityLabel}>
            {detail.formats.map((fmt) => {
              const sizeStr = formatBytes(fmt.filesize_approx);
              const isSelected = fmt.format_id === selectedFormatId;
              return (
                <button
                  key={fmt.format_id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  className={`quality-pill-btn ${isSelected ? 'active' : ''}`}
                  onClick={() => setSelectedFormatId(fmt.format_id)}
                  disabled={startingBatch}
                >
                  <span>{fmt.label}</span>
                  {sizeStr && <span className="quality-pill-size">{sizeStr}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Numbered Episode Pill Grid (photo-4) */}
      <div className="detail-block">
        <div className="detail-block-header">
          <div className="detail-block-title">
            <span>{t.episodesTitle}</span>
            <span className="detail-block-sub">
              {interpolate(t.episodesSelected, {
                selected: selectedEpisodes.length,
                total: seasonEpisodes.length,
              })}
            </span>
          </div>

          <div className="text-actions-group">
            <button
              id="btn-ep-select-all"
              type="button"
              className="text-action-btn"
              onClick={handleSelectAllInLimit}
              disabled={startingBatch}
            >
              {t.selectAllText}
            </button>
            <button
              id="btn-ep-clear"
              type="button"
              className="text-action-btn"
              onClick={handleClearSelection}
              disabled={startingBatch}
            >
              {t.clearText}
            </button>
          </div>
        </div>

        {rangeChunks.length > 0 && (
          <>
            <div className="filter-pills-row" style={{ marginTop: 0, marginBottom: 10 }}>
              {rangeChunks.map((chunk) => (
                <button
                  key={chunk.start}
                  type="button"
                  className="filter-pill"
                  onClick={() => handleSelectRange(chunk.start)}
                  disabled={startingBatch}
                >
                  {chunk.label}
                </button>
              ))}
            </div>
            <p style={{ margin: '0 0 10px', fontSize: '0.76rem', color: 'var(--text-muted)' }}>
              {interpolate(t.maxBatchNotice, { max: maxBatchSize })}
            </p>
          </>
        )}

        <div className="episode-grid">
          {seasonEpisodes.map((ep) => {
            const key = `${ep.season_index}-${ep.number}`;
            const selected = Boolean(selectedKeys[key]);
            return (
              <button
                key={key}
                type="button"
                className={`episode-pill ${selected ? 'selected' : ''}`}
                onClick={() => handleToggleEpisode(ep)}
                disabled={startingBatch}
                title={ep.title}
              >
                {ep.number}
              </button>
            );
          })}
        </div>
      </div>

      {/* Include thumbnail + Authorized confirm + Vermilion Download CTA (photo-4) */}
      <label className="auth-check-row" htmlFor="chk-detail-thumbnails">
        <input
          id="chk-detail-thumbnails"
          type="checkbox"
          checked={includeThumbnails}
          onChange={(e) => onToggleIncludeThumbnails(e.target.checked)}
          disabled={startingBatch}
        />
        <span className="auth-check-text" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <ImageIcon size={15} style={{ flexShrink: 0 }} />
          <span>{t.includeThumbnailsLabel}</span>
        </span>
      </label>

      <label className="auth-check-row" htmlFor="chk-detail-authorized" style={{ marginTop: 8 }}>
        <input
          id="chk-detail-authorized"
          type="checkbox"
          checked={authorizedConfirmed}
          onChange={(e) => onToggleAuthorized(e.target.checked)}
          disabled={startingBatch}
        />
        <span className="auth-check-text">{t.authCheckboxLabel}</span>
      </label>

      {errorMessage && (
        <div className="alert-box error" role="alert">
          <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{errorMessage}</span>
        </div>
      )}

      <div style={{ marginTop: 14 }}>
        <button
          id="btn-download-selected-episodes"
          type="button"
          className="btn-primary"
          style={{ width: '100%', borderRadius: '999px' }}
          disabled={startingBatch || selectedEpisodes.length === 0}
          onClick={() =>
            onStartDownload({
              episodes: selectedEpisodes,
              formatId: selectedFormatId,
              qualityLabel: activeFormat?.label || '1080p',
            })
          }
        >
          {startingBatch ? <Loader2 size={18} className="spin" /> : <Download size={18} />}
          <span>
            {startingBatch
              ? t.startingBatchBtn
              : interpolate(t.downloadEpisodesCta, { count: selectedEpisodes.length })}
          </span>
        </button>
      </div>
    </section>
  );
}
