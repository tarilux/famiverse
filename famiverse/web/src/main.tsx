import '@fontsource/cairo/400.css';
import '@fontsource/cairo/700.css';
import '@fontsource/nunito/400.css';
import '@fontsource/nunito/700.css';
import '@fontsource/nunito/800.css';
import { Component, lazy, StrictMode, Suspense, type ComponentType, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { Layout } from './components/Layout';
import { I18nProvider, useI18n } from './i18n';
import { Home } from './pages/Home';
import { Login } from './pages/Login';
import { Setup } from './pages/Setup';
import { isTablet, TabletGuard } from './tablet';
import './tabletGuard.css';
import { SessionProvider, useSession } from './session';
import { MEALS } from './features';
import './styles.css';

const RELOAD_KEY = 'famiverse.chunkReload';
/**
 * Allègement (19 déc. 2026) : chaque écran n'est téléchargé que quand on l'ouvre.
 * Si le Pi a été mis à jour pendant que l'appli était ouverte, l'ancien morceau n'existe plus :
 * on recharge une fois la page pour prendre la nouvelle version.
 */
function page<M, K extends keyof M>(load: () => Promise<M>, name: K) {
  return lazy(async () => {
    try {
      const m = await load();
      sessionStorage.removeItem(RELOAD_KEY);
      return { default: m[name] as ComponentType<any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
    } catch (e) {
      if (!sessionStorage.getItem(RELOAD_KEY)) {
        sessionStorage.setItem(RELOAD_KEY, '1');
        window.location.reload();
        return new Promise<never>(() => undefined);
      }
      throw e;
    }
  });
}

/** Un écran n'a pas pu être téléchargé (Pi injoignable) : message clair au lieu d'une page blanche. */
class LoadGuard extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div className="center dim" style={{ padding: 24, textAlign: 'center' }}>
        <p>FAMIVERSE n'a pas pu se charger. · تعذّر تحميل FAMIVERSE.</p>
        <button type="button" className="btn" onClick={() => { sessionStorage.removeItem(RELOAD_KEY); window.location.reload(); }}>↻ Réessayer · أعد المحاولة</button>
      </div>
    );
  }
}

const MorePage = page(() => import('./pages/More'), 'MorePage');
const MobileAppPage = page(() => import('./pages/MobileApp'), 'MobileAppPage');
const BilanPage = page(() => import('./pages/Bilan'), 'BilanPage');
const ChildDetail = page(() => import('./pages/Children'), 'ChildDetail');
const ChildNew = page(() => import('./pages/Children'), 'ChildNew');
const ChildrenList = page(() => import('./pages/Children'), 'ChildrenList');
const PairScreen = page(() => import('./pages/PairScreen'), 'PairScreen');
const MissionForm = page(() => import('./pages/Missions'), 'MissionForm');
const MissionsList = page(() => import('./pages/Missions'), 'MissionsList');
const Planning = page(() => import('./pages/Planning'), 'Planning');
const MyHistory = page(() => import('./pages/Ledger'), 'MyHistory');
const MyBadges = page(() => import('./pages/Badges'), 'MyBadges');
const RewardsAdmin = page(() => import('./pages/Rewards'), 'RewardsAdmin');
const Shop = page(() => import('./pages/Rewards'), 'Shop');
const NotificationsPage = page(() => import('./pages/Notifications'), 'NotificationsPage');
const ActivityPage = page(() => import('./pages/Activity'), 'ActivityPage');
const PrintCenter = page(() => import('./pages/Print'), 'PrintCenter');
const BackupsPage = page(() => import('./pages/Backups'), 'BackupsPage');
const AdminPage = page(() => import('./pages/Admin'), 'AdminPage');
const MessagesPage = page(() => import('./pages/Messages'), 'MessagesPage');
const DocumentsPage = page(() => import('./pages/Documents'), 'DocumentsPage');
const LibraryPage = page(() => import('./pages/Library'), 'LibraryPage');
const BirthdaysPage = page(() => import('./pages/Birthdays'), 'BirthdaysPage');
const ReadingBookPage = page(() => import('./pages/Reading'), 'ReadingBookPage');
const ReadingPage = page(() => import('./pages/Reading'), 'ReadingPage');
const AgendaPage = page(() => import('./pages/Agenda'), 'AgendaPage');
const MealsPage = page(() => import('./pages/Meals'), 'MealsPage');
const TvAdminPage = page(() => import('./pages/TvAdmin'), 'TvAdminPage');
const TvApp = page(() => import('./pages/Tv'), 'TvApp');
const TabletApp = page(() => import('./pages/Tablet'), 'TabletApp');
const Validate = page(() => import('./pages/Validate'), 'Validate');
const GuestParentApp = page(() => import('./pages/Guests'), 'GuestParentApp');
const CharacterPage = page(() => import('./pages/Character'), 'CharacterPage');
const MyProfile = page(() => import('./pages/MyProfile'), 'MyProfile');

function App() {
  const { loading, needsSetup, user } = useSession();
  const { t } = useI18n();
  if (loading) return <div className="center dim">{t('common.loading')}</div>;
  if (needsSetup) return <Setup />;
  if (!user) return <Login />;
  // Parent invité : une seule page (son enfant), rien d'autre de FAMIVERSE.
  if (user.role === 'parent' && user.guest) return <Suspense fallback={<div className="center dim">{t('common.loading')}</div>}><GuestParentApp /></Suspense>;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="profil" element={<MyProfile />} />
        <Route path="personnage" element={<CharacterPage />} />
        <Route path="planning" element={<Planning />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="messages" element={<MessagesPage />} />
        <Route path="documents" element={<DocumentsPage />} />
        <Route path="bibliotheque" element={<LibraryPage />} />
        <Route path="anniversaires" element={<BirthdaysPage />} />
        <Route path="agenda" element={<AgendaPage />} />
        {MEALS && <Route path="repas" element={<MealsPage />} />}
        <Route path="plus" element={<MorePage />} />
        <Route path="appli" element={<MobileAppPage />} />
        <Route path="lecture" element={<ReadingPage />} />
        <Route path="lecture/:id" element={<ReadingBookPage />} />
        <Route path="relier" element={<PairScreen />} />
        <Route path="boutique" element={user.role === 'parent' ? <RewardsAdmin /> : <Shop />} />
        {user.role === 'child' && <Route path="historique" element={<MyHistory />} />}
        {user.role === 'child' && <Route path="badges" element={<MyBadges />} />}
        {user.role === 'parent' && (
          <>
            <Route path="enfants" element={<ChildrenList />} />
            <Route path="journal" element={<ActivityPage />} />
            <Route path="impression" element={<PrintCenter />} />
            <Route path="sauvegardes" element={<BackupsPage />} />
            <Route path="administration" element={<AdminPage />} />
            <Route path="enfants/nouveau" element={<ChildNew />} />
            <Route path="enfants/:id" element={<ChildDetail />} />
            <Route path="missions" element={<MissionsList />} />
            <Route path="missions/nouvelle" element={<MissionForm />} />
            <Route path="missions/:id" element={<MissionForm />} />
            <Route path="habitudes" element={<MissionsList kind="habit" />} />
            <Route path="habitudes/nouvelle" element={<MissionForm kind="habit" />} />
            <Route path="habitudes/:id" element={<MissionForm kind="habit" />} />
            <Route path="valider" element={<Validate />} />
            <Route path="tele" element={<TvAdminPage />} />
            <Route path="bilan" element={<BilanPage />} />
          </>
        )}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

// /tv : écran de la télé (FAMIVERSE TV), sans connexion ni menu ; la box s'identifie avec son code.
const isTv = window.location.pathname === '/tv' || window.location.pathname.startsWith('/tv/');
// /tablette : tableau du jour de la tablette de la maison, sans connexion.
const isBoard = window.location.pathname === '/tablette';

createRoot(document.getElementById('root')!).render(
  isTv ? <StrictMode><LoadGuard><Suspense fallback={null}><TvApp /></Suspense></LoadGuard></StrictMode> : isBoard ? <StrictMode><LoadGuard><Suspense fallback={null}><TabletApp /></Suspense></LoadGuard></StrictMode> : <StrictMode>
    <LoadGuard>
    <I18nProvider>
      <SessionProvider>
        <BrowserRouter>
          <App />
          {isTablet() && <TabletGuard />}
        </BrowserRouter>
      </SessionProvider>
    </I18nProvider>
    </LoadGuard>
  </StrictMode>,
);

// Service worker : seulement en contexte sécurisé (HTTPS ou localhost), sinon le navigateur le refuse.
if ('serviceWorker' in navigator && window.isSecureContext && import.meta.env.PROD) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js').catch(() => undefined); });
}
