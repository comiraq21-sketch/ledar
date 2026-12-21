import React, { useEffect, useState } from 'react';
import {
  Building2,
  Calendar,
  Coins,
  Landmark,
  MapPin,
  Plus,
  ShieldCheck,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { apiRequest } from '../api/client';
import type { AccountItem, JournalEntryItem } from '../api/types';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/I18nContext';
import { formatDecimalString } from './accounting/formatters';

interface DashboardViewProps {
  onOpenAccounts?: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({ onOpenAccounts }) => {
  const { t } = useI18n();
  const { session, hasPermission } = useAuth();
  const canViewAccounting = hasPermission('accounting.view');
  const canManageAccounting = hasPermission('accounting.manage');

  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [recentEntries, setRecentEntries] = useState<JournalEntryItem[]>([]);

  useEffect(() => {
    if (!canViewAccounting) return;
    let active = true;
    Promise.all([
      apiRequest<AccountItem[]>('/api/v1/accounting/accounts/'),
      apiRequest<JournalEntryItem[]>('/api/v1/accounting/entries/'),
    ])
      .then(([accList, entryList]) => {
        if (!active) return;
        setAccounts(accList);
        setRecentEntries(entryList.slice(0, 5));
      })
      .catch(() => {
        // ignore
      });
    return () => {
      active = false;
    };
  }, [canViewAccounting, session?.active_company?.id, session?.active_branch?.id]);

  const userName = session?.user?.full_name ?? '';
  const companyName = session?.active_company?.name ?? '';
  const branchName = session?.active_branch?.name ?? '';
  const roleKey = session?.role ? `roles.${session.role}` : '';
  const scopeKey = session?.branch_scope ? `scopes.${session.branch_scope}` : '';
  const baseCurrency = session?.active_company?.base_currency ?? 'IQD';
  const todayStr = new Date().toISOString().slice(0, 10);

  const bySys = Object.fromEntries(
    accounts.filter((a) => a.system_code).map((a) => [a.system_code!, a])
  );

  return (
    <div data-testid="dashboard-view">
      {/* Header matching Dashboard Reference */}
      <div className="ref-page-header">
        <div>
          <h1 className="ref-page-title">{t('dashboard.welcome', { name: userName })}</h1>
          <p className="card-subtitle" style={{ marginTop: 4 }}>
            {t('dashboard.subtitle')}
          </p>
        </div>

        <div className="ref-toolbar">
          <span
            className="pill-badge"
            style={{ backgroundColor: '#ffffff', color: '#0b2142', border: '1px solid #cbd5e1', padding: '7px 12px' }}
          >
            <Calendar size={14} color="#0f9d8f" />
            <span dir="ltr">{todayStr}</span>
          </span>

          {canManageAccounting && onOpenAccounts && (
            <button type="button" className="btn-ref-teal" onClick={onOpenAccounts}>
              <Plus size={16} />
              <span>{t('accounting.daily.newManualEntry')}</span>
            </button>
          )}
        </div>
      </div>

      {/* 4 Centered Reference-Style KPI Cards (Real Accounting Balances OR Honest Context) */}
      {canViewAccounting ? (
        <div className="kpi-grid-4">
          <div className="dash-kpi-card dash-kpi-emerald">
            <span className="dash-kpi-circle kpi-icon-green">
              <TrendingUp size={22} />
            </span>
            <div className="kpi-label">{bySys.SALES?.name ?? t('nav.sales')}</div>
            <div className="kpi-value" dir="ltr">
              {formatDecimalString(bySys.SALES?.balance_iqd, true)} {t('common.iqdShort')}
            </div>
          </div>

          <div className="dash-kpi-card dash-kpi-gold">
            <span className="dash-kpi-circle kpi-icon-gold">
              <Landmark size={22} />
            </span>
            <div className="kpi-label">{bySys.CAPITAL?.name ?? t('accounting.chart.types.EQUITY')}</div>
            <div className="kpi-value" dir="ltr">
              {formatDecimalString(bySys.CAPITAL?.balance_iqd, true)} {t('common.iqdShort')}
            </div>
          </div>

          <div className="dash-kpi-card dash-kpi-blue">
            <span className="dash-kpi-circle kpi-icon-blue">
              <Wallet size={22} />
            </span>
            <div className="kpi-label">{bySys.CASH?.name ?? t('nav.cash_banks')}</div>
            <div className="kpi-value" dir="ltr">
              {formatDecimalString(bySys.CASH?.balance_iqd, true)} {t('common.iqdShort')}
            </div>
          </div>

          <div className="dash-kpi-card dash-kpi-rose">
            <span className="dash-kpi-circle kpi-icon-red">
              <Users size={22} />
            </span>
            <div className="kpi-label">{bySys.AR?.name ?? t('nav.contacts')}</div>
            <div className="kpi-value" dir="ltr">
              {formatDecimalString(bySys.AR?.balance_iqd, true)} {t('common.iqdShort')}
            </div>
          </div>
        </div>
      ) : (
        <div className="kpi-grid-4">
          <div className="dash-kpi-card dash-kpi-blue">
            <span className="dash-kpi-circle kpi-icon-navy">
              <Building2 size={22} />
            </span>
            <div className="kpi-label">{t('dashboard.currentCompany')}</div>
            <div className="kpi-value" style={{ fontSize: 17 }} data-testid="dashboard-company">
              {companyName}
            </div>
          </div>

          <div className="dash-kpi-card dash-kpi-emerald">
            <span className="dash-kpi-circle kpi-icon-green">
              <MapPin size={22} />
            </span>
            <div className="kpi-label">{t('dashboard.currentBranch')}</div>
            <div className="kpi-value" style={{ fontSize: 17 }} data-testid="dashboard-branch">
              {branchName}
            </div>
          </div>

          <div className="dash-kpi-card dash-kpi-gold">
            <span className="dash-kpi-circle kpi-icon-gold">
              <ShieldCheck size={22} />
            </span>
            <div className="kpi-label">{t('dashboard.yourRole')}</div>
            <div className="kpi-value" style={{ fontSize: 17 }}>
              {roleKey ? t(roleKey) : '—'}
            </div>
            {scopeKey && <div className="kpi-sub-pill">{t(scopeKey)}</div>}
          </div>

          <div className="dash-kpi-card dash-kpi-rose">
            <span className="dash-kpi-circle kpi-icon-blue">
              <Coins size={22} />
            </span>
            <div className="kpi-label">{t('dashboard.baseCurrency')}</div>
            <div className="kpi-value" style={{ fontSize: 17 }}>
              {baseCurrency}
            </div>
          </div>
        </div>
      )}

      {/* Honest Context Strip (always present for company/branch clarity) */}
      <div className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
        <div className="meta-strip" style={{ padding: 0, borderBottom: 'none' }}>
          <div>
            <div className="meta-item-label">{t('dashboard.currentCompany')}</div>
            <div className="meta-item-value" data-testid="dashboard-company">
              {companyName}
            </div>
          </div>
          <div>
            <div className="meta-item-label">{t('dashboard.currentBranch')}</div>
            <div className="meta-item-value" data-testid="dashboard-branch">
              {branchName}
            </div>
          </div>
          <div>
            <div className="meta-item-label">{t('dashboard.yourRole')}</div>
            <div className="meta-item-value">{roleKey ? t(roleKey) : '—'}</div>
          </div>
          <div>
            <div className="meta-item-label">{t('dashboard.branchScope')}</div>
            <div className="meta-item-value">{scopeKey ? t(scopeKey) : '—'}</div>
          </div>
        </div>
      </div>

      {/* Recent Posted Journal Entries Table (Real Data Only, matching Dashboard Reference bottom table) */}
      {canViewAccounting && (
        <div className="ref-card">
          <div
            style={{
              padding: '16px 20px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              borderBottom: '1px solid #eef2f6',
            }}
          >
            <div>
              <h2 className="card-title" style={{ margin: 0, fontSize: 17 }}>
                {t('accounting.entry.listTitle')}
              </h2>
              <p className="card-subtitle" style={{ marginTop: 2 }}>
                {t('accounting.entry.listSubtitle')}
              </p>
            </div>
            {onOpenAccounts && (
              <button
                type="button"
                className="btn-ref-outline"
                style={{ color: '#0f9d8f', borderColor: '#cdebe6' }}
                onClick={onOpenAccounts}
              >
                {t('common.all')}
              </button>
            )}
          </div>

          <div className="table-wrap" style={{ marginTop: 0 }}>
            <table className="daily-table">
              <thead>
                <tr>
                  <th>{t('accounting.entry.number')}</th>
                  <th>{t('accounting.entry.date')}</th>
                  <th>{t('accounting.entry.branch')}</th>
                  <th>{t('accounting.entry.totals')}</th>
                  <th>{t('accounting.entry.status')}</th>
                  <th>{t('accounting.entry.description')}</th>
                </tr>
              </thead>
              <tbody>
                {recentEntries.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>
                      {t('accounting.entry.empty')}
                    </td>
                  </tr>
                ) : (
                  recentEntries.map((entry) => (
                    <tr
                      key={entry.id}
                      className="clickable-row"
                      onClick={() => onOpenAccounts?.()}
                    >
                      <td>
                        <span className="pill-doc" dir="ltr">
                          {entry.entry_number}
                        </span>
                      </td>
                      <td dir="ltr">{entry.entry_date}</td>
                      <td>{entry.branch_name}</td>
                      <td dir="ltr" className="num-cell">
                        {formatDecimalString(entry.total_debit, true)} {entry.currency}
                      </td>
                      <td>
                        <span
                          className={`pill-badge ${
                            entry.status === 'POSTED'
                              ? 'pill-green'
                              : entry.status === 'REVERSED'
                              ? 'pill-red'
                              : 'pill-amber'
                          }`}
                        >
                          {t(`accounting.entry.statuses.${entry.status}`)}
                        </span>
                      </td>
                      <td>{entry.description || '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
