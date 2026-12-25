import type { DB } from '../../db.js';
import { todayIn } from '../age.js';
import { characterBlock } from '../character/index.js';
import { ensureOccurrences } from '../occurrences.js';
import { familyTimezone, levelFor } from '../profiles.js';
import { localMidnightUtc, addDays } from '../dates.js';
import type { Block, TicketSpec } from './render.js';

/** Textes imprimés (dans la langue de l'enfant). */
const T = {
  fr: {
    missionsOf: 'Mes missions', progressOf: 'Ma progression', progress: '{done} / {total} faites', noMission: 'Aucune mission aujourd’hui 🎉',
    level: 'Niveau {n} · {name}', toNext: 'Encore {n} XP pour le niveau suivant', maxLevel: 'Niveau maximum atteint 🏆',
    message: 'Message de {name}', rewards: 'Récompenses', pending: 'En attente : {title}', next: 'Plus que {n} 🪙 pour « {title} »',
    canBuy: 'Tu peux déjà demander « {title} » 🎁', missions: 'Missions', habits: 'Habitudes', balance: 'Mon solde', coins: 'Pièces', xp: 'XP',
    today: 'Gains du jour', none: 'Rien encore aujourd’hui', goodDay: 'Bonne journée !', earned: 'Total gagné depuis le début : {n} 🪙',
    moment: { morning: 'matin', after_school: 'après l’école', evening: 'soir', bedtime: 'avant de se coucher' } as Record<string, string>,
    test: 'Test d’impression', testLine: 'Si tu lis ceci, l’imprimante fonctionne ✔️', density: 'Densité', cut: 'Coupe automatique', yes: 'oui', no: 'non',
  },
  ar: {
    missionsOf: 'مهامي', progressOf: 'تقدّمي', progress: '{done} / {total} منجزة', noMission: 'لا توجد مهام اليوم 🎉',
    level: 'المستوى {n} · {name}', toNext: 'بقي {n} نقطة خبرة للمستوى التالي', maxLevel: 'وصلت إلى أعلى مستوى 🏆',
    message: 'رسالة من {name}', rewards: 'المكافآت', pending: 'قيد الانتظار: {title}', next: 'بقي {n} 🪙 من أجل « {title} »',
    canBuy: 'يمكنك الآن طلب « {title} » 🎁', missions: 'المهام', habits: 'العادات', balance: 'رصيدي', coins: 'القطع', xp: 'الخبرة',
    today: 'مكاسب اليوم', none: 'لا شيء بعد اليوم', goodDay: 'يومًا سعيدًا!', earned: 'المجموع منذ البداية: {n} 🪙',
    moment: { morning: 'صباحًا', after_school: 'بعد المدرسة', evening: 'مساءً', bedtime: 'قبل النوم' } as Record<string, string>,
    test: 'تجربة الطباعة', testLine: 'إذا قرأت هذا، فالطابعة تعمل ✔️', density: 'الكثافة', cut: 'القطع التلقائي', yes: 'نعم', no: 'لا',
  },
};
type Locale = keyof typeof T;
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));
const pick = (json: string | null, loc: Locale) => {
  if (!json) return '';
  const o = JSON.parse(json) as Record<string, string>;
  return o[loc] || o.fr || Object.values(o)[0] || '';
};
const dateLabel = (date: string, loc: Locale) => {
  const s = new Intl.DateTimeFormat(loc === 'ar' ? 'ar-MA-u-nu-latn' : 'fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${date}T12:00:00Z`));
  return s.charAt(0).toUpperCase() + s.slice(1);
};

interface ChildRow { id: number; family_id: number; first_name: string; locale: Locale }
function child(db: DB, childId: number): ChildRow {
  return db.prepare("SELECT id, family_id, first_name, locale FROM user WHERE id = ? AND role = 'child'").get(childId) as ChildRow;
}

/** Le jour a-t-il des missions pour cet enfant ? (pour l'impression automatique) */
export function dayOccurrences(db: DB, childId: number, date: string) {
  return db.prepare(`SELECT o.title_snapshot, o.status, t.kind, t.moment AS day_moment FROM occurrence o JOIN task t ON t.id = o.task_id
      WHERE o.child_id = ? AND o.scheduled_date = ? AND o.status NOT IN ('cancelled','excused')
      ORDER BY t.kind = 'habit', CASE t.moment WHEN 'morning' THEN 1 WHEN 'after_school' THEN 2 WHEN 'evening' THEN 3 WHEN 'bedtime' THEN 4 ELSE 5 END, o.id`)
    .all(childId, date) as { title_snapshot: string; status: string; kind: 'mission' | 'habit'; day_moment: string | null }[];
}

function levelBlocks(db: DB, childId: number, tx: (typeof T)[Locale], loc: Locale): Block[] {
  const xp = (db.prepare('SELECT xp_total FROM child_balance WHERE child_id = ?').get(childId) as { xp_total: number } | undefined)?.xp_total ?? 0;
  const lv = levelFor(db, xp);
  const name = lv.name[loc] || lv.name.fr;
  if (lv.nextThreshold === null) return [{ t: 'text', text: fill(tx.level, { n: lv.number, name }) }, { t: 'small', text: tx.maxLevel }];
  return [{ t: 'bar', value: (xp - lv.xpThreshold) / (lv.nextThreshold - lv.xpThreshold), label: fill(tx.level, { n: lv.number, name }) },
    { t: 'small', text: fill(tx.toNext, { n: lv.nextThreshold - xp }) }];
}

/** Ticket de missions : prénom, date, progression, message du parent, missions du jour à cocher, récompenses à venir. */
export function missionTicket(db: DB, childId: number, opts: { date?: string; note?: string | null; noteBy?: string | null; dataDir?: string } = {}): TicketSpec {
  const c = child(db, childId);
  const loc: Locale = c.locale === 'ar' ? 'ar' : 'fr';
  const tx = T[loc];
  const tz = familyTimezone(db, c.family_id);
  const date = opts.date ?? todayIn(tz);
  ensureOccurrences(db, c.family_id, date, date);
  const occs = dayOccurrences(db, childId, date);
  const done = occs.filter((o) => o.status === 'validated' || o.status === 'submitted').length;

  const blocks: Block[] = [
    ...(opts.dataDir ? characterBlock(db, opts.dataDir, childId) : []),
    { t: 'title', text: c.first_name },
    { t: 'subtitle', text: dateLabel(date, loc) },
  ];
  if (occs.length) blocks.push({ t: 'center', text: fill(tx.progress, { done, total: occs.length }) });
  blocks.push(...levelBlocks(db, childId, tx, loc));

  // Message du parent : celui donné à l'impression, sinon le dernier message encore visible.
  let note = opts.note ?? null, by = opts.noteBy ?? null;
  if (!note) {
    const m = db.prepare(`SELECT m.content, a.first_name FROM message_recipient r JOIN message m ON m.id = r.message_id JOIN user a ON a.id = m.author_id
        WHERE r.recipient_id = ? AND (m.expires_at IS NULL OR m.expires_at >= ?) ORDER BY m.id DESC LIMIT 1`).get(childId, todayIn(tz)) as
      { content: string; first_name: string } | undefined;
    if (m) { note = m.content; by = m.first_name; }
  }
  if (note) blocks.push({ t: 'heading', text: by ? fill(tx.message, { name: by }) : '✉️' }, { t: 'quote', text: note });

  blocks.push({ t: 'divider' });
  if (!occs.length) blocks.push({ t: 'center', text: tx.noMission });
  for (const kind of ['mission', 'habit'] as const) {
    const list = occs.filter((o) => o.kind === kind);
    if (!list.length) continue;
    blocks.push({ t: 'heading', text: kind === 'mission' ? tx.missions : tx.habits });
    for (const o of list) {
      blocks.push({ t: 'check', text: pick(o.title_snapshot, loc), checked: o.status === 'validated' || o.status === 'submitted',
        note: o.day_moment ? tx.moment[o.day_moment] : undefined });
    }
  }

  // Récompenses à venir : demandes en attente, puis le prochain objectif (ou une récompense déjà accessible).
  const coins = (db.prepare('SELECT coins_balance FROM child_balance WHERE child_id = ?').get(childId) as { coins_balance: number } | undefined)?.coins_balance ?? 0;
  const pending = db.prepare("SELECT title_snapshot, cost_snapshot FROM reward_request WHERE child_id = ? AND status = 'pending' ORDER BY id").all(childId) as
    { title_snapshot: string; cost_snapshot: number }[];
  const reserved = pending.reduce((s, p) => s + p.cost_snapshot, 0);
  const avail = coins - reserved;
  const next = db.prepare(`SELECT title, cost_coins FROM reward WHERE family_id = ? AND active = 1 AND archived_at IS NULL AND cost_coins > ?
      ORDER BY cost_coins LIMIT 1`).get(c.family_id, avail) as { title: string; cost_coins: number } | undefined;
  const affordable = db.prepare(`SELECT title FROM reward WHERE family_id = ? AND active = 1 AND archived_at IS NULL AND cost_coins <= ? AND cost_coins > 0
      ORDER BY cost_coins DESC LIMIT 1`).get(c.family_id, avail) as { title: string } | undefined;
  const rw: Block[] = pending.map((p) => ({ t: 'small' as const, text: fill(tx.pending, { title: pick(p.title_snapshot, loc) }) }));
  if (affordable) rw.push({ t: 'small', text: fill(tx.canBuy, { title: pick(affordable.title, loc) }) });
  if (next) rw.push({ t: 'small', text: fill(tx.next, { n: next.cost_coins - avail, title: pick(next.title, loc) }) });
  if (rw.length) blocks.push({ t: 'divider' }, { t: 'heading', text: `🎁 ${tx.rewards}` }, ...rw);
  blocks.push({ t: 'space', h: 10 }, { t: 'center', text: tx.goodDay });
  return { header: true, rtl: loc === 'ar', blocks };
}

/** Ticket de progression : solde actuel, gains de la journée (XP, pièces), niveau. */
export function progressTicket(db: DB, childId: number, opts: { date?: string } = {}): TicketSpec {
  const c = child(db, childId);
  const loc: Locale = c.locale === 'ar' ? 'ar' : 'fr';
  const tx = T[loc];
  const tz = familyTimezone(db, c.family_id);
  const date = opts.date ?? todayIn(tz);
  const bal = (db.prepare('SELECT xp_total, coins_balance, coins_earned_total FROM child_balance WHERE child_id = ?').get(childId) as
    { xp_total: number; coins_balance: number; coins_earned_total: number } | undefined) ?? { xp_total: 0, coins_balance: 0, coins_earned_total: 0 };
  const day = db.prepare(`SELECT currency, SUM(CASE direction WHEN 'credit' THEN amount ELSE -amount END) AS net FROM ledger_entry
      WHERE child_id = ? AND created_at >= ? AND created_at < ? GROUP BY currency`)
    .all(childId, localMidnightUtc(date, tz), localMidnightUtc(addDays(date, 1), tz)) as { currency: 'xp' | 'coins'; net: number }[];
  const net = (cur: 'xp' | 'coins') => day.find((d) => d.currency === cur)?.net ?? 0;
  const sign = (n: number) => (n > 0 ? `+${n}` : String(n));
  const blocks: Block[] = [
    { t: 'title', text: c.first_name },
    { t: 'subtitle', text: `${tx.progressOf} · ${dateLabel(date, loc)}` },
    { t: 'heading', text: tx.balance },
    { t: 'row', label: `🪙 ${tx.coins}`, value: String(bal.coins_balance), bold: true },
    { t: 'row', label: `⚡ ${tx.xp}`, value: String(bal.xp_total), bold: true },
    { t: 'small', text: fill(tx.earned, { n: bal.coins_earned_total }) },
    ...levelBlocks(db, childId, tx, loc),
    { t: 'divider' },
    { t: 'heading', text: tx.today },
  ];
  if (!net('coins') && !net('xp')) blocks.push({ t: 'text', text: tx.none });
  else blocks.push({ t: 'row', label: `🪙 ${tx.coins}`, value: sign(net('coins')) }, { t: 'row', label: `⚡ ${tx.xp}`, value: sign(net('xp')) });
  blocks.push({ t: 'space', h: 10 }, { t: 'center', text: tx.goodDay });
  return { header: true, rtl: loc === 'ar', blocks };
}

/** Ticket d'essai (réglages de l'imprimante) : français, arabe, emojis, cases, barre. */
export function testTicket(settings: { density: string; autoCut: boolean }): TicketSpec {
  const f = T.fr, a = T.ar;
  return {
    header: true, rtl: false,
    blocks: [
      { t: 'title', text: f.test }, { t: 'text', text: f.testLine }, { t: 'text', text: `${a.test} — مرحبا 🌟` },
      { t: 'check', text: 'Faire son lit 🛏️', checked: true }, { t: 'check', text: 'Lire 10 minutes 📚', checked: false },
      { t: 'bar', value: 0.6, label: '60 %' },
      { t: 'row', label: f.density, value: ({ light: 'claire', normal: 'normale', dark: 'foncée' } as Record<string, string>)[settings.density] ?? settings.density }, { t: 'row', label: f.cut, value: settings.autoCut ? f.yes : f.no },
    ],
  };
}

/** Textes du ticket de départ d'un enfant invité. */
const GUEST_T = {
  fr: {
    bravo: 'Bravo {name} !', thanks: 'Merci pour ta visite 💜', stay: 'Séjour du {from} au {to}',
    done: 'Missions réussies', coins: 'Pièces gagnées', xp: 'XP gagnés',
    proud: 'Tu as été formidable, on est fiers de toi ! 🌟', encourage: 'Merci d’avoir joué avec nous, tu feras encore mieux la prochaine fois ! 💪',
    back: 'Reviens vite nous voir !',
  },
  ar: {
    bravo: 'أحسنت يا {name}!', thanks: 'شكرًا على زيارتك 💜', stay: 'الإقامة من {from} إلى {to}',
    done: 'المهام الناجحة', coins: 'القطع المكتسبة', xp: 'نقاط الخبرة المكتسبة',
    proud: 'كنت رائعًا، نحن فخورون بك! 🌟', encourage: 'شكرًا لأنك لعبت معنا، ستفعل أفضل في المرة القادمة! 💪',
    back: 'عد لزيارتنا قريبًا!',
  },
};

/** Ticket « Bravo » (ou d'encouragement) remis à l'enfant invité avant son départ. */
export function guestTicket(db: DB, childId: number, stay: { date_from: string; date_to: string }): TicketSpec {
  const c = child(db, childId);
  const loc: Locale = c.locale === 'ar' ? 'ar' : 'fr';
  const tx = GUEST_T[loc];
  const tz = familyTimezone(db, c.family_id);
  const from = localMidnightUtc(stay.date_from, tz), to = localMidnightUtc(addDays(stay.date_to, 1), tz);
  const done = (db.prepare(`SELECT COUNT(*) AS n FROM occurrence WHERE child_id = ? AND status = 'validated' AND scheduled_date BETWEEN ? AND ?`)
    .get(childId, stay.date_from, stay.date_to) as { n: number }).n;
  const sum = (cur: 'coins' | 'xp') => (db.prepare(`SELECT COALESCE(SUM(CASE direction WHEN 'credit' THEN amount ELSE 0 END), 0) AS n FROM ledger_entry
      WHERE child_id = ? AND currency = ? AND created_at >= ? AND created_at < ?`).get(childId, cur, from, to) as { n: number }).n;
  const short = (d: string) => new Intl.DateTimeFormat(loc === 'ar' ? 'ar-MA-u-nu-latn' : 'fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' })
    .format(new Date(`${d}T12:00:00Z`));
  const blocks: Block[] = [
    { t: 'title', text: fill(tx.bravo, { name: c.first_name }) },
    { t: 'subtitle', text: tx.thanks },
    { t: 'small', text: fill(tx.stay, { from: short(stay.date_from), to: short(stay.date_to) }) },
    { t: 'divider' },
    { t: 'row', label: `✅ ${tx.done}`, value: String(done), bold: true },
    { t: 'row', label: `🪙 ${tx.coins}`, value: String(sum('coins')), bold: true },
    { t: 'row', label: `⚡ ${tx.xp}`, value: String(sum('xp')), bold: true },
    ...levelBlocks(db, childId, T[loc], loc),
    { t: 'divider' },
    { t: 'text', text: done > 0 ? tx.proud : tx.encourage },
    { t: 'space', h: 10 }, { t: 'center', text: tx.back },
  ];
  return { header: true, rtl: loc === 'ar', blocks };
}
