import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Lock, Pencil, Plus, Save, ShieldCheck, Trash2, Users, X } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import { RowActions } from '../../components/RowActions';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { PermissionMatrixEditor } from './PermissionMatrixEditor';

export interface CompanyRoleItem {
  id: string;
  code: string;
  name: string;
  is_system: boolean;
  is_locked: boolean;
  permissions: string[];
  permissions_count: number;
  users_count: number;
  created_at: string;
}

export const RolesPermissionsView: React.FC = () => {
  const { t } = useI18n();
  const { session, hasPermission, refreshSession } = useAuth();
  const canManage = hasPermission('user.manage');
  const actorGrantable =
    session?.role === 'OWNER' ? null : new Set(session?.permissions || []);

  const [roles, setRoles] = useState<CompanyRoleItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Selected role for editing permissions
  const [editingRole, setEditingRole] = useState<CompanyRoleItem | null>(null);
  const [draftPerms, setDraftPerms] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);

  // Create Role modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newRoleName, setNewRoleName] = useState('');
  const [newRolePerms, setNewRolePerms] = useState<Set<string>>(new Set(['module.dashboard']));

  // Rename / Duplicate modal
  const [nameModal, setNameModal] = useState<{ mode: 'rename' | 'duplicate'; role: CompanyRoleItem } | null>(null);
  const [nameInput, setNameInput] = useState('');

  const loadRoles = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await apiRequest<CompanyRoleItem[]>('/api/v1/auth/roles/');
      setRoles(list);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadRoles();
  }, [loadRoles, session?.active_company?.id]);

  const openMatrix = (r: CompanyRoleItem) => {
    setEditingRole(r);
    setDraftPerms(new Set(r.permissions));
    setError(null);
    setSuccess(null);
  };

  const handleSaveRolePerms = async () => {
    if (!editingRole || editingRole.is_locked) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const updated = await apiRequest<CompanyRoleItem>(`/api/v1/auth/roles/${editingRole.id}/`, {
        method: 'PATCH',
        body: { permissions: Array.from(draftPerms) },
      });
      setEditingRole(updated);
      setSuccess(t('rolesView.savedImmediate', { name: updated.name }));
      await loadRoles();
      await refreshSession();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const handleCreateRole = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const created = await apiRequest<CompanyRoleItem>('/api/v1/auth/roles/', {
        method: 'POST',
        body: { name: newRoleName.trim(), permissions: Array.from(newRolePerms) },
      });
      setCreateOpen(false);
      setNewRoleName('');
      setNewRolePerms(new Set(['module.dashboard']));
      setSuccess(t('rolesView.createdSuccess', { name: created.name }));
      await loadRoles();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const handleNameModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameModal) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      if (nameModal.mode === 'rename') {
        await apiRequest(`/api/v1/auth/roles/${nameModal.role.id}/`, {
          method: 'PATCH',
          body: { name: nameInput.trim() },
        });
        setSuccess(t('rolesView.renamedSuccess'));
      } else {
        await apiRequest(`/api/v1/auth/roles/${nameModal.role.id}/duplicate/`, {
          method: 'POST',
          body: { name: nameInput.trim() },
        });
        setSuccess(t('rolesView.duplicatedSuccess'));
      }
      setNameModal(null);
      setNameInput('');
      await loadRoles();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRole = async (r: CompanyRoleItem) => {
    setError(null);
    setSuccess(null);
    try {
      await apiRequest(`/api/v1/auth/roles/${r.id}/`, { method: 'DELETE' });
      if (editingRole?.id === r.id) setEditingRole(null);
      setSuccess(t('rolesView.deletedSuccess', { name: r.name }));
      await loadRoles();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    }
  };

  const customRolesCount = roles.filter((r) => !r.is_system).length;
  const totalAssignedUsers = roles.reduce((acc, r) => acc + (r.users_count || 0), 0);

  return (
    <div className="sales-pro-view settings-pro-view" data-testid="roles-permissions-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#7c3aed' }}>
            <ShieldCheck size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('rolesView.title')}</h1>
            <p className="card-subtitle">{t('rolesView.subtitle')}</p>
          </div>
        </div>
        <div className="ref-toolbar">
          {canManage && (
            <button
              type="button"
              className="btn-ref-teal"
              onClick={() => {
                setNewRoleName('');
                setNewRolePerms(new Set(['module.dashboard']));
                setCreateOpen(true);
              }}
              data-testid="create-role-btn"
            >
              <Plus size={15} /> {t('rolesView.createBtn')}
            </button>
          )}
        </div>
      </div>

      <div className="sales-pro-kpi-strip">
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}><ShieldCheck size={18} /></span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('rolesView.title')}</span>
            <span className="sales-pro-kpi-value" dir="ltr">{roles.length}</span>
          </div>
        </div>
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#c99a3b' }}><Lock size={18} /></span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('rolesView.customRole')}</span>
            <span className="sales-pro-kpi-value" dir="ltr">{customRolesCount}</span>
          </div>
        </div>
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0d9488' }}><Users size={18} /></span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('rolesView.col.usersCount')}</span>
            <span className="sales-pro-kpi-value" dir="ltr">{totalAssignedUsers}</span>
          </div>
        </div>
      </div>

      <div className="settings-pro-section-card">
        {error && <div className="alert alert-error" style={{ margin: 14 }}>{error}</div>}
        {void success}

        {loading ? (
          <p className="card-subtitle">{t('common.loading')}</p>
        ) : (
          <>
            <div className="table-wrap desktop-table-only">
              <table className="navy-table">
                <thead>
                  <tr>
                    <th>{t('rolesView.col.name')}</th>
                    <th>{t('rolesView.col.usersCount')}</th>
                    <th>{t('rolesView.col.permsCount')}</th>
                    <th>{t('rolesView.col.type')}</th>
                    <th className="col-actions">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {roles.map((r) => (
                    <tr key={r.id}>
                      <td style={{ fontWeight: 700 }}>
                        {r.name}{' '}
                        {r.is_locked && <Lock size={13} style={{ verticalAlign: 'middle', color: '#d97706' }} />}
                      </td>
                      <td dir="ltr" className="num-cell">
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Users size={13} /> {r.users_count}
                        </span>
                      </td>
                      <td dir="ltr" className="num-cell">{r.permissions_count}</td>
                      <td>
                        <span className={`status-pill ${r.is_locked ? 'status-active' : r.is_system ? 'status-draft' : 'status-active'}`}>
                          {r.is_locked ? t('rolesView.lockedOwner') : r.is_system ? t('rolesView.systemEditable') : t('rolesView.customRole')}
                        </span>
                      </td>
                      <td className="col-actions">
                        <RowActions
                          actions={[
                            {
                              key: 'perms',
                              label: t('rolesView.setPermissions'),
                              icon: <ShieldCheck size={14} />,
                              tone: 'navy',
                              onClick: () => openMatrix(r),
                            },
                            {
                              key: 'duplicate',
                              label: t('rolesView.duplicateRole'),
                              icon: <Copy size={14} />,
                              tone: 'blue',
                              hidden: !canManage,
                              onClick: () => {
                                setNameModal({ mode: 'duplicate', role: r });
                                setNameInput(`${r.name} (2)`);
                              },
                            },
                            {
                              key: 'rename',
                              label: t('rolesView.renameRole'),
                              icon: <Pencil size={14} />,
                              tone: 'amber',
                              hidden: !canManage || r.is_locked,
                              onClick: () => {
                                setNameModal({ mode: 'rename', role: r });
                                setNameInput(r.name);
                              },
                            },
                            {
                              key: 'delete',
                              label: t('rolesView.deleteRole'),
                              icon: <Trash2 size={14} />,
                              tone: 'red',
                              hidden: !canManage || r.is_locked,
                              onClick: () => void handleDeleteRole(r),
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="mobile-cards-list">
              {roles.map((r) => (
                <div key={r.id} className="mobile-data-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>{r.name}</strong>
                    <span className="status-pill status-draft" dir="ltr">{r.users_count} {t('rolesView.usersShort')}</span>
                  </div>
                  <div className="card-subtitle" style={{ marginTop: 4 }}>
                    {t('rolesView.col.permsCount')}: {r.permissions_count}
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={() => openMatrix(r)}>
                      <ShieldCheck size={14} /> {t('rolesView.setPermissions')}
                    </button>
                    {canManage && !r.is_locked && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => {
                          setNameModal({ mode: 'duplicate', role: r });
                          setNameInput(`${r.name} (2)`);
                        }}
                      >
                        <Copy size={14} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Role Permissions Matrix Modal / Drawer (Sticky Header + Sticky Footer + Scroll Lock) */}
      {editingRole && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setEditingRole(null)}
          data-testid="role-permissions-editor"
        >
          <div
            className="modal-card ledar-modal-shell"
            style={{ maxWidth: 900, width: '96vw', maxHeight: '90dvh', padding: 0, display: 'flex', flexDirection: 'column' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="ledar-modal-header" style={{ padding: '16px 20px', borderBottom: '1px solid #e2e8f0', marginBottom: 0 }}>
              <div>
                <h2 className="card-title" style={{ margin: 0 }}>{t('rolesView.setPermissions')} — {editingRole.name}</h2>
                <p className="card-subtitle" style={{ marginTop: 3 }}>
                  {editingRole.is_locked ? t('permissionsUi.ownerAlwaysFull') : t('rolesView.immediateHint')}
                </p>
              </div>
              <button
                type="button"
                className="topbar-mini-btn"
                onClick={() => setEditingRole(null)}
                aria-label={t('common.close')}
              >
                <X size={17} />
              </button>
            </div>

            <div className="ledar-modal-body" style={{ padding: '16px 20px', overflowY: 'auto', flex: 1 }}>
              <PermissionMatrixEditor
                selected={draftPerms}
                onChange={setDraftPerms}
                disabled={!canManage || editingRole.is_locked}
                grantablePermissions={actorGrantable}
              />
            </div>

            <div className="ledar-modal-footer" style={{ padding: '12px 20px', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setEditingRole(null)}>
                {t('common.close')}
              </button>
              {canManage && !editingRole.is_locked && (
                <button
                  type="button"
                  className="btn-ref-teal"
                  disabled={saving}
                  onClick={() => void handleSaveRolePerms()}
                  data-testid="save-role-permissions-btn"
                >
                  <Save size={15} /> {saving ? t('common.loading') : t('rolesView.saveRolePerms')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Create Role Modal */}
      {createOpen && (
        <div className="modal-backdrop" onClick={() => setCreateOpen(false)}>
          <div className="modal-card ledar-modal-shell" style={{ maxWidth: 860, width: '96vw', maxHeight: '90dvh', padding: 0, display: 'flex', flexDirection: 'column' }} onClick={(e) => e.stopPropagation()}>
            <div className="ledar-modal-header" style={{ padding: '16px 20px', borderBottom: '1px solid #e2e8f0', marginBottom: 0 }}>
              <h3 className="card-title" style={{ margin: 0 }}>{t('rolesView.createBtn')}</h3>
              <button type="button" className="topbar-mini-btn" onClick={() => setCreateOpen(false)} aria-label={t('common.cancel')}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleCreateRole} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
              <div className="ledar-modal-body" style={{ padding: '16px 20px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div className="field">
                  <label className="field-label">{t('rolesView.col.name')} *</label>
                  <input
                    className="input"
                    value={newRoleName}
                    onChange={(e) => setNewRoleName(e.target.value)}
                    required
                  />
                </div>
                <PermissionMatrixEditor
                  selected={newRolePerms}
                  onChange={setNewRolePerms}
                  grantablePermissions={actorGrantable}
                />
              </div>
              <div className="ledar-modal-footer" style={{ padding: '12px 20px', borderTop: '1px solid #e2e8f0', display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>
                  {t('common.cancel')}
                </button>
                <button type="submit" className="btn-ref-teal" disabled={saving}>
                  {saving ? t('common.loading') : t('rolesView.createBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Rename / Duplicate Modal */}
      {nameModal && (
        <div className="modal-backdrop" onClick={() => setNameModal(null)}>
          <div className="modal-card" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <div className="ledar-modal-header">
              <h3 className="card-title" style={{ margin: 0 }}>
                {nameModal.mode === 'rename' ? t('rolesView.renameRole') : t('rolesView.duplicateRole')}
              </h3>
              <button type="button" className="topbar-mini-btn" onClick={() => setNameModal(null)} aria-label={t('common.cancel')}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleNameModalSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field">
                <label className="field-label">{t('rolesView.col.name')} *</label>
                <input
                  className="input"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  required
                />
              </div>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setNameModal(null)}>
                  {t('common.cancel')}
                </button>
                <button type="submit" className="btn-ref-teal" disabled={saving}>
                  {saving ? t('common.loading') : t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
