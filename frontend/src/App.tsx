import React from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { I18nProvider, useI18n } from './i18n/I18nContext';
import { AppShell } from './components/AppShell';
import { BrandLogo } from './components/BrandLogo';
import { CompanySelectorScreen } from './components/CompanySelectorScreen';
import { LoginScreen } from './components/LoginScreen';

const RootRouter: React.FC = () => {
  const { session, loading } = useAuth();
  const { t } = useI18n();

  if (loading) {
    return (
      <div className="auth-page" style={{ alignItems: 'center', justifyContent: 'center', gap: 12 }}>
        <BrandLogo className="auth-brand-logo" />
        <div style={{ color: 'var(--ledar-navy)', fontWeight: 600 }}>{t('brand.name')}</div>
      </div>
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
        <RootRouter />
      </AuthProvider>
    </I18nProvider>
  );
};

export default App;
