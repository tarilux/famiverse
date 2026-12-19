import '@fontsource/cairo/400.css';
import '@fontsource/cairo/700.css';
import '@fontsource/nunito/400.css';
import '@fontsource/nunito/700.css';
import '@fontsource/nunito/800.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MorePage } from './pages/More';
import { MobileAppPage } from './pages/MobileApp';
import { BilanPage } from './pages/Bilan';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { Layout } from './components/Layout';
import { I18nProvider, useI18n } from './i18n';
import { ChildDetail, ChildNew, ChildrenList } from './pages/Children';
import { Home } from './pages/Home';
import { Login } from './pages/Login';
import { PairScreen } from './pages/PairScreen';
import { MissionForm, MissionsList } from './pages/Missions';
import { Planning } from './pages/Planning';
import { MyHistory } from './pages/Ledger';
import { MyBadges } from './pages/Badges';
import { RewardsAdmin, Shop } from './pages/Rewards';
import { NotificationsPage } from './pages/Notifications';
import { ActivityPage } from './pages/Activity';
import { PrintCenter } from './pages/Print';
import { BackupsPage } from './pages/Backups';
import { AdminPage } from './pages/Admin';
import { MessagesPage } from './pages/Messages';
import { DocumentsPage } from './pages/Documents';
import { LibraryPage } from './pages/Library';
import { BirthdaysPage } from './pages/Birthdays';
import { ReadingBookPage, ReadingPage } from './pages/Reading';
import { AgendaPage } from './pages/Agenda';
import { MealsPage } from './pages/Meals';
import { TvAdminPage } from './pages/TvAdmin';
import { TvApp } from './pages/Tv';
import { TabletApp } from './pages/Tablet';
import { isTablet, TabletGuard } from './tablet';
import './tabletGuard.css';
import { Validate } from './pages/Validate';
import { GuestParentApp } from './pages/Guests';
import { MyProfile } from './pages/MyProfile';
import { Setup } from './pages/Setup';
import { SessionProvider, useSession } from './session';
import './styles.css';

function App() {
  const { loading, needsSetup, user } = useSession();
  const { t } = useI18n();
  if (loading) return <div className="center dim">{t('common.loading')}</div>;
  if (needsSetup) return <Setup />;
  if (!user) return <Login />;
  // Parent invité : une seule page (son enfant), rien d'autre de FAMIVERSE.
  if (user.role === 'parent' && user.guest) return <GuestParentApp />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="profil" element={<MyProfile />} />
        <Route path="planning" element={<Planning />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="messages" element={<MessagesPage />} />
        <Route path="documents" element={<DocumentsPage />} />
        <Route path="bibliotheque" element={<LibraryPage />} />
        <Route path="anniversaires" element={<BirthdaysPage />} />
        <Route path="agenda" element={<AgendaPage />} />
        <Route path="repas" element={<MealsPage />} />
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
  isTv ? <StrictMode><TvApp /></StrictMode> : isBoard ? <StrictMode><TabletApp /></StrictMode> : <StrictMode>
    <I18nProvider>
      <SessionProvider>
        <BrowserRouter>
          <App />
          {isTablet() && <TabletGuard />}
        </BrowserRouter>
      </SessionProvider>
    </I18nProvider>
  </StrictMode>,
);

// Service worker : seulement en contexte sécurisé (HTTPS ou localhost), sinon le navigateur le refuse.
if ('serviceWorker' in navigator && window.isSecureContext && import.meta.env.PROD) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js').catch(() => undefined); });
}
