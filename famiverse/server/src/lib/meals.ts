import { addDays, isoWeekday } from './dates.js';
import type { Block, TicketSpec } from './print/render.js';

/** Repas et courses (décisions de Papa du 11 déc. 2026). */
export type Loc = 'fr' | 'ar';
export type RecipeCategory = 'starter' | 'main' | 'dessert' | 'drink' | 'pastry' | 'other';
export type Slot = 'lunch' | 'dinner';
export interface Ingredient { qty: number | null; unit: string | null; name: string }

/** Lundi de la semaine d'une date. */
export const weekStart = (date: string) => addDays(date, 1 - isoWeekday(date));

/** Clé de regroupement : minuscules, sans accents, espaces simplifiés (« Tomates » = « tomates »). */
export const normName = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
const round = (n: number) => Math.round(n * 100) / 100;

/** Poids et volumes (décision de Papa du 11 déc. 2026) : g ↔ kg et ml ↔ l s'additionnent ; les autres unités restent à part. */
const UNITS: Record<string, ['mass' | 'vol', number]> = {
  g: ['mass', 1], gr: ['mass', 1], gramme: ['mass', 1], grammes: ['mass', 1], kg: ['mass', 1000], kilo: ['mass', 1000], kilos: ['mass', 1000],
  'غ': ['mass', 1], 'غرام': ['mass', 1], 'كغ': ['mass', 1000], 'كلغ': ['mass', 1000], 'كيلو': ['mass', 1000],
  ml: ['vol', 1], cl: ['vol', 10], dl: ['vol', 100], l: ['vol', 1000], litre: ['vol', 1000], litres: ['vol', 1000],
  'مل': ['vol', 1], 'ل': ['vol', 1000], 'لتر': ['vol', 1000],
};
const unitOf = (u: string | null) => (u ? UNITS[normName(u).replace(/\.$/, '')] ?? null : null);
const key = (i: Pick<Ingredient, 'name' | 'unit'>) => `${normName(i.name)}|${unitOf(i.unit)?.[0] ?? normName(i.unit ?? '')}`;

/**
 * Additionne deux quantités du même article. Même unité : simple addition. Poids ou volumes d'unités différentes :
 * converti, puis écrit en kg / l à partir de 1 000 g / 1 000 ml, sinon en g / ml (en arabe si la première unité est en arabe).
 */
export function addQty(a: { qty: number; unit: string | null }, b: { qty: number; unit: string | null }): { qty: number; unit: string | null } {
  const ua = unitOf(a.unit), ub = unitOf(b.unit);
  if (normName(a.unit ?? '') === normName(b.unit ?? '') || !ua || !ub || ua[0] !== ub[0]) return { qty: round(a.qty + b.qty), unit: a.unit };
  const base = a.qty * ua[1] + b.qty * ub[1];
  const ar = /\p{Script=Arabic}/u.test(a.unit ?? '');
  const big = base >= 1000;
  const unit = ua[0] === 'mass' ? (big ? (ar ? 'كغ' : 'kg') : (ar ? 'غ' : 'g')) : (big ? (ar ? 'ل' : 'l') : (ar ? 'مل' : 'ml'));
  return { qty: round(big ? base / 1000 : base), unit };
}

/**
 * Regroupe les mêmes ingrédients (même nom, même unité, ou g ↔ kg et ml ↔ l) : les quantités s'additionnent.
 * Un ingrédient sans quantité (« sel ») n'apparaît qu'une fois.
 */
export function aggregate(list: (Ingredient & { from?: string })[]): (Ingredient & { from: string[] })[] {
  const out = new Map<string, Ingredient & { from: string[] }>();
  for (const i of list) {
    const k = key(i);
    const cur = out.get(k);
    if (!cur) { out.set(k, { qty: i.qty, unit: i.unit, name: i.name.trim(), from: i.from ? [i.from] : [] }); continue; }
    if (cur.qty !== null && i.qty !== null) Object.assign(cur, addQty({ qty: cur.qty, unit: cur.unit }, { qty: i.qty, unit: i.unit }));
    else if (cur.qty === null && i.qty !== null) { cur.qty = i.qty; cur.unit = i.unit; }
    if (i.from && !cur.from.includes(i.from)) cur.from.push(i.from);
  }
  return [...out.values()];
}

/** Article à ajouter à la liste : fusionné avec un article identique pas encore coché, sinon nouveau. */
export function mergeKey(i: Pick<Ingredient, 'name' | 'unit'>): string { return key(i); }

export const qtyText = (i: Pick<Ingredient, 'qty' | 'unit'>) =>
  i.qty === null ? (i.unit ?? '') : `${String(i.qty).replace('.', ',')}${i.unit ? ` ${i.unit}` : ''}`;
export const itemText = (i: Ingredient) => [qtyText(i), i.name].filter(Boolean).join(' · ');

// ---------------------------------------------------------------- Tickets
const L = {
  fr: {
    shopping: '🛒 Liste de courses', menu: '🍽️ Menu de la semaine', lunch: 'Midi', dinner: 'Soir', ingredients: 'Ingrédients', steps: 'Étapes',
    empty: 'Rien à acheter.', weekOf: (a: string, b: string) => `du ${a} au ${b}`, persons: (n: number) => `${n} pers.`, nothing: '—',
    cat: { starter: 'Entrée', main: 'Plat', dessert: 'Dessert', drink: 'Boisson', pastry: 'Pâtisserie', other: 'Autre' } as Record<RecipeCategory, string>,
  },
  ar: {
    shopping: '🛒 قائمة المشتريات', menu: '🍽️ قائمة طعام الأسبوع', lunch: 'الغداء', dinner: 'العشاء', ingredients: 'المكونات', steps: 'الخطوات',
    empty: 'لا شيء للشراء.', weekOf: (a: string, b: string) => `من ${a} إلى ${b}`, persons: (n: number) => `${n} أشخاص`, nothing: '—',
    cat: { starter: 'مقبلات', main: 'طبق رئيسي', dessert: 'تحلية', drink: 'مشروب', pastry: 'حلويات', other: 'أخرى' } as Record<RecipeCategory, string>,
  },
};
const fmt = (loc: Loc, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(loc === 'ar' ? 'ar-MA-u-nu-latn' : 'fr-FR', { ...o, timeZone: 'UTC' });
const at = (d: string) => new Date(`${d}T12:00:00Z`);
export const minutesText = (m: number, loc: Loc = 'fr') => {
  const [h, mn] = loc === 'ar' ? ['س', 'د'] : ['h', 'min'];
  return m < 60 ? `${m} ${mn}` : `${Math.floor(m / 60)} ${h}${m % 60 ? ` ${String(m % 60).padStart(2, '0')}${loc === 'ar' ? ` ${mn}` : ''}` : ''}`;
};
/**
 * Ligne écrite par la famille sur un ticket en arabe : paragraphe « riche », dont le sens suit sa première lettre
 * (comme à l'écran), pour qu'un ingrédient écrit en français ne soit pas mélangé (« 3,5 kg · Poulet »).
 */
const line = (loc: Loc, text: string, size: number, extra: { check?: boolean; marker?: string } = {}): Block =>
  loc === 'ar' ? { t: 'rich', runs: [{ text }], size, ...extra }
    : extra.check !== undefined ? { t: 'check', text, checked: extra.check }
      : { t: 'text', text: extra.marker ? `${extra.marker} ${text}` : text };

export function shoppingTicket(items: Ingredient[], loc: Loc, today: string): TicketSpec {
  const l = L[loc];
  const blocks: Block[] = [{ t: 'title', text: l.shopping }, { t: 'small', text: fmt(loc, { dateStyle: 'long' }).format(at(today)) }, { t: 'divider' }];
  if (!items.length) blocks.push({ t: 'text', text: l.empty });
  for (const i of items) blocks.push(line(loc, itemText(i), 26, { check: false }));
  return { header: true, rtl: loc === 'ar', blocks };
}

export function menuTicket(week: string, days: { date: string; lunch: string | null; dinner: string | null }[], loc: Loc): TicketSpec {
  const l = L[loc];
  const short = fmt(loc, { day: 'numeric', month: 'long' });
  const dayName = fmt(loc, { weekday: 'long', day: 'numeric' });
  const blocks: Block[] = [{ t: 'title', text: l.menu }, { t: 'small', text: l.weekOf(short.format(at(week)), short.format(at(addDays(week, 6)))) }, { t: 'divider' }];
  for (const d of days) {
    blocks.push({ t: 'heading', text: dayName.format(at(d.date)) });
    blocks.push({ t: 'row', label: l.lunch, value: d.lunch ?? l.nothing });
    blocks.push({ t: 'row', label: l.dinner, value: d.dinner ?? l.nothing });
  }
  return { header: true, rtl: loc === 'ar', blocks };
}

export function recipeTicket(r: { title: string; category: RecipeCategory; servings: number | null; prep_minutes: number | null; ingredients: Ingredient[]; steps: string[] }, loc: Loc): TicketSpec {
  const l = L[loc];
  const info = [l.cat[r.category], r.servings ? `👥 ${l.persons(r.servings)}` : '', r.prep_minutes ? `⏱️ ${minutesText(r.prep_minutes, loc)}` : ''].filter(Boolean).join(' · ');
  const blocks: Block[] = [{ t: 'title', text: r.title }, { t: 'small', text: info }, { t: 'divider' }];
  if (r.ingredients.length) {
    blocks.push({ t: 'heading', text: l.ingredients });
    for (const i of r.ingredients) blocks.push(line(loc, itemText(i), 25, { marker: '•' }));
  }
  if (r.steps.length) {
    blocks.push({ t: 'heading', text: l.steps });
    r.steps.forEach((s, n) => blocks.push(line(loc, s, 25, { marker: `${n + 1}.` })));
  }
  return { header: true, rtl: loc === 'ar', blocks };
}
