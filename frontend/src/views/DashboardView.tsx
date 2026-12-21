import React from 'react';
import { Building2, Coins, MapPin, ShieldCheck } from 'lucide-react';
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
  const baseCurrency = session?.active_company?.base_currency ?? 'IQD';

  return (
    <div data-testid="dashboard-view">
      <div className="ref-page-header">
        <div>
          <h1 className="ref-page-title">{t('dashboard.welcome', { name: userName })}</h1>
          <p className="card-subtitle" style={{ marginTop: 6 }}>
            {t('dashboard.subtitle')}
          </p>
        </div>
      </div>

      <div className="kpi-grid-4">
        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('dashboard.currentCompany')}</div>
            <div className="kpi-value" style={{ fontSize: 17 }} data-testid="dashboard-company">
              {companyName}
            </div>
          </div>
          <span className="kpi-icon-box kpi-icon-navy">
            <Building2 size={22} />
          </span>
        </div>

        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('dashboard.currentBranch')}</div>
            <div className="kpi-value" style={{ fontSize: 17 }} data-testid="dashboard-branch">
              {branchName}
            </div>
          </div>
          <span className="kpi-icon-box kpi-icon-green">
            <MapPin size={22} />
          </span>
        </div>

        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('dashboard.yourRole')}</div>
            <div className="kpi-value" style={{ fontSize: 17 }}>
              {roleKey ? t(roleKey) : '—'}
            </div>
            {scopeKey && <div className="kpi-sub-pill">{t(scopeKey)}</div>}
          </div>
          <span className="kpi-icon-box kpi-icon-gold">
            <ShieldCheck size={22} />
          </span>
        </div>

        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('dashboard.baseCurrency')}</div>
            <div className="kpi-value" style={{ fontSize: 17 }}>
              {baseCurrency === 'IQD' ? `${t('common.iqdFull')} (${baseCurrency})` : baseCurrency}
            </div>
          </div>
          <span className="kpi-icon-box kpi-icon-blue">
            <Coins size={22} />
          </span>
        </div>
      </div>
    </div>
  );
};
