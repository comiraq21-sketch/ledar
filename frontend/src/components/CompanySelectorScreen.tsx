import React, { useState } from 'react';
import { Building2, LogOut } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/I18nContext';
import { BrandLogo } from './BrandLogo';
import { LanguageSwitcher } from './LanguageSwitcher';

export const CompanySelectorScreen: React.FC = () => {
  const { t } = useI18n();
  const { session, selectCompany, logout } = useAuth();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const companies = session?.available_companies ?? [];

  const handleSelect = async (companyId: string) => {
    setBusyId(companyId);
    setErrorText(null);
    try {
      await selectCompany(companyId);
    } catch {
      setErrorText(t('common.error'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="auth-page">
      <header className="auth-header">
        <div style={{ fontWeight: 700, color: 'var(--ledar-navy)', fontSize: 15 }}>
          {t('brand.name')}
        </div>
        <LanguageSwitcher />
      </header>

      <main className="auth-main">
        <section className="auth-card">
          <div className="auth-brand">
            <BrandLogo className="auth-brand-logo" />
          </div>

          <h1 className="auth-title">{t('companySelector.title')}</h1>
          <p className="auth-subtitle">{t('companySelector.subtitle')}</p>

          {errorText && <div className="alert alert-error" style={{ marginBottom: 14 }}>{errorText}</div>}

          <div className="company-list">
            {companies.map((company) => (
              <button
                key={company.id}
                type="button"
                className="company-option"
                disabled={busyId !== null}
                onClick={() => void handleSelect(company.id)}
              >
                <div>
                  <div style={{ fontWeight: 700, color: 'var(--ledar-navy)' }}>{company.name}</div>
                  {company.role && (
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                      {t(`roles.${company.role}`)}
                    </div>
                  )}
                </div>
                <Building2 size={18} color="var(--ledar-teal)" />
              </button>
            ))}
          </div>

          <button type="button" className="btn btn-secondary" style={{ width: '100%' }} onClick={() => void logout()}>
            <LogOut size={16} />
            <span>{t('companySelector.logout')}</span>
          </button>
        </section>
      </main>
    </div>
  );
};
