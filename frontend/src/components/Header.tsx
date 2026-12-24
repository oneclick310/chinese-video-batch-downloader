import { Languages, Moon, Sun } from 'lucide-react';
import type { Translations } from '../i18n';
import type { Language } from '../types/video';

interface HeaderProps {
  t: Translations;
  lang: Language;
  theme: 'light' | 'dark';
  serverOnline: boolean | null;
  onToggleLang: () => void;
  onToggleTheme: () => void;
}

export function Header({
  t,
  lang,
  theme,
  serverOnline,
  onToggleLang,
  onToggleTheme,
}: HeaderProps) {
  return (
    <header className="top-header">
      <div className="top-header-inner">
        <div className="brand-group">
          <img
            src="/icons/icon-192.png?v=2"
            alt={t.appTitle}
            className="brand-icon"
            width={36}
            height={36}
          />
          <div className="brand-text">
            <div className="brand-name">{t.appTitle}</div>
            <div className="brand-status">
              <span
                className={`status-dot ${serverOnline === false ? 'offline' : ''}`}
                aria-hidden="true"
              />
              <span>
                {serverOnline === false ? t.serverOffline : t.serverOnline}
              </span>
            </div>
          </div>
        </div>

        <div className="header-actions">
          <button
            id="btn-toggle-lang"
            type="button"
            className="icon-pill-btn"
            onClick={onToggleLang}
            aria-label="Switch language"
          >
            <Languages size={15} />
            <span>{lang === 'km' ? 'EN' : 'ខ្មែរ'}</span>
          </button>

          <button
            id="btn-toggle-theme"
            type="button"
            className="icon-pill-btn"
            onClick={onToggleTheme}
            aria-label="Toggle color theme"
          >
            {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
          </button>
        </div>
      </div>
    </header>
  );
}
