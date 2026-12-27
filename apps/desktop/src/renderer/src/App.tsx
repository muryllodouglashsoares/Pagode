import { Navigate, Outlet, Route, Routes } from 'react-router';
import { useAuth } from './auth/AuthProvider';
import { AppShell } from './shell/AppShell';
import { TitleBar } from './shell/TitleBar';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { MonitorDetailPage } from './pages/MonitorDetailPage';
import { MonitorFormPage } from './pages/MonitorFormPage';
import { MonitorsPage } from './pages/MonitorsPage';
import { RegisterPage } from './pages/RegisterPage';
import { SettingsPage } from './pages/SettingsPage';
import { Splash, StartupError } from './pages/StartupStates';

/** Rotas protegidas: só com sessão. O backend valida tudo de novo; isto é só experiência. */
function RequireAuth() {
  const { state, retry } = useAuth();
  switch (state.status) {
    case 'loading':
      return <Splash />;
    case 'unavailable':
      return <StartupError message={state.message} onRetry={retry} />;
    case 'unauthenticated':
      return <Navigate to="/login" replace />;
    case 'authenticated':
      return <AppShell user={state.user} />;
  }
}

/** Login e cadastro: quem já tem sessão vai direto ao app. */
function PublicOnly() {
  const { state, retry } = useAuth();
  switch (state.status) {
    case 'loading':
      return <Splash />;
    case 'unavailable':
      return <StartupError message={state.message} onRetry={retry} />;
    case 'authenticated':
      return <Navigate to="/" replace />;
    case 'unauthenticated':
      return <Outlet />;
  }
}

export function App() {
  return (
    <div className="app">
      <TitleBar />
      <div className="app-body">
        <Routes>
          <Route element={<PublicOnly />}>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
          </Route>
          <Route element={<RequireAuth />}>
            <Route index element={<HomePage />} />
            <Route path="/monitors" element={<MonitorsPage />} />
            <Route path="/monitors/new" element={<MonitorFormPage />} />
            <Route path="/monitors/:id" element={<MonitorDetailPage />} />
            <Route path="/monitors/:id/edit" element={<MonitorFormPage />} />
            <Route path="/settings" element={<SettingsPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
    </div>
  );
}
