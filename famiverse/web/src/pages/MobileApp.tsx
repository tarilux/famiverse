import { useEffect, useState } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';

/** Version de l'appli Android quand la page est ouverte dans l'appli elle-même (« FamiverseMobile/1.0.0 » ajouté par l'appli). */
export function insideMobileApp(): string | null {
  return /FamiverseMobile\/([0-9A-Za-z.-]+)/.exec(navigator.userAgent)?.[1] ?? null;
}

/**
 * 📱 Appli Android (décisions de Papa du 18 déc. 2026) : une appli pour les téléphones de la famille, qui passe toujours
 * par Tailscale (même à la maison) et vérifie qu'il est activé avant d'ouvrir FAMIVERSE. Téléchargée depuis le Pi.
 */
export function MobileAppPage() {
  const { t } = useI18n();
  const [latest, setLatest] = useState<{ versionName: string; notes: string; size: number } | null | undefined>(undefined);
  useEffect(() => { api.mobileApp().then((r) => setLatest(r.latest)).catch(() => setLatest(null)); }, []);
  const inside = insideMobileApp();
  const mb = latest ? Math.max(1, Math.round(latest.size / 1_000_000)) : 0;
  return (
    <div className="stack">
      <h1>📱 {t('mobile.title')}</h1>
      <div className="card stack">
        <p>{t('mobile.intro')}</p>
        {inside ? (
          <p><b>✓ {t('mobile.inside', { v: inside })}</b></p>
        ) : latest === undefined ? null : latest ? (
          <>
            <a className="btn gold" href="/api/updates/mobile/apk" download>{t('mobile.download', { v: latest.versionName, mb })}</a>
            {latest.notes && <p className="muted">{latest.notes}</p>}
          </>
        ) : (
          <p className="muted">{t('mobile.none')}</p>
        )}
      </div>
      <div className="card stack">
        <h2>{t('mobile.stepsTitle')}</h2>
        <ol className="stack">
          <li>{t('mobile.step1')}</li>
          <li>{t('mobile.step2')}</li>
          <li>{t('mobile.step3')}</li>
          <li>{t('mobile.step4')}</li>
        </ol>
        <p className="muted">💡 {t('mobile.alwaysOn')}</p>
      </div>
    </div>
  );
}
