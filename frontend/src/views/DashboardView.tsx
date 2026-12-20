import React from 'react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/I18nContext';

export const DashboardView: React.FC = () => {
  const { t } = useI18n();
  const { session } = useAuth();

  const userName = session?.user?.full_name ?? '';
  const companyName = session?.active_company?.name ?? '';
  const branchName = session?.active_branch?.name ?? '';
  const roleKey = session?.role ? `roles.${session.role}` : '';
  const scopeKey = session?.branch_scope ? `scopes.${session.branch_scope}` : '';

  return (
    <section className="card" data-testid="dashboard-view">
      <h1 className="card-title" style={{ fontSize: 22 }}>
        {t('dashboard.welcome', { name: userName })}
      </h1>
      <p className="card-subtitle">{t('dashboard.subtitle')}</p>

      <div className="info-grid">
        <div className="info-tile">
          <div className="info-tile-label">{t('dashboard.currentCompany')}</div>
          <div className="info-tile-value" data-testid="dashboard-company">
            {companyName}
          </div>
        </div>

        <div className="info-tile">
          <div className="info-tile-label">{t('dashboard.currentBranch')}</div>
          <div className="info-tile-value" data-testid="dashboard-branch">
            {branchName}
          </div>
        </div>

        {roleKey && (
          <div className="info-tile">
            <div className="info-tile-label">{t('dashboard.yourRole')}</div>
            <div className="info-tile-value">{t(roleKey)}</div>
          </div>
        )}

        {scopeKey && (
          <div className="info-tile">
            <div className="info-tile-label">{t('dashboard.branchScope')}</div>
            <div className="info-tile-value">{t(scopeKey)}</div>
          </div>
        )}
      </div>
    </section>
  );
};
