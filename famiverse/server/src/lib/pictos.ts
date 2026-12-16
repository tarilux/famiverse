/**
 * Pictogrammes des missions (V1.2) : pour les moins de 9 ans, chaque mission s'affiche avec une grosse image.
 * Le parent peut choisir le pictogramme ; sinon il est proposé ici d'après le titre (français ou arabe), puis la catégorie.
 */
const RULES: [RegExp, string][] = [
  [/dent|أسنان|سنان/i, '🪥'],
  [/douche|bain|laver le corps|استحمام|حمام/i, '🛁'],
  [/mains|savon|يدي|يدين|اليد/i, '🧼'],
  [/cheveux|coiff|شعر/i, '💇'],
  [/habill|vêtement|vetement|linge|ملابس|غسيل/i, '👕'],
  [/chaussure|حذاء/i, '👟'],
  [/\blit\b|سرير/i, '🛏️'],
  [/jouet|ألعاب|لعب/i, '🧸'],
  [/chambre|غرفة/i, '🧹'],
  [/devoir|واجب/i, '📝'],
  [/lire|lecture|livre|قراءة|كتاب/i, '📖'],
  [/cartable|sac d|محفظ|حقيب/i, '🎒'],
  [/couvert|table|مائدة/i, '🍽️'],
  [/vaisselle|أواني|صحون/i, '🍽️'],
  [/poubelle|déchet|dechet|قمامة|زبالة/i, '🗑️'],
  [/animal|chat|chien|nourrir|حيوان|قط|كلب/i, '🐾'],
  [/plante|arros|نبات|سقي/i, '🪴'],
  [/aspirateur|balai|ménage|menage|nettoy|تنظيف|مكنس/i, '🧹'],
  [/manger|repas|petit[- ]déjeuner|أكل|فطور|غداء|عشاء/i, '🥣'],
  [/dormir|coucher|sieste|نوم|ينام/i, '😴'],
  [/sport|courir|vélo|velo|رياضة|جري/i, '⚽'],
  [/musique|piano|موسيقى/i, '🎵'],
  [/dessin|colori|رسم|تلوين/i, '🎨'],
  [/aider|aide|مساعدة|ساعد/i, '🤝'],
  [/merci|gentil|poli|شكر|لطيف/i, '💛'],
  [/eau|boire|ماء|شرب/i, '💧'],
];
const BY_CATEGORY: Record<string, string> = { tidying: '🧸', hygiene: '🧼', school: '📚', household: '🏠', kindness: '💛' };

export function suggestPicto(title: Record<string, string> | null, categoryCode: string | null): string {
  const text = title ? Object.values(title).join(' ') : '';
  for (const [re, p] of RULES) if (re.test(text)) return p;
  return (categoryCode && BY_CATEGORY[categoryCode]) || '⭐';
}
