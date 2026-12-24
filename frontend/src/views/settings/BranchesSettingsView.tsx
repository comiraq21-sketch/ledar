import React, { useCallback, useEffect, useState } from 'react';
import { Building2, Plus } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { BranchSummary } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';

export const BranchesSettingsView: React.FC = () => {
  const { t } = useI18n();
  const { session, hasPermission, refreshSession } = useAuth();
  const canManage = hasPermission('branch.manage') && session?.branch_scope === 'ALL_BRANCHES';

  const [branches, setBranches] = useState<BranchSummary[]>([]);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadBranches = useCallback(async () => {
    setLoading(true);
    try {
      setBranches(await apiRequest<BranchSummary[]>('/api/v1/tenants/branches/'));
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadBranches();
  }, [loadBranches, session?.active_company?.id]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      await apiRequest('/api/v1/tenants/branches/', {
        method: 'POST',
        body: { name: name.trim(), code: code.trim() },
      });
      setName('');
      setCode('');
      await loadBranches();
      await refreshSession();
      setMessage({ type: 'success', text: t('settings.companySection.saved') });
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ref-card" data-testid="branches-settings-view">
      <div className="ref-card-header">
        <div>
          <h1 className="card-title" style={{ fontSize: 20, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Building2 size={20} /> {t('nav.sub.settings_branches')}
          </h1>
          <p className="card-subtitle">{t('settings.branchesSection.title')}</p>
        </div>
      </div>

      {message && (
        <div className={`alert ${message.type === 'success' ? 'alert-success' : 'alert-error'}`} style={{ marginBottom: 14 }}>
          {message.text}
        </div>
      )}

      {canManage && (
        <form onSubmit={handleCreate} className="form-grid" style={{ marginBottom: 18, alignItems: 'end' }}>
          <div className="field">
            <label className="field-label">{t('settings.branchesSection.name')}</label>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="field">
            <label className="field-label">{t('settings.branchesSection.code')}</label>
            <input className="input" dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} required />
          </div>
          <div>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              <Plus size={15} /> {t('settings.branchesSection.add')}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="card-subtitle">{t('common.loading')}</p>
      ) : (
        <>
          <div className="table-wrap desktop-table-only">
            <table className="navy-table">
              <thead>
                <tr>
                  <th>{t('settings.branchesSection.name')}</th>
                  <th>{t('settings.branchesSection.code')}</th>
                  <th>{t('contactsImport.col.status')}</th>
                </tr>
              </thead>
              <tbody>
                {branches.map((b) => (
                  <tr key={b.id}>
                    <td style={{ fontWeight: 700 }}>{b.name}</td>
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

          <div className="mobile-cards-list">
            {branches.map((b) => (
              <div key={b.id} className="mobile-data-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong>{b.name}</strong>
                  <span className={`status-pill ${b.is_active ? 'status-active' : 'status-inactive'}`}>
                    {b.is_active ? t('settings.branchesSection.active') : t('settings.branchesSection.inactive')}
                  </span>
                </div>
                <div className="card-subtitle" dir="ltr">{b.code}</div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};
