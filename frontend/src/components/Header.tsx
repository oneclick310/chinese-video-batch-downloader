import { Languages, Loader2, Moon, Search, Sun } from 'lucide-react';
import type { Translations } from '../i18n';
import type { Language } from '../types/video';

interface HeaderProps {
  t: Translations;
  lang: Language;
  theme: 'light' | 'dark';
  serverOnline: boolean | null;
  searchInput: string;
  searching: boolean;
  onChangeSearchInput: (value: string) => void;
  onSubmitSearch: () => void;
  onLogoClick: () => void;
  onToggleLang: () => void;
  onToggleTheme: () => void;
}

export function Header({
  t,
  lang,
  theme,
  serverOnline,
  searchInput,
  searching,
  onChangeSearchInput,
  onSubmitSearch,
  onLogoClick,
  onToggleLang,
  onToggleTheme,
}: HeaderProps) {
  return (
    <header className="platform-topbar">
      <div className="platform-topbar-inner">
        <button
          type="button"
          className="brand-group"
          onClick={onLogoClick}
          aria-label={t.appTitle}
        >
          <img
            src="/icons/icon-192.png?v=2"
            alt={t.appTitle}
            className="brand-icon"
            width={34}
            height={34}
          />
          <div className="brand-title-wrap">
            <span className="brand-name">{t.appTitle}</span>
            <span className="brand-status">
              <span
                className={`status-dot ${serverOnline === false ? 'offline' : ''}`}
                aria-hidden="true"
              />
              <span>
                {serverOnline === false ? t.serverOffline : t.serverOnline}
              </span>
            </span>
          </div>
        </button>

        {/* Unified Search or Paste Link pill matching photo-1 */}
        <form
          className="topbar-search-form"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmitSearch();
          }}
        >
          <Search size={15} className="topbar-search-icon" aria-hidden="true" />
          <input
            id="topbar-search-input"
            type="search"
            className="topbar-search-input"
            value={searchInput}
            onChange={(e) => onChangeSearchInput(e.target.value)}
            placeholder={t.topbarSearchPlaceholder}
            aria-label={t.topbarSearchPlaceholder}
          />
          <button
            id="btn-topbar-search"
            type="submit"
            className="topbar-search-submit"
            disabled={searching || searchInput.trim().length === 0}
          >
            {searching ? <Loader2 size={13} className="spin" /> : t.searchBtn}
          </button>
        </form>

        <div className="header-actions">
          <button
            id="btn-toggle-lang"
            type="button"
            className="icon-pill-btn"
            onClick={onToggleLang}
            aria-label="Switch language"
          >
            <Languages size={14} />
            <span>{lang === 'km' ? 'EN' : 'ខ្មែរ'}</span>
          </button>

          <button
            id="btn-toggle-theme"
            type="button"
            className="icon-pill-btn"
            onClick={onToggleTheme}
            aria-label="Toggle color theme"
          >
            {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
          </button>
        </div>
      </div>
    </header>
  );
}
