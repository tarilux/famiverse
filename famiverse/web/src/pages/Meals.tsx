import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, type Ingredient, type MenuDay, type Recipe, type RecipeCategory, type RecipeInput, type ShoppingItem } from '../api';
import { Alert, Confirm, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import { useSession } from '../session';

/**
 * Repas et courses (décisions de Papa du 11 déc. 2026) : menu de la semaine (midi et soir, rempli par les parents),
 * carnet de recettes (parents et enfants de 9 ans et plus), liste de courses (parents ; les enfants la voient).
 */

const CATS: RecipeCategory[] = ['starter', 'main', 'dessert', 'drink', 'pastry', 'other'];
export const CAT_ICON: Record<RecipeCategory, string> = { starter: '🥗', main: '🍲', dessert: '🍮', drink: '🥤', pastry: '🥐', other: '🍽️' };
const UNITS = ['g', 'kg', 'ml', 'l', 'c. à s.', 'c. à c.', 'pièce', 'sachet', 'boîte', 'botte'];
type Slot = 'lunch' | 'dinner';
type Msg = { kind: 'ok' | 'error'; text: string } | null;

const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const qtyText = (i: Pick<Ingredient, 'qty' | 'unit'>) => (i.qty === null ? (i.unit ?? '') : `${String(i.qty).replace('.', ',')}${i.unit ? ` ${i.unit}` : ''}`);
export const ingredientText = (i: Ingredient) => [qtyText(i), i.name].filter(Boolean).join(' · ');
const minutesText = (m: number) => {
  const ar = document.documentElement.lang === 'ar';
  const [h, mn] = ar ? ['س', 'د'] : ['h', 'min'];
  return m < 60 ? `${m} ${mn}` : `${Math.floor(m / 60)} ${h}${m % 60 ? ` ${String(m % 60).padStart(2, '0')}${ar ? ` ${mn}` : ''}` : ''}`;
};

function useDayText() {
  const { locale } = useI18n();
  return useMemo(() => {
    const loc = locale === 'ar' ? 'ar-MA-u-nu-latn' : 'fr-FR';
    const day = new Intl.DateTimeFormat(loc, { weekday: 'long', day: 'numeric', month: 'long' });
    const short = new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'long' });
    const at = (d: string) => new Date(`${d}T12:00:00`);
    const cap = (x: string) => x.charAt(0).toLocaleUpperCase() + x.slice(1); // « Lundi 7 décembre », pas « Lundi 7 Décembre »
    return { day: (d: string) => cap(day.format(at(d))), short: (d: string) => short.format(at(d)) };
  }, [locale]);
}

/** Bandeau de l'accueil : ce qu'on mange aujourd'hui. */
export function MenuStrip() {
  const { t } = useI18n();
  const [day, setDay] = useState<MenuDay | null>(null);
  useEffect(() => { void api.menu().then((r) => setDay(r.days.find((d) => d.date === r.today) ?? null)).catch(() => undefined); }, []);
  if (!day || (!day.lunch && !day.dinner)) return null;
  return (
    <Link to="/repas" className="card clickable stack" style={{ gap: 6, textDecoration: 'none', color: 'inherit' }}>
      <b>🍽️ {t('meal.todayTitle')}</b>
      {day.lunch && <span>☀️ {t('meal.lunch')} · <b dir="auto">{day.lunch.title}</b></span>}
      {day.dinner && <span>🌙 {t('meal.dinner')} · <b dir="auto">{day.dinner.title}</b></span>}
    </Link>
  );
}

// ---------------------------------------------------------------- Page
const TABS = ['menu', 'recettes', 'courses'] as const;
type Tab = typeof TABS[number];

export function MealsPage() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const tab: Tab = (TABS as readonly string[]).includes(params.get('vue') ?? '') ? (params.get('vue') as Tab) : 'menu';
  const [msg, setMsg] = useState<Msg>(null);
  const [openRecipe, setOpenRecipe] = useState<number | null>(null);
  const [recipesVersion, setRecipesVersion] = useState(0);
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row"><Link className="btn ghost small" to="/">{t('common.back')}</Link><h1 style={{ margin: 0 }}>🍽️ {t('meal.title')}</h1></div>
      <div className="segmented" role="tablist">
        {TABS.map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''}
            onClick={() => { setMsg(null); setParams({ vue: k }, { replace: true }); }}>{t(`meal.tab.${k}`)}</button>
        ))}
      </div>
      <Alert kind={msg?.kind ?? 'ok'}>{msg?.text}</Alert>
      {tab === 'menu' && <MenuTab setMsg={setMsg} onRecipe={setOpenRecipe} />}
      {tab === 'recettes' && <RecipesTab setMsg={setMsg} onRecipe={setOpenRecipe} version={recipesVersion} />}
      {tab === 'courses' && <ShoppingTab setMsg={setMsg} />}
      {openRecipe !== null && (
        <RecipeDetail id={openRecipe} onClose={() => setOpenRecipe(null)} setMsg={setMsg} onChanged={() => setRecipesVersion((v) => v + 1)} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Menu
function MenuTab({ setMsg, onRecipe }: { setMsg: (m: Msg) => void; onRecipe: (id: number) => void }) {
  const { t } = useI18n();
  const errText = useErrorText();
  const dt = useDayText();
  const [week, setWeek] = useState<string | undefined>(undefined);
  const [data, setData] = useState<{ today: string; week: string; days: MenuDay[]; canEdit: boolean } | null>(null);
  const [edit, setEdit] = useState<{ date: string; slot: Slot; cell: MenuDay['lunch'] } | null>(null);
  const [proposal, setProposal] = useState(false);
  const load = () => api.menu(week).then(setData).catch((e) => setMsg({ kind: 'error', text: errText(e) }));
  useEffect(() => { void load(); }, [week]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return null;
  const printIt = () => api.printMenu(data.week).then(() => setMsg({ kind: 'ok', text: t('meal.printed') })).catch((e) => setMsg({ kind: 'error', text: errText(e) }));

  const cell = (d: MenuDay, slot: Slot) => {
    const c = d[slot];
    return (
      <div className="meal-slot">
        <span className="meal-slot-label">{slot === 'lunch' ? '☀️' : '🌙'} {t(`meal.${slot}`)}</span>
        {c && !c.free ? <button type="button" className="link-btn" dir="auto" onClick={() => onRecipe(c.recipeId!)}>📖 {c.title}</button>
          : <span dir="auto" className={c ? '' : 'dim'}>{c ? c.title : '—'}</span>}
        {data.canEdit && <button type="button" className="btn ghost small" aria-label={t('meal.editMeal')} title={t('meal.editMeal')}
          onClick={() => setEdit({ date: d.date, slot, cell: c })}>✏️</button>}
      </div>
    );
  };

  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <button className="btn ghost small" aria-label={t('meal.prevWeek')} onClick={() => setWeek(addDays(data.week, -7))}>‹</button>
        <b>{t('meal.weekOf', { from: dt.short(data.week), to: dt.short(addDays(data.week, 6)) })}</b>
        <button className="btn ghost small" aria-label={t('meal.nextWeek')} onClick={() => setWeek(addDays(data.week, 7))}>›</button>
      </div>
      {data.canEdit && (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button className="btn gold" onClick={() => setProposal(true)}>🛒 {t('meal.toShopping')}</button>
          <button className="btn ghost" onClick={() => void printIt()}>🖨️ {t('meal.printMenu')}</button>
        </div>
      )}
      {data.days.map((d) => (
        <section key={d.date} className={`card stack meal-day${d.date === data.today ? ' today' : ''}`} style={{ gap: 6 }}>
          <b>{d.date === data.today ? `${t('agenda.today')} · ` : ''}{dt.day(d.date)}</b>
          {cell(d, 'lunch')}
          {cell(d, 'dinner')}
        </section>
      ))}
      {edit && (
        <MealPicker date={edit.date} slot={edit.slot} cell={edit.cell} onCancel={() => setEdit(null)}
          onSaved={(days) => { setData({ ...data, days }); setEdit(null); }} />
      )}
      {proposal && <ShoppingProposal week={data.week} onClose={() => setProposal(false)}
        onAdded={(n) => { setProposal(false); setMsg({ kind: 'ok', text: t('meal.addedToShopping', { n }) }); }} />}
    </div>
  );
}

function MealPicker({ date, slot, cell, onCancel, onSaved }: {
  date: string; slot: Slot; cell: MenuDay['lunch']; onCancel: () => void; onSaved: (days: MenuDay[]) => void;
}) {
  const { t } = useI18n();
  const errText = useErrorText();
  const dt = useDayText();
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [mode, setMode] = useState<'recipe' | 'text'>(cell?.free ? 'text' : 'recipe');
  const [recipeId, setRecipeId] = useState<number | null>(cell && !cell.free ? cell.recipeId : null);
  const [text, setText] = useState(cell?.free ? cell.title : '');
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void api.recipes().then((r) => setRecipes(r.recipes)).catch(() => undefined); }, []);
  const shown = recipes.filter((r) => r.title.toLowerCase().includes(search.trim().toLowerCase()));
  const save = async (clear = false) => {
    setError(null);
    try {
      const body = clear ? { date, slot, text: null } : mode === 'recipe' ? { date, slot, recipeId } : { date, slot, text: text.trim() };
      if (!clear && mode === 'recipe' && !recipeId) { setError(t('meal.pickRecipe')); return; }
      if (!clear && mode === 'text' && !text.trim()) { setError(t('meal.writeText')); return; }
      onSaved((await api.setMeal(body)).days);
    } catch (e) { setError(errText(e)); }
  };
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <form className="card narrow stack" style={{ gap: 10 }} onSubmit={(e: FormEvent) => { e.preventDefault(); void save(); }}>
        <b>{slot === 'lunch' ? '☀️' : '🌙'} {t(`meal.${slot}`)} · {dt.day(date)}</b>
        <div className="segmented">
          <button type="button" className={mode === 'recipe' ? 'on' : ''} onClick={() => setMode('recipe')}>📖 {t('meal.fromRecipe')}</button>
          <button type="button" className={mode === 'text' ? 'on' : ''} onClick={() => setMode('text')}>✍️ {t('meal.freeText')}</button>
        </div>
        {mode === 'recipe' ? (
          <>
            {recipes.length === 0 ? <p className="dim" style={{ margin: 0 }}>{t('meal.noRecipe')}</p> : (
              <>
                <input className="input" dir="auto" value={search} placeholder={t('meal.search')} onChange={(e) => setSearch(e.target.value)} />
                <div className="stack meal-pick-list" style={{ gap: 6 }}>
                  {shown.map((r) => (
                    <button key={r.id} type="button" className={`lib-item ${recipeId === r.id ? 'selected' : ''}`} aria-pressed={recipeId === r.id}
                      onClick={() => setRecipeId(r.id)} dir="auto">{CAT_ICON[r.category]} {r.title}</button>
                  ))}
                </div>
              </>
            )}
          </>
        ) : (
          <input className="input" dir="auto" maxLength={80} value={text} placeholder={t('meal.freeTextPh')} onChange={(e) => setText(e.target.value)} autoFocus />
        )}
        <Alert kind="error">{error}</Alert>
        <div className="row" style={{ justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
          {cell && <button type="button" className="btn ghost" onClick={() => void save(true)}>{t('meal.clear')}</button>}
          <button type="button" className="btn ghost" onClick={onCancel}>{t('common.cancel')}</button>
          <button className="btn gold">{t('common.save')}</button>
        </div>
      </form>
    </div>
  );
}

/** Ingrédients des recettes de la semaine, regroupés : le parent décoche ce qu'il a déjà. */
function ShoppingProposal({ week, onClose, onAdded }: { week: string; onClose: () => void; onAdded: (n: number) => void }) {
  const { t } = useI18n();
  const errText = useErrorText();
  const [items, setItems] = useState<(Ingredient & { from: string[]; on: boolean })[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void api.menuShopping(week).then((r) => setItems(r.items.map((i) => ({ ...i, on: true })))).catch((e) => setError(errText(e))); }, [week]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = items?.filter((i) => i.on) ?? [];
  const add = async () => {
    try {
      await api.addShopping(chosen.map(({ qty, unit, name }) => ({ qty, unit, name })), 'menu');
      onAdded(chosen.length);
    } catch (e) { setError(errText(e)); }
  };
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="card narrow stack" style={{ gap: 10 }}>
        <b>🛒 {t('meal.proposalTitle')}</b>
        <span className="dim small">{t('meal.proposalHelp')}</span>
        {items?.length === 0 && <p className="dim" style={{ margin: 0 }}>{t('meal.proposalEmpty')}</p>}
        <div className="stack meal-pick-list" style={{ gap: 6 }}>
          {items?.map((i, n) => (
            <label key={n} className="check">
              <input type="checkbox" checked={i.on} onChange={(e) => setItems(items.map((x, k) => (k === n ? { ...x, on: e.target.checked } : x)))} />
              <span className="stack" style={{ gap: 0 }}><b dir="auto">{ingredientText(i)}</b><span className="dim small" dir="auto">{i.from.join(', ')}</span></span>
            </label>
          ))}
        </div>
        <Alert kind="error">{error}</Alert>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn ghost" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn gold" disabled={!chosen.length} onClick={() => void add()}>{t('meal.addN', { n: chosen.length })}</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Recettes
function RecipesTab({ setMsg, onRecipe, version }: { setMsg: (m: Msg) => void; onRecipe: (id: number) => void; version: number }) {
  const { t } = useI18n();
  const errText = useErrorText();
  const [data, setData] = useState<{ recipes: Recipe[]; canAdd: boolean; minAge: number } | null>(null);
  const [cat, setCat] = useState<RecipeCategory | null>(null);
  const [form, setForm] = useState(false);
  const load = () => api.recipes().then(setData).catch((e) => setMsg({ kind: 'error', text: errText(e) }));
  useEffect(() => { void load(); }, [version]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return null;
  const shown = data.recipes.filter((r) => !cat || r.category === cat);
  return (
    <div className="stack" style={{ gap: 10 }}>
      {data.canAdd ? <div><button className="btn gold" onClick={() => setForm(true)}>＋ {t('meal.newRecipe')}</button></div>
        : <p className="dim small" style={{ margin: 0 }}>{t('meal.tooYoung', { n: data.minAge })}</p>}
      <div className="row" style={{ gap: 6 }}>
        <button type="button" className={`day ${cat === null ? 'on' : ''}`} onClick={() => setCat(null)}>{t('meal.allCats')}</button>
        {CATS.map((c) => <button key={c} type="button" className={`day ${cat === c ? 'on' : ''}`} onClick={() => setCat(c)}>{CAT_ICON[c]} {t(`meal.cat.${c}`)}</button>)}
      </div>
      {shown.length === 0 && <p className="dim">{t('meal.noRecipe')}</p>}
      {shown.map((r) => (
        <button key={r.id} type="button" className="card clickable row" style={{ justifyContent: 'space-between', textAlign: 'start', color: 'inherit', font: 'inherit' }}
          onClick={() => onRecipe(r.id)}>
          <b dir="auto">{CAT_ICON[r.category]} {r.title}</b>
          <span className="dim small">{[r.servings ? `👥 ${r.servings}` : '', r.prepMinutes ? `⏱️ ${minutesText(r.prepMinutes)}` : ''].filter(Boolean).join(' · ')}</span>
        </button>
      ))}
      {form && <RecipeForm recipe={null} onCancel={() => setForm(false)} onSaved={() => { setForm(false); setMsg({ kind: 'ok', text: t('meal.recipeSaved') }); void load(); }} />}
    </div>
  );
}

function RecipeDetail({ id, onClose, setMsg, onChanged }: { id: number; onClose: () => void; setMsg: (m: Msg) => void; onChanged: () => void }) {
  const { t } = useI18n();
  const { user } = useSession();
  const errText = useErrorText();
  const [r, setR] = useState<Recipe | null>(null);
  const [edit, setEdit] = useState(false);
  const [remove, setRemove] = useState(false);
  const load = () => api.recipe(id).then((x) => setR(x.recipe)).catch((e) => { setMsg({ kind: 'error', text: errText(e) }); onClose(); });
  useEffect(() => { void load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!r) return null;
  if (edit) return <RecipeForm recipe={r} onCancel={() => setEdit(false)} onSaved={() => { setEdit(false); setMsg({ kind: 'ok', text: t('meal.recipeSaved') }); onChanged(); void load(); }} />;
  const canPrint = user?.role === 'parent' || !!user?.permissions?.['print.request'];
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="card narrow stack" style={{ gap: 10 }}>
        <h2 style={{ margin: 0 }} dir="auto">{CAT_ICON[r.category]} {r.title}</h2>
        <span className="dim small">{[t(`meal.cat.${r.category}`), r.servings ? `👥 ${t('meal.persons', { n: r.servings })}` : '',
          r.prepMinutes ? `⏱️ ${minutesText(r.prepMinutes)}` : ''].filter(Boolean).join(' · ')}{r.archived ? ` · ${t('meal.archived')}` : ''}</span>
        {!!r.ingredients?.length && (<><b>{t('meal.ingredients')}</b>
          <ul style={{ margin: 0, paddingInlineStart: 20 }}>{r.ingredients.map((i, n) => <li key={n} dir="auto">{ingredientText(i)}</li>)}</ul></>)}
        {!!r.steps?.length && (<><b>{t('meal.steps')}</b>
          <ol style={{ margin: 0, paddingInlineStart: 20 }}>{r.steps.map((s, n) => <li key={n} dir="auto" style={{ whiteSpace: 'pre-wrap' }}>{s}</li>)}</ol></>)}
        <span className="dim small">{t('agenda.addedBy', { name: r.createdBy.name })}</span>
        <div className="row" style={{ justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
          {r.canEdit && !r.archived && <button className="btn ghost small" onClick={() => setRemove(true)}>{t('meal.removeRecipe')}</button>}
          {r.canEdit && !r.archived && <button className="btn ghost small" onClick={() => setEdit(true)}>{t('agenda.edit')}</button>}
          {canPrint && <button className="btn ghost small" onClick={() => void api.printRecipe(r.id).then(() => { setMsg({ kind: 'ok', text: t('meal.printed') }); onClose(); })
            .catch((e) => { setMsg({ kind: 'error', text: errText(e) }); onClose(); })}>🖨️ {t('meal.print')}</button>}
          <button className="btn gold small" onClick={onClose}>{t('common.close')}</button>
        </div>
      </div>
      {remove && <Confirm message={t('meal.removeConfirm', { title: r.title })} onCancel={() => setRemove(false)}
        onConfirm={() => void api.archiveRecipe(r.id).then(() => { setMsg({ kind: 'ok', text: t('meal.recipeRemoved') }); onChanged(); onClose(); })
          .catch((e) => { setMsg({ kind: 'error', text: errText(e) }); onClose(); })} />}
    </div>
  );
}

type IngRow = { qty: string; unit: string; name: string };
function RecipeForm({ recipe, onCancel, onSaved }: { recipe: Recipe | null; onCancel: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const errText = useErrorText();
  const [f, setF] = useState(() => ({
    title: recipe?.title ?? '', category: recipe?.category ?? ('main' as RecipeCategory),
    servings: recipe?.servings ? String(recipe.servings) : '', prep: recipe?.prepMinutes ? String(recipe.prepMinutes) : '',
    ingredients: (recipe?.ingredients?.length ? recipe.ingredients.map((i) => ({ qty: i.qty === null ? '' : String(i.qty), unit: i.unit ?? '', name: i.name }))
      : [{ qty: '', unit: '', name: '' }]) as IngRow[],
    steps: recipe?.steps?.length ? [...recipe.steps] : [''],
  }));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const setIng = (n: number, patch: Partial<IngRow>) => setF({ ...f, ingredients: f.ingredients.map((x, k) => (k === n ? { ...x, ...patch } : x)) });

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const body: RecipeInput = {
      title: f.title.trim(), category: f.category, servings: f.servings ? Number(f.servings) : null, prepMinutes: f.prep ? Number(f.prep) : null,
      ingredients: f.ingredients.filter((i) => i.name.trim()).map((i) => ({ qty: i.qty ? Number(i.qty.replace(',', '.')) : null, unit: i.unit.trim() || null, name: i.name.trim() })),
      steps: f.steps.map((s) => s.trim()).filter(Boolean),
    };
    if (body.ingredients.some((i) => i.qty !== null && !(i.qty > 0))) { setError(t('meal.badQty')); return; }
    setBusy(true);
    try {
      if (recipe) await api.updateRecipe(recipe.id, body); else await api.createRecipe(body);
      onSaved();
    } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <form className="card stack agenda-form" style={{ gap: 12 }} onSubmit={save}>
        <h2 style={{ margin: 0 }}>{recipe ? t('meal.editRecipe') : t('meal.newRecipe')}</h2>
        <label className="field"><span>{t('meal.f.title')}</span>
          <input className="input" dir="auto" required maxLength={80} value={f.title} placeholder={t('meal.f.titlePh')} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
        <div className="field"><span className="dim">{t('meal.f.category')}</span>
          <div className="row" style={{ gap: 6 }}>
            {CATS.map((c) => <button key={c} type="button" className={`day ${f.category === c ? 'on' : ''}`} aria-pressed={f.category === c}
              onClick={() => setF({ ...f, category: c })}>{CAT_ICON[c]} {t(`meal.cat.${c}`)}</button>)}
          </div>
        </div>
        <div className="grid2">
          <label className="field"><span>{t('meal.f.servings')}</span>
            <input className="input" type="number" min={1} max={50} value={f.servings} onChange={(e) => setF({ ...f, servings: e.target.value })} /></label>
          <label className="field"><span>{t('meal.f.prep')}</span>
            <input className="input" type="number" min={1} max={1440} value={f.prep} onChange={(e) => setF({ ...f, prep: e.target.value })} /></label>
        </div>
        <div className="field"><span className="dim">{t('meal.ingredients')}</span>
          <datalist id="meal-units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
          <div className="stack" style={{ gap: 6 }}>
            {f.ingredients.map((i, n) => (
              <div key={n} className="ing-row">
                <input className="input" inputMode="decimal" aria-label={t('meal.f.qty')} placeholder={t('meal.f.qty')} value={i.qty} onChange={(e) => setIng(n, { qty: e.target.value })} />
                <input className="input" list="meal-units" maxLength={12} aria-label={t('meal.f.unit')} placeholder={t('meal.f.unit')} value={i.unit} onChange={(e) => setIng(n, { unit: e.target.value })} />
                <input className="input" dir="auto" maxLength={60} aria-label={t('meal.f.ingredient')} placeholder={t('meal.f.ingredientPh')} value={i.name} onChange={(e) => setIng(n, { name: e.target.value })} />
                <button type="button" className="btn ghost small" aria-label={t('meal.f.removeLine')} onClick={() => setF({ ...f, ingredients: f.ingredients.filter((_, k) => k !== n) })}>✕</button>
              </div>
            ))}
            <div><button type="button" className="btn ghost small" onClick={() => setF({ ...f, ingredients: [...f.ingredients, { qty: '', unit: '', name: '' }] })}>＋ {t('meal.f.addIngredient')}</button></div>
          </div>
        </div>
        <div className="field"><span className="dim">{t('meal.steps')}</span>
          <div className="stack" style={{ gap: 6 }}>
            {f.steps.map((s, n) => (
              <div key={n} className="row" style={{ gap: 6, alignItems: 'flex-start', flexWrap: 'nowrap' }}>
                <b style={{ paddingTop: 10 }}>{n + 1}.</b>
                <textarea className="input" dir="auto" rows={2} maxLength={500} style={{ flex: 1 }} value={s}
                  onChange={(e) => setF({ ...f, steps: f.steps.map((x, k) => (k === n ? e.target.value : x)) })} />
                <button type="button" className="btn ghost small" aria-label={t('meal.f.removeLine')} onClick={() => setF({ ...f, steps: f.steps.filter((_, k) => k !== n) })}>✕</button>
              </div>
            ))}
            <div><button type="button" className="btn ghost small" onClick={() => setF({ ...f, steps: [...f.steps, ''] })}>＋ {t('meal.f.addStep')}</button></div>
          </div>
        </div>
        <Alert kind="error">{error}</Alert>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn ghost" onClick={onCancel}>{t('common.cancel')}</button>
          <button className="btn gold" disabled={busy}>{recipe ? t('common.save') : t('meal.addRecipe')}</button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- Courses
function ShoppingTab({ setMsg }: { setMsg: (m: Msg) => void }) {
  const { t } = useI18n();
  const errText = useErrorText();
  const [items, setItems] = useState<ShoppingItem[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [f, setF] = useState({ qty: '', unit: '', name: '' });
  const [clear, setClear] = useState(false);
  const run = (p: Promise<{ items: ShoppingItem[] }>) => p.then((r) => setItems(r.items)).catch((e) => setMsg({ kind: 'error', text: errText(e) }));
  useEffect(() => { void api.shopping().then((r) => { setItems(r.items); setCanEdit(r.canEdit); }).catch((e) => setMsg({ kind: 'error', text: errText(e) })); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!items) return null;
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!f.name.trim()) return;
    const qty = f.qty ? Number(f.qty.replace(',', '.')) : null;
    if (qty !== null && !(qty > 0)) { setMsg({ kind: 'error', text: t('meal.badQty') }); return; }
    void run(api.addShopping([{ qty, unit: f.unit.trim() || null, name: f.name.trim() }])).then(() => setF({ qty: '', unit: '', name: '' }));
  };
  const checked = items.filter((i) => i.checked).length;
  return (
    <div className="stack" style={{ gap: 10 }}>
      {canEdit ? (
        <form className="card ing-row" onSubmit={add}>
          <input className="input" inputMode="decimal" aria-label={t('meal.f.qty')} placeholder={t('meal.f.qty')} value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} />
          <input className="input" list="meal-units-s" maxLength={12} aria-label={t('meal.f.unit')} placeholder={t('meal.f.unit')} value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} />
          <input className="input" dir="auto" maxLength={60} required aria-label={t('meal.f.ingredient')} placeholder={t('meal.shopPh')} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <button className="btn gold small">＋</button>
          <datalist id="meal-units-s">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
        </form>
      ) : <p className="dim small" style={{ margin: 0 }}>{t('meal.shopParents')}</p>}
      {canEdit && (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button className="btn ghost" onClick={() => void api.printShopping().then(() => setMsg({ kind: 'ok', text: t('meal.printed') })).catch((e) => setMsg({ kind: 'error', text: errText(e) }))}>🖨️ {t('meal.printList')}</button>
          {checked > 0 && <button className="btn ghost" onClick={() => setClear(true)}>🧹 {t('meal.clearChecked', { n: checked })}</button>}
        </div>
      )}
      {items.length === 0 && <p className="dim">{t('meal.shopEmpty')}</p>}
      <div className="card stack" style={{ gap: 4, display: items.length ? undefined : 'none' }}>
        {items.map((i) => (
          <div key={i.id} className={`shop-item${i.checked ? ' done' : ''}`}>
            {canEdit ? (
              <label className="check" style={{ flex: 1 }}>
                <input type="checkbox" checked={i.checked} onChange={(e) => void run(api.checkShopping(i.id, e.target.checked))} />
                <span dir="auto">{ingredientText(i)}</span>
              </label>
            ) : <span style={{ flex: 1 }} dir="auto">{i.checked ? '✓ ' : '• '}{ingredientText(i)}</span>}
            {i.source === 'menu' && <span className="dim small" title={t('meal.fromMenu')}>📖</span>}
            {canEdit && <button type="button" className="btn ghost small" aria-label={t('meal.removeItem')} onClick={() => void run(api.removeShopping(i.id))}>✕</button>}
          </div>
        ))}
      </div>
      {clear && <Confirm message={t('meal.clearConfirm', { n: checked })} onCancel={() => setClear(false)}
        onConfirm={() => { setClear(false); void run(api.clearShopping()); }} />}
    </div>
  );
}
