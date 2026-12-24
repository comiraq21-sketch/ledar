import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { ApiError, apiRequest } from '../api/client';
import { RowActions } from '../components/RowActions';
import { UserPermissionsPanel } from './settings/UserPermissionsPanel';
import type {
  AuditLogItem,
  BranchScopeCode,
  BranchSummary,
  CompanyDetails,
  CompanyUserItem,
  ExchangeRateItem,
  RoleCode,
} from '../api/types';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/I18nContext';

type SettingsSubTab = 'company' | 'branches' | 'users' | 'audit';

interface SettingsViewProps {
  onDirtyChange: (isDirty: boolean) => void;
  initialSubTab?: SettingsSubTab;
}

const ROLES: RoleCode[] = ['OWNER', 'MANAGER', 'ACCOUNTANT', 'CASHIER', 'EMPLOYEE', 'WAREHOUSE_KEEPER', 'VIEWER'];

export const SettingsView: React.FC<SettingsViewProps> = ({
  onDirtyChange,
  initialSubTab = 'company',
}) => {
  const { t } = useI18n();
  const { session, hasPermission, refreshSession } = useAuth();

  const [activeSubTab, setActiveSubTab] = useState<SettingsSubTab>(initialSubTab);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Company & Exchange Rate state
  const [company, setCompany] = useState<CompanyDetails | null>(null);
  const [companyNameInput, setCompanyNameInput] = useState('');
  const [rateInput, setRateInput] = useState('');
  const [rateDateInput, setRateDateInput] = useState(() => new Date().toISOString().slice(0, 10));
  const [rates, setRates] = useState<ExchangeRateItem[]>([]);

  // Branches state
  const [branches, setBranches] = useState<BranchSummary[]>([]);
  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchCode, setNewBranchCode] = useState('');

  // Users state
  const [users, setUsers] = useState<CompanyUserItem[]>([]);
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState<RoleCode>('VIEWER');
  const [newUserScope, setNewUserScope] = useState<BranchScopeCode>('SINGLE_BRANCH');
  const [newUserBranchId, setNewUserBranchId] = useState('');
  const [selectedPermUserId, setSelectedPermUserId] = useState<string | null>(null);

  // Audit state
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);

  const canManageCompany = hasPermission('company.manage');
  const canManageRates = hasPermission('exchange_rate.manage');
  const canManageBranches = hasPermission('branch.manage') && session?.branch_scope === 'ALL_BRANCHES';
  const canViewUsers = hasPermission('user.view');
  const canManageUsers = hasPermission('user.manage');
  const canViewAudit = hasPermission('audit.view');

  // Track unsaved edits across Settings forms
  const isDirty = Boolean(
    (company && companyNameInput.trim() !== company.name) ||
      rateInput.trim() !== '' ||
      newBranchName.trim() !== '' ||
      newBranchCode.trim() !== '' ||
      newUserName.trim() !== '' ||
      newUserEmail.trim() !== '' ||
      newUserPassword !== ''
  );

  const onDirtyRef = useRef(onDirtyChange);
  onDirtyRef.current = onDirtyChange;

  useEffect(() => {
    onDirtyRef.current(isDirty);
    return () => onDirtyRef.current(false);
  }, [isDirty]);

  const loadCompanyData = useCallback(async () => {
    try {
      const data = await apiRequest<CompanyDetails>('/api/v1/tenants/company/');
      setCompany(data);
      setCompanyNameInput(data.name);
      if (hasPermission('exchange_rate.view')) {
        const rateList = await apiRequest<ExchangeRateItem[]>('/api/v1/tenants/exchange-rates/');
        setRates(rateList);
      }
    } catch {
      // ignore if restricted
    }
  }, [hasPermission]);

  const loadBranches = useCallback(async () => {
    try {
      const list = await apiRequest<BranchSummary[]>('/api/v1/tenants/branches/');
      setBranches(list);
      if (list.length > 0 && !newUserBranchId) {
        setNewUserBranchId(list[0].id);
      }
    } catch {
      // ignore
    }
  }, [newUserBranchId]);

  const loadUsers = useCallback(async () => {
    if (!canViewUsers) return;
    try {
      const list = await apiRequest<CompanyUserItem[]>('/api/v1/auth/users/');
      setUsers(list);
    } catch {
      // ignore
    }
  }, [canViewUsers]);

  const loadAudit = useCallback(async () => {
    if (!canViewAudit) return;
    try {
      const list = await apiRequest<AuditLogItem[]>('/api/v1/audit/logs/');
      setAuditLogs(list);
    } catch {
      // ignore
    }
  }, [canViewAudit]);

  useEffect(() => {
    void loadCompanyData();
    void loadBranches();
    void loadUsers();
    void loadAudit();
  }, [loadCompanyData, loadBranches, loadUsers, loadAudit, session?.active_company?.id, session?.active_branch?.id]);

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    try {
      const updated = await apiRequest<CompanyDetails>('/api/v1/tenants/company/', {
        method: 'PATCH',
        body: { name: companyNameInput.trim() },
      });
      setCompany(updated);
      setCompanyNameInput(updated.name);
      await refreshSession();
      void loadAudit();
      setMessage({ type: 'success', text: t('settings.companySection.saved') });
    } catch (err) {
      setMessage({
        type: 'error',
        text: err instanceof ApiError && err.status === 403 ? t('common.accessDenied') : t('common.error'),
      });
    }
  };

  const handleSaveRate = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    const trimmed = rateInput.trim();
    if (!/^\d+(\.\d{1,6})?$/.test(trimmed) || Number(trimmed) <= 0) {
      setMessage({ type: 'error', text: t('settings.exchangeRate.invalidDecimal') });
      return;
    }
    try {
      await apiRequest<ExchangeRateItem>('/api/v1/tenants/exchange-rates/', {
        method: 'POST',
        body: { rate: trimmed, effective_date: rateDateInput },
      });
      setRateInput('');
      await loadCompanyData();
      void loadAudit();
      setMessage({ type: 'success', text: t('settings.companySection.saved') });
    } catch (err) {
      setMessage({
        type: 'error',
        text: err instanceof ApiError && err.status === 403 ? t('common.accessDenied') : t('common.error'),
      });
    }
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    try {
      await apiRequest<BranchSummary>('/api/v1/tenants/branches/', {
        method: 'POST',
        body: { name: newBranchName.trim(), code: newBranchCode.trim() },
      });
      setNewBranchName('');
      setNewBranchCode('');
      await loadBranches();
      await refreshSession();
      void loadAudit();
      setMessage({ type: 'success', text: t('settings.companySection.saved') });
    } catch (err) {
      setMessage({
        type: 'error',
        text: err instanceof ApiError && err.status === 403 ? t('common.accessDenied') : t('common.error'),
      });
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    try {
      await apiRequest<CompanyUserItem>('/api/v1/auth/users/', {
        method: 'POST',
        body: {
          full_name: newUserName.trim(),
          email: newUserEmail.trim(),
          password: newUserPassword,
          role: newUserRole,
          branch_scope: newUserScope,
          assigned_branch_id: newUserScope === 'SINGLE_BRANCH' ? newUserBranchId : null,
        },
      });
      setNewUserName('');
      setNewUserEmail('');
      setNewUserPassword('');
      await loadUsers();
      void loadAudit();
      setMessage({ type: 'success', text: t('settings.companySection.saved') });
    } catch (err) {
      setMessage({
        type: 'error',
        text: err instanceof ApiError && err.status === 403 ? t('common.accessDenied') : t('common.error'),
      });
    }
  };

  return (
    <section className="card" data-testid="settings-view">
      <h1 className="card-title" style={{ fontSize: 20, marginBottom: 14 }}>
        {t('settings.title')}
      </h1>

      <div className="subtabs" role="tablist">
        <button
          type="button"
          className={`subtab-btn ${activeSubTab === 'company' ? 'active' : ''}`}
          onClick={() => {
            setMessage(null);
            setActiveSubTab('company');
          }}
        >
          {t('settings.tabs.company')}
        </button>
        <button
          type="button"
          className={`subtab-btn ${activeSubTab === 'branches' ? 'active' : ''}`}
          onClick={() => {
            setMessage(null);
            setActiveSubTab('branches');
          }}
        >
          {t('settings.tabs.branches')}
        </button>
        {canViewUsers && (
          <button
            type="button"
            className={`subtab-btn ${activeSubTab === 'users' ? 'active' : ''}`}
            onClick={() => {
              setMessage(null);
              setActiveSubTab('users');
            }}
          >
            {t('settings.tabs.users')}
          </button>
        )}
        {canViewAudit && (
          <button
            type="button"
            className={`subtab-btn ${activeSubTab === 'audit' ? 'active' : ''}`}
            onClick={() => {
              setMessage(null);
              setActiveSubTab('audit');
            }}
          >
            {t('settings.tabs.audit')}
          </button>
        )}
      </div>

      {isDirty && (
        <div className="alert alert-gold" style={{ marginBottom: 16 }} data-testid="settings-unsaved-banner">
          {t('settings.companySection.unsavedHint')}
        </div>
      )}

      {message && (
        <div
          className={`alert ${message.type === 'success' ? 'alert-success' : 'alert-error'}`}
          style={{ marginBottom: 16 }}
        >
          {message.text}
        </div>
      )}

      {activeSubTab === 'company' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          <div>
            <h2 className="card-title">{t('settings.companySection.title')}</h2>
            <form onSubmit={handleSaveCompany} className="form-grid" style={{ marginTop: 12 }}>
              <div className="field">
                <label className="field-label" htmlFor="company-name-input">
                  {t('settings.companySection.name')}
                </label>
                <input
                  id="company-name-input"
                  className="input"
                  value={companyNameInput}
                  onChange={(e) => setCompanyNameInput(e.target.value)}
                  disabled={!canManageCompany}
                />
              </div>

              <div className="field">
                <label className="field-label">{t('settings.companySection.code')}</label>
                <input className="input" value={company?.code ?? ''} disabled dir="ltr" />
              </div>

              <div className="field">
                <label className="field-label">{t('settings.companySection.baseCurrency')}</label>
                <input className="input" value={company?.base_currency ?? 'IQD'} disabled dir="ltr" />
              </div>

              <div className="field">
                <label className="field-label">{t('settings.companySection.secondaryCurrency')}</label>
                <input className="input" value={company?.secondary_currency ?? 'USD'} disabled dir="ltr" />
              </div>

              {canManageCompany && (
                <div>
                  <button type="submit" className="btn btn-primary">
                    {t('settings.companySection.saveCompany')}
                  </button>
                </div>
              )}
            </form>
          </div>

          <hr style={{ border: 'none', borderTop: '1px solid var(--border-color)', margin: 0 }} />

          <div>
            <h2 className="card-title">{t('settings.exchangeRate.title')}</h2>
            <p className="card-subtitle" style={{ marginBottom: 14 }}>
              {company?.latest_exchange_rate
                ? `${t('settings.exchangeRate.currentRate')}: 1 USD = ${company.latest_exchange_rate.rate} IQD (${company.latest_exchange_rate.effective_date})`
                : t('settings.exchangeRate.noRates')}
            </p>

            {canManageRates && (
              <form onSubmit={handleSaveRate} className="form-grid">
                <div className="field">
                  <label className="field-label" htmlFor="exchange-rate-input">
                    {t('settings.exchangeRate.rateLabel')}
                  </label>
                  <input
                    id="exchange-rate-input"
                    type="text"
                    inputMode="decimal"
                    className="input"
                    dir="ltr"
                    placeholder="1310.00"
                    value={rateInput}
                    onChange={(e) => setRateInput(e.target.value)}
                  />
                </div>

                <div className="field">
                  <label className="field-label" htmlFor="exchange-date-input">
                    {t('settings.exchangeRate.dateLabel')}
                  </label>
                  <input
                    id="exchange-date-input"
                    type="date"
                    className="input"
                    dir="ltr"
                    value={rateDateInput}
                    onChange={(e) => setRateDateInput(e.target.value)}
                  />
                </div>

                <div>
                  <button type="submit" className="btn btn-teal">
                    {t('settings.exchangeRate.saveRate')}
                  </button>
                </div>
              </form>
            )}

            {rates.length > 0 && (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t('settings.exchangeRate.dateLabel')}</th>
                      <th>{t('settings.exchangeRate.currentRate')}</th>
                      <th>{t('settings.auditSection.actor')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rates.map((r) => (
                      <tr key={r.id}>
                        <td dir="ltr">{r.effective_date}</td>
                        <td dir="ltr">{`1 ${r.from_currency} = ${r.rate} ${r.to_currency}`}</td>
                        <td dir="ltr">{r.created_by_email ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {activeSubTab === 'branches' && (
        <div>
          <h2 className="card-title">{t('settings.branchesSection.title')}</h2>

          {canManageBranches ? (
            <form onSubmit={handleCreateBranch} className="form-grid" style={{ marginTop: 12 }}>
              <div className="field">
                <label className="field-label">{t('settings.branchesSection.name')}</label>
                <input
                  className="input"
                  value={newBranchName}
                  onChange={(e) => setNewBranchName(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label className="field-label">{t('settings.branchesSection.code')}</label>
                <input
                  className="input"
                  dir="ltr"
                  value={newBranchCode}
                  onChange={(e) => setNewBranchCode(e.target.value)}
                  required
                />
              </div>
              <div>
                <button type="submit" className="btn btn-primary">
                  {t('settings.branchesSection.save')}
                </button>
              </div>
            </form>
          ) : (
            <p className="card-subtitle" style={{ marginTop: 6 }}>
              {t('settings.branchesSection.noPermission')}
            </p>
          )}

          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('settings.branchesSection.name')}</th>
                  <th>{t('settings.branchesSection.code')}</th>
                  <th>{t('settings.branchesSection.status')}</th>
                </tr>
              </thead>
              <tbody>
                {branches.map((b) => (
                  <tr key={b.id}>
                    <td>{b.name}</td>
                    <td dir="ltr">{b.code}</td>
                    <td>
                      <span className={`status-pill ${b.is_active ? 'status-active' : 'status-inactive'}`}>
                        {b.is_active ? t('settings.branchesSection.active') : t('settings.branchesSection.inactive')}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeSubTab === 'users' && (
        <div>
          <h2 className="card-title">{t('settings.usersSection.title')}</h2>
          {!canViewUsers ? (
            <p className="card-subtitle">{t('settings.usersSection.noPermission')}</p>
          ) : (
            <>
              {canManageUsers && (
                <form onSubmit={handleCreateUser} className="form-grid" style={{ marginTop: 12 }}>
                  <div className="field">
                    <label className="field-label">{t('settings.usersSection.fullName')}</label>
                    <input
                      className="input"
                      value={newUserName}
                      onChange={(e) => setNewUserName(e.target.value)}
                      required
                    />
                  </div>
                  <div className="field">
                    <label className="field-label">{t('settings.usersSection.email')}</label>
                    <input
                      type="email"
                      className="input"
                      dir="ltr"
                      value={newUserEmail}
                      onChange={(e) => setNewUserEmail(e.target.value)}
                      required
                    />
                  </div>
                  <div className="field">
                    <label className="field-label">{t('settings.usersSection.password')}</label>
                    <input
                      type="password"
                      className="input"
                      dir="ltr"
                      value={newUserPassword}
                      onChange={(e) => setNewUserPassword(e.target.value)}
                      required
                    />
                  </div>
                  <div className="field">
                    <label className="field-label">{t('settings.usersSection.role')}</label>
                    <select
                      className="select"
                      value={newUserRole}
                      onChange={(e) => setNewUserRole(e.target.value as RoleCode)}
                    >
                      {ROLES.filter((r) => session?.role === 'OWNER' || r !== 'OWNER').map((r) => (
                        <option key={r} value={r}>
                          {t(`roles.${r}`)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label className="field-label">{t('settings.usersSection.scope')}</label>
                    <select
                      className="select"
                      value={newUserScope}
                      onChange={(e) => setNewUserScope(e.target.value as BranchScopeCode)}
                    >
                      <option value="ALL_BRANCHES">{t('scopes.ALL_BRANCHES')}</option>
                      <option value="SINGLE_BRANCH">{t('scopes.SINGLE_BRANCH')}</option>
                    </select>
                  </div>
                  {newUserScope === 'SINGLE_BRANCH' && (
                    <div className="field">
                      <label className="field-label">{t('settings.usersSection.assignedBranch')}</label>
                      <select
                        className="select"
                        value={newUserBranchId}
                        onChange={(e) => setNewUserBranchId(e.target.value)}
                      >
                        {branches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div>
                    <button type="submit" className="btn btn-primary">
                      {t('settings.usersSection.save')}
                    </button>
                  </div>
                </form>
              )}

              <div className="table-wrap desktop-table-only">
                <table className="navy-table">
                  <thead>
                    <tr>
                      <th>{t('settings.usersSection.fullName')}</th>
                      <th>{t('settings.usersSection.email')}</th>
                      <th>{t('settings.usersSection.role')}</th>
                      <th>{t('settings.usersSection.scope')}</th>
                      <th>{t('settings.usersSection.assignedBranch')}</th>
                      <th className="col-actions">{t('common.actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td style={{ fontWeight: 700 }}>{u.full_name}</td>
                        <td dir="ltr">{u.email}</td>
                        <td>{t(`roles.${u.role}`)}</td>
                        <td>{t(`scopes.${u.branch_scope}`)}</td>
                        <td>{u.assigned_branch_name ?? '—'}</td>
                        <td className="col-actions">
                          <RowActions
                            actions={[
                              {
                                key: 'permissions',
                                label: t('permissionsUi.openTabBtn'),
                                icon: <ShieldCheck size={14} />,
                                tone: 'navy',
                                onClick: () => setSelectedPermUserId(u.id),
                              },
                            ]}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mobile-cards-list">
                {users.map((u) => (
                  <div key={u.id} className="mobile-data-card">
                    <div style={{ fontWeight: 700 }}>{u.full_name}</div>
                    <div className="card-subtitle" dir="ltr">{u.email}</div>
                    <div className="card-subtitle">{t(`roles.${u.role}`)} · {t(`scopes.${u.branch_scope}`)}</div>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ width: '100%', marginTop: 10 }}
                      onClick={() => setSelectedPermUserId(u.id)}
                    >
                      <ShieldCheck size={14} /> {t('permissionsUi.openTabBtn')}
                    </button>
                  </div>
                ))}
              </div>

              {selectedPermUserId && (
                <UserPermissionsPanel
                  membershipId={selectedPermUserId}
                  allUsers={users}
                  onClose={() => setSelectedPermUserId(null)}
                  onSaved={() => void loadUsers()}
                />
              )}
            </>
          )}
        </div>
      )}

      {activeSubTab === 'audit' && (
        <div>
          <h2 className="card-title">{t('settings.auditSection.title')}</h2>
          {!canViewAudit ? (
            <p className="card-subtitle">{t('settings.auditSection.noPermission')}</p>
          ) : auditLogs.length === 0 ? (
            <p className="card-subtitle">{t('settings.auditSection.empty')}</p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{t('settings.auditSection.time')}</th>
                    <th>{t('settings.auditSection.actor')}</th>
                    <th>{t('settings.auditSection.action')}</th>
                    <th>{t('settings.auditSection.branch')}</th>
                    <th>{t('settings.auditSection.target')}</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td dir="ltr">{new Date(log.created_at).toLocaleString()}</td>
                      <td dir="ltr">{log.actor_email ?? '—'}</td>
                      <td dir="ltr">{log.action}</td>
                      <td>{log.branch_name ?? '—'}</td>
                      <td dir="ltr">{log.target_type || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
