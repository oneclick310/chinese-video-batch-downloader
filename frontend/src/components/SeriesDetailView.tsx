import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Loader2,
  Play,
  X,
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
  onClose: () => void;
  onStartDownload: (params: {
    episodes: EpisodeItem[];
    formatId: string;
    qualityLabel: string;
  }) => void;
}

function buildBilibiliPlayerUrl(ep: EpisodeItem, fallbackBvid: string): string {
  const bvidMatch = ep.url.match(/(BV[0-9A-Za-z]{10})/);
  const bvid = bvidMatch ? bvidMatch[1] : fallbackBvid;
  const pMatch = ep.url.match(/[?&]p=(\d+)/);
  const page = pMatch ? pMatch[1] : '1';
  return `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(bvid)}&p=${encodeURIComponent(page)}&high_quality=1&autoplay=0`;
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
  onClose,
  onStartDownload,
}: SeriesDetailViewProps) {
  const [activeSeason, setActiveSeason] = useState<number>(detail.seasons[0]?.index ?? 0);
  const [selectedFormatId, setSelectedFormatId] = useState<string>(
    detail.formats[0]?.format_id || 'max_1080',
  );
  const [showPlayer, setShowPlayer] = useState<boolean>(false);
  const [previewEpisode, setPreviewEpisode] = useState<EpisodeItem | null>(
    detail.episodes[0] ?? null,
  );
  const [copied, setCopied] = useState<boolean>(false);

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
    if (eps[0]) setPreviewEpisode(eps[0]);
  };

  const selectedEpisodes = useMemo(
    () => seasonEpisodes.filter((ep) => selectedKeys[`${ep.season_index}-${ep.number}`]),
    [seasonEpisodes, selectedKeys],
  );

  const handleToggleEpisode = (ep: EpisodeItem) => {
    setPreviewEpisode(ep);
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

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(detail.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked on some iOS contexts
    }
  };

  const activeFormat =
    detail.formats.find((f) => f.format_id === selectedFormatId) || detail.formats[0];

  const triggerDownload = (episodesToRun: EpisodeItem[]) => {
    if (episodesToRun.length === 0) return;
    onStartDownload({
      episodes: episodesToRun,
      formatId: selectedFormatId,
      qualityLabel: activeFormat?.label || '1080p',
    });
  };

  const thumbSrc = buildThumbnailProxyUrl(detail.thumbnail);
  const totalDurLabel = formatDuration(detail.total_duration);
  const activePreview = previewEpisode || seasonEpisodes[0] || detail.episodes[0];

  const rangeChunks: Array<{ start: number; label: string }> = [];
  if (seasonEpisodes.length > maxBatchSize) {
    for (let start = 0; start < seasonEpisodes.length; start += maxBatchSize) {
      const end = Math.min(seasonEpisodes.length, start + maxBatchSize);
      rangeChunks.push({ start, label: `${start + 1}–${end}` });
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={detail.title}
      onClick={(e) => {
        if (e.target === e.currentTarget && !startingBatch) onClose();
      }}
    >
      <div className="modal-sheet">
        <div className="modal-body-scroll">
          {/* Top-right Copy Link & Close controls matching photo-2 */}
          <div className="modal-top-actions">
            <button
              id="btn-modal-copy-link"
              type="button"
              className="icon-pill-btn"
              onClick={() => void handleCopyUrl()}
              title={t.copyLinkBtn}
            >
              {copied ? <Check size={15} /> : <Copy size={15} />}
              {copied && <span>{t.copiedLabel}</span>}
            </button>

            <button
              id="btn-modal-close"
              type="button"
              className="icon-pill-btn"
              onClick={onClose}
              disabled={startingBatch}
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>

          {/* Poster + Title + Episodes + Tags + Synopsis + Seasons + Play & Download (photo-2) */}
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
                <strong>
                  {interpolate(t.episodesCountLabel, { count: detail.episode_count })}
                </strong>
                {totalDurLabel && <span>{totalDurLabel}</span>}
                {detail.uploader && <span>{detail.uploader}</span>}
              </div>

              {detail.tags.length > 0 && (
                <div className="detail-tags">
                  {detail.tags.slice(0, 7).map((tag) => (
                    <span key={tag} className="detail-tag">
                      {tag}
                    </span>
                  ))}
                </div>
              )}

              {detail.description && <p className="detail-desc">{detail.description}</p>}

              {/* Play video + Download episodes side-by-side right next to video info */}
              <div className="detail-cta-row">
                <button
                  id="btn-toggle-inline-play"
                  type="button"
                  className={`play-outline-btn ${showPlayer ? 'active' : ''}`}
                  onClick={() => setShowPlayer((prev) => !prev)}
                >
                  <Play size={14} />
                  <span>{showPlayer ? t.hidePlayerBtn : t.playOriginalBtn}</span>
                </button>

                <button
                  id="btn-hero-download-episodes"
                  type="button"
                  className="btn-primary"
                  style={{ minHeight: 38, padding: '0 15px', fontSize: '0.83rem' }}
                  disabled={startingBatch || selectedEpisodes.length === 0}
                  onClick={() => triggerDownload(selectedEpisodes)}
                >
                  {startingBatch ? (
                    <Loader2 size={15} className="spin" />
                  ) : (
                    <Download size={15} />
                  )}
                  <span>
                    {interpolate(t.downloadEpisodesCta, { count: selectedEpisodes.length })}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* Inline Bilibili Video Player when Play is tapped */}
          {showPlayer && activePreview && (
            <div className="inline-player-wrap">
              <iframe
                src={buildBilibiliPlayerUrl(activePreview, detail.id)}
                title={activePreview.title}
                className="inline-player-iframe"
                allowFullScreen
                sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
              />
              <div className="inline-player-bar">
                <span>
                  {interpolate(t.playingEpLabel, { num: activePreview.number })}
                </span>
                <a
                  href={activePreview.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-action-btn"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none' }}
                >
                  <span>{t.openSourceBtn}</span>
                  <ExternalLink size={12} />
                </a>
              </div>
            </div>
          )}

          {/* Seasons Selector Block (photo-2) */}
          <div className="detail-block">
            <div className="detail-block-header">
              <div className="detail-block-title">
                <span>{t.seasonsTitle}</span>
                <span className="detail-block-sub">
                  {interpolate(t.seasonsCount, { count: Math.max(1, detail.seasons.length) })}
                </span>
              </div>

              {detail.seasons.length > 1 && (
                <button
                  type="button"
                  className="text-action-btn"
                  onClick={() => triggerDownload(detail.episodes.slice(0, maxBatchSize))}
                  disabled={startingBatch}
                >
                  {interpolate(t.downloadAllSeasons, { count: detail.seasons.length })}
                </button>
              )}
            </div>

            <div className="seasons-row">
              {detail.seasons.map((season) => (
                <button
                  key={season.index}
                  type="button"
                  className={`season-pill ${activeSeason === season.index ? 'active' : ''}`}
                  onClick={() => handleSelectSeason(season.index)}
                  disabled={startingBatch}
                  title={season.title}
                >
                  {season.label}
                </button>
              ))}
            </div>
          </div>

          {/* Segmented Quality Pill Bar (photo-2) */}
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

          {/* Episodes Number Pill Grid (photo-2) */}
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
                <div className="filter-pills-row" style={{ marginBottom: 8 }}>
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
                <p style={{ margin: '0 0 8px', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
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

          <label className="auth-check-row" htmlFor="chk-modal-authorized">
            <input
              id="chk-modal-authorized"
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
        </div>

        {/* Sticky Modal Footer Bar matching photo-2 (Thumbnail toggle + Cancel + Download X episodes) */}
        <div className="modal-sticky-footer">
          <label
            htmlFor="chk-modal-thumbnails"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 7,
              fontSize: '0.8rem',
              color: 'var(--text-secondary)',
              cursor: 'pointer',
            }}
          >
            <input
              id="chk-modal-thumbnails"
              type="checkbox"
              checked={includeThumbnails}
              onChange={(e) => onToggleIncludeThumbnails(e.target.checked)}
              disabled={startingBatch}
              style={{ width: 17, height: 17, accentColor: 'var(--accent)' }}
            />
            <ImageIcon size={14} />
            <span>{t.thumbShortLabel}</span>
          </label>

          <div className="modal-footer-btns">
            <button
              id="btn-modal-cancel"
              type="button"
              className="btn-secondary"
              style={{ minHeight: 42, padding: '0 16px' }}
              onClick={onClose}
              disabled={startingBatch}
            >
              {t.cancelBtn}
            </button>

            <button
              id="btn-download-selected-episodes"
              type="button"
              className="btn-primary"
              style={{ minHeight: 42, padding: '0 18px' }}
              disabled={startingBatch || selectedEpisodes.length === 0}
              onClick={() => triggerDownload(selectedEpisodes)}
            >
              {startingBatch ? <Loader2 size={17} className="spin" /> : <Download size={17} />}
              <span>
                {startingBatch
                  ? t.startingBatchBtn
                  : interpolate(t.downloadEpisodesCta, { count: selectedEpisodes.length })}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
