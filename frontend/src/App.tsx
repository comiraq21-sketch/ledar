import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { I18nProvider } from './i18n/I18nContext';
import { AppShell } from './components/AppShell';
import { CompanySelectorScreen } from './components/CompanySelectorScreen';
import { LandingPage } from './components/LandingPage';
import { LoginScreen } from './components/LoginScreen';
import { ModalScrollGuard } from './components/ModalScrollGuard';
import { SplashLoader } from './components/SplashLoader';
import { ToastViewport } from './context/ToastContext';
import { PlatformConsoleView } from './views/platform/PlatformConsoleView';

const SPLASH_DURATION_MS = 2200;

function getInitialUnauthView(): 'landing' | 'login' {
  if (typeof window === 'undefined') return 'landing';
  const p = (window.location.pathname || '').toLowerCase();
  if (p.startsWith('/login') || p.startsWith('/platform-admin')) {
    return 'login';
  }
  return 'landing';
}

const RootRouter: React.FC = () => {
  const { session, loading } = useAuth();
  const [splashActive, setSplashActive] = useState(true);
  const [splashKey, setSplashKey] = useState(0);
  const [unauthView, setUnauthView] = useState<'landing' | 'login'>(getInitialUnauthView);
  const wasAuthenticatedRef = useRef<boolean | null>(null);

  const isAuthenticated = Boolean(session?.authenticated);

  useEffect(() => {
    if (loading) return;
    if (wasAuthenticatedRef.current === null) {
      wasAuthenticatedRef.current = isAuthenticated;
      return;
    }
    if (!wasAuthenticatedRef.current && isAuthenticated) {
      setSplashKey((k) => k + 1);
      setSplashActive(true);
    }
    wasAuthenticatedRef.current = isAuthenticated;
  }, [loading, isAuthenticated]);

  const handleSplashComplete = useCallback(() => {
    setSplashActive(false);
  }, []);

  if (splashActive || loading) {
    return (
      <SplashLoader
        key={splashKey}
        durationMs={SPLASH_DURATION_MS}
        onComplete={handleSplashComplete}
      />
    );
  }

  if (!session?.authenticated) {
    if (unauthView === 'login') {
      return <LoginScreen onBackToHome={() => setUnauthView('landing')} />;
    }
    return <LandingPage onOpenLogin={() => setUnauthView('login')} />;
  }

  // Dedicated Platform Owner Console (strictly isolated from company accounts)
  if (session.is_platform_owner) {
    return <PlatformConsoleView />;
  }

  if (session.requires_company_selection || !session.active_company) {
    return <CompanySelectorScreen />;
  }

  return <AppShell />;
};

export const App: React.FC = () => {
  return (
    <I18nProvider>
      <AuthProvider>
        <ModalScrollGuard />
        <ToastViewport />
        <RootRouter />
      </AuthProvider>
    </I18nProvider>
  );
};

export default App;
