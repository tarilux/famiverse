import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { api, type AppNotification, type Text } from '../api';
import { Alert, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import { useSession } from '../session';

// ---------------------------------------------------------------- Compteur partagé (cloche)
const CountCtx = createContext<{ unread: number; setUnread: (n: number) => void; refresh: () => void }>({
  unread: 0, setUnread: () => undefined, refresh: () => undefined,
});

/** Tient à jour le nombre de notifications non lues : au changement de page, au retour sur l'onglet et toutes les 30 s. */
export function NotificationCountProvider({ children }: { children: ReactNode }) {
  const [unread, setUnread] = useState(0);
  const { pathname } = useLocation();
  const refresh = useCallback(() => { api.notificationCount().then((r) => setUnread(r.unread)).catch(() => undefined); }, []);
  useEffect(() => { refresh(); }, [pathname, refresh]);
  useEffect(() => {
    const id = window.setInterval(refresh, 30_000);
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    return () => { window.clearInterval(id); window.removeEventListener('focus', onFocus); };
  }, [refresh]);
  return <CountCtx.Provider value={{ unread, setUnread, refresh }}>{children}</CountCtx.Provider>;
}

/** Pour rafraîchir la cloche après une action qui marque des notifications comme lues. */
export const useNotificationCount = () => useContext(CountCtx);

export function NotificationBell() {
  const { t } = useI18n();
  const { unread } = useContext(CountCtx);
  const label = t('notif.bell', { n: unread });
  return (
    <Link to="/notifications" className="bell" aria-label={label} title={label}>
      <span aria-hidden="true">🔔</span>
      {unread > 0 && <span className="bell-count">{unread > 99 ? '99+' : unread}</span>}
    </Link>
  );
}

// ---------------------------------------------------------------- Regroupement et textes
interface Group { key: string; items: AppNotification[] }

/** Regroupe les notifications consécutives de même type et même clé de groupe (ex. plusieurs validations le même jour). */
function groupNotifications(list: AppNotification[]): Group[] {
  const out: Group[] = [];
  for (const n of list) {
    const last = out[out.length - 1];
    if (last && n.groupKey && last.items[0].groupKey === n.groupKey && last.items[0].type === n.type
        && (n.type === 'mission_submitted' || n.type === 'mission_validated' || n.type === 'mission_rejected')) last.items.push(n);
    else out.push({ key: String(n.id), items: [n] });
  }
  return out;
}

const ICON: Record<string, string> = {
  mission_assigned: '📋', mission_submitted: '🙋', mission_validated: '✅', mission_rejected: '↺', reward_requested: '🛍️',
  reward_accepted: '🎁', reward_refused: '🙅', badge_unlocked: '🏅', level_up: '🚀', message_new: '✉️', family_event: '📅', system: '🪙',
  delegation_proposed: '🤝', delegation_accepted: '🤝', delegation_refused: '🙅', delegation_cancelled: '↺', mission_missed: '⏰',
};

function useNotificationText() {
  const { nm, t, tr, formatDate } = useI18n();
  const { user } = useSession();
  const str = (v: unknown) => (typeof v === 'string' ? v : v && typeof v === 'object' ? tr(v as Text) : '');
  const num = (v: unknown) => (typeof v === 'number' ? v : 0);
  return (g: Group): { text: string; detail: string | null } => {
    const n = g.items[0], p = n.payload;
    const note = typeof p.note === 'string' && p.note ? t('notif.note', { note: p.note }) : null;
    switch (n.type) {
      case 'mission_assigned':
        return { text: t(p.kind === 'habit' ? 'notif.habit_assigned' : 'notif.mission_assigned', { title: str(p.title) }), detail: null };
      case 'mission_submitted':
        // Regroupée (17 déc. 2026) : une par jour et par enfant, qui se met à jour.
        if (Array.isArray(p.items)) {
          const it = p.items as { title: unknown }[];
          return { text: t('notif.submitted_child', { child: str(p.childName), n: it.length }), detail: it.map((x) => str(x.title)).join(' · ') };
        }
        if (g.items.length > 1) {
          const kids = [...new Set(g.items.map((x) => nm(str(x.payload.childName))))].join(', ');
          return { text: t('notif.mission_submitted_group', { n: g.items.length, children: kids }), detail: g.items.map((x) => str(x.payload.title)).join(' · ') };
        }
        return { text: t('notif.mission_submitted', { child: str(p.childName), title: str(p.title) }), detail: null };
      case 'mission_validated':
        if (Array.isArray(p.items)) {
          const it = p.items as { title: unknown; coins: unknown; xp: unknown }[];
          const coins = it.reduce((s, x) => s + num(x.coins), 0), xp = it.reduce((s, x) => s + num(x.xp), 0);
          return { text: t('notif.validated_day', { n: it.length, coins, xp }), detail: it.map((x) => str(x.title)).join(' · ') };
        }
        if (g.items.length > 1) {
          const coins = g.items.reduce((s, x) => s + num(x.payload.coins), 0), xp = g.items.reduce((s, x) => s + num(x.payload.xp), 0);
          return { text: t('notif.mission_validated_group', { n: g.items.length, coins, xp }), detail: g.items.map((x) => str(x.payload.title)).join(' · ') };
        }
        return { text: t('notif.mission_validated', { title: str(p.title), coins: num(p.coins), xp: num(p.xp) }), detail: null };
      case 'mission_rejected':
        if (g.items.length > 1) {
          return { text: t('notif.mission_rejected_group', { n: g.items.length }), detail: [g.items.map((x) => str(x.payload.title)).join(' · '), note].filter(Boolean).join(' — ') };
        }
        return { text: t('notif.mission_rejected', { title: str(p.title) }), detail: note };
      case 'reward_requested': return { text: t('notif.reward_requested', { child: str(p.childName), title: str(p.title), cost: num(p.cost) }), detail: null };
      case 'reward_accepted': return { text: t('notif.reward_accepted', { title: str(p.title) }), detail: note };
      case 'reward_refused': return { text: t('notif.reward_refused', { title: str(p.title) }), detail: note };
      case 'badge_unlocked': return { text: t('notif.badge_unlocked', { name: str(p.name) }), detail: typeof p.reason === 'string' && p.reason ? `« ${p.reason} »` : null };
      case 'level_up': return { text: t('notif.level_up', { to: num(p.to), name: str(p.name) }), detail: null };
      case 'system':
        if (p.event === 'adjustment') {
          const parts = [num(p.coins) ? `${num(p.coins)} 🪙` : '', num(p.xp) ? `${num(p.xp)} ⚡` : ''].filter(Boolean).join(' + ');
          return { text: t(p.direction === 'debit' ? 'notif.adjust_debit' : 'notif.adjust_credit', { amount: parts }),
            detail: typeof p.reason === 'string' ? t('notif.reason', { reason: p.reason }) : null };
        }
        if (p.event === 'birthday_bonus') return { text: t('bday.notifBonus', { coins: num(p.coins), xp: num(p.xp) }), detail: null };
        // Alertes de sécurité (super administrateur seulement, 17 déc. 2026)
        if (p.event === 'alert' || p.event === 'alert_resolved') {
          const code = str(p.code) as 'backup_failed' | 'external_failed' | 'disk_low';
          if (p.event === 'alert_resolved') return { text: t('alert.resolved', { what: t(`alert.what.${code}`) }), detail: null };
          const disks = Array.isArray(p.disks) ? (p.disks as { disk: 'sd' | 'usb'; freeGb: number }[])
            .map((d) => t(`alert.disk.${d.disk}`, { n: String(d.freeGb).replace('.', ',') })).join(' · ') : null;
          return { text: t(`alert.${code}`), detail: code === 'disk_low' ? disks : null };
        }
        return { text: t('notif.other'), detail: null };
      case 'message_new': return { text: t('notif.message_new'), detail: null };
      case 'family_event':
        if (typeof p.event === 'string' && p.event.startsWith('goal_')) {
          const v = { title: str(p.title), coins: num(p.coins) };
          const parent = user?.role === 'parent';
          switch (p.event) {
            case 'goal_created': return { text: t('notif.goal.created', v), detail: null };
            case 'goal_reached': return { text: t(parent ? 'notif.goal.reachedParent' : 'notif.goal.reached', v), detail: null };
            case 'goal_given': return { text: t('notif.goal.given', v), detail: null };
            case 'goal_cancelled': return { text: t('notif.goal.cancelled', v), detail: v.coins ? t('notif.goal.refund', v) : null };
            case 'goal_expired': return { text: t('notif.goal.expired', v), detail: v.coins ? t(parent ? 'notif.goal.refundParent' : 'notif.goal.refund', v) : null };
          }
        }
        if (p.event === 'birthday_today') {
          const who = nm(str(p.name)) + (typeof p.relation === 'string' && p.relation ? ` (${p.relation})` : '');
          return { text: t(typeof p.age === 'number' && p.age > 0 ? 'bday.notifTodayAge' : 'bday.notifToday', { name: who, age: num(p.age) }),
            detail: p.childId && user?.role === 'child' ? t('bday.notifGiftHint', { name: str(p.name) }) : null };
        }
        if (p.event === 'weekly_summary') {
          const kids = Array.isArray(p.children) ? (p.children as { name: string; pct: number | null }[]).filter((c) => c.pct !== null).map((c) => `${nm(c.name)} ${c.pct} %`).join(' · ') : '';
          return { text: t('bilan.notif'), detail: kids || null };
        }
        if (p.event === 'agenda_reminder') {
          const v = { title: str(p.title), time: typeof p.time === 'string' && p.time ? p.time : t('agenda.allDay') };
          return { text: t(p.when === 'hour' ? 'notif.agenda.hour' : 'notif.agenda.eve', v), detail: typeof p.place === 'string' && p.place ? `📍 ${p.place}` : null };
        }
        if (p.event === 'birthday_gift') {
          return { text: t('bday.notifGift', { name: str(p.fromName), coins: num(p.coins) }), detail: typeof p.message === 'string' && p.message ? `💌 « ${p.message} »` : null };
        }
        if (p.event === 'offer_created') {
          const from = str(p.from), to = str(p.to);
          const dates = from === to ? t('offer.oneDay', { date: formatDate(from) }) : t('offer.dates', { from: formatDate(from), to: formatDate(to) });
          return p.kind === 'coins'
            ? { text: t('notif.offer.coins', { title: str(p.title), m: String(num(p.multiplier)).replace('.', ','), dates }), detail: null }
            : { text: t('notif.offer.reward', { title: str(p.title), reward: str(p.reward), dates }),
              detail: [typeof p.price === 'number' ? `🪙 ${p.price}` : '', typeof p.quantity === 'number' ? t('offer.left', { n: p.quantity }) : ''].filter(Boolean).join(' · ') || null };
        }
        if (p.event === 'app_update') {
          if (p.kind === 'mobile') return { text: t('notif.appUpdate.mobile', { v: str(p.version) }), detail: t('notif.appUpdate.mobileDetail') };
          return { text: t(p.kind === 'tablet' ? 'notif.appUpdate.tablet' : 'notif.appUpdate.tv', { v: str(p.version) }), detail: t('notif.appUpdate.detail') };
        }
        return { text: t('notif.family_event'), detail: null };
      case 'mission_missed': {
        const v = { title: str(p.title), rank: num(p.rank), coins: num(p.coins), child: str(p.childName) };
        const more = num(p.others) ? t('pen.others', { n: num(p.others) }) : null;
        if (p.step === 'decided') return { text: t(v.coins ? 'notif.missed.decided' : 'notif.missed.decidedNone', v), detail: null };
        if (user?.role === 'parent') {
          const k = p.step === 'parent' ? 'notif.missed.parent.decide' : p.step === 'coins' && v.coins ? 'notif.missed.parent.coins' : 'notif.missed.parent.warning';
          return { text: t(k, v), detail: more };
        }
        const k = p.step === 'reminder' ? 'notif.missed.reminder' : p.step === 'warning' ? 'notif.missed.warning'
          : p.step === 'coins' ? (v.coins ? 'notif.missed.coins' : 'notif.missed.coinsNone') : 'notif.missed.parent';
        return { text: t(k, v), detail: more };
      }
      case 'delegation_proposed': case 'delegation_accepted': case 'delegation_refused': case 'delegation_cancelled':
        return { text: t(`notif.${n.type}`, { from: str(p.fromName), to: str(p.toName), title: str(p.title) }), detail: null };
      default: return { text: t('notif.other'), detail: null };
    }
  };
}

/** Page à ouvrir quand on touche une notification. */
function targetOf(n: AppNotification, role: 'parent' | 'child'): string {
  if (n.type === 'family_event' && n.payload.goalId) return role === 'parent' ? '/boutique?vue=objectifs' : '/boutique';
  if (n.type === 'family_event' && n.payload.event === 'agenda_reminder') return '/agenda';
  if (n.type === 'family_event' && n.payload.event === 'app_update') return n.payload.kind === 'mobile' ? '/appli' : '/tele';
  if (n.type === 'family_event' && n.payload.event === 'weekly_summary') return `/bilan?semaine=${String(n.payload.from)}`;
  if (n.type === 'system' && typeof n.payload.event === 'string' && n.payload.event.startsWith('alert')) return '/sauvegardes';
  if (role === 'parent') return n.type === 'mission_submitted' || n.type === 'mission_missed' || n.type.startsWith('delegation_') ? '/valider' : n.type === 'reward_requested' ? '/boutique' : '/';
  if (n.type.startsWith('reward_')) return '/boutique';
  if (n.type === 'badge_unlocked' || n.type === 'level_up') return '/badges';
  if (n.type === 'system') return '/historique?vue=pieces';
  if (n.type === 'message_new') return '/messages';
  return '/';
}

// ---------------------------------------------------------------- Page
export function NotificationsPage() {
  const { t, locale } = useI18n();
  const { user } = useSession();
  const { setUnread } = useContext(CountCtx);
  const navigate = useNavigate();
  const errText = useErrorText();
  const text = useNotificationText();
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [list, setList] = useState<AppNotification[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');

  const load = async (before?: number) => {
    try {
      const r = await api.notifications({ unreadOnly: onlyUnread, before });
      setList((prev) => (before && prev ? [...prev, ...r.notifications] : r.notifications));
      setMore(r.more); setUnread(r.unread);
    } catch (e) { setError(errText(e)); }
  };
  useEffect(() => { setList(null); void load(); }, [onlyUnread]); // eslint-disable-line react-hooks/exhaustive-deps

  async function mark(g: Group, read: boolean) {
    try {
      const r = await api.markNotifications(g.items.map((x) => x.id), read);
      setUnread(r.unread);
      const ids = new Set(g.items.map((x) => x.id));
      setList((prev) => prev?.map((x) => (ids.has(x.id) ? { ...x, read } : x)) ?? null);
    } catch (e) { setError(errText(e)); }
  }
  async function open(g: Group) {
    if (g.items.some((x) => !x.read)) await mark(g, true);
    navigate(targetOf(g.items[0], user!.role));
  }
  async function markAll() {
    try { await api.markAllNotifications(); setUnread(0); await load(); } catch (e) { setError(errText(e)); }
  }
  const when = (iso: string) => new Intl.DateTimeFormat(locale === 'ar' ? 'ar-MA-u-nu-latn' : 'fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1>🔔 {t('notif.title')}</h1>
        <button type="button" className="btn ghost small" onClick={() => void markAll()}>{t('notif.markAll')}</button>
      </div>
      <div className="segmented">
        <button type="button" className={!onlyUnread ? 'on' : ''} onClick={() => setOnlyUnread(false)}>{t('notif.all')}</button>
        <button type="button" className={onlyUnread ? 'on' : ''} onClick={() => setOnlyUnread(true)}>{t('notif.unread')}</button>
      </div>
      <Alert kind="error">{error}</Alert>
      {list?.length === 0 && <div className="card"><p className="dim">{t('notif.none')}</p></div>}
      <div className="stack" style={{ gap: 8 }}>
        {list && groupNotifications(list).map((g) => {
          const { text: main, detail } = text(g);
          const unread = g.items.some((x) => !x.read);
          return (
            <div key={g.key} className={`card notif ${unread ? 'unread' : ''}`}>
              <button type="button" className="notif-main" onClick={() => void open(g)}>
                <span className="notif-icon" aria-hidden="true">{String(g.items[0].payload.event ?? '').startsWith('alert') ? '🛡️' : ICON[g.items[0].type] ?? '🔔'}</span>
                <span className="stack" style={{ gap: 2, flex: 1, minWidth: 0 }}>
                  <b>{main}</b>
                  {detail && <span className="small">{detail}</span>}
                  <span className="dim small">{when(g.items[0].createdAt)}</span>
                </span>
              </button>
              <button type="button" className="btn ghost small" onClick={() => void mark(g, unread)}>
                {unread ? t('notif.markRead') : t('notif.markUnread')}
              </button>
            </div>
          );
        })}
      </div>
      {more && list && <button type="button" className="btn ghost" onClick={() => void load(list[list.length - 1].id)}>{t('notif.more')}</button>}
    </div>
  );
}
