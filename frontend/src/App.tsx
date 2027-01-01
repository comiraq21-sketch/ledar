import React, { useCallback, useEffect, useRef, useState } from 'react';
import { LogOut, ShieldAlert, ArrowRight } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { I18nProvider, useI18n } from './i18n/I18nContext';
import { AppShell } from './components/AppShell';
import { BrandLogo } from './components/BrandLogo';
import { CompanySelectorScreen } from './components/CompanySelectorScreen';
import { LandingPage } from './components/LandingPage';
import { LoginScreen } from './components/LoginScreen';
import { ModalScrollGuard } from './components/ModalScrollGuard';
import { SplashLoader } from './components/SplashLoader';
import { ToastViewport } from './context/ToastContext';
import { PlatformConsoleView } from './views/platform/PlatformConsoleView';

const SPLASH_DURATION_MS = 2200;

function isPlatformAdminPath(): boolean {
  if (typeof window === 'undefined') return false;
  return (window.location.pathname || '').toLowerCase().startsWith('/platform-admin');
}

function getInitialUnauthView(): 'landing' | 'login' {
  if (typeof window === 'undefined') return 'landing';
  const p = (window.location.pathname || '').toLowerCase();
  if (p.startsWith('/login') || p.startsWith('/platform-admin')) {
    return 'login';
  }
  return 'landing';
}

const PlatformAccessDeniedScreen: React.FC<{ onReturnToCompany: () => void }> = ({
  onReturnToCompany,
}) => {
  const { session, logout } = useAuth();
  const { dir } = useI18n();

  return (
    <div
      dir={dir}
      data-testid="platform-access-denied"
      style={{
        minHeight: '100vh',
        background: 'linear-gradient(135deg, #071730 0%, #0b2142 60%, #102d59 100%)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
    >
      <div
        style={{
          maxWidth: 480,
          width: '100%',
          background: '#ffffff',
          borderRadius: 18,
          border: '1px solid rgba(201, 154, 59, 0.4)',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.35)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            background: '#0b2142',
            padding: '18px 22px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: '2px solid #c99a3b',
          }}
        >
          <BrandLogo variant="dark" />
          <span className="pill-badge pill-red" style={{ fontWeight: 800 }}>
            403 مرفوض
          </span>
        </div>

        <div style={{ padding: 24, textAlign: 'center' }}>
          <div
            style={{
              width: 56,
              height: 56,
              borderRadius: '50%',
              background: '#fef2f2',
              color: '#dc2626',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 14,
            }}
          >
            <ShieldAlert size={28} />
          </div>
          <h1 style={{ margin: '0 0 8px', fontSize: 20, fontWeight: 900, color: '#0b2142' }}>
            لوحة مالك المنصة — دخول مرفوض
          </h1>
          <p style={{ margin: '0 0 18px', fontSize: 14, color: '#475569', lineHeight: 1.7 }}>
            هذا المسار (<code dir="ltr">/platform-admin</code>) مخصص لمالك منصة LEDAR بحساب منفصل فقط.
            <br />
            أنت مسجّل الدخول حالياً بحساب شركة عادي (
            <strong dir="ltr">{session?.user?.email}</strong>) ولا يملك صلاحية الوصول لهذه اللوحة.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <button
              type="button"
              className="btn-ref-teal"
              style={{ width: '100%', justifyContent: 'center', padding: '11px 16px' }}
              onClick={() => void logout()}
              data-testid="platform-denied-logout-btn"
            >
              <LogOut size={16} />
              <span>تسجيل الخروج والدخول بحساب مالك المنصة</span>
            </button>
            <button
              type="button"
              className="btn-ref-outline"
              style={{ width: '100%', justifyContent: 'center', padding: '10px 16px' }}
              onClick={onReturnToCompany}
              data-testid="platform-denied-back-btn"
            >
              <ArrowRight size={16} />
              <span>العودة إلى نظام الشركة</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

const RootRouter: React.FC = () => {
  const { session, loading } = useAuth();
  const [splashActive, setSplashActive] = useState(true);
  const [splashKey, setSplashKey] = useState(0);
  const [unauthView, setUnauthView] = useState<'landing' | 'login'>(getInitialUnauthView);
  const [onPlatformRoute, setOnPlatformRoute] = useState<boolean>(isPlatformAdminPath);
  const wasAuthenticatedRef = useRef<boolean | null>(null);

  const isAuthenticated = Boolean(session?.authenticated);

  useEffect(() => {
    const syncPath = () => setOnPlatformRoute(isPlatformAdminPath());
    window.addEventListener('popstate', syncPath);
    return () => window.removeEventListener('popstate', syncPath);
  }, []);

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
    if (onPlatformRoute || unauthView === 'login') {
      return (
        <LoginScreen
          onBackToHome={
            onPlatformRoute
              ? undefined
              : () => setUnauthView('landing')
          }
        />
      );
    }
    return <LandingPage onOpenLogin={() => setUnauthView('login')} />;
  }

  // Live Landing Page preview mode for Platform Owner (?preview-landing=1)
  if (
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('preview-landing') === '1'
  ) {
    return (
      <LandingPage
        onOpenLogin={() => {
          window.location.href = session.is_platform_owner ? '/platform-admin' : '/';
        }}
      />
    );
  }

  // Dedicated Platform Owner Console (strictly isolated from company accounts)
  if (session.is_platform_owner) {
    return <PlatformConsoleView />;
  }

  // STRICT REJECTION: Regular company account attempting to visit /platform-admin
  if (onPlatformRoute) {
    return (
      <PlatformAccessDeniedScreen
        onReturnToCompany={() => {
          window.history.replaceState({}, '', '/');
          setOnPlatformRoute(false);
        }}
      />
    );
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
