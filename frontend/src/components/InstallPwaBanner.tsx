import { Share, X } from 'lucide-react';
import type { Translations } from '../i18n';

interface InstallPwaBannerProps {
  t: Translations;
  onDismiss: () => void;
}

export function InstallPwaBanner({ t, onDismiss }: InstallPwaBannerProps) {
  return (
    <aside className="install-banner" aria-label={t.installTitle}>
      <div className="install-banner-content">
        <div className="install-icon-wrap" aria-hidden="true">
          <Share size={17} />
        </div>
        <div>
          <p className="install-title">{t.installTitle}</p>
          <p className="install-steps">{t.installSteps}</p>
        </div>
      </div>
      <button
        id="btn-dismiss-install"
        type="button"
        className="icon-pill-btn"
        onClick={onDismiss}
        aria-label={t.dismiss}
      >
        <X size={15} />
      </button>
    </aside>
  );
}
