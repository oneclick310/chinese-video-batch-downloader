import {
  AlertCircle,
  ClipboardPaste,
  Download,
  Image as ImageIcon,
  Loader2,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { interpolate, type Translations } from '../i18n';
import type { ExtractedLinkPreview } from '../types/video';

interface UrlInputBoxProps {
  t: Translations;
  rawText: string;
  maxBatchSize: number;
  detectedLinks: ExtractedLinkPreview[];
  truncated: boolean;
  includeThumbnails: boolean;
  authorizedConfirmed: boolean;
  analyzing: boolean;
  startingQuick: boolean;
  errorMessage: string | null;
  onChangeText: (value: string) => void;
  onPasteClipboard: () => void;
  onCleanText: () => void;
  onClearText: () => void;
  onToggleIncludeThumbnails: (checked: boolean) => void;
  onToggleAuthorized: (checked: boolean) => void;
  onAnalyze: () => void;
  onQuickDownload: () => void;
}

export function UrlInputBox({
  t,
  rawText,
  maxBatchSize,
  detectedLinks,
  truncated,
  includeThumbnails,
  authorizedConfirmed,
  analyzing,
  startingQuick,
  errorMessage,
  onChangeText,
  onPasteClipboard,
  onCleanText,
  onClearText,
  onToggleIncludeThumbnails,
  onToggleAuthorized,
  onAnalyze,
  onQuickDownload,
}: UrlInputBoxProps) {
  const busy = analyzing || startingQuick;

  return (
    <section className="surface-card" aria-label={t.inputLabel}>
      <div className="field-header">
        <label htmlFor="batch-url-input" className="field-label">
          {interpolate(t.inputLabel, { max: maxBatchSize })}
        </label>
      </div>

      <div className="quick-actions-row">
        <button
          id="btn-paste-clipboard"
          type="button"
          className="subtle-btn"
          onClick={onPasteClipboard}
          disabled={busy}
        >
          <ClipboardPaste size={15} />
          <span>{t.pasteBtn}</span>
        </button>

        <button
          id="btn-clean-links"
          type="button"
          className="subtle-btn"
          onClick={onCleanText}
          disabled={busy || detectedLinks.length === 0}
        >
          <Sparkles size={15} />
          <span>{t.cleanBtn}</span>
        </button>

        <button
          id="btn-clear-input"
          type="button"
          className="subtle-btn"
          onClick={onClearText}
          disabled={busy || rawText.trim().length === 0}
        >
          <Trash2 size={15} />
          <span>{t.clearBtn}</span>
        </button>
      </div>

      <textarea
        id="batch-url-input"
        className="url-textarea"
        value={rawText}
        onChange={(e) => onChangeText(e.target.value)}
        placeholder={t.inputPlaceholder}
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
        disabled={busy}
      />

      {detectedLinks.length > 0 && (
        <div className="detected-bar">
          <div className="detected-summary">
            <span>
              {interpolate(t.detectedCount, {
                count: detectedLinks.length,
                max: maxBatchSize,
              })}
            </span>
          </div>
          <div className="detected-links-list">
            {detectedLinks.map((item) => (
              <span key={item.url} className="link-tag">
                <span>{t.platforms[item.platform]}</span>
                <span className="link-tag-url">{item.url.replace(/^https?:\/\//, '')}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {truncated && (
        <div className="alert-box warning" role="status">
          <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{interpolate(t.truncatedWarning, { max: maxBatchSize })}</span>
        </div>
      )}

      <label className="auth-check-row" htmlFor="chk-include-thumbnails">
        <input
          id="chk-include-thumbnails"
          type="checkbox"
          checked={includeThumbnails}
          onChange={(e) => onToggleIncludeThumbnails(e.target.checked)}
          disabled={busy}
        />
        <span className="auth-check-text" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <ImageIcon size={15} style={{ flexShrink: 0 }} />
          <span>{t.includeThumbnailsLabel}</span>
        </span>
      </label>

      <label className="auth-check-row" htmlFor="chk-authorized" style={{ marginTop: 8 }}>
        <input
          id="chk-authorized"
          type="checkbox"
          checked={authorizedConfirmed}
          onChange={(e) => onToggleAuthorized(e.target.checked)}
          disabled={busy}
        />
        <span className="auth-check-text">{t.authCheckboxLabel}</span>
      </label>

      {errorMessage && (
        <div className="alert-box error" role="alert">
          <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{errorMessage}</span>
        </div>
      )}

      <div className="primary-actions">
        <button
          id="btn-analyze-videos"
          type="button"
          className="btn-primary"
          onClick={onAnalyze}
          disabled={busy || detectedLinks.length === 0}
        >
          {analyzing ? <Loader2 size={18} className="spin" /> : <Search size={18} />}
          <span>{analyzing ? t.analyzingBtn : t.analyzeBtn}</span>
        </button>

        <button
          id="btn-quick-download"
          type="button"
          className="btn-secondary"
          onClick={onQuickDownload}
          disabled={busy || detectedLinks.length === 0}
        >
          {startingQuick ? <Loader2 size={17} className="spin" /> : <Download size={17} />}
          <span>{t.quickDownloadBtn}</span>
        </button>
      </div>
    </section>
  );
}
