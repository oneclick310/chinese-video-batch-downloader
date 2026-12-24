import { AlertCircle, ExternalLink, Film, Loader2, Search } from 'lucide-react';
import { interpolate, type Translations } from '../i18n';
import { buildThumbnailProxyUrl } from '../services/api';
import type { SearchOrder, SearchResponse, SearchResultItem } from '../types/video';

interface SearchPanelProps {
  t: Translations;
  query: string;
  order: SearchOrder;
  durationFilter: number;
  searching: boolean;
  loadingDetailId: string | null;
  searchResult: SearchResponse | null;
  errorMessage: string | null;
  onChangeQuery: (value: string) => void;
  onChangeOrder: (order: SearchOrder) => void;
  onChangeDuration: (duration: number) => void;
  onSearch: () => void;
  onSelectCard: (item: SearchResultItem) => void;
}

export function SearchPanel({
  t,
  query,
  order,
  durationFilter,
  searching,
  loadingDetailId,
  searchResult,
  errorMessage,
  onChangeQuery,
  onChangeOrder,
  onChangeDuration,
  onSearch,
  onSelectCard,
}: SearchPanelProps) {
  const results = searchResult?.results ?? [];
  const busy = searching || loadingDetailId !== null;

  const orderOptions: Array<{ value: SearchOrder; label: string }> = [
    { value: 'totalrank', label: t.filterOrderRank },
    { value: 'click', label: t.filterOrderClick },
    { value: 'pubdate', label: t.filterOrderNew },
  ];

  const durationOptions: Array<{ value: number; label: string }> = [
    { value: 0, label: t.filterDurAll },
    { value: 1, label: t.filterDurShort },
    { value: 2, label: t.filterDurMid },
    { value: 3, label: t.filterDurLong },
    { value: 4, label: t.filterDurExtra },
  ];

  return (
    <section className="surface-card" aria-label={t.browseTitle}>
      <div className="field-header">
        <label htmlFor="chinese-search-input" className="field-label" style={{ fontSize: '1.05rem' }}>
          {t.browseTitle}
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

      {/* Clean Browse filter pills inspired by photo-3 */}
      <div className="filter-pills-row" aria-label="Sort filters">
        {orderOptions.map((opt) => (
          <button
            key={opt.value}
            type="button"
            className={`filter-pill ${order === opt.value ? 'active' : ''}`}
            onClick={() => onChangeOrder(opt.value)}
            disabled={busy}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <div className="filter-pills-row" aria-label="Duration filters" style={{ marginTop: 8 }}>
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
        <div className="alert-box error" role="alert">
          <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{errorMessage}</span>
        </div>
      )}

      {loadingDetailId && (
        <div className="alert-box info" role="status">
          <Loader2 size={16} className="spin" style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{t.loadingDetail}</span>
        </div>
      )}

      {searchResult && (
        <div style={{ marginTop: 14 }}>
          {results.length > 0 ? (
            <>
              <div className="section-header" style={{ marginBottom: 4 }}>
                <h2 className="section-title" style={{ fontSize: '0.94rem' }}>
                  {interpolate(t.searchResultsTitle, { count: results.length })}
                </h2>
              </div>

              <div className="poster-grid">
                {results.map((item) => {
                  const thumbSrc = buildThumbnailProxyUrl(item.thumbnail);
                  const isLoadingThis = loadingDetailId === item.id;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="poster-card"
                      onClick={() => onSelectCard(item)}
                      disabled={busy}
                      aria-label={item.title}
                    >
                      {thumbSrc ? (
                        <img
                          src={thumbSrc}
                          alt={item.title}
                          className="poster-card-img"
                          loading="lazy"
                        />
                      ) : (
                        <div className="poster-card-placeholder">
                          <Film size={28} />
                        </div>
                      )}

                      <div className="poster-card-overlay">
                        <h3 className="poster-card-title">{item.title}</h3>
                        <div className="poster-card-footer">
                          <span className="poster-card-author">
                            {item.uploader || t.platforms[item.platform]}
                          </span>
                          <span className="poster-card-badge">
                            {isLoadingThis ? (
                              <Loader2 size={11} className="spin" />
                            ) : (
                              item.duration_text || 'MP4'
                            )}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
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
