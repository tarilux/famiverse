import { PHONE_TEXTS } from './phoneTexts.js';

/**
 * Notifications sur le téléphone (décisions de Papa, 19 déc. 2026) : tout ce qui arrive dans la cloche,
 * pour les parents et les enfants, vérifié par l'appli Android environ toutes les 15 minutes,
 * en silence pendant le mode calme de la nuit (mêmes heures que la télé).
 * Le texte suit celui de la cloche de l'appli web, en plus court quand il dépend de l'affichage.
 */
export interface PhoneItem { id: number; title: string; body: string; path: string }

type Payload = Record<string, unknown>;

export function phoneText(n: { id: number; type: string; payload: Payload }, locale: 'fr' | 'ar', role: 'parent' | 'child'): PhoneItem {
  const dict = PHONE_TEXTS[locale] ?? PHONE_TEXTS.fr;
  const t = (key: string, v: Record<string, unknown> = {}) =>
    (dict[key] ?? PHONE_TEXTS.fr[key] ?? key).replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));
  const p = n.payload;
  // Titres en deux langues : { fr, ar } → celui de la langue de la personne.
  const str = (v: unknown): string => (typeof v === 'string' ? v
    : v && typeof v === 'object' ? String((v as Record<string, unknown>)[locale] ?? (v as Record<string, unknown>).fr ?? Object.values(v)[0] ?? '') : '');
  const num = (v: unknown) => (typeof v === 'number' ? v : 0);
  const items = Array.isArray(p.items) ? (p.items as Payload[]) : [];
  const note = typeof p.note === 'string' && p.note ? t('notif.note', { note: p.note }) : '';
  const out = (title: string, body = '') => ({ id: n.id, title, body, path: target(n.type, p, role) });

  switch (n.type) {
    case 'mission_assigned':
      return out(t(p.kind === 'habit' ? 'notif.habit_assigned' : 'notif.mission_assigned', { title: str(p.title) }));
    case 'mission_submitted':
      if (Array.isArray(p.items)) return out(t('notif.submitted_child', { child: str(p.childName), n: items.length }), items.map((x) => str(x.title)).join(' · '));
      return out(t('notif.mission_submitted', { child: str(p.childName), title: str(p.title) }));
    case 'mission_validated':
      if (Array.isArray(p.items)) {
        const coins = items.reduce((a, x) => a + num(x.coins), 0), xp = items.reduce((a, x) => a + num(x.xp), 0);
        return out(t('notif.validated_day', { n: items.length, coins, xp }), items.map((x) => str(x.title)).join(' · '));
      }
      return out(t('notif.mission_validated', { title: str(p.title), coins: num(p.coins), xp: num(p.xp) }));
    case 'mission_rejected': return out(t('notif.mission_rejected', { title: str(p.title) }), note);
    case 'reward_requested': return out(t('notif.reward_requested', { child: str(p.childName), title: str(p.title), cost: num(p.cost) }));
    case 'reward_accepted': return out(t('notif.reward_accepted', { title: str(p.title) }), note);
    case 'reward_refused': return out(t('notif.reward_refused', { title: str(p.title) }), note);
    case 'badge_unlocked': return out(t('notif.badge_unlocked', { name: str(p.name) }));
    case 'level_up': return out(t('notif.level_up', { to: num(p.to), name: str(p.name) }));
    case 'message_new': return out(t('notif.message_new'), [str(p.from), str(p.preview)].filter(Boolean).join(' : '));
    case 'delegation_proposed': case 'delegation_accepted': case 'delegation_refused': case 'delegation_cancelled':
      return out(t(`notif.${n.type}`, { from: str(p.fromName), to: str(p.toName), title: str(p.title) }));
    case 'mission_missed': {
      const v = { title: str(p.title), child: str(p.childName), rank: num(p.rank), coins: num(p.coins) };
      if (p.step === 'decided') return out(t(v.coins ? 'notif.missed.decided' : 'notif.missed.decidedNone', v));
      if (role === 'parent') {
        return out(t(p.step === 'parent' ? 'notif.missed.parent.decide' : p.step === 'coins' && v.coins ? 'notif.missed.parent.coins' : 'notif.missed.parent.warning', v));
      }
      return out(t(p.step === 'reminder' ? 'notif.missed.reminder' : p.step === 'warning' ? 'notif.missed.warning'
        : p.step === 'coins' ? (v.coins ? 'notif.missed.coins' : 'notif.missed.coinsNone') : 'notif.missed.parent', v));
    }
    case 'system':
      if (p.event === 'adjustment') {
        const parts = [num(p.coins) ? `${num(p.coins)} 🪙` : '', num(p.xp) ? `${num(p.xp)} ⚡` : ''].filter(Boolean).join(' + ');
        return out(t(p.direction === 'debit' ? 'notif.adjust_debit' : 'notif.adjust_credit', { amount: parts }), str(p.reason));
      }
      if (p.event === 'birthday_bonus') return out(t('bday.notifBonus', { coins: num(p.coins), xp: num(p.xp) }));
      if (p.event === 'alert' && typeof p.code === 'string' && dict[`alert.${p.code}`]) return out(t(`alert.${p.code}`));
      return out(t('notif.other'));
    case 'family_event':
      switch (p.event) {
        case 'goal_created': return out(t('notif.goal.created', { title: str(p.title), coins: num(p.coins) }));
        case 'goal_reached': return out(t(role === 'parent' ? 'notif.goal.reachedParent' : 'notif.goal.reached', { title: str(p.title) }));
        case 'goal_given': return out(t('notif.goal.given', { title: str(p.title) }));
        case 'goal_cancelled': return out(t('notif.goal.cancelled', { title: str(p.title) }));
        case 'goal_expired': return out(t('notif.goal.expired', { title: str(p.title) }));
        case 'birthday_today':
          return out(t(typeof p.age === 'number' && p.age > 0 ? 'bday.notifTodayAge' : 'bday.notifToday', { name: str(p.name), age: num(p.age) }));
        case 'birthday_gift': return out(t('bday.notifGift', { name: str(p.fromName), coins: num(p.coins) }), str(p.message));
        case 'weekly_summary': return out(t('bilan.notif'));
        case 'agenda_reminder':
          return out(t(p.when === 'hour' ? 'notif.agenda.hour' : 'notif.agenda.eve',
            { title: str(p.title), time: typeof p.time === 'string' && p.time ? p.time : t('agenda.allDay') }), typeof p.place === 'string' && p.place ? `📍 ${p.place}` : '');
        case 'app_update':
          return out(t(p.kind === 'mobile' ? 'notif.appUpdate.mobile' : p.kind === 'tablet' ? 'notif.appUpdate.tablet' : 'notif.appUpdate.tv', { v: str(p.version) }));
        default: return out(t('notif.family_event'));
      }
    default: return out(t('notif.other'));
  }
}

/** Page ouverte quand on touche la notification (même choix que la cloche de l'appli web). */
function target(type: string, p: Payload, role: 'parent' | 'child'): string {
  if (type === 'family_event' && p.goalId) return role === 'parent' ? '/boutique?vue=objectifs' : '/boutique';
  if (type === 'family_event' && p.event === 'agenda_reminder') return '/agenda';
  if (type === 'family_event' && p.event === 'app_update') return p.kind === 'mobile' ? '/appli' : '/tele';
  if (type === 'family_event' && p.event === 'weekly_summary') return `/bilan?semaine=${String(p.from)}`;
  if (type === 'system' && typeof p.event === 'string' && p.event.startsWith('alert')) return '/sauvegardes';
  if (type === 'message_new') return '/messages';
  if (role === 'parent') {
    return type === 'mission_submitted' || type === 'mission_missed' || type.startsWith('delegation_') ? '/valider' : type === 'reward_requested' ? '/boutique' : '/notifications';
  }
  if (type.startsWith('reward_')) return '/boutique';
  if (type === 'badge_unlocked' || type === 'level_up') return '/badges';
  if (type === 'system') return '/historique?vue=pieces';
  return '/notifications';
}

/** Mode calme de la nuit (réglage de la télé, 📺 Télé) : « HH:MM » de début et de fin, la fin pouvant être le lendemain. */
export function isQuiet(nowHhmm: string, from: string, to: string): boolean {
  if (from === to) return false;
  return from < to ? nowHhmm >= from && nowHhmm < to : nowHhmm >= from || nowHhmm < to;
}
