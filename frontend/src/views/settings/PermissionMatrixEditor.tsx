import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Search } from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';

export interface PermissionGroupDef {
  key: string;
  permissions: string[];
}

// Human-readable grouped permission catalog — labels come 100% from i18n `permLabels.<key>`
export const HUMAN_PERMISSION_GROUPS: PermissionGroupDef[] = [
  {
    key: 'dashboard',
    permissions: ['module.dashboard'],
  },
  {
    key: 'sales',
    permissions: [
      'sales.view',
      'sales.manage',
      'sales.edit',
      'sales.delete',
      'sales.pos',
      'sales.receipt',
      'sales.return_cancel',
      'sales.print',
      'sales.export',
      'sales.view_prices',
      'sales.discount_voucher_view',
      'sales.discount_voucher_create',
      'sales.discount_voucher_post',
      'sales.discount_voucher_cancel',
      'sales.discount_voucher_print',
    ],
  },
  {
    key: 'purchases',
    permissions: [
      'purchases.view',
      'purchases.manage',
      'purchases.edit',
      'purchases.delete',
      'purchases.return',
      'purchases.payment',
      'purchases.cancel',
      'purchases.print',
      'purchases.export',
      'purchases.discount_voucher_view',
      'purchases.discount_voucher_create',
      'purchases.discount_voucher_post',
      'purchases.discount_voucher_cancel',
      'purchases.discount_voucher_print',
    ],
  },
  {
    key: 'inventory',
    permissions: [
      'inventory.view',
      'inventory.manage',
      'inventory.edit',
      'inventory.delete',
      'inventory.approve_adjustment',
      'inventory.print',
      'inventory.export',
    ],
  },
  {
    key: 'contacts',
    permissions: [
      'contacts.view',
      'contacts.manage',
      'contacts.edit',
      'contacts.delete',
      'contacts.opening_balance',
      'contacts.import',
      'contacts.import_rollback',
      'contacts.print',
      'contacts.export',
    ],
  },
  {
    key: 'treasury',
    permissions: [
      'treasury.view',
      'treasury.manage',
      'treasury.receipt',
      'treasury.cancel',
      'treasury.print',
      'treasury.export',
    ],
  },
  {
    key: 'accounting',
    permissions: [
      'accounting.view',
      'accounting.manage',
      'accounting.edit',
      'accounting.delete',
      'accounting.post',
      'accounting.cancel',
      'accounting.print',
      'accounting.export',
    ],
  },
  {
    key: 'reports',
    permissions: ['reports.view', 'reports.print', 'reports.export'],
  },
  {
    key: 'settings',
    permissions: [
      'company.view',
      'company.manage',
      'branch.view',
      'branch.manage',
      'exchange_rate.view',
      'exchange_rate.manage',
      'user.view',
      'user.manage',
      'subscription.view',
      'subscription.manage',
      'backup.view',
      'backup.manage',
      'audit.view',
    ],
  },
  {
    key: 'ai',
    permissions: ['ai.view', 'ai.manage'],
  },
];

export const ALL_HUMAN_PERMISSIONS = HUMAN_PERMISSION_GROUPS.flatMap((g) => g.permissions);

interface PermissionMatrixEditorProps {
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
  disabled?: boolean;
  /** Optional set of permissions the current actor is allowed to grant */
  grantablePermissions?: Set<string> | null;
}

export const PermissionMatrixEditor: React.FC<PermissionMatrixEditorProps> = ({
  selected,
  onChange,
  disabled = false,
  grantablePermissions = null,
}) => {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const getPermLabel = (key: string): string => {
    const safeKey = key.replace(/\./g, '_');
    return t(`permLabels.${safeKey}`);
  };

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    return HUMAN_PERMISSION_GROUPS.map((g) => {
      const groupTitle = t(`permissionsUi.sections.${g.key}`);
      const perms = q
        ? g.permissions.filter((p) => {
            const label = getPermLabel(p).toLowerCase();
            return label.includes(q) || groupTitle.toLowerCase().includes(q);
          })
        : g.permissions;
      return { ...g, title: groupTitle, permissions: perms };
    }).filter((g) => g.permissions.length > 0);
  }, [search, t]);

  const totalSelected = useMemo(
    () => ALL_HUMAN_PERMISSIONS.filter((p) => selected.has(p)).length,
    [selected]
  );

  const canGrant = (perm: string) =>
    !disabled && (grantablePermissions === null || grantablePermissions.has(perm));

  const toggleOne = (perm: string) => {
    if (!canGrant(perm)) return;
    const next = new Set(selected);
    if (next.has(perm)) next.delete(perm);
    else next.add(perm);
    onChange(next);
  };

  const selectGroup = (perms: string[], enable: boolean) => {
    if (disabled) return;
    const next = new Set(selected);
    for (const p of perms) {
      if (!canGrant(p)) continue;
      if (enable) next.add(p);
      else next.delete(p);
    }
    onChange(next);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }} data-testid="permission-matrix-editor">
      {/* Search + Selected Counter */}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ position: 'relative', flex: '1 1 260px' }}>
          <Search size={15} style={{ position: 'absolute', top: 11, insetInlineStart: 10, color: '#64748b' }} />
          <input
            className="input"
            style={{ paddingInlineStart: 32 }}
            placeholder={t('rolesView.searchPermissions')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            data-testid="perm-matrix-search"
          />
        </div>
        <span className="pill-doc" data-testid="perm-selected-counter">
          {t('rolesView.selectedCount', { count: String(totalSelected), total: String(ALL_HUMAN_PERMISSIONS.length) })}
        </span>
      </div>

      {/* Grouped Collapsible Sections (works cleanly on Desktop & Mobile without horizontal overflow) */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {filteredGroups.map((g) => {
          const isCollapsed = Boolean(collapsed[g.key]);
          const groupSelectedCount = g.permissions.filter((p) => selected.has(p)).length;
          return (
            <div
              key={g.key}
              style={{
                border: '1px solid var(--border-color)',
                borderRadius: 10,
                overflow: 'hidden',
                background: 'var(--card-bg, #fff)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '10px 14px',
                  background: 'rgba(15,23,42,0.03)',
                  flexWrap: 'wrap',
                }}
              >
                <button
                  type="button"
                  onClick={() => setCollapsed((prev) => ({ ...prev, [g.key]: !prev[g.key] }))}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    fontWeight: 700,
                    fontSize: 14,
                    color: 'inherit',
                    padding: 0,
                  }}
                >
                  {isCollapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
                  <span>{g.title}</span>
                  <span className="status-pill status-draft" style={{ fontSize: 11 }} dir="ltr">
                    {groupSelectedCount} / {g.permissions.length}
                  </span>
                </button>

                {!disabled && (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ fontSize: 12, padding: '4px 10px' }}
                      onClick={() => selectGroup(g.permissions, true)}
                    >
                      {t('rolesView.selectAll')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ fontSize: 12, padding: '4px 10px' }}
                      onClick={() => selectGroup(g.permissions, false)}
                    >
                      {t('rolesView.clearAll')}
                    </button>
                  </div>
                )}
              </div>

              {!isCollapsed && (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
                    gap: 8,
                    padding: 12,
                  }}
                >
                  {g.permissions.map((perm) => {
                    const checked = selected.has(perm);
                    const allowed = canGrant(perm);
                    return (
                      <label
                        key={perm}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          padding: '9px 11px',
                          borderRadius: 8,
                          border: `1px solid ${checked ? '#0d9488' : 'var(--border-color)'}`,
                          background: checked ? 'rgba(13,148,136,0.08)' : 'transparent',
                          cursor: allowed ? 'pointer' : 'not-allowed',
                          opacity: allowed ? 1 : 0.55,
                          fontSize: 13,
                          fontWeight: checked ? 600 : 400,
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!allowed}
                          onChange={() => toggleOne(perm)}
                          style={{ width: 17, height: 17, flexShrink: 0 }}
                        />
                        <span>{getPermLabel(perm)}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
