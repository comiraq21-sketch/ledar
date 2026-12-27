import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { I18nProvider } from './i18n/I18nContext';
import { AppShell } from './components/AppShell';
import { CompanySelectorScreen } from './components/CompanySelectorScreen';
import { LoginScreen } from './components/LoginScreen';
import { ModalScrollGuard } from './components/ModalScrollGuard';
import { SplashLoader } from './components/SplashLoader';
import { ToastViewport } from './context/ToastContext';

const SPLASH_DURATION_MS = 5500;

const RootRouter: React.FC = () => {
  const { session, loading } = useAuth();
  const [splashActive, setSplashActive] = useState(true);
  const [splashKey, setSplashKey] = useState(0);
  const wasAuthenticatedRef = useRef<boolean | null>(null);

  const isAuthenticated = Boolean(session?.authenticated);

  useEffect(() => {
    if (loading) return;
    if (wasAuthenticatedRef.current === null) {
      // First resolved auth state on initial app open (splash is already running)
      wasAuthenticatedRef.current = isAuthenticated;
      return;
    }
    if (!wasAuthenticatedRef.current && isAuthenticated) {
      // User just signed in -> play 7-second LEDAR splash before entering Dashboard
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
    return <LoginScreen />;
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
