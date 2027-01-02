import React, { useCallback, useEffect, useState } from 'react';
import { Building2, CheckCircle2, MapPin, Plus, X } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { BranchSummary } from '../../api/types';
import { ListPagination, useListPagination } from '../../components/ListPagination';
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
  const [modalOpen, setModalOpen] = useState(false);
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
      setModalOpen(false);
      await loadBranches();
      await refreshSession();
      setMessage({ type: 'success', text: t('settings.companySection.saved') });
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setSaving(false);
    }
  };

  const activeBranchesCount = branches.filter((b) => b.is_active).length;
  const pagination = useListPagination(branches, 25);

  return (
    <div className="sales-pro-view settings-pro-view" data-testid="branches-settings-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#0d9488' }}>
            <Building2 size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('nav.sub.settings_branches')}</h1>
            <p className="card-subtitle">{t('settings.branchesSection.title')}</p>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className="pill-badge pill-teal" dir="ltr">{branches.length}</span>
          {canManage && (
            <button
              type="button"
              className="btn-ref-teal"
              onClick={() => {
                setName('');
                setCode('');
                setModalOpen(true);
              }}
              data-testid="open-add-branch-modal"
            >
              <Plus size={15} /> {t('settings.branchesSection.add')}
            </button>
          )}
        </div>
      </div>

      <div className="sales-pro-kpi-strip">
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}><Building2 size={18} /></span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('nav.sub.settings_branches')}</span>
            <span className="sales-pro-kpi-value" dir="ltr">{branches.length}</span>
          </div>
        </div>
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#059669' }}><CheckCircle2 size={18} /></span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('settings.branchesSection.active')}</span>
            <span className="sales-pro-kpi-value" dir="ltr">{activeBranchesCount}</span>
          </div>
        </div>
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#c99a3b' }}><MapPin size={18} /></span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('printStudio.branchLabel')}</span>
            <span className="sales-pro-kpi-value" style={{ fontSize: 15 }}>{session?.active_branch?.name || '—'}</span>
          </div>
        </div>
      </div>

      {message && message.type === 'error' && (
        <div className="alert alert-error">
          {message.text}
        </div>
      )}

      {modalOpen && canManage && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={() => setModalOpen(false)}>
          <div className="modal-card" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <div className="ledar-modal-header">
              <h2 className="card-title" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Building2 size={18} color="#0d9488" /> {t('settings.branchesSection.add')}
              </h2>
              <button
                type="button"
                className="ledar-modal-close-btn"
                onClick={() => setModalOpen(false)}
                aria-label={t('common.close')}
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 6 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('settings.branchesSection.name')} *</label>
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('settings.branchesSection.code')} *</label>
                <input className="input" dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} required />
              </div>
              <div className="modal-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>
                  {t('common.cancel')}
                </button>
                <button type="submit" className="btn-ref-teal" disabled={saving}>
                  <Plus size={15} /> {saving ? t('common.loading') : t('settings.branchesSection.add')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="settings-pro-section-card">
        {loading ? (
          <div className="settings-pro-section-body"><p className="card-subtitle">{t('common.loading')}</p></div>
        ) : (
          <>
            <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
              <table className="navy-table">
                <thead>
                  <tr>
                    <th>{t('settings.branchesSection.name')}</th>
                    <th>{t('settings.branchesSection.code')}</th>
                    <th>{t('contactsImport.col.status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.pagedItems.map((b) => (
                    <tr key={b.id}>
                      <td style={{ fontWeight: 700, color: '#0b2142' }}>{b.name}</td>
                      <td><span className="pill-doc" dir="ltr">{b.code}</span></td>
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
              {pagination.pagedItems.map((b) => (
                <div key={b.id} className="mobile-data-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong style={{ color: '#0b2142' }}>{b.name}</strong>
                    <span className={`status-pill ${b.is_active ? 'status-active' : 'status-inactive'}`}>
                      {b.is_active ? t('settings.branchesSection.active') : t('settings.branchesSection.inactive')}
                    </span>
                  </div>
                  <div className="card-subtitle" dir="ltr" style={{ marginTop: 4 }}>{b.code}</div>
                </div>
              ))}
            </div>
            <ListPagination {...pagination.paginationProps} testIdPrefix="settings-branches" />
          </>
        )}
      </div>
    </div>
  );
};
