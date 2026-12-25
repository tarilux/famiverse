// Client de l'API FAMIVERSE. Le serveur est la seule source de vérité : l'interface n'affiche que ce qu'il renvoie.

import type { Character } from './character/engine';
import type { RichOp } from './components/rich';

export type Locale = 'fr' | 'ar';
export type AgeBand = 'little_explorer' | 'young_adventurer' | 'confirmed_explorer' | 'great_strategist' | 'young_adult';
export type Permission = 'pin.change' | 'avatar.change' | 'photo.upload' | 'print.request';
export interface Crop { x: number; y: number; zoom: number }

export type Text = Record<string, string>;
export type Recurrence = { type: 'once' } | { type: 'daily' } | { type: 'weekly'; days: number[] };
export type GoalStatus = 'open' | 'reached' | 'given' | 'cancelled' | 'expired';
/** Récompense collective. coins (par enfant) : parents seulement ; mine : la part de l'enfant connecté. */
export interface Goal {
  id: number; title: Text; targetCoins: number; collected: number; deadline: string | null; status: GoalStatus;
  createdAt: string; closedAt: string | null; children: { id: number; name: string; coins?: number }[]; mine?: number;
}
export interface Pause {
  id: number; from: string; to: string; reason: string | null; kind: PauseKind; children: { id: number; name: string }[];
  /** Pause partielle (21 déc. 2026) : certaines missions continuent ; la liste n'est envoyée qu'aux parents. */
  partial: boolean; keep: { id: number; title: Text }[];
}
export type OccStatus = 'planned' | 'submitted' | 'validated' | 'rejected' | 'excused' | 'cancelled' | 'missed';

export interface Category { id: number; code: string | null; name: Text; icon: string | null; isLibrary: boolean }
export interface Template {
  id: number; kind: 'mission' | 'habit'; isLibrary: boolean; categoryId: number | null; title: Text; description: Text | null;
  coins: number; xp: number; suggestedMinAge: number | null; suggestedMaxAge: number | null; tags: string[];
}
export interface Task {
  id: number; kind: 'mission' | 'habit'; templateId: number | null; title: Text; description: Text | null; categoryId: number | null;
  coins: number; xp: number; tags: string[]; recurrence: Recurrence; startDate: string; endDate: string | null; dueTime: string | null;
  dayMoment: string | null; weeklyTarget: number | null; autoValidate: boolean; status: 'active' | 'suspended' | 'archived'; suspendedUntil: string | null;
  childIds: number[]; createdAt: string;
  /** V1.2 : facultative (pas de pénalité), pictogramme choisi (null = proposé), pictogramme proposé, photo. */
  optional: boolean; picto: string | null; pictoSuggested: string; photoUrl: string | null;
  /** « L'oubli compte » (décision de Papa, 17 déc. 2026). */
  countsMissed: boolean;
}
export interface Occurrence {
  id: number; taskId: number; kind: 'mission' | 'habit'; childId: number; childName: string; date: string; dueAt: string | null;
  dayMoment: string | null; weeklyTarget: number | null; title: Text; categoryId: number | null; coinsPlanned: number; xpPlanned: number;
  coinsAwarded: number | null; xpAwarded: number | null; status: OccStatus; submittedAt: string | null; decidedAt: string | null;
  decisionNote: string | null;
  /** Mission reçue d'un frère ou d'une sœur (pièces déjà doublées). */
  delegated: boolean;
  /** Délégation en cours (proposée) ou acceptée liée à cette mission. */
  delegation: { id: number; status: 'proposed' | 'accepted'; fromChildId: number; fromName: string; toChildId: number; toName: string } | null;
  /** Offre « pièces multipliées » appliquée (pièces prévues déjà augmentées). */
  offer: { id: number; title: Text; multiplier: number } | null;
  /** Pièces que gagnerait un frère ou une sœur qui la reçoit. */
  delegateCoins: number;
  /** V1.2 : facultative ce jour-là (mission facultative ou jour d'anniversaire), pictogramme et photo. */
  optional: boolean; picto: string; photoUrl: string | null;
  /** L'oubli compte pour cette tâche ; notDone : pas faite, sans oubli (l'oubli ne compte pas). */
  countsMissed: boolean; notDone: boolean; childUndo: boolean;
  /** Espace Lecture : chapitre d'un livre (null pour une mission ordinaire). */
  bookId: number | null; chapter: number | null;
}
/** Anniversaires (V1.2). */
export interface UpcomingBirthday { key: string; name: string; relation: string | null; date: string; inDays: number; age: number | null; userId: number | null; isChild: boolean }
export type AgendaCategory = 'health' | 'school' | 'sport' | 'outing' | 'other';
export interface AgendaEvent {
  id: number; title: string; category: AgendaCategory; place: string | null; note: string | null; date: string;
  startTime: string | null; endTime: string | null; repeat: 'none' | 'weekly' | 'monthly'; weekdays: number[] | null; until: string | null; endDate: string | null;
  remindEve: boolean; remindHour: boolean; countdown: boolean; parentsOnly: boolean;
  persons: { id: number; name: string }[]; createdBy: { id: number; name: string }; canEdit: boolean;
}
export interface AgendaInput {
  title: string; category: AgendaCategory; place: string | null; note: string | null; date: string; startTime: string | null; endTime: string | null;
  repeat: 'none' | 'weekly' | 'monthly'; weekdays?: number[]; until: string | null; endDate: string | null; remindEve: boolean; remindHour: boolean;
  countdown: boolean; parentsOnly: boolean; personIds: number[];
}
export interface AgendaPage {
  today: string; from: string; to: string; canAdd: boolean; minAge: number; members: { id: number; name: string; role: 'parent' | 'child' }[];
  items: { date: string; event: AgendaEvent }[];
  birthdays: { date: string; name: string; relation: string | null; age: number | null; isChild: boolean }[];
  periods: { kind: 'school_holiday' | 'public_holiday' | 'family_off'; label: Text; from: string; to: string }[];
  pauses: { id: number; kind: PauseKind; from: string; to: string; reason: string | null; partial: boolean; children: string[] }[];
  offers: { id: number; title: Text; date: string }[];
}
export interface Countdown { key: string; kind: 'event' | 'school_holiday' | 'birthday'; title: string; date: string; inDays: number; eventId?: number }
export type RecipeCategory = 'starter' | 'main' | 'dessert' | 'drink' | 'pastry' | 'other';
export interface Ingredient { qty: number | null; unit: string | null; name: string }
export interface Recipe {
  id: number; title: string; category: RecipeCategory; servings: number | null; prepMinutes: number | null;
  ingredients?: Ingredient[]; steps?: string[]; createdBy: { id: number; name: string }; canEdit: boolean; archived: boolean;
}
export interface RecipeInput { title: string; category: RecipeCategory; servings: number | null; prepMinutes: number | null; ingredients: Ingredient[]; steps: string[] }
export interface MealCell { recipeId: number | null; title: string; free: boolean }
export interface MenuDay { date: string; lunch: MealCell | null; dinner: MealCell | null }
export interface ShoppingItem { id: number; name: string; qty: number | null; unit: string | null; source: 'manual' | 'menu'; checked: boolean }
export interface Relative { id: number; name: string; relation: string | null; month: number; day: number; year: number | null }
export interface RelativeInput { name: string; relation?: string | null; month: number; day: number; year?: number | null }
export type TvClock = 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';
export type PauseKind = 'vacation' | 'illness' | 'travel' | 'other';
export interface TvSettings {
  message: string | null; messageAt: string | null; darkFrom: string; darkTo: string; quietFrom: string; quietTo: string;
  language: 'alternate' | 'fr' | 'ar'; slideSeconds: number; photos: boolean; offers: boolean; encouragements: boolean; hideCoins: boolean;
  clock: TvClock; hiddenChildren: number[]; wakeCm: 0 | 50 | 70 | 100 | 200;
}
export interface TvDevice {
  id: number; name: string; createdAt: string; lastSeenAt: string | null; revoked: boolean;
  app: { kind: 'tv' | 'tablet'; versionCode: number | null; versionName: string | null } | null;
}
export interface AppLatest { versionCode: number; versionName: string; notes: string }
export interface TvPhoto { id: number; caption: string | null; takenOn: string | null; createdAt: string; url: string }
export interface TvAdmin { tvEnabled: boolean; latest: { tv?: AppLatest | null; tablet: AppLatest | null }; settings: TvSettings; devices: TvDevice[]; bedtimes: { childId: number; firstName: string; bedtime: string | null }[]; photos: TvPhoto[] }
export interface Delegation {
  id: number; status: 'proposed' | 'accepted' | 'refused' | 'withdrawn' | 'cancelled'; occurrenceId: number; newOccurrenceId: number | null;
  fromChildId: number; fromName: string; toChildId: number; toName: string; title: Text; date: string; kind: 'mission' | 'habit';
  coins: number; xp: number; baseCoins: number; newStatus: OccStatus | null; createdAt: string; decidedAt: string | null;
}
export interface Penalty {
  id: number; occurrenceId: number; childId: number; childName: string; title: Text; date: string; month: string; rank: number;
  step: 'reminder' | 'warning' | 'coins' | 'parent'; coinsPlanned: number; coinsTaken: number; others: number; status: 'done' | 'pending_parent' | 'cancelled';
  createdAt: string; decidedAt: string | null; childCoins?: number;
}
export interface Sibling { id: number; firstName: string; avatarKey: string | null; photoUrl: string | null; photoCrop: Crop | null }
/** Espace Lecture (17 déc. 2026). États des chapitres : lu, en attente, à refaire, préparé ; null = pas encore lu. */
export interface BookProgress {
  childId: number; states: ('read' | 'waiting' | 'redo' | 'todo' | null)[]; read: number; waiting: number; waitingId: number | null; next: number | null; nextRedo: boolean;
  coins: number; xp: number; finishedAt: string | null;
}
export interface Book {
  id: number; title: string; chapters: number; coins: number; xp: number; coverUrl: string | null; archived: boolean; createdAt: string;
  childIds: number[]; progress: BookProgress[];
}
export interface BookSummary { chapters: number; coins: number; xp: number; booksFinished: number }
export type BookInput = { title: string; chapters: number; coins: number; xp: number; childIds: number[] };
export type TaskInput = {
  kind?: 'mission' | 'habit'; templateId?: number | null; title: Text; description?: Text | null; categoryId?: number | null;
  coins: number; xp: number; tags?: string[]; recurrence: Recurrence; startDate: string; endDate?: string | null; dueTime?: string | null;
  dayMoment?: DayMoment | null; weeklyTarget?: number | null; autoValidate?: boolean; childIds: number[];
  optional?: boolean; countsMissed?: boolean; picto?: string | null;
};
/** Bilan de la semaine (17 déc. 2026). */
export interface ChildWeek {
  childId: number; firstName: string; days: number; total: number; done: number; pct: number | null; perDay: number;
  coins: number; xp: number; missedDays: number; badges: { name: Text; illustration: string | null }[];
  toReview: { title: Text; done: number; total: number }[];
}
export interface Bilan { today: string; from: string; to: string; until: string; children: ChildWeek[] }
export type DayMoment = 'morning' | 'after_school' | 'evening' | 'bedtime';
export type ExceptionKind = 'skip' | 'rest' | 'postpone';
export interface TaskException { id: number; childId: number | null; date: string; kind: ExceptionKind; postponedTo: string | null; reason: string | null; createdAt: string }

export interface LedgerEntry {
  id: number; currency: 'xp' | 'coins'; direction: 'credit' | 'debit'; amount: number;
  sourceType: 'occurrence' | 'adjustment' | 'reward_request' | 'correction' | 'badge'; sourceId: number | null;
  correctsEntryId: number | null; reason: string | null; createdAt: string; actorName: string | null;
  title: Text | null; date: string | null; correctedBy: number | null;
  /** Pièces offertes pour un anniversaire. */
  gift: { fromName: string; toName: string; message: string | null } | null;
}
export interface LedgerPage { balance: { xp: number; coins: number; coinsEarnedTotal: number }; more: boolean; entries: LedgerEntry[] }

export type BadgeCategory = 'regularity' | 'missions' | 'autonomy' | 'family' | 'savings' | 'special';
export interface BadgeAward { id: number; awardedAt: string; contextYear: number | null; reason: string | null; awardedBy: string | null }
export interface Badge {
  id: number; code: string; category: BadgeCategory; name: Text; description: Text; illustration: string | null;
  automatic: boolean; manualAllowed: boolean; awards: BadgeAward[];
  /** Où en est l'enfant (badges automatiques chiffrés). */
  progress?: { current: number; target: number } | null;
}
export interface Level { number: number; name: Text; xpThreshold: number }

export interface Reward {
  id: number; categoryId: number | null; title: Text; description: Text | null; costCoins: number; active: boolean; archived: boolean;
  /** Boutique des invités (friandises…), séparée de celle de la famille. */
  forGuests: boolean;
  /** Offre en cours : prix réduit (price) et/ou quantité limitée (remaining = exemplaires restants). */
  offer: { id: number; title: Text; price: number | null; quantity: number | null; remaining: number | null; dateTo: string } | null;
}
export type OfferState = 'upcoming' | 'active' | 'finished' | 'stopped';
export interface Offer {
  id: number; kind: 'coins' | 'reward'; title: Text; dateFrom: string; dateTo: string; state: OfferState;
  multiplier: number | null; taskScope: 'all' | 'category' | 'tasks' | null; category: { id: number; name: Text } | null; tasks: { id: number; title: Text }[];
  reward: { id: number; title: Text; costCoins: number; hidden: boolean } | null; price: number | null; quantity: number | null; remaining: number | null;
  children: { id: number; name: string }[]; createdAt: string; stoppedAt: string | null;
}
export interface OfferCreate {
  kind: 'coins' | 'reward'; title: Text; dateFrom: string; dateTo: string; childIds: number[];
  multiplier?: number; taskScope?: 'all' | 'category' | 'tasks'; categoryId?: number | null; taskIds?: number[];
  rewardId?: number; price?: number | null; quantity?: number | null;
}
export type RewardRequestStatus = 'pending' | 'accepted' | 'refused' | 'cancelled';
export interface RewardRequest {
  id: number; rewardId: number; childId: number; childName: string; title: Text; costCoins: number; status: RewardRequestStatus;
  requestedAt: string; decidedAt: string | null; decisionNote: string | null; decidedBy: string | null;
}
export type RewardInput = { title: Text; description?: Text | null; categoryId?: number | null; costCoins: number; forGuests?: boolean };

export interface AppNotification { id: number; type: string; payload: Record<string, unknown>; groupKey: string | null; read: boolean; createdAt: string }

export type ActivityCategory = 'missions' | 'coins' | 'rewards' | 'messages' | 'badges' | 'printing' | 'family';
export interface ActivityEvent {
  id: number; at: string; action: string; category: ActivityCategory;
  actor: { id: number; name: string; role: 'parent' | 'child' } | null;
  children: { id: number; name: string }[];
  title: Text | string | null; text: string | null; data: Record<string, unknown>;
}

export type PrintJobKind = 'mission_ticket' | 'progress_ticket' | 'document' | 'certificate' | 'image';
export interface PrintJob {
  id: number; kind: PrintJobKind; childId: number | null; childName: string | null; status: 'queued' | 'printing' | 'done' | 'failed' | 'cancelled';
  origin: 'manual' | 'auto' | 'reprint'; reprintOf: number | null; requestedBy: string | null; error: string | null;
  createdAt: string; finishedAt: string | null; payload: Record<string, unknown>;
}
export interface PrintSettings { marginSideMm: number; marginBottomMm: number; density: 'light' | 'normal' | 'dark'; feedLines: number; autoCut: boolean }
export interface AutoPrintConfig { time: string; weekdays: number[]; skip_school_holidays: boolean; skip_public_holidays: boolean }
export interface PrintStatus {
  printer: { state: 'ready' | 'absent' | 'simulated' | 'disabled'; target: string };
  settings: PrintSettings;
  auto: { enabled: boolean; config: AutoPrintConfig; lastRunAt: string | null; today: string; todayOff: string | null };
  queued: number;
}
export interface OffPeriod { id: number; kind: 'school_holiday' | 'public_holiday' | 'family_off'; label: Text; startDate: string; endDate: string; source: string | null }

export interface BackupInfo {
  file: string; kind: 'auto' | 'manual' | 'pre_restore' | 'imported'; createdAt: string; createdBy: string | null; size: number; sha256: string;
  appVersion: string; verifiedAt: string | null; verifyResult: 'ok' | 'failed' | null; verifyDetails: Record<string, unknown> | null;
  external: { copiedAt: string; path: string } | { error: string; at: string } | null;
}
export interface BackupsPage {
  backups: BackupInfo[]; journal: Record<string, unknown>[];
  schedule: { enabled: boolean; time: string; keepVersions: number; lastRunAt: string | null };
  external: { configured: boolean; path: string | null; writable: boolean }; running: string | null;
}

export interface Message {
  id: number; content: string; toAll: boolean; expiresOn: string | null; createdAt: string; author: string; expired: boolean;
  read?: boolean; readAt?: string | null; recipients?: { childId: number; name: string; readAt: string | null }[];
}

export interface Profile {
  id: number;
  role: 'parent' | 'child';
  adminLevel?: 'super_admin' | 'admin' | null;
  firstName: string;
  firstNameAr?: string | null;
  locale: Locale;
  avatarKey: string | null;
  photoUrl: string | null;
  photoCrop: Crop | null;
  /** La vraie photo, même quand c'est le personnage qui s'affiche. */
  ownPhoto?: { photoUrl: string | null; photoCrop: Crop | null };
  character?: { made: boolean; shown: boolean };
  displayPrefs?: Record<string, unknown>;
  status?: 'active' | 'disabled' | 'archived';
  archivedAt?: string | null;
  // enfants uniquement
  birthDate?: string;
  age?: number;
  ageBand?: AgeBand;
  ageBandAuto?: AgeBand;
  ageBandOverride?: AgeBand | null;
  balance?: { xp: number; coins: number };
  level?: { number: number; name: Record<string, string>; xpThreshold: number; nextThreshold: number | null };
  permissions?: Record<Permission, boolean>;
  /** Invité (enfant ou parent) : dates du séjour. */
  guest?: { stayId: number; dateFrom: string; dateTo: string; childIds: number[] } | null;
}

/** Créateur de personnage : ce que la personne a créé et les pièces qu'elle a gagnées. */
export interface CharacterState {
  character: Character | null; show: boolean; hasPhoto: boolean; saved: Character[]; owned: string[];
  level: number | null; coins: number | null; fetesUntil: string | null;
}

export type GuestTicket = 'morning' | 'evening' | 'manual';
/** Un enfant du séjour (frères et sœurs : plusieurs par séjour, un seul parent invité — Papa, 20 déc. 2026). */
export type GuestChild = Profile & { modelChildId: number | null; ticketPrintedAt: string | null };
export interface GuestStay {
  id: number; dateFrom: string; dateTo: string; ticket: GuestTicket;
  state: 'upcoming' | 'active' | 'ended'; purgeOn: string; children: GuestChild[]; parent: { id: number; firstName: string; locale: Locale } | null;
}
export interface GuestChildIn { firstName: string; firstNameAr?: string | null; birthDate: string; locale: Locale; avatarKey: string | null; pin: string; modelChildId: number | null }
export interface GuestCreate {
  children: GuestChildIn[];
  parent: { firstName: string; locale: Locale; pin: string } | null;
  dateFrom: string; dateTo: string; ticket: GuestTicket;
}
export interface GuestOcc { id: number; date: string; status: string; title: Text; coins: number; xp: number; submittedAt: string | null }
export interface GuestOverviewChild {
  child: Profile; balance: { xp: number; coins: number };
  level: { number: number; name: Record<string, string>; xpThreshold: number; nextThreshold: number | null };
  pending: GuestOcc[]; today: GuestOcc[];
}
export interface GuestOverview { stay: { dateFrom: string; dateTo: string }; children: GuestOverviewChild[] }

export interface Family { id: number; name: string; defaultLocale: Locale; timezone: string }

export interface AdminOverview {
  family: { name: string; defaultLocale: Locale; timezone: string; createdAt: string };
  counts: { childrenActive: number; childrenOther: number; parents: number; tasks: number; rewards: number; pendingValidations: number; pendingRewards: number };
  system: {
    version: string; uptimeSec: number; node: string;
    storage: { database: number; files: number; prints: number; backups: number };
    disk: { free: number; total: number } | null;
    printer: 'ready' | 'absent' | 'simulated' | 'disabled';
    lastBackup: { file: string; createdAt: string; verifyResult: string | null } | null;
    jobs: { backup: { enabled: boolean; time: string; lastRunAt: string | null }; autoPrint: { enabled: boolean; time: string; lastRunAt: string | null } };
  };
  locked: { id: number; name: string; role: 'parent' | 'child'; until: string; fails: number }[];
  sessions: { id: number; userId: number; name: string; role: 'parent' | 'child'; device: string; createdAt: string; lastSeenAt: string; current: boolean }[];
}
export interface AdminCheck {
  ok: boolean; integrity: string; foreignKeys: number; checkedAt: string;
  balances: { childId: number; name: string; xp: number; coins: number; ledgerXp: number; ledgerCoins: number; ok: boolean }[];
}
export interface HttpsStatus {
  enabled: boolean; port: number | null; hosts: string[]; caName: string | null; caFingerprint: string | null; notAfter: string | null;
}

/** POST qui renvoie une image (aperçu de ticket) : adresse locale à libérer avec URL.revokeObjectURL. */
async function postForImage(url: string, body: unknown): Promise<string> {
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch { throw new ApiError(0, 'network'); }
  if (!res.ok) { const data = await res.json().catch(() => null); throw new ApiError(res.status, data?.error?.code ?? 'generic', data?.error?.details); }
  return URL.createObjectURL(await res.blob());
}

/** Bibliothèques enrichies (V1.1) : exercices et jeux fabriqués par FAMIVERSE. */
export type ActivityTheme = 'animals' | 'fruits' | 'home' | 'school';
export type DotShape = 'star' | 'heart' | 'house' | 'fish' | 'boat' | 'rocket' | 'tree' | 'cat';
export type ActivityLevel = 1 | 2 | 3;
export type ActivityOptions =
  | { type: 'calc'; ops: ('+' | '-' | 'x' | '/')[]; level: ActivityLevel; count: number; solutions: boolean }
  | { type: 'writing'; mode: 'letters' | 'lowercase' | 'digits' | 'custom'; group: 1 | 2 | 3 | 4; text?: string }
  | { type: 'words'; mode: 'missing' | 'shuffle'; theme: ActivityTheme; count: number; solutions: boolean }
  | { type: 'maze'; level: ActivityLevel }
  | { type: 'wordsearch'; level: ActivityLevel; theme: ActivityTheme }
  | { type: 'sudoku'; size: 4 | 6 | 9; level: ActivityLevel; solutions: boolean }
  | { type: 'dots'; shape: DotShape | 'random' };
export type ActivityType = ActivityOptions['type'];
export interface ActivityRequest { options: ActivityOptions; locale: Locale; seed: number; childId?: number | null }

/** Sur la tablette de la maison, la connexion envoie le code de l'écran : le Pi applique alors les heures des enfants. */
const screenHeader = (): Record<string, string> => {
  try {
    const code = localStorage.getItem('famiverse.tablet') === '1' ? localStorage.getItem('famiverse.tablet.code') : null;
    return code ? { Authorization: `TV ${code}` } : {};
  } catch { return {}; }
};
export interface TabletChildAccess {
  childId: number; firstName: string; allowed: boolean; until: string | null; extra: boolean; next: { today: boolean; from: string; to: string } | null;
}
export interface TabletAccess { today: { from: string; to: string; reason: 'week' | 'weekend' | 'vacation' | 'holiday' | 'holiday_eve' }; children: TabletChildAccess[] }

export class ApiError extends Error {
  constructor(public status: number, public code: string, public details?: Record<string, unknown>) {
    super(code);
  }
}

async function request<T>(method: string, url: string, body?: unknown, extra?: Record<string, string>): Promise<T> {
  let res: Response;
  try {
    const isForm = body instanceof FormData;
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: { ...(body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}), ...extra },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'network');
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    const err = data?.error ?? {};
    throw new ApiError(res.status, err.code ?? 'generic', err.details);
  }
  return data as T;
}

export type DocKind = 'list' | 'document' | 'certificate' | 'printable';
export interface ListItem { text: string; done: boolean }
/** Blocs de l'éditeur avancé (V1.1), empilés de haut en bas sur le ticket. */
export type EditorBlock =
  | { type: 'title' | 'heading' | 'text' | 'small' | 'center' | 'bullet'; text: string }
  | { type: 'check'; text: string; checked: boolean }
  | { type: 'quote'; text: string; by?: string }
  | { type: 'row'; label: string; value: string }
  | { type: 'divider' | 'space' }
  | { type: 'image'; imageId: number; caption?: string };
export type EditorBlockType = EditorBlock['type'];
/** Blocs des supports imprimables fournis (format du ticket). */
export type TicketBlock = { t: string; text?: string; checked?: boolean; label?: string; value?: string; by?: string; h?: number };
export interface FamDocument {
  id: number; kind: DocKind; template: boolean; builtIn: boolean; title: Text;
  content: { items?: ListItem[]; text?: string; rich?: RichOp[]; blocks?: EditorBlock[] | Record<string, TicketBlock[]>; reason?: string; date?: string; signedBy?: string; fields?: string[] };
  childId: number | null; childName: string | null; archived: boolean; createdAt: string; updatedAt: string;
  /** Créé par la personne connectée. */
  mine: boolean;
}
export interface DocumentsList { templates: FamDocument[]; documents: FamDocument[]; canCreate: boolean; canPrint: boolean; minAge: number }
export type DocInput = { kind?: 'list' | 'document' | 'certificate'; title: Text; childId: number | null; content: unknown };
export const api = {
  setupStatus: () => request<{ needsSetup: boolean }>('GET', '/api/setup/status'),
  setup: (b: { familyName: string; parentFirstName: string; pin: string; locale: Locale }) =>
    request<{ user: Profile }>('POST', '/api/setup', b),
  profiles: () => request<{ profiles: Profile[] }>('GET', '/api/auth/profiles'),
  login: (userId: number, pin: string) => request<{ user: Profile }>('POST', '/api/auth/login', { userId, pin }, screenHeader()),
  /** Heures de connexion des enfants sur la tablette. */
  tabletAccess: () => request<TabletAccess>('GET', '/api/tablet/access', undefined, screenHeader()),
  tabletSession: () => request<{ limited: boolean; secondsLeft: number | null; until: string | null }>('GET', '/api/tablet/session'),
  tabletExtra: (childIds: number[], mode: 'm30' | 'h1' | 'day' | 'off') => request<{ ok: true }>('POST', '/api/tablet/extra', { childIds, mode }),
  logout: () => request<{ ok: true }>('POST', '/api/auth/logout'),
  me: () => request<{ user: Profile; family: Family }>('GET', '/api/auth/me'),
  updateMe: (b: Partial<{ locale: Locale; avatarKey: string | null; photoCrop: Crop | null; displayPrefs: { theme?: 'auto' | 'light' | 'dark' } }>) =>
    request<{ user: Profile }>('PATCH', '/api/me', b),
  changePin: (currentPin: string, newPin: string) => request<{ ok: true }>('POST', '/api/me/pin', { currentPin, newPin }),
  uploadMyPhoto: (file: File) => { const f = new FormData(); f.append('file', file); return request<{ user: Profile }>('POST', '/api/me/photo', f); },
  character: () => request<CharacterState>('GET', '/api/me/character'),
  saveCharacter: (character: Character) => request<{ user: Profile; state: CharacterState }>('PUT', '/api/me/character', { character }),
  showCharacter: (show: boolean) => request<{ user: Profile }>('POST', '/api/me/character/show', { show }),
  buyCharacterItem: (item: string) => request<{ user: Profile; state: CharacterState }>('POST', '/api/me/character/buy', { item }),
  deleteSavedCharacter: (index: number) => request<CharacterState>('DELETE', `/api/me/character/saved/${index}`),
  setCharacterFetes: (until: string | null) => request<CharacterState>('PUT', '/api/family/character-fetes', { until }),
  deleteMyPhoto: () => request<{ user: Profile }>('DELETE', '/api/me/photo'),

  children: (includeArchived = false) =>
    request<{ children: Profile[] }>('GET', `/api/children?includeArchived=${includeArchived ? 1 : 0}`),
  child: (id: number) => request<{ child: Profile }>('GET', `/api/children/${id}`),
  createChild: (b: { firstName: string; firstNameAr?: string | null; birthDate: string; pin: string; locale: Locale; avatarKey: string | null }) =>
    request<{ child: Profile }>('POST', '/api/children', b),
  updateChild: (id: number, b: Partial<{ firstName: string; firstNameAr: string | null; birthDate: string; locale: Locale; avatarKey: string | null; photoCrop: Crop | null; ageBandOverride: AgeBand | null }>) =>
    request<{ child: Profile }>('PATCH', `/api/children/${id}`, b),
  resetChildPin: (id: number, pin: string) => request<{ ok: true }>('POST', `/api/children/${id}/reset-pin`, { pin }),
  setChildStatus: (id: number, status: 'active' | 'disabled' | 'archived') =>
    request<{ child: Profile }>('POST', `/api/children/${id}/status`, { status }),
  setChildPermissions: (id: number, permissions: Partial<Record<Permission, boolean>>) =>
    request<{ child: Profile }>('PUT', `/api/children/${id}/permissions`, { permissions }),
  uploadChildPhoto: (id: number, file: File) => { const f = new FormData(); f.append('file', file); return request<{ user: Profile }>('POST', `/api/children/${id}/photo`, f); },
  parents: () => request<{ parents: Profile[] }>('GET', '/api/parents'),
  guests: () => request<{ today: string; stays: GuestStay[] }>('GET', '/api/guests'),
  createGuest: (b: GuestCreate) => request<{ stay: GuestStay }>('POST', '/api/guests', b),
  updateGuest: (id: number, b: Partial<{ dateFrom: string; dateTo: string; ticket: GuestTicket; parent: GuestCreate['parent']; parentPin: string }>) =>
    request<{ stay: GuestStay }>('PATCH', `/api/guests/${id}`, b),
  addGuestChild: (id: number, b: GuestChildIn) => request<{ stay: GuestStay; childId: number }>('POST', `/api/guests/${id}/children`, b),
  updateGuestChild: (id: number, childId: number, b: { modelChildId: number | null }) =>
    request<{ stay: GuestStay }>('PATCH', `/api/guests/${id}/children/${childId}`, b),
  printGuestTicket: (id: number, childId?: number) =>
    request<{ jobId: number; jobIds: number[] }>('POST', `/api/guests/${id}/ticket`, childId ? { childId } : {}),
  deleteGuest: (id: number) => request<{ ok: true }>('DELETE', `/api/guests/${id}`),
  guestOverview: () => request<GuestOverview>('GET', '/api/guest/overview'),
  createParent: (b: { firstName: string; firstNameAr?: string | null; pin: string; locale: Locale }) => request<{ parent: Profile }>('POST', '/api/parents', b),
  resetParentPin: (id: number, pin: string) => request<{ ok: true }>('POST', `/api/parents/${id}/reset-pin`, { pin }),
  setParentStatus: (id: number, status: 'active' | 'disabled' | 'archived') => request<{ parent: Profile }>('POST', `/api/parents/${id}/status`, { status }),

  categories: (scope = 'mission') => request<{ categories: Category[] }>('GET', `/api/categories?scope=${scope}`),
  templates: (kind = 'mission') => request<{ templates: Template[] }>('GET', `/api/mission-templates?kind=${kind}`),
  tasks: (kind = 'mission', includeArchived = false) => request<{ tasks: Task[] }>('GET', `/api/tasks?kind=${kind}&includeArchived=${includeArchived ? 1 : 0}`),
  task: (id: number) => request<{ task: Task }>('GET', `/api/tasks/${id}`),
  createTask: (b: TaskInput) => request<{ task: Task }>('POST', '/api/tasks', b),
  updateTask: (id: number, b: Partial<TaskInput>) => request<{ task: Task }>('PATCH', `/api/tasks/${id}`, b),
  books: (includeArchived = false) => request<{ books: Book[]; summary: BookSummary | null }>('GET', `/api/books?includeArchived=${includeArchived ? 1 : 0}`),
  book: (id: number) => request<{ book: Book }>('GET', `/api/books/${id}`),
  createBook: (b: BookInput) => request<{ book: Book }>('POST', '/api/books', b),
  updateBook: (id: number, b: Partial<BookInput>) => request<{ book: Book }>('PATCH', `/api/books/${id}`, b),
  archiveBook: (id: number, archived: boolean) => request<{ book: Book }>('POST', `/api/books/${id}/archive`, { archived }),
  bookNext: (id: number) => request<{ occurrenceId: number; chapter: number }>('POST', `/api/books/${id}/next`, {}),
  uploadBookCover: (id: number, file: File) => { const f = new FormData(); f.append('file', file); return request<{ book: Book }>('POST', `/api/books/${id}/cover`, f); },
  uploadTaskPhoto: (id: number, file: File) => { const f = new FormData(); f.append('file', file); return request<{ task: Task }>('POST', `/api/tasks/${id}/photo`, f); },
  deleteTaskPhoto: (id: number) => request<{ task: Task }>('DELETE', `/api/tasks/${id}/photo`),
  agenda: (from: string, to: string) => request<AgendaPage>('GET', `/api/agenda?from=${from}&to=${to}`),
  agendaToday: () => request<{ today: string; events: AgendaEvent[]; countdowns: Countdown[] }>('GET', '/api/agenda/today'),
  agendaEvent: (id: number) => request<{ event: AgendaEvent }>('GET', `/api/agenda/events/${id}`),
  createAgendaEvent: (b: AgendaInput) => request<{ event: AgendaEvent }>('POST', '/api/agenda/events', b),
  updateAgendaEvent: (id: number, b: AgendaInput) => request<{ event: AgendaEvent }>('PATCH', `/api/agenda/events/${id}`, b),
  deleteAgendaEvent: (id: number) => request<{ ok: true }>('POST', `/api/agenda/events/${id}/delete`, {}),
  skipAgendaDate: (id: number, date: string) => request<{ ok: true }>('POST', `/api/agenda/events/${id}/skip`, { date }),
  recipes: () => request<{ recipes: Recipe[]; canAdd: boolean; minAge: number }>('GET', '/api/meals/recipes'),
  recipe: (id: number) => request<{ recipe: Recipe }>('GET', `/api/meals/recipes/${id}`),
  createRecipe: (b: RecipeInput) => request<{ recipe: Recipe }>('POST', '/api/meals/recipes', b),
  updateRecipe: (id: number, b: RecipeInput) => request<{ recipe: Recipe }>('PATCH', `/api/meals/recipes/${id}`, b),
  archiveRecipe: (id: number) => request<{ ok: true }>('POST', `/api/meals/recipes/${id}/archive`, {}),
  printRecipe: (id: number) => request<{ jobId: number }>('POST', `/api/meals/recipes/${id}/print`, {}),
  menu: (week?: string) => request<{ today: string; week: string; days: MenuDay[]; canEdit: boolean }>('GET', `/api/meals/menu${week ? `?week=${week}` : ''}`),
  setMeal: (b: { date: string; slot: 'lunch' | 'dinner'; recipeId?: number | null; text?: string | null }) => request<{ days: MenuDay[] }>('PUT', '/api/meals/menu', b),
  menuShopping: (week: string) => request<{ week: string; items: (Ingredient & { from: string[] })[] }>('GET', `/api/meals/menu/shopping?week=${week}`),
  printMenu: (week: string) => request<{ jobId: number }>('POST', '/api/meals/menu/print', { week }),
  shopping: () => request<{ items: ShoppingItem[]; canEdit: boolean }>('GET', '/api/meals/shopping'),
  addShopping: (items: Ingredient[], source: 'manual' | 'menu' = 'manual') => request<{ items: ShoppingItem[] }>('POST', '/api/meals/shopping', { items, source }),
  checkShopping: (id: number, checked: boolean) => request<{ items: ShoppingItem[] }>('POST', `/api/meals/shopping/${id}/check`, { checked }),
  removeShopping: (id: number) => request<{ items: ShoppingItem[] }>('POST', `/api/meals/shopping/${id}/remove`, {}),
  clearShopping: () => request<{ items: ShoppingItem[] }>('POST', '/api/meals/shopping/clear-checked', {}),
  printShopping: () => request<{ jobId: number }>('POST', '/api/meals/shopping/print', {}),
  birthdays: () => request<{ today: string; upcoming: UpcomingBirthday[]; relatives: Relative[] }>('GET', '/api/birthdays'),
  createRelative: (b: RelativeInput) => request<{ relative: Relative }>('POST', '/api/birthdays', b),
  updateRelative: (id: number, b: RelativeInput) => request<{ relative: Relative }>('PATCH', `/api/birthdays/${id}`, b),
  archiveRelative: (id: number) => request<{ ok: true }>('POST', `/api/birthdays/${id}/archive`, {}),
  birthdayGift: (b: { toChildId: number; coins: number; message?: string }) => request<{ giftId: number }>('POST', '/api/birthdays/gift', b),

  tvSettings: () => request<TvAdmin>('GET', '/api/tv/settings'),
  mobileApp: () => request<{ latest: { versionCode: number; versionName: string; notes: string; size: number } | null }>('GET', '/api/updates/mobile'),
  saveTvSettings: (b: Partial<Omit<TvSettings, 'messageAt'>>) => request<{ settings: TvSettings }>('PUT', '/api/tv/settings', b),
  saveBedtimes: (bedtimes: { childId: number; bedtime: string | null }[]) => request<{ ok: true }>('PUT', '/api/tv/bedtimes', { bedtimes }),
  pairInfo: (code: string) => request<{ code: string; kind: 'tv' | 'tablet'; expiresAt: string }>('GET', `/api/tv/pair/${code}`),
  pairApprove: (code: string, name: string) => request<{ device: TvDevice }>('POST', `/api/tv/pair/${code}/approve`, { name }),
  createTvDevice: (name: string) => request<{ device: TvDevice; code: string }>('POST', '/api/tv/devices', { name }),
  revokeTvDevice: (id: number) => request<{ ok: true }>('POST', `/api/tv/devices/${id}/revoke`),
  uploadTvPhoto: (file: File) => { const f = new FormData(); f.append('file', file); return request<{ photo: TvPhoto }>('POST', '/api/tv/photos', f); },
  updateTvPhoto: (id: number, b: { caption?: string | null; takenOn?: string | null }) => request<{ photo: TvPhoto }>('PATCH', `/api/tv/photos/${id}`, b),
  deleteTvPhoto: (id: number) => request<{ ok: true }>('DELETE', `/api/tv/photos/${id}`),
  setTaskStatus: (id: number, status: 'active' | 'suspended' | 'archived', until: string | null = null) =>
    request<{ task: Task }>('POST', `/api/tasks/${id}/status`, { status, until }),
  exceptions: (taskId: number) => request<{ exceptions: TaskException[] }>('GET', `/api/tasks/${taskId}/exceptions`),
  addException: (taskId: number, b: { date: string; kind: ExceptionKind; postponedTo?: string | null; childId?: number | null; reason?: string | null }) =>
    request<{ id: number }>('POST', `/api/tasks/${taskId}/exceptions`, b),
  deleteException: (taskId: number, exId: number) => request<{ ok: true }>('DELETE', `/api/tasks/${taskId}/exceptions/${exId}`),
  occurrences: (q: { from?: string; to?: string; childId?: number; status?: OccStatus; kind?: string } = {}) => {
    const p = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
    return request<{ today: string; occurrences: Occurrence[] }>('GET', `/api/occurrences?${p}`);
  },
  pending: () => request<{ occurrences: Occurrence[] }>('GET', '/api/occurrences/pending'),
  unsubmit: (id: number) => request<{ occurrence: Occurrence }>('POST', `/api/occurrences/${id}/unsubmit`),
  submit: (id: number) => request<{ occurrence: Occurrence }>('POST', `/api/occurrences/${id}/submit`),
  // Délégation entre enfants (V1.1)
  delegations: () => request<{ incoming?: Delegation[]; outgoing?: Delegation[]; siblings?: Sibling[]; delegations?: Delegation[] }>('GET', '/api/delegations'),
  delegate: (occurrenceId: number, toChildId: number) => request<{ delegation: Delegation }>('POST', `/api/occurrences/${occurrenceId}/delegate`, { toChildId }),
  bilan: (from?: string) => request<Bilan>('GET', `/api/bilan${from ? `?from=${from}` : ''}`),
  penalties: (month?: string) => request<{ month: string; penalties: Penalty[]; pending: Penalty[] }>('GET', `/api/penalties${month ? `?month=${month}` : ''}`),
  decidePenalty: (id: number, coins: number) => request<{ penalty: Penalty }>('POST', `/api/penalties/${id}/decide`, { coins }),
  delegationAnswer: (id: number, action: 'accept' | 'refuse' | 'withdraw' | 'cancel') => request<{ delegation: Delegation }>('POST', `/api/delegations/${id}/${action}`),
  validatedRecent: () => request<{ occurrences: Occurrence[]; days: number }>('GET', '/api/occurrences/validated'),
  unvalidate: (ids: number[]) => request<{ unvalidated: number; byChild: { childId: number; childName: string; coins: number; xp: number; count: number }[] }>('POST', '/api/occurrences/unvalidate', { ids }),
  validate: (ids: number[]) => request<{ validated: number; byChild: { childId: number; childName: string; coins: number; xp: number; count: number }[] }>('POST', '/api/occurrences/validate', { ids }),
  rejectMany: (ids: number[], note?: string) => request<{ rejected: number }>('POST', '/api/occurrences/reject', { ids, note }),
  excuseMany: (ids: number[]) => request<{ excused: number }>('POST', '/api/occurrences/excuse', { ids }),
  pauses: () => request<{ today: string; pauses: Pause[] }>('GET', '/api/pauses'),
  createPause: (b: { childIds: number[]; from: string; to: string; reason?: string; kind: PauseKind; keepTaskIds?: number[] }) => request<{ pause: Pause }>('POST', '/api/pauses', b),
  endPause: (id: number) => request<{ ok: boolean }>('POST', `/api/pauses/${id}/end`),
  reject: (id: number, note?: string) => request<{ occurrence: Occurrence }>('POST', `/api/occurrences/${id}/reject`, { note }),
  excuse: (id: number, note?: string) => request<{ occurrence: Occurrence }>('POST', `/api/occurrences/${id}/excuse`, { note }),

  adjust: (childId: number, b: { direction: 'credit' | 'debit'; coins: number; xp: number; reason: string }) =>
    request<{ entryIds: number[]; balance: { xp: number; coins: number } }>('POST', `/api/children/${childId}/adjustments`, b),
  correctEntry: (entryId: number, reason: string) => request<{ entryId: number }>('POST', `/api/ledger/${entryId}/correct`, { reason }),
  ledger: (q: { childId?: number; currency?: 'xp' | 'coins'; before?: number; limit?: number } = {}) => {
    const p = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
    return request<LedgerPage>('GET', `/api/ledger?${p}`);
  },

  activity: (q: { childId?: number; category?: ActivityCategory; from?: string; to?: string; before?: number; limit?: number } = {}) => {
    const p = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)]));
    return request<{ more: boolean; events: ActivityEvent[] }>('GET', `/api/activity?${p}`);
  },

  printStatus: () => request<PrintStatus>('GET', '/api/print/status'),
  savePrintSettings: (b: PrintSettings) => request<{ settings: PrintSettings }>('PUT', '/api/print/settings', b),
  saveAutoPrint: (b: { enabled: boolean; time: string; weekdays: number[]; skipSchoolHolidays: boolean; skipPublicHolidays: boolean }) =>
    request<unknown>('PUT', '/api/print/auto', b),
  printJobs: (before?: number) => request<{ more: boolean; jobs: PrintJob[] }>('GET', `/api/print/jobs${before ? `?before=${before}` : ''}`),
  requestPrint: (b: { kind: 'mission_ticket' | 'progress_ticket'; childId?: number; note?: string }) => request<{ job: PrintJob }>('POST', '/api/print/jobs', b),
  printTest: () => request<{ job: PrintJob }>('POST', '/api/print/test'),
  cancelPrint: (id: number) => request<{ job: PrintJob }>('POST', `/api/print/jobs/${id}/cancel`),
  reprint: (id: number) => request<{ job: PrintJob }>('POST', `/api/print/jobs/${id}/reprint`),
  calendar: () => request<{ periods: OffPeriod[] }>('GET', '/api/calendar'),
  addOffPeriod: (b: { kind: OffPeriod['kind']; label: string; startDate: string; endDate: string; source?: string }) => request<{ id: number }>('POST', '/api/calendar', b),
  deleteOffPeriod: (id: number) => request<{ ok: true }>('DELETE', `/api/calendar/${id}`),

  adminOverview: () => request<AdminOverview>('GET', '/api/admin/overview'),
  adminCheck: () => request<AdminCheck>('GET', '/api/admin/check'),
  httpsStatus: () => request<HttpsStatus>('GET', '/api/system/https'),
  unlockUser: (id: number) => request<unknown>('POST', `/api/admin/users/${id}/unlock`),
  revokeSession: (id: number) => request<unknown>('POST', `/api/admin/sessions/${id}/revoke`),
  updateFamily: (b: { name?: string; defaultLocale?: Locale }) => request<unknown>('PATCH', '/api/family', b),
  backups: () => request<BackupsPage>('GET', '/api/backups'),
  createBackup: () => request<{ backup: BackupInfo }>('POST', '/api/backups'),
  verifyBackup: (file: string) => request<{ backup: BackupInfo }>('POST', `/api/backups/${file}/verify`),
  saveBackupSchedule: (b: { enabled: boolean; time: string; keepVersions: number }) => request<unknown>('PUT', '/api/backups/schedule', b),
  importBackup: (file: File) => { const fd = new FormData(); fd.append('file', file); return request<{ backup: BackupInfo }>('POST', '/api/backups/import', fd); },
  restoreBackup: (file: string, pin: string) => request<{ ok: true; safetyBackup: string; restarting: boolean }>('POST', `/api/backups/${file}/restore`, { pin }),

  levels: () => request<{ levels: Level[] }>('GET', '/api/levels'),
  badges: (childId?: number) => request<{ badges: Badge[] }>('GET', `/api/badges${childId ? `?childId=${childId}` : ''}`),
  awardBadge: (childId: number, badgeId: number, reason: string | null) =>
    request<{ awardId: number }>('POST', `/api/children/${childId}/badges`, { badgeId, reason }),
  revokeBadge: (childId: number, awardId: number) => request<{ ok: true }>('DELETE', `/api/children/${childId}/badges/${awardId}`),

  rewards: (includeArchived = false) => request<{ rewards: Reward[]; wallet?: { balance: number; pending: number; available: number } }>(
    'GET', `/api/rewards?includeArchived=${includeArchived ? 1 : 0}`),
  goals: () => request<{ today: string; goals: Goal[]; finished: Goal[]; available?: number }>('GET', '/api/goals'),
  createGoal: (b: { title: Text; targetCoins: number; deadline: string | null; childIds: number[] }) => request<{ goal: Goal }>('POST', '/api/goals', b),
  updateGoal: (id: number, b: { title?: Text; targetCoins?: number; deadline?: string | null }) => request<{ goal: Goal }>('PATCH', `/api/goals/${id}`, b),
  contributeGoal: (id: number, coins: number) => request<{ goal: Goal }>('POST', `/api/goals/${id}/contribute`, { coins }),
  giveGoal: (id: number) => request<{ goal: Goal }>('POST', `/api/goals/${id}/give`),
  cancelGoal: (id: number) => request<{ goal: Goal }>('POST', `/api/goals/${id}/cancel`),
  offers: () => request<{ today: string; offers: Offer[]; finished: Offer[] }>('GET', '/api/offers'),
  createOffer: (b: OfferCreate) => request<{ offer: Offer }>('POST', '/api/offers', b),
  stopOffer: (id: number) => request<{ offer: Offer }>('POST', `/api/offers/${id}/stop`),
  createReward: (b: RewardInput) => request<{ reward: Reward }>('POST', '/api/rewards', b),
  updateReward: (id: number, b: Partial<RewardInput> & { active?: boolean }) => request<{ reward: Reward }>('PATCH', `/api/rewards/${id}`, b),
  archiveReward: (id: number) => request<{ reward: Reward }>('POST', `/api/rewards/${id}/archive`),
  rewardRequests: (q: { status?: RewardRequestStatus; childId?: number } = {}) => {
    const p = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
    return request<{ requests: RewardRequest[] }>('GET', `/api/reward-requests?${p}`);
  },
  requestReward: (rewardId: number) => request<{ request: RewardRequest }>('POST', '/api/reward-requests', { rewardId }),
  cancelRewardRequest: (id: number) => request<{ request: RewardRequest }>('POST', `/api/reward-requests/${id}/cancel`),
  acceptRewardRequest: (id: number, note: string | null) => request<{ request: RewardRequest }>('POST', `/api/reward-requests/${id}/accept`, { note }),
  refuseRewardRequest: (id: number, note: string | null) => request<{ request: RewardRequest }>('POST', `/api/reward-requests/${id}/refuse`, { note }),

  notifications: (q: { unreadOnly?: boolean; before?: number; limit?: number } = {}) =>
    request<{ unread: number; more: boolean; notifications: AppNotification[] }>('GET',
      `/api/notifications?unreadOnly=${q.unreadOnly ? 1 : 0}&limit=${q.limit ?? 50}${q.before ? `&before=${q.before}` : ''}`),
  notificationCount: () => request<{ unread: number }>('GET', '/api/notifications/count'),
  markNotifications: (ids: number[], read = true) => request<{ updated: number; unread: number }>('POST', '/api/notifications/read', { ids, read }),
  markAllNotifications: () => request<{ updated: number; unread: number }>('POST', '/api/notifications/read-all'),

  messages: () => request<{ unread?: number; messages: Message[] }>('GET', '/api/messages'),
  sendMessage: (b: { content: string; toAll: boolean; childId: number | null; expiresOn: string | null }) => request<{ id: number }>('POST', '/api/messages', b),
  documents: (archived = false) => request<DocumentsList>('GET', `/api/documents${archived ? '?archived=1' : ''}`),
  uploadDocumentImage: (file: File) => { const f = new FormData(); f.append('file', file); return request<{ image: { id: number; width: number; height: number } }>('POST', '/api/documents/images', f); },
  documentImageUrl: (id: number) => `/api/documents/images/${id}`,
  /** Aperçu du ticket d'un document pas encore enregistré : renvoie une adresse d'image à libérer avec URL.revokeObjectURL. */
  documentDraftPreview: (b: { title: Text; content: { rich: RichOp[] }; locale: Locale }) => postForImage('/api/documents/preview', b),
  /** Bibliothèques (V1.1) : aperçu d'un exercice ou d'un jeu (adresse d'image à libérer), puis impression. */
  activityPreview: (b: ActivityRequest) => postForImage('/api/activities/preview', b),
  printActivity: (b: ActivityRequest) => request<{ jobId: number }>('POST', '/api/activities/print', b),
  document: (id: number) => request<{ document: FamDocument }>('GET', `/api/documents/${id}`),
  createDocument: (b: DocInput) => request<{ document: FamDocument }>('POST', '/api/documents', b),
  updateDocument: (id: number, b: Partial<DocInput>) => request<{ document: FamDocument }>('PATCH', `/api/documents/${id}`, b),
  archiveDocument: (id: number, archived: boolean) => request<{ document: FamDocument }>('POST', `/api/documents/${id}/archive`, { archived }),
  printDocument: (id: number, locale?: Locale) => request<{ jobId: number }>('POST', `/api/documents/${id}/print`, locale ? { locale } : {}),
  documentPreviewUrl: (id: number, locale?: Locale) => `/api/documents/${id}/preview?${locale ? `locale=${locale}&` : ''}t=${Date.now()}`,
  readMessage: (id: number) => request<{ ok: true }>('POST', `/api/messages/${id}/read`),
  withdrawMessage: (id: number) => request<{ ok: true }>('POST', `/api/messages/${id}/withdraw`),

  deleteChildPhoto: (id: number) => request<{ user: Profile }>('DELETE', `/api/children/${id}/photo`),
};
