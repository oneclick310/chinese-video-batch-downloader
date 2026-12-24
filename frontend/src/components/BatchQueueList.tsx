import { useState } from 'react';
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Download,
  Film,
  Image as ImageIcon,
  Info,
  Loader2,
  Plus,
  RotateCcw,
  Share2,
  XCircle,
} from 'lucide-react';
import { interpolate, type Translations } from '../i18n';
import { buildMediaUrl, buildThumbnailProxyUrl } from '../services/api';
import type { BatchItemState, BatchJobState } from '../types/video';
import { formatBytes } from '../utils/urlExtractor';

interface BatchQueueListProps {
  t: Translations;
  batch: BatchJobState;
  ttlMinutes: number;
  onRetryItem: (itemId: string) => void;
  onCancelItem: (itemId: string) => void;
  onNewBatch: () => void;
}

export function BatchQueueList({
  t,
  batch,
  ttlMinutes,
  onRetryItem,
  onCancelItem,
  onNewBatch,
}: BatchQueueListProps) {
  const [sharingItemId, setSharingItemId] = useState<string | null>(null);
  const [shareNote, setShareNote] = useState<string | null>(null);

  const canUseFileShare =
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function';

  const handleIosShareSave = async (item: BatchItemState) => {
    if (!item.download_url) return;
    setShareNote(null);
    setSharingItemId(item.id);
    try {
      const mediaUrl = buildMediaUrl(item.download_url);
      const res = await fetch(mediaUrl);
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const file = new File([blob], item.filename || `${item.id}.mp4`, {
        type: blob.type || 'video/mp4',
      });

      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: item.title,
        });
      } else {
        window.location.href = mediaUrl;
      }
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setShareNote(t.iosTipBody);
      }
    } finally {
      setSharingItemId(null);
    }
  };

  const translateItemError = (item: BatchItemState): string => {
    if (item.error_code && item.error_code in t.errors) {
      return t.errors[item.error_code as keyof typeof t.errors];
    }
    return item.error || t.errors.download_failed;
  };

  const heroThumbSrc = buildThumbnailProxyUrl(batch.batch_thumbnail);

  return (
    <section className="surface-card" aria-label={t.queueTitle}>
      <div className="section-header">
        <div>
          <h2 className="section-title">{t.queueTitle}</h2>
          <p className="section-sub">
            {interpolate(t.completedSummary, {
              done: batch.completed_items,
              total: batch.total_items,
            })}
          </p>
        </div>
        <button
          id="btn-new-batch"
          type="button"
          className="subtle-btn"
          onClick={onNewBatch}
        >
          <Plus size={15} />
          <span>{t.newBatchBtn}</span>
        </button>
      </div>

      {/* Photo-6 inspired batch summary progress card */}
      <div className="batch-progress-hero">
        <div className="batch-progress-thumb">
          {heroThumbSrc ? (
            <img src={heroThumbSrc} alt={batch.batch_title || t.queueTitle} />
          ) : (
            <Film size={22} />
          )}
        </div>

        <div className="batch-progress-body">
          <div className="batch-progress-top">
            <span className="batch-progress-title">
              {batch.batch_title || t.queueTitle}
            </span>
            {batch.quality_label && (
              <span className="quality-tag-pill">{batch.quality_label}</span>
            )}
          </div>

          <div className="progress-track">
            <div
              className={`progress-fill-warm ${batch.status === 'completed' ? 'completed' : ''}`}
              style={{ width: `${Math.min(100, Math.max(0, batch.overall_progress))}%` }}
            />
          </div>

          <div className="batch-progress-foot">
            <span>
              {interpolate(t.completedSummary, {
                done: batch.completed_items,
                total: batch.total_items,
              })}
            </span>
            <span>{Math.round(batch.overall_progress)}%</span>
          </div>
        </div>
      </div>

      {batch.zip_ready && batch.zip_url && (
        <div style={{ marginBottom: 12 }}>
          <a
            id="btn-download-all-zip"
            href={buildMediaUrl(batch.zip_url)}
            className="zip-cta-btn"
            download
          >
            <Archive size={18} />
            <span>
              {batch.include_thumbnails ? t.downloadAllZipWithThumb : t.downloadAllZip}
            </span>
          </a>
        </div>
      )}

      {batch.completed_items > 0 && (
        <div className="alert-box info" style={{ marginTop: 0, marginBottom: 12 }}>
          <Info size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>{t.iosTipTitle}: </strong>
            <span>{shareNote || t.iosTipBody}</span>
          </div>
        </div>
      )}

      <div className="video-list">
        {batch.items.map((item) => {
          const thumbSrc = buildThumbnailProxyUrl(item.thumbnail);
          const isActive =
            item.status === 'queued' ||
            item.status === 'downloading' ||
            item.status === 'processing';
          const isCompleted = item.status === 'completed' && Boolean(item.download_url);
          const isFailedOrCancelled =
            item.status === 'failed' || item.status === 'cancelled';

          return (
            <article key={item.id} className="video-row">
              <div className="video-row-top">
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
                </div>

                <div className="video-meta">
                  <h3 className="video-title">{item.title}</h3>
                  <div className="meta-badges">
                    <span className="badge platform">{t.platforms[item.platform]}</span>
                    <span className={`badge status-${item.status}`}>
                      {isActive && <Loader2 size={12} className="spin" />}
                      {item.status === 'completed' && <CheckCircle2 size={12} />}
                      {isFailedOrCancelled && <XCircle size={12} />}
                      <span>{t.status[item.status]}</span>
                    </span>
                    {item.filesize && (
                      <span className="badge platform">{formatBytes(item.filesize)}</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="progress-track">
                <div
                  className={`progress-fill-warm ${
                    item.status === 'completed' ? 'completed' : ''
                  }`}
                  style={{
                    width: `${Math.min(100, Math.max(0, item.progress))}%`,
                    background: isFailedOrCancelled ? 'var(--danger)' : undefined,
                  }}
                />
              </div>

              {item.status === 'failed' && (
                <div className="alert-box error" style={{ marginTop: 0 }}>
                  <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>{translateItemError(item)}</span>
                </div>
              )}

              <div className="item-action-row">
                {isCompleted && item.download_url && (
                  <>
                    <a
                      href={buildMediaUrl(item.download_url)}
                      className="action-link-btn primary"
                      download={item.filename || undefined}
                    >
                      <Download size={15} />
                      <span>{t.saveVideoBtn}</span>
                    </a>

                    {item.thumbnail_download_url && (
                      <a
                        href={buildMediaUrl(item.thumbnail_download_url)}
                        className="action-link-btn"
                        download={item.thumbnail_filename || undefined}
                      >
                        <ImageIcon size={15} />
                        <span>{t.saveThumbnailBtn}</span>
                      </a>
                    )}

                    {canUseFileShare && (
                      <button
                        type="button"
                        className="action-link-btn"
                        onClick={() => handleIosShareSave(item)}
                        disabled={sharingItemId === item.id}
                      >
                        {sharingItemId === item.id ? (
                          <Loader2 size={15} className="spin" />
                        ) : (
                          <Share2 size={15} />
                        )}
                        <span>
                          {sharingItemId === item.id ? t.sharingBtn : t.shareIosBtn}
                        </span>
                      </button>
                    )}
                  </>
                )}

                {isActive && (
                  <button
                    type="button"
                    className="action-link-btn"
                    onClick={() => onCancelItem(item.id)}
                  >
                    <XCircle size={15} />
                    <span>{t.cancelBtn}</span>
                  </button>
                )}

                {isFailedOrCancelled && (
                  <button
                    type="button"
                    className="action-link-btn"
                    onClick={() => onRetryItem(item.id)}
                  >
                    <RotateCcw size={15} />
                    <span>{t.retryBtn}</span>
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>

      <p
        style={{
          margin: '14px 0 0',
          fontSize: '0.78rem',
          color: 'var(--text-muted)',
          textAlign: 'center',
        }}
      >
        {interpolate(t.autoDeleteNote, { mins: ttlMinutes })}
      </p>
    </section>
  );
}
