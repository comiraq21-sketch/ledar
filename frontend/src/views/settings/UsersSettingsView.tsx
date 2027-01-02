import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pencil, Plus, Power, RotateCcw, ShieldCheck, Sliders, Users, X } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { BranchScopeCode, BranchSummary, CompanyUserItem } from '../../api/types';
import { ListPagination, useListPagination } from '../../components/ListPagination';
import { RowActions } from '../../components/RowActions';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { PermissionMatrixEditor } from './PermissionMatrixEditor';
import type { CompanyRoleItem } from './RolesPermissionsView';
import { UserPermissionsPanel } from './UserPermissionsPanel';

interface ExtendedUserItem extends CompanyUserItem {
  custom_role_id?: string | null;
  custom_role_name?: string;
  is_customized?: boolean;
  permissions_count?: number;
}

export const UsersSettingsView: React.FC = () => {
  const { t } = useI18n();
  const { session, hasPermission, refreshSession } = useAuth();
  const canView = hasPermission('user.view');
  const canManage = hasPermission('user.manage');
  const actorGrantable =
    session?.role === 'OWNER' ? null : new Set(session?.permissions || []);

  const [users, setUsers] = useState<ExtendedUserItem[]>([]);
  const [roles, setRoles] = useState<CompanyRoleItem[]>([]);
  const [branches, setBranches] = useState<BranchSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Create User Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [selectedRoleId, setSelectedRoleId] = useState('');
  const [branchScope, setBranchScope] = useState<BranchScopeCode>('SINGLE_BRANCH');
  const [assignedBranchId, setAssignedBranchId] = useState('');
  const [customizeOnCreate, setCustomizeOnCreate] = useState(false);
  const [customCreatePerms, setCustomCreatePerms] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);

  // Edit User Modal
  const [editTarget, setEditTarget] = useState<ExtendedUserItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editRoleId, setEditRoleId] = useState('');
  const [editScope, setEditScope] = useState<BranchScopeCode>('ALL_BRANCHES');
  const [editBranchId, setEditBranchId] = useState('');
  const [editPassword, setEditPassword] = useState('');

  // Granular Permissions Panel
  const [selectedPermUserId, setSelectedPermUserId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    if (!canView) return;
    setLoading(true);
    setError(null);
    try {
      const [uList, rList, bList] = await Promise.all([
        apiRequest<ExtendedUserItem[]>('/api/v1/auth/users/'),
        apiRequest<CompanyRoleItem[]>('/api/v1/auth/roles/'),
        apiRequest<BranchSummary[]>('/api/v1/tenants/branches/'),
      ]);
      setUsers(uList);
      setRoles(rList);
      setBranches(bList);
      if (bList.length > 0 && !assignedBranchId) setAssignedBranchId(bList[0].id);
      if (rList.length > 0 && !selectedRoleId) {
        const defaultRole = rList.find((r) => r.code === 'VIEWER') || rList[0];
        setSelectedRoleId(defaultRole.id);
        setCustomCreatePerms(new Set(defaultRole.permissions));
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [assignedBranchId, canView, selectedRoleId, t]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, session?.active_company?.id]);

  const selectedRoleObj = useMemo(
    () => roles.find((r) => r.id === selectedRoleId) || null,
    [roles, selectedRoleId]
  );

  const handleRoleSelectOnCreate = (roleId: string) => {
    setSelectedRoleId(roleId);
    const r = roles.find((item) => item.id === roleId);
    if (r) {
      setCustomCreatePerms(new Set(r.permissions));
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      await apiRequest('/api/v1/auth/users/', {
        method: 'POST',
        body: {
          full_name: fullName.trim(),
          email: email.trim(),
          password,
          custom_role_id: selectedRoleId || null,
          branch_scope: branchScope,
          assigned_branch_id: branchScope === 'SINGLE_BRANCH' ? assignedBranchId : null,
          custom_permissions:
            customizeOnCreate && !selectedRoleObj?.is_locked
              ? Array.from(customCreatePerms)
              : null,
        },
      });
      setCreateOpen(false);
      setFullName('');
      setEmail('');
      setPassword('');
      setCustomizeOnCreate(false);
      setSuccess(t('usersView.createdSuccess'));
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (u: ExtendedUserItem) => {
    setEditTarget(u);
    setEditName(u.full_name);
    const matchedRole =
      roles.find((r) => r.id === u.custom_role_id) ||
      roles.find((r) => r.code === u.role);
    setEditRoleId(matchedRole?.id || '');
    setEditScope(u.branch_scope);
    setEditBranchId(u.assigned_branch_id || branches[0]?.id || '');
    setEditPassword('');
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      await apiRequest(`/api/v1/auth/users/${editTarget.id}/`, {
        method: 'PATCH',
        body: {
          full_name: editName.trim(),
          custom_role_id: editRoleId || undefined,
          branch_scope: editScope,
          assigned_branch_id: editScope === 'SINGLE_BRANCH' ? editBranchId : null,
          new_password: editPassword.trim() || undefined,
        },
      });
      setEditTarget(null);
      setSuccess(t('usersView.updatedSuccess'));
      await loadAll();
      await refreshSession();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (u: ExtendedUserItem) => {
    setError(null);
    setSuccess(null);
    try {
      await apiRequest(`/api/v1/auth/users/${u.id}/`, {
        method: 'PATCH',
        body: { is_active: !u.is_active },
      });
      setSuccess(t('usersView.updatedSuccess'));
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    }
  };

  const handleQuickResetToRole = async (u: ExtendedUserItem) => {
    setError(null);
    setSuccess(null);
    try {
      await apiRequest(`/api/v1/auth/users/${u.id}/permissions/`, {
        method: 'PUT',
        body: { reset_to_role: true },
      });
      setSuccess(t('usersView.resetToRoleSuccess'));
      await loadAll();
      await refreshSession();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    }
  };

  if (!canView) {
    return (
      <div className="ref-card">
        <div className="alert alert-gold">{t('common.accessDenied')}</div>
      </div>
    );
  }

  const activeUsersCount = users.filter((u) => u.is_active).length;
  const customizedUsersCount = users.filter((u) => u.is_customized).length;
  const pagination = useListPagination(users, 25);

  return (
    <div className="sales-pro-view settings-pro-view" data-testid="users-settings-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#2563eb' }}>
            <Users size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('usersView.title')}</h1>
            <p className="card-subtitle">{t('usersView.subtitle')}</p>
          </div>
        </div>
        <div className="ref-toolbar">
          {canManage && (
            <button
              type="button"
              className="btn-ref-teal"
              onClick={() => {
                setCustomizeOnCreate(false);
                setCreateOpen(true);
              }}
              data-testid="open-create-user-btn"
            >
              <Plus size={15} /> {t('usersView.createBtn')}
            </button>
          )}
        </div>
      </div>

      <div className="sales-pro-kpi-strip">
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}><Users size={18} /></span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('usersView.title')}</span>
            <span className="sales-pro-kpi-value" dir="ltr">{users.length}</span>
          </div>
        </div>
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#059669' }}><Users size={18} /></span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('settings.branchesSection.active')}</span>
            <span className="sales-pro-kpi-value" dir="ltr">{activeUsersCount}</span>
          </div>
        </div>
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#c99a3b' }}><ShieldCheck size={18} /></span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('usersView.customPermsBadge')}</span>
            <span className="sales-pro-kpi-value" dir="ltr">{customizedUsersCount}</span>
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
                    <th>{t('settings.usersSection.fullName')}</th>
                    <th>{t('settings.usersSection.email')}</th>
                    <th>{t('settings.usersSection.role')}</th>
                    <th>{t('usersView.permsSource')}</th>
                    <th>{t('settings.usersSection.scope')}</th>
                    <th>{t('contactsImport.col.status')}</th>
                    <th className="col-actions">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    const activeOwnersCount = users.filter((x) => x.role === 'OWNER' && x.is_active).length;
                    return pagination.pagedItems.map((u) => {
                      const isLastOwner = u.role === 'OWNER' && u.is_active && activeOwnersCount <= 1;
                      const isSelf = Boolean(session?.user?.email && u.email.toLowerCase() === session.user.email.toLowerCase());
                      const disableToggle = u.is_active && (isLastOwner || isSelf);
                      const disableReason = isLastOwner
                        ? t('usersView.lastOwnerProtected')
                        : isSelf
                        ? t('usersView.cannotDeactivateSelf')
                        : undefined;
                      return (
                    <tr key={u.id}>
                      <td style={{ fontWeight: 700 }}>{u.full_name}</td>
                      <td dir="ltr">{u.email}</td>
                      <td>{u.custom_role_name || t(`roles.${u.role}`)}</td>
                      <td>
                        <span className={`status-pill ${u.is_customized ? 'status-draft' : 'status-active'}`}>
                          {u.is_customized ? t('usersView.customPermsBadge') : t('usersView.rolePermsBadge')}
                        </span>
                      </td>
                      <td>
                        {t(`scopes.${u.branch_scope}`)}
                        {u.assigned_branch_name ? ` (${u.assigned_branch_name})` : ''}
                      </td>
                      <td>
                        <span className={`status-pill ${u.is_active ? 'status-active' : 'status-inactive'}`}>
                          {u.is_active ? t('settings.branchesSection.active') : t('settings.branchesSection.inactive')}
                        </span>
                      </td>
                      <td className="col-actions">
                        <RowActions
                          rowTestId={u.email}
                          actions={[
                            {
                              key: 'perms',
                              label: t('permissionsUi.openTabBtn'),
                              icon: <ShieldCheck size={14} />,
                              tone: 'navy',
                              onClick: () => setSelectedPermUserId(u.id),
                            },
                            {
                              key: 'reset',
                              label: t('usersView.resetToRoleBtn'),
                              icon: <RotateCcw size={14} />,
                              tone: 'teal',
                              hidden: !canManage || !u.is_customized || u.role === 'OWNER',
                              onClick: () => void handleQuickResetToRole(u),
                            },
                            {
                              key: 'edit',
                              label: t('usersView.editUser'),
                              icon: <Pencil size={14} />,
                              tone: 'blue',
                              hidden: !canManage,
                              onClick: () => openEdit(u),
                            },
                            {
                              key: 'toggle',
                              label: u.is_active ? t('usersView.deactivate') : t('usersView.activate'),
                              icon: <Power size={14} />,
                              tone: u.is_active ? 'red' : 'green',
                              hidden: !canManage,
                              disabled: disableToggle,
                              disabledReason: disableReason,
                              onClick: () => void handleToggleActive(u),
                            },
                          ]}
                        />
                      </td>
                    </tr>
                      );
                    });
                  })()}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="mobile-cards-list">
              {pagination.pagedItems.map((u) => (
                <div key={u.id} className="mobile-data-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>{u.full_name}</strong>
                    <span className={`status-pill ${u.is_customized ? 'status-draft' : 'status-active'}`}>
                      {u.is_customized ? t('usersView.customPermsBadge') : t('usersView.rolePermsBadge')}
                    </span>
                  </div>
                  <div className="card-subtitle" dir="ltr">{u.email}</div>
                  <div className="card-subtitle">
                    {u.custom_role_name || t(`roles.${u.role}`)} · {t(`scopes.${u.branch_scope}`)}
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ flex: 1 }}
                      onClick={() => setSelectedPermUserId(u.id)}
                    >
                      <ShieldCheck size={14} /> {t('permissionsUi.openTabBtn')}
                    </button>
                    {canManage && (
                      <button type="button" className="btn btn-secondary" onClick={() => openEdit(u)}>
                        <Pencil size={14} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <ListPagination {...pagination.paginationProps} testIdPrefix="settings-users" />
          </>
        )}
      </div>

      {/* Granular Permissions Panel */}
      {selectedPermUserId && (
        <UserPermissionsPanel
          membershipId={selectedPermUserId}
          allUsers={users}
          onClose={() => setSelectedPermUserId(null)}
          onSaved={() => void loadAll()}
        />
      )}

      {/* Create User Modal with Inline Role Preview & Custom Permissions Matrix */}
      {createOpen && (
        <div className="modal-backdrop" onClick={() => setCreateOpen(false)}>
          <div className="modal-card ledar-modal-shell" style={{ maxWidth: 820, width: '96vw', maxHeight: '92dvh', padding: 0, display: 'flex', flexDirection: 'column' }} onClick={(e) => e.stopPropagation()}>
            <div className="ledar-modal-header" style={{ padding: '16px 20px', borderBottom: '1px solid #e2e8f0', marginBottom: 0 }}>
              <h3 className="card-title" style={{ margin: 0 }}>{t('usersView.createBtn')}</h3>
              <button type="button" className="topbar-mini-btn" onClick={() => setCreateOpen(false)} aria-label={t('common.cancel')}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleCreateUser} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
              <div className="ledar-modal-body" style={{ padding: '16px 20px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="form-grid">
                <div className="field">
                  <label className="field-label">{t('settings.usersSection.fullName')} *</label>
                  <input className="input" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
                </div>
                <div className="field">
                  <label className="field-label">{t('settings.usersSection.email')} *</label>
                  <input type="email" className="input" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} required />
                </div>
                <div className="field">
                  <label className="field-label">{t('settings.usersSection.password')} *</label>
                  <input type="password" className="input" dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)} required />
                </div>
                <div className="field">
                  <label className="field-label">{t('settings.usersSection.role')} *</label>
                  <select
                    className="select"
                    value={selectedRoleId}
                    onChange={(e) => handleRoleSelectOnCreate(e.target.value)}
                  >
                    {roles
                      .filter((r) => session?.role === 'OWNER' || r.code !== 'OWNER')
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name} ({r.permissions_count})
                        </option>
                      ))}
                  </select>
                </div>
                <div className="field">
                  <label className="field-label">{t('settings.usersSection.scope')}</label>
                  <select
                    className="select"
                    value={branchScope}
                    onChange={(e) => setBranchScope(e.target.value as BranchScopeCode)}
                  >
                    <option value="ALL_BRANCHES">{t('scopes.ALL_BRANCHES')}</option>
                    <option value="SINGLE_BRANCH">{t('scopes.SINGLE_BRANCH')}</option>
                  </select>
                </div>
                {branchScope === 'SINGLE_BRANCH' && (
                  <div className="field">
                    <label className="field-label">{t('settings.usersSection.assignedBranch')}</label>
                    <select
                      className="select"
                      value={assignedBranchId}
                      onChange={(e) => setAssignedBranchId(e.target.value)}
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Section: Permissions for this user */}
              <div
                style={{
                  padding: 12,
                  borderRadius: 10,
                  border: '1px solid var(--border-color)',
                  background: 'rgba(15,23,42,0.02)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <div style={{ fontWeight: 700 }}>{t('usersView.userPermsSection')}</div>
                    <div className="card-subtitle" style={{ fontSize: 12 }}>
                      {selectedRoleObj
                        ? t('usersView.rolePreviewHint', {
                            role: selectedRoleObj.name,
                            count: String(customizeOnCreate ? customCreatePerms.size : selectedRoleObj.permissions_count),
                          })
                        : ''}
                    </div>
                  </div>
                  {selectedRoleObj && !selectedRoleObj.is_locked && (
                    <button
                      type="button"
                      className={`btn ${customizeOnCreate ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={() => setCustomizeOnCreate((prev) => !prev)}
                      data-testid="toggle-customize-user-perms-btn"
                    >
                      <Sliders size={14} /> {t('usersView.customizeForThisUser')}
                    </button>
                  )}
                </div>

                {customizeOnCreate && selectedRoleObj && !selectedRoleObj.is_locked && (
                  <div style={{ marginTop: 12 }}>
                    <PermissionMatrixEditor
                      selected={customCreatePerms}
                      onChange={setCustomCreatePerms}
                      grantablePermissions={actorGrantable}
                    />
                  </div>
                )}
              </div>

              </div>

              <div className="ledar-modal-footer" style={{ padding: '12px 20px', borderTop: '1px solid #e2e8f0', display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>
                  {t('common.cancel')}
                </button>
                <button type="submit" className="btn-ref-teal" disabled={saving} data-testid="submit-create-user-btn">
                  {saving ? t('common.loading') : t('settings.usersSection.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit User Modal */}
      {editTarget && (
        <div className="modal-backdrop" onClick={() => setEditTarget(null)}>
          <div className="modal-card" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
            <div className="ledar-modal-header">
              <h3 className="card-title" style={{ margin: 0 }}>{t('usersView.editUser')} — {editTarget.email}</h3>
              <button type="button" className="topbar-mini-btn" onClick={() => setEditTarget(null)} aria-label={t('common.cancel')}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleEditSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field">
                <label className="field-label">{t('settings.usersSection.fullName')} *</label>
                <input className="input" value={editName} onChange={(e) => setEditName(e.target.value)} required />
              </div>
              <div className="field">
                <label className="field-label">{t('settings.usersSection.role')}</label>
                <select className="select" value={editRoleId} onChange={(e) => setEditRoleId(e.target.value)}>
                  {roles
                    .filter((r) => session?.role === 'OWNER' || r.code !== 'OWNER')
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                </select>
              </div>
              <div className="field">
                <label className="field-label">{t('settings.usersSection.scope')}</label>
                <select
                  className="select"
                  value={editScope}
                  onChange={(e) => setEditScope(e.target.value as BranchScopeCode)}
                >
                  <option value="ALL_BRANCHES">{t('scopes.ALL_BRANCHES')}</option>
                  <option value="SINGLE_BRANCH">{t('scopes.SINGLE_BRANCH')}</option>
                </select>
              </div>
              {editScope === 'SINGLE_BRANCH' && (
                <div className="field">
                  <label className="field-label">{t('settings.usersSection.assignedBranch')}</label>
                  <select className="select" value={editBranchId} onChange={(e) => setEditBranchId(e.target.value)}>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="field">
                <label className="field-label">{t('usersView.newPasswordOptional')}</label>
                <input
                  type="password"
                  className="input"
                  dir="ltr"
                  value={editPassword}
                  onChange={(e) => setEditPassword(e.target.value)}
                  placeholder="••••••••••"
                />
              </div>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setEditTarget(null)}>
                  {t('common.cancel')}
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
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
