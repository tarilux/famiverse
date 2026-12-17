import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, type Bilan, type Profile } from '../api';
import { Alert, Avatar, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';

const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

/** Bilan de la semaine (décisions de Papa, 17 déc. 2026) : charge de chaque enfant et résumé, du lundi au dimanche. */
export function BilanPage() {
  const { nm, t, tr, formatDate } = useI18n();
  const errText = useErrorText();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<Bilan | null>(null);
  const [kids, setKids] = useState<Profile[]>([]);
  const [error, setError] = useState('');
  const from = params.get('semaine') ?? undefined;
  useEffect(() => {
    setError('');
    Promise.all([api.bilan(from), api.children()]).then(([b, c]) => { setData(b); setKids(c.children); }).catch((e) => setError(errText(e)));
  }, [from]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (n: number) => data && setParams({ semaine: addDays(data.from, n * 7) });
  const current = data ? data.today >= data.from && data.today <= data.to : false;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <h1>📊 {t('bilan.title')}</h1>
      <Alert kind="error">{error}</Alert>
      {data && (
        <div className="week-nav">
          <button className="btn ghost small" onClick={() => go(-1)} aria-label={t('bilan.prev')}>‹</button>
          <div className="stack" style={{ gap: 2, textAlign: 'center' }}>
            <b>{t('bilan.week', { from: formatDate(data.from), to: formatDate(data.to) })}</b>
            {current && <span className="dim small">{t('bilan.untilToday')}</span>}
          </div>
          <button className="btn ghost small" onClick={() => go(1)} disabled={current} aria-label={t('bilan.next')}>›</button>
        </div>
      )}
      <div className="grid">
        {data?.children.map((c) => {
          const kid = kids.find((k) => k.id === c.childId);
          return (
            <section key={c.childId} className="card stack bilan-card">
              <div className="row" style={{ gap: 12 }}>
                {kid && <Avatar profile={kid} size={48} />}
                <h2 style={{ margin: 0, flex: 1 }}>{nm(c.firstName)}</h2>
                {c.pct !== null && <b className={`bilan-pct ${c.pct >= 75 ? 'good' : c.pct < 50 ? 'low' : ''}`}>{c.pct} %</b>}
              </div>
              {c.total === 0 ? <p className="dim">{t('bilan.noTasks')}</p> : (<>
                <div className="progress thin" role="progressbar" aria-valuenow={c.pct ?? 0} aria-valuemin={0} aria-valuemax={100}><div style={{ width: `${c.pct ?? 0}%` }} /></div>
                <div className="bilan-stats">
                  <div><b>{String(c.perDay).replace('.', ',')}</b><span>{t('bilan.perDay')}</span></div>
                  <div><b>{c.done} / {c.total}</b><span>{t('bilan.done')}</span></div>
                  <div><b className="coin">🪙 {c.coins}</b><span>{t('bilan.coins')}</span></div>
                  <div><b className="xp">⚡ {c.xp}</b><span>{t('bilan.xp')}</span></div>
                </div>
              </>)}
              {c.badges.length > 0 && <p>🏅 {t('bilan.badges', { list: c.badges.map((b) => tr(b.name)).join(', ') })}</p>}
              {c.missedDays > 0 && <p className="dim small">⏰ {t('bilan.missed', { n: c.missedDays })}</p>}
              {c.toReview.length > 0 && (
                <div className="stack" style={{ gap: 6 }}>
                  <b>🔁 {t('bilan.toReview')}</b>
                  {c.toReview.map((r, i) => <span key={i} className="small">{tr(r.title)} <span className="dim">· {t('bilan.doneOf', { done: r.done, total: r.total })}</span></span>)}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
