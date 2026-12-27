import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Lock, RotateCcw, Save, ShieldCheck, X } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { CompanyUserItem } from '../../api/types';
import { SearchCombobox } from '../../components/SearchCombobox';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { PermissionMatrixEditor } from './PermissionMatrixEditor';

interface CatalogResponse {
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

export const UserPermissionsPanel: React.FC<UserPermissionsPanelProps> = ({
  membershipId,
  allUsers,
  onClose,
  onSaved,
}) => {
  const { t } = useI18n();
  const { session, hasPermission, refreshSession } = useAuth();
  const canManage = hasPermission('user.manage');
  const actorGrantable =
    session?.role === 'OWNER' ? null : new Set(session?.permissions || []);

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

  const toggleId = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, id: string) => {
    if (!canManage || userPerms?.is_owner) return;
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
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

  const handleResetToRole = async () => {
    if (!userPerms || !canManage || userPerms.is_owner) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const updated = await apiRequest<UserPermsResponse>(
        `/api/v1/auth/users/${membershipId}/permissions/`,
        {
          method: 'PUT',
          body: { reset_to_role: true },
        }
      );
      setUserPerms(updated);
      setSelectedPerms(new Set(updated.permissions));
      setSuccess(t('usersView.resetToRoleSuccess'));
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
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      onClick={() => onClose?.()}
      data-testid="user-permissions-panel"
    >
      <div
        className="modal-card ledar-modal-shell"
        style={{ maxWidth: 920, width: '96vw', maxHeight: '92dvh', padding: 0, display: 'flex', flexDirection: 'column' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ledar-modal-header" style={{ padding: '16px 20px', borderBottom: '1px solid #e2e8f0', marginBottom: 0 }}>
          <div>
            <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
              <ShieldCheck size={18} color="#0d9488" />
              <span>{t('permissionsUi.title')} — {userPerms.full_name}</span>
            </h3>
            <p className="card-subtitle" style={{ marginTop: 3 }}>
              <span dir="ltr">{userPerms.email}</span> · {userPerms.is_customized ? t('usersView.customPermsBadge') : t('usersView.rolePermsBadge')}
            </p>
          </div>
          {onClose && (
            <button type="button" className="topbar-mini-btn" onClick={onClose} aria-label={t('common.close')}>
              <X size={17} />
            </button>
          )}
        </div>

        <div className="ledar-modal-body" style={{ padding: '16px 20px', overflowY: 'auto', flex: 1 }}>

      {userPerms.is_owner && (
        <div className="alert alert-gold" style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Lock size={16} /> {t('permissionsUi.ownerAlwaysFull')}
        </div>
      )}
      {error && <div className="alert alert-error" style={{ marginBottom: 12 }}>{error}</div>}
      {success && <div className="alert alert-success" style={{ marginBottom: 12 }}>{success}</div>}

      {/* Copy From Another User */}
      {!isLocked && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end', marginBottom: 16 }}>
          <div style={{ flex: '1 1 260px' }}>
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
      )}

      {/* Human-Readable Permission Matrix */}
      <PermissionMatrixEditor
        selected={selectedPerms}
        onChange={setSelectedPerms}
        disabled={isLocked}
        grantablePermissions={actorGrantable}
      />

      {/* Resource Scoping: Branches, Warehouses, Cashboxes */}
      <div className="form-grid" style={{ marginTop: 18 }}>
        <div className="ref-card" style={{ padding: 12 }}>
          <div className="field-label" style={{ marginBottom: 6 }}>{t('permissionsUi.allowedBranches')}</div>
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
          <div className="field-label" style={{ marginBottom: 6 }}>{t('permissionsUi.allowedWarehouses')}</div>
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
          <div className="field-label" style={{ marginBottom: 6 }}>{t('permissionsUi.allowedCashboxes')}</div>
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

      <div className="ledar-modal-footer" style={{ padding: '12px 20px', borderTop: '1px solid #e2e8f0', display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        {!isLocked && userPerms.is_customized && (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={saving}
            onClick={() => void handleResetToRole()}
            data-testid="reset-to-role-perms-btn"
          >
            <RotateCcw size={14} /> {t('usersView.resetToRoleBtn')}
          </button>
        )}
        {onClose && (
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {t('common.close')}
          </button>
        )}
        {!isLocked && (
          <button
            type="button"
            className="btn-ref-teal"
            disabled={saving}
            onClick={() => void handleSave()}
            data-testid="save-user-permissions-btn"
          >
            <Save size={15} /> {saving ? t('common.loading') : t('permissionsUi.saveBtn')}
          </button>
        )}
      </div>
      </div>
    </div>
  );
};
