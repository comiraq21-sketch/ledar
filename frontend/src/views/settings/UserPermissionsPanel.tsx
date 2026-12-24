import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Lock, Save, ShieldCheck } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { CompanyUserItem } from '../../api/types';
import { SearchCombobox } from '../../components/SearchCombobox';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';

interface MatrixSection {
  key: string;
  module_permission: string;
  actions: Record<string, string>;
  extra?: string[];
}

interface CatalogResponse {
  sections: MatrixSection[];
  role_templates: Record<string, string[]>;
  branches: Array<{ id: string; code: string; name: string }>;
  warehouses: Array<{ id: string; code: string; name: string; branch_id: string }>;
  cash_accounts: Array<{ id: string; code: string; name: string; kind: string; currency: string; branch_id: string }>;
}

interface UserPermsResponse {
  membership_id: string;
  user_id: string;
  email: string;
  full_name: string;
  role: string;
  is_active: boolean;
  is_owner: boolean;
  is_last_owner: boolean;
  is_customized: boolean;
  permissions: string[];
  allowed_branch_ids: string[];
  allowed_warehouse_ids: string[];
  allowed_cash_account_ids: string[];
}

interface UserPermissionsPanelProps {
  membershipId: string;
  allUsers: CompanyUserItem[];
  onClose?: () => void;
  onSaved?: () => void;
}

const ACTION_COLUMNS = ['view', 'create', 'edit', 'delete', 'print', 'export', 'approve', 'post', 'cancel'] as const;
const TEMPLATE_ROLES = ['OWNER', 'MANAGER', 'ACCOUNTANT', 'CASHIER', 'EMPLOYEE', 'VIEWER'] as const;

export const UserPermissionsPanel: React.FC<UserPermissionsPanelProps> = ({
  membershipId,
  allUsers,
  onClose,
  onSaved,
}) => {
  const { t } = useI18n();
  const { hasPermission, refreshSession } = useAuth();
  const canManage = hasPermission('user.manage');

  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [userPerms, setUserPerms] = useState<UserPermsResponse | null>(null);
  const [selectedPerms, setSelectedPerms] = useState<Set<string>>(new Set());
  const [branchIds, setBranchIds] = useState<Set<string>>(new Set());
  const [warehouseIds, setWarehouseIds] = useState<Set<string>>(new Set());
  const [cashIds, setCashIds] = useState<Set<string>>(new Set());
  const [copySource, setCopySource] = useState<CompanyUserItem | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cat, up] = await Promise.all([
        apiRequest<CatalogResponse>('/api/v1/auth/permissions/catalog/'),
        apiRequest<UserPermsResponse>(`/api/v1/auth/users/${membershipId}/permissions/`),
      ]);
      setCatalog(cat);
      setUserPerms(up);
      setSelectedPerms(new Set(up.permissions));
      setBranchIds(new Set(up.allowed_branch_ids));
      setWarehouseIds(new Set(up.allowed_warehouse_ids));
      setCashIds(new Set(up.allowed_cash_account_ids));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [membershipId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const togglePerm = (key: string) => {
    if (!canManage || userPerms?.is_owner) return;
    setSelectedPerms((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleId = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, id: string) => {
    if (!canManage || userPerms?.is_owner) return;
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const applyTemplate = (roleCode: string) => {
    if (!catalog || !canManage || userPerms?.is_owner) return;
    const tpl = catalog.role_templates[roleCode] || [];
    setSelectedPerms(new Set(tpl));
    setSuccess(t('permissionsUi.templateApplied', { role: t(`roles.${roleCode}`) }));
  };

  const handleSave = async () => {
    if (!userPerms || !canManage || userPerms.is_owner) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const updated = await apiRequest<UserPermsResponse>(
        `/api/v1/auth/users/${membershipId}/permissions/`,
        {
          method: 'PUT',
          body: {
            permissions: Array.from(selectedPerms),
            allowed_branch_ids: Array.from(branchIds),
            allowed_warehouse_ids: Array.from(warehouseIds),
            allowed_cash_account_ids: Array.from(cashIds),
          },
        }
      );
      setUserPerms(updated);
      setSelectedPerms(new Set(updated.permissions));
      setSuccess(t('permissionsUi.savedImmediate'));
      await refreshSession();
      onSaved?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const handleCopyFromUser = async () => {
    if (!copySource || !canManage || userPerms?.is_owner) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const updated = await apiRequest<UserPermsResponse>(
        `/api/v1/auth/users/${membershipId}/permissions/copy-from/`,
        {
          method: 'POST',
          body: { source_membership_id: copySource.id },
        }
      );
      setUserPerms(updated);
      setSelectedPerms(new Set(updated.permissions));
      setBranchIds(new Set(updated.allowed_branch_ids));
      setWarehouseIds(new Set(updated.allowed_warehouse_ids));
      setCashIds(new Set(updated.allowed_cash_account_ids));
      setCopySource(null);
      setSuccess(t('permissionsUi.copiedSuccess', { name: copySource.full_name }));
      await refreshSession();
      onSaved?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <p className="card-subtitle">{t('common.loading')}</p>;
  if (!catalog || !userPerms) return <div className="alert alert-error">{error || t('common.error')}</div>;

  const isLocked = userPerms.is_owner || !canManage;
  const otherUsers = allUsers.filter((u) => u.id !== membershipId);

  return (
    <div className="ref-card" style={{ marginTop: 16 }} data-testid="user-permissions-panel">
      <div className="ref-card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldCheck size={18} />
            {t('permissionsUi.title')} — {userPerms.full_name} ({userPerms.email})
          </h3>
          <p className="card-subtitle">{t('permissionsUi.subtitle')}</p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {!isLocked && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving}
              onClick={() => void handleSave()}
              data-testid="save-user-permissions-btn"
            >
              <Save size={15} /> {saving ? t('common.loading') : t('permissionsUi.saveBtn')}
            </button>
          )}
          {onClose && (
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              {t('common.close')}
            </button>
          )}
        </div>
      </div>

      {userPerms.is_owner && (
        <div className="alert alert-gold" style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Lock size={16} /> {t('permissionsUi.ownerAlwaysFull')}
        </div>
      )}
      {error && <div className="alert alert-error" style={{ marginBottom: 12 }}>{error}</div>}
      {success && <div className="alert alert-success" style={{ marginBottom: 12 }}>{success}</div>}

      {/* Role Templates & Copy From User */}
      {!isLocked && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 16, padding: 12, borderRadius: 10, background: 'rgba(15,23,42,0.03)', border: '1px solid var(--border-color)' }}>
          <div>
            <div className="field-label" style={{ marginBottom: 6 }}>{t('permissionsUi.roleTemplates')}</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {TEMPLATE_ROLES.filter((r) => r !== 'OWNER').map((r) => (
                <button
                  key={r}
                  type="button"
                  className="btn btn-secondary"
                  style={{ fontSize: 12, padding: '6px 10px' }}
                  onClick={() => applyTemplate(r)}
                >
                  {t(`roles.${r}`)}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
            <div style={{ flex: '1 1 240px' }}>
              <label className="field-label">{t('permissionsUi.copyFromUser')}</label>
              <SearchCombobox
                items={otherUsers}
                selectedText={copySource ? `${copySource.full_name} (${copySource.email})` : ''}
                onSelect={(u) => setCopySource(u)}
                onClear={() => setCopySource(null)}
                filterFn={(u, q) =>
                  u.full_name.toLowerCase().includes(q.toLowerCase()) ||
                  u.email.toLowerCase().includes(q.toLowerCase())
                }
                renderOption={(u) => <span>{u.full_name} — <small>{u.email}</small></span>}
                getKey={(u) => u.id}
                placeholder={t('permissionsUi.searchUser')}
                emptyText={t('common.noResults')}
              />
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!copySource || saving}
              onClick={() => void handleCopyFromUser()}
            >
              <Copy size={14} /> {t('permissionsUi.copyBtn')}
            </button>
          </div>
        </div>
      )}

      {/* Granular Matrix — Desktop Table */}
      <div className="table-wrap desktop-table-only">
        <table className="navy-table">
          <thead>
            <tr>
              <th>{t('permissionsUi.section')}</th>
              {ACTION_COLUMNS.map((act) => (
                <th key={act} style={{ textAlign: 'center' }}>{t(`permissionsUi.actions.${act}`)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {catalog.sections.map((sec) => (
              <tr key={sec.key}>
                <td style={{ fontWeight: 700 }}>{t(`permissionsUi.sections.${sec.key}`)}</td>
                {ACTION_COLUMNS.map((act) => {
                  const permKey = sec.actions[act];
                  if (!permKey) {
                    return <td key={act} style={{ textAlign: 'center', color: '#94a3b8' }}>—</td>;
                  }
                  const checked = selectedPerms.has(permKey);
                  return (
                    <td key={act} style={{ textAlign: 'center' }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={isLocked}
                        onChange={() => togglePerm(permKey)}
                        aria-label={`${sec.key}.${act}`}
                        style={{ width: 17, height: 17, cursor: isLocked ? 'not-allowed' : 'pointer' }}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Granular Matrix — Mobile Cards */}
      <div className="mobile-cards-list">
        {catalog.sections.map((sec) => (
          <div key={sec.key} className="mobile-data-card">
            <div style={{ fontWeight: 700, marginBottom: 8 }}>{t(`permissionsUi.sections.${sec.key}`)}</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {ACTION_COLUMNS.map((act) => {
                const permKey = sec.actions[act];
                if (!permKey) return null;
                const checked = selectedPerms.has(permKey);
                return (
                  <label
                    key={act}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '6px 10px',
                      borderRadius: 8,
                      border: '1px solid var(--border-color)',
                      background: checked ? 'rgba(5,150,105,0.12)' : 'transparent',
                      fontSize: 13,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={isLocked}
                      onChange={() => togglePerm(permKey)}
                    />
                    {t(`permissionsUi.actions.${act}`)}
                  </label>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Resource Scoping: Branches, Warehouses, Cashboxes */}
      <div className="form-grid" style={{ marginTop: 18 }}>
        <div className="ref-card" style={{ padding: 12 }}>
          <div className="field-label" style={{ marginBottom: 8 }}>{t('permissionsUi.allowedBranches')}</div>
          <p className="card-subtitle" style={{ fontSize: 11, marginBottom: 8 }}>{t('permissionsUi.emptyMeansAll')}</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {catalog.branches.map((b) => (
              <label key={b.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={branchIds.has(b.id)}
                  disabled={isLocked}
                  onChange={() => toggleId(setBranchIds, b.id)}
                />
                {b.name} ({b.code})
              </label>
            ))}
          </div>
        </div>

        <div className="ref-card" style={{ padding: 12 }}>
          <div className="field-label" style={{ marginBottom: 8 }}>{t('permissionsUi.allowedWarehouses')}</div>
          <p className="card-subtitle" style={{ fontSize: 11, marginBottom: 8 }}>{t('permissionsUi.emptyMeansAll')}</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {catalog.warehouses.map((w) => (
              <label key={w.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={warehouseIds.has(w.id)}
                  disabled={isLocked}
                  onChange={() => toggleId(setWarehouseIds, w.id)}
                />
                {w.name} ({w.code})
              </label>
            ))}
          </div>
        </div>

        <div className="ref-card" style={{ padding: 12 }}>
          <div className="field-label" style={{ marginBottom: 8 }}>{t('permissionsUi.allowedCashboxes')}</div>
          <p className="card-subtitle" style={{ fontSize: 11, marginBottom: 8 }}>{t('permissionsUi.emptyMeansAll')}</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {catalog.cash_accounts.map((c) => (
              <label key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={cashIds.has(c.id)}
                  disabled={isLocked}
                  onChange={() => toggleId(setCashIds, c.id)}
                />
                {c.name} ({c.currency})
              </label>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
