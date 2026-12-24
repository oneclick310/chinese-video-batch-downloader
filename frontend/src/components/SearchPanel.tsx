import {
  AlertCircle,
  CheckSquare,
  Download,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Loader2,
  Search,
  Square,
} from 'lucide-react';
import { interpolate, type Translations } from '../i18n';
import { buildThumbnailProxyUrl } from '../services/api';
import type { SearchResponse } from '../types/video';
import { formatDuration } from '../utils/urlExtractor';

interface SearchPanelProps {
  t: Translations;
  query: string;
  searching: boolean;
  startingBatch: boolean;
  searchResult: SearchResponse | null;
  selectedIds: Record<string, boolean>;
  includeThumbnails: boolean;
  authorizedConfirmed: boolean;
  errorMessage: string | null;
  onChangeQuery: (value: string) => void;
  onSearch: () => void;
  onToggleItem: (id: string, checked: boolean) => void;
  onToggleSelectAll: () => void;
  onToggleIncludeThumbnails: (checked: boolean) => void;
  onToggleAuthorized: (checked: boolean) => void;
  onDownloadSelected: () => void;
}

export function SearchPanel({
  t,
  query,
  searching,
  startingBatch,
  searchResult,
  selectedIds,
  includeThumbnails,
  authorizedConfirmed,
  errorMessage,
  onChangeQuery,
  onSearch,
  onToggleItem,
  onToggleSelectAll,
  onToggleIncludeThumbnails,
  onToggleAuthorized,
  onDownloadSelected,
}: SearchPanelProps) {
  const results = searchResult?.results ?? [];
  const selectedCount = results.filter((r) => selectedIds[r.id]).length;
  const allSelected = results.length > 0 && selectedCount === results.length;
  const busy = searching || startingBatch;

  return (
    <section className="surface-card" aria-label={t.tabSearch}>
      <div className="field-header">
        <label htmlFor="chinese-search-input" className="field-label">
          {t.searchLabel}
        </label>
      </div>

      <form
        className="search-bar-row"
        onSubmit={(e) => {
          e.preventDefault();
          onSearch();
        }}
      >
        <input
          id="chinese-search-input"
          type="search"
          className="search-input"
          value={query}
          onChange={(e) => onChangeQuery(e.target.value)}
          placeholder={t.searchPlaceholder}
          disabled={busy}
        />
        <button
          id="btn-run-search"
          type="submit"
          className="btn-primary"
          disabled={busy || query.trim().length === 0}
          style={{ minHeight: 46, padding: '0 16px' }}
        >
          {searching ? <Loader2 size={17} className="spin" /> : <Search size={17} />}
          <span>{searching ? t.searchingBtn : t.searchBtn}</span>
        </button>
      </form>

      {errorMessage && (
        <div className="alert-box error" role="alert">
          <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{errorMessage}</span>
        </div>
      )}

      {searchResult && (
        <div style={{ marginTop: 16 }}>
          {results.length > 0 ? (
            <>
              <div className="section-header" style={{ marginBottom: 10 }}>
                <h2 className="section-title" style={{ fontSize: '0.96rem' }}>
                  {interpolate(t.searchResultsTitle, { count: results.length })}
                </h2>
                <button
                  id="btn-toggle-select-all"
                  type="button"
                  className="subtle-btn"
                  onClick={onToggleSelectAll}
                  disabled={busy}
                >
                  {allSelected ? <Square size={14} /> : <CheckSquare size={14} />}
                  <span>{allSelected ? t.unselectAllBtn : t.selectAllBtn}</span>
                </button>
              </div>

              <div className="video-list">
                {results.map((item) => {
                  const thumbSrc = buildThumbnailProxyUrl(item.thumbnail);
                  const durationLabel = formatDuration(item.duration);
                  const checked = Boolean(selectedIds[item.id]);

                  return (
                    <article key={item.id} className="video-row">
                      <label
                        className="video-row-top"
                        style={{ cursor: 'pointer', alignItems: 'flex-start' }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => onToggleItem(item.id, e.target.checked)}
                          disabled={busy}
                          style={{
                            width: 20,
                            height: 20,
                            marginTop: 4,
                            accentColor: 'var(--accent)',
                            flexShrink: 0,
                          }}
                        />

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
                          {durationLabel && (
                            <span className="duration-badge">{durationLabel}</span>
                          )}
                        </div>

                        <div className="video-meta">
                          <h3 className="video-title">{item.title}</h3>
                          <div className="meta-badges">
                            <span className="badge platform">
                              {t.platforms[item.platform]}
                            </span>
                            {item.uploader && (
                              <span className="badge platform">{item.uploader}</span>
                            )}
                          </div>
                        </div>
                      </label>
                    </article>
                  );
                })}
              </div>

              <label
                className="auth-check-row"
                htmlFor="chk-search-include-thumb"
                style={{ marginTop: 12 }}
              >
                <input
                  id="chk-search-include-thumb"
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

              <label
                className="auth-check-row"
                htmlFor="chk-search-authorized"
                style={{ marginTop: 8 }}
              >
                <input
                  id="chk-search-authorized"
                  type="checkbox"
                  checked={authorizedConfirmed}
                  onChange={(e) => onToggleAuthorized(e.target.checked)}
                  disabled={busy}
                />
                <span className="auth-check-text">{t.authCheckboxLabel}</span>
              </label>

              <div style={{ marginTop: 14 }}>
                <button
                  id="btn-search-download-selected"
                  type="button"
                  className="btn-primary"
                  style={{ width: '100%' }}
                  onClick={onDownloadSelected}
                  disabled={busy || selectedCount === 0}
                >
                  {startingBatch ? (
                    <Loader2 size={18} className="spin" />
                  ) : (
                    <Download size={18} />
                  )}
                  <span>
                    {startingBatch
                      ? t.startingBatchBtn
                      : interpolate(t.searchDownloadSelected, { count: selectedCount })}
                  </span>
                </button>
              </div>
            </>
          ) : (
            <div className="alert-box info">
              <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{searchResult.note || t.searchNoResults}</span>
            </div>
          )}

          {searchResult.shortcuts.length > 0 && (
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
        </div>
      )}
    </section>
  );
}
