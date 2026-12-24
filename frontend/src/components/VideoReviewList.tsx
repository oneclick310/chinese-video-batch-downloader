import { AlertCircle, ArrowLeft, Download, Film, Loader2 } from 'lucide-react';
import { interpolate, type Translations } from '../i18n';
import { buildThumbnailProxyUrl } from '../services/api';
import type { AnalyzedVideo } from '../types/video';
import { formatBytes, formatDuration } from '../utils/urlExtractor';

interface VideoReviewListProps {
  t: Translations;
  items: AnalyzedVideo[];
  selectedUrls: Record<string, boolean>;
  selectedFormats: Record<string, string>;
  starting: boolean;
  onToggleSelect: (url: string, checked: boolean) => void;
  onChangeFormat: (url: string, formatId: string) => void;
  onStartBatch: () => void;
  onBack: () => void;
}

export function VideoReviewList({
  t,
  items,
  selectedUrls,
  selectedFormats,
  starting,
  onToggleSelect,
  onChangeFormat,
  onStartBatch,
  onBack,
}: VideoReviewListProps) {
  const selectedCount = items.filter((item) => item.supported && selectedUrls[item.url]).length;

  const translateError = (item: AnalyzedVideo): string => {
    if (item.error_code && item.error_code in t.errors) {
      return t.errors[item.error_code as keyof typeof t.errors];
    }
    return item.error || t.errors.download_failed;
  };

  return (
    <section className="surface-card" aria-label={t.reviewTitle}>
      <div className="section-header">
        <div>
          <h2 className="section-title">{t.reviewTitle}</h2>
          <p className="section-sub">{t.reviewSubtitle}</p>
        </div>
        <button
          id="btn-back-to-input"
          type="button"
          className="subtle-btn"
          onClick={onBack}
          disabled={starting}
        >
          <ArrowLeft size={15} />
          <span>{t.backToInputBtn}</span>
        </button>
      </div>

      <div className="video-list">
        {items.map((item) => {
          const thumbSrc = buildThumbnailProxyUrl(item.thumbnail);
          const durationLabel = formatDuration(item.duration);
          const isChecked = Boolean(selectedUrls[item.url]);
          const currentFormat =
            selectedFormats[item.url] || item.formats[0]?.format_id || 'best';

          return (
            <article key={item.url} className="video-row">
              <div className="video-row-top">
                {item.supported && (
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={(e) => onToggleSelect(item.url, e.target.checked)}
                    disabled={starting}
                    aria-label={item.title}
                    style={{
                      width: 20,
                      height: 20,
                      marginTop: 4,
                      accentColor: 'var(--accent)',
                      flexShrink: 0,
                    }}
                  />
                )}

                <div className="video-thumb-wrap">
                  {thumbSrc ? (
                    <img
                      src={thumbSrc}
                      alt={item.title}
                      className="video-thumb"
                      loading="lazy"
                    />
                  ) : (
                    <Film size={22} aria-hidden="true" />
                  )}
                  {durationLabel && <span className="duration-badge">{durationLabel}</span>}
                </div>

                <div className="video-meta">
                  <h3 className="video-title">{item.title}</h3>
                  <div className="meta-badges">
                    <span className="badge platform">{t.platforms[item.platform]}</span>
                    {item.uploader && (
                      <span className="badge platform">{item.uploader}</span>
                    )}
                  </div>
                </div>
              </div>

              {item.supported ? (
                <div className="video-controls">
                  <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                    {t.qualityLabel}
                  </span>
                  <select
                    className="quality-select"
                    value={currentFormat}
                    onChange={(e) => onChangeFormat(item.url, e.target.value)}
                    disabled={starting || !isChecked}
                    aria-label={t.qualityLabel}
                  >
                    {item.formats.map((fmt) => {
                      const sizeTxt = formatBytes(fmt.filesize_approx);
                      return (
                        <option key={fmt.format_id} value={fmt.format_id}>
                          {fmt.label}
                          {sizeTxt ? ` (~${sizeTxt})` : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>
              ) : (
                <div className="alert-box error" role="alert" style={{ marginTop: 0 }}>
                  <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>{translateError(item)}</span>
                </div>
              )}
            </article>
          );
        })}
      </div>

      <div style={{ marginTop: 16 }}>
        <button
          id="btn-start-batch"
          type="button"
          className="btn-primary"
          style={{ width: '100%' }}
          onClick={onStartBatch}
          disabled={starting || selectedCount === 0}
        >
          {starting ? <Loader2 size={18} className="spin" /> : <Download size={18} />}
          <span>
            {starting
              ? t.startingBatchBtn
              : interpolate(t.startBatchBtn, { count: selectedCount })}
          </span>
        </button>
      </div>
    </section>
  );
}
