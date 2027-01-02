import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, ChevronDown, ChevronLeft, Edit3, FolderTree, Plus, Power, RotateCcw, Search, Shield, Trash2, X } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { AccountItem, AccountTypeCode, NormalBalanceCode } from '../../api/types';
import { ConfirmActionDialog, type ConfirmActionConfig } from '../../components/ConfirmActionDialog';
import { ListPagination, useListPagination } from '../../components/ListPagination';
import { RowActions } from '../../components/RowActions';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { UnifiedSummaryCards } from '../../components/UnifiedSummaryCards';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { exportTableToExcel, printTableReport } from '../../utils/tableExport';
import { formatDecimalString } from './formatters';

const ACCOUNT_TYPES: AccountTypeCode[] = ['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'];

interface ChartOfAccountsViewProps {
  onOpenDailyJournal?: () => void;
}

export const ChartOfAccountsView: React.FC<ChartOfAccountsViewProps> = ({ onOpenDailyJournal }) => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('accounting.manage');
  const [confirmCfg, setConfirmCfg] = useState<ConfirmActionConfig | null>(null);

  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'' | AccountTypeCode>('');
  const [balanceFilter, setBalanceFilter] = useState<'' | NormalBalanceCode>('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AccountItem | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('');
  const [accountType, setAccountType] = useState<AccountTypeCode>('EXPENSE');
  const [normalBalance, setNormalBalance] = useState<NormalBalanceCode>('DEBIT');
  const [isPostable, setIsPostable] = useState(true);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<AccountItem[]>('/api/v1/accounting/accounts/');
      setAccounts(data);
    } catch {
      setError(t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts, session?.active_company?.id, session?.active_branch?.id]);

  // Build ordered hierarchical tree with depth, collapsible branches, and instant search/filters
  const { treeRows, parentIdsWithChildren } = useMemo(() => {
    const byParent = new Map<string | null, AccountItem[]>();
    for (const acc of accounts) {
      const key = acc.parent_id;
      const list = byParent.get(key) ?? [];
      list.push(acc);
      byParent.set(key, list);
    }
    const withChildren = new Set<string>();
    for (const [pid, kids] of byParent.entries()) {
      if (pid && kids.length > 0) withChildren.add(pid);
    }

    const q = search.trim().toLowerCase();
    const hasFilter = Boolean(q || typeFilter || balanceFilter || statusFilter !== 'ALL');

    const matchesSelf = (acc: AccountItem) => {
      if (q && !acc.name.toLowerCase().includes(q) && !acc.code.toLowerCase().includes(q)) return false;
      if (typeFilter && acc.account_type !== typeFilter) return false;
      if (balanceFilter && acc.normal_balance !== balanceFilter) return false;
      if (statusFilter === 'ACTIVE' && !acc.is_active) return false;
      if (statusFilter === 'INACTIVE' && acc.is_active) return false;
      return true;
    };

    const matchCache = new Map<string, boolean>();
    const subtreeMatches = (acc: AccountItem): boolean => {
      if (matchCache.has(acc.id)) return matchCache.get(acc.id)!;
      let ok = matchesSelf(acc);
      if (!ok) {
        const kids = byParent.get(acc.id) ?? [];
        for (const k of kids) {
          if (subtreeMatches(k)) {
            ok = true;
            break;
          }
        }
      }
      matchCache.set(acc.id, ok);
      return ok;
    };

    const ordered: Array<{ account: AccountItem; depth: number; hasChildren: boolean }> = [];
    const walk = (pid: string | null, depth: number) => {
      const list = byParent.get(pid) ?? [];
      for (const item of list) {
        if (hasFilter && !subtreeMatches(item)) continue;
        const hasKids = withChildren.has(item.id);
        ordered.push({ account: item, depth, hasChildren: hasKids });
        if (hasKids && (hasFilter || !collapsedIds.has(item.id))) {
          walk(item.id, depth + 1);
        }
      }
    };
    walk(null, 0);
    return { treeRows: ordered, parentIdsWithChildren: withChildren };
  }, [accounts, search, typeFilter, balanceFilter, statusFilter, collapsedIds]);

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const groupAccounts = useMemo(() => accounts.filter((a) => !a.is_postable), [accounts]);
  const coaPagination = useListPagination(treeRows, 50);
  const coaActiveCount = useMemo(() => accounts.filter((a) => a.is_active).length, [accounts]);
  const coaPostableCount = useMemo(() => accounts.filter((a) => a.is_postable).length, [accounts]);

  const openCreateModal = () => {
    setEditing(null);
    setCode('');
    setName('');
    setParentId(groupAccounts[0]?.id ?? '');
    setAccountType('EXPENSE');
    setNormalBalance('DEBIT');
    setIsPostable(true);
    setModalError(null);
    setModalOpen(true);
  };

  const openEditModal = (acc: AccountItem) => {
    setEditing(acc);
    setCode(acc.code);
    setName(acc.name);
    setParentId(acc.parent_id ?? '');
    setAccountType(acc.account_type);
    setNormalBalance(acc.normal_balance);
    setIsPostable(acc.is_postable);
    setModalError(null);
    setModalOpen(true);
  };

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setModalError(null);
    try {
      if (editing) {
        await apiRequest(`/api/v1/accounting/accounts/${editing.id}/`, {
          method: 'PATCH',
          body: {
            name: name.trim(),
            ...(editing.is_system ? {} : { code: code.trim(), account_type: accountType }),
          },
        });
      } else {
        await apiRequest('/api/v1/accounting/accounts/', {
          method: 'POST',
          body: {
            code: code.trim(),
            name: name.trim(),
            parent_id: parentId || null,
            account_type: accountType,
            normal_balance: normalBalance,
            is_postable: isPostable,
          },
        });
      }
      setModalOpen(false);
      await loadAccounts();
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = (acc: AccountItem) => {
    setConfirmCfg({
      title: t('tableActions.confirmToggleTitle'),
      targetName: `${acc.code} — ${acc.name}`,
      impact: t('tableActions.impactToggleProduct'),
      confirmLabel: acc.is_active ? t('tableActions.deactivate') : t('tableActions.activate'),
      tone: 'warning',
      showReason: true,
      onConfirm: async () => {
        try {
          await apiRequest(`/api/v1/accounting/accounts/${acc.id}/`, {
            method: 'PATCH',
            body: { is_active: !acc.is_active },
          });
          await loadAccounts();
        } catch (err) {
          setError(err instanceof ApiError ? err.message : t('common.error'));
        }
      },
    });
  };

  const handleDeleteAccount = (acc: AccountItem) => {
    setConfirmCfg({
      title: t('tableActions.confirmDeleteTitle'),
      targetName: `${acc.code} — ${acc.name}`,
      impact: t('tableActions.impactDeleteAccount'),
      confirmLabel: t('tableActions.delete'),
      tone: 'danger',
      showReason: true,
      onConfirm: async () => {
        try {
          await apiRequest(`/api/v1/accounting/accounts/${acc.id}/`, { method: 'DELETE' });
          await loadAccounts();
        } catch (err) {
          setError(err instanceof ApiError ? err.message : t('common.error'));
        }
      },
    });
  };

  const handleExport = (mode: 'excel' | 'print') => {
    const headers = [
      t('accounting.chart.code'),
      t('accounting.chart.name'),
      t('accounting.chart.type'),
      t('accounting.chart.normalBalance'),
      t('accounting.chart.status'),
      t('accounting.chart.balanceIqd'),
    ];
    const rows = treeRows.map(({ account }) => [
      account.code,
      account.name,
      t(`accounting.chart.types.${account.account_type}`),
      t(`accounting.chart.balances.${account.normal_balance}`),
      account.is_active ? t('settings.branchesSection.active') : t('settings.branchesSection.inactive'),
      account.balance_iqd,
    ]);
    if (mode === 'excel') {
      exportTableToExcel('ledar-chart-of-accounts.csv', headers, rows);
    } else {
      printTableReport(t('accounting.chart.title'), session?.active_company?.name ?? t('brand.name'), headers, rows, dir);
    }
  };

  return (
    <div data-testid="chart-of-accounts-view">
      <div className="ref-page-header">
        <div>
          <h1 className="ref-page-title">{t('accounting.chart.title')}</h1>
          <p className="card-subtitle" style={{ marginTop: 4 }}>
            {t('accounting.chart.subtitle')}
          </p>
        </div>
        <div className="ref-toolbar">
          <TableToolbarActions
            onExportExcel={() => handleExport('excel')}
            onPrintPdf={() => handleExport('print')}
            testIdPrefix="chart-of-accounts"
          />
          {canManage && (
            <button
              type="button"
              className="btn-ref-teal"
              onClick={openCreateModal}
              data-testid="add-account-btn"
            >
              <Plus size={16} />
              <span>{t('accounting.chart.addAccount')}</span>
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}

      <UnifiedSummaryCards
        testIdPrefix="coa"
        items={[
          { label: t('accounting.chart.title'), value: String(accounts.length), tone: 'navy', icon: <FolderTree size={20} /> },
          { label: t('settings.branchesSection.active'), value: String(coaActiveCount), tone: 'green', icon: <BookOpen size={20} /> },
          { label: t('accounting.chart.group'), value: String(groupAccounts.length), tone: 'blue', icon: <FolderTree size={20} /> },
          { label: t('accounting.chart.postable'), value: String(coaPostableCount), tone: 'amber', icon: <Shield size={20} /> },
        ]}
      />

      {/* Instant Search, Filters & Tree Controls Bar */}
      <div className="ref-card ref-card-pad" style={{ marginBottom: 14 }} data-testid="coa-filters-bar">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', flex: 1 }}>
            <div className="topbar-search" style={{ minWidth: 220 }}>
              <Search size={15} className="topbar-search-icon" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('accounting.chart.searchPlaceholder')}
                style={{ width: '100%', backgroundColor: '#ffffff' }}
                data-testid="coa-search-input"
              />
            </div>
            <select
              className="select"
              style={{ width: 'auto', minWidth: 135 }}
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as '' | AccountTypeCode)}
              data-testid="coa-type-filter"
            >
              <option value="">{t('accounting.chart.allTypes')}</option>
              {ACCOUNT_TYPES.map((at) => (
                <option key={at} value={at}>{t(`accounting.chart.types.${at}`)}</option>
              ))}
            </select>
            <select
              className="select"
              style={{ width: 'auto', minWidth: 120 }}
              value={balanceFilter}
              onChange={(e) => setBalanceFilter(e.target.value as '' | NormalBalanceCode)}
              data-testid="coa-balance-filter"
            >
              <option value="">{t('accounting.chart.allBalances')}</option>
              <option value="DEBIT">{t('accounting.chart.balances.DEBIT')}</option>
              <option value="CREDIT">{t('accounting.chart.balances.CREDIT')}</option>
            </select>
            <select
              className="select"
              style={{ width: 'auto', minWidth: 115 }}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')}
              data-testid="coa-status-filter"
            >
              <option value="ALL">{t('common.all')}</option>
              <option value="ACTIVE">{t('settings.branchesSection.active')}</option>
              <option value="INACTIVE">{t('settings.branchesSection.inactive')}</option>
            </select>
            {(search || typeFilter || balanceFilter || statusFilter !== 'ALL') && (
              <button
                type="button"
                className="btn-ref-outline"
                onClick={() => {
                  setSearch('');
                  setTypeFilter('');
                  setBalanceFilter('');
                  setStatusFilter('ALL');
                }}
              >
                <RotateCcw size={13} />
                <span>{t('advSearch.reset')}</span>
              </button>
            )}
          </div>

          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="btn-ref-outline"
              style={{ fontSize: 12, padding: '6px 10px' }}
              onClick={() => setCollapsedIds(new Set())}
              data-testid="coa-expand-all-btn"
            >
              {t('accounting.chart.expandAll')}
            </button>
            <button
              type="button"
              className="btn-ref-outline"
              style={{ fontSize: 12, padding: '6px 10px' }}
              onClick={() => setCollapsedIds(new Set(parentIdsWithChildren))}
              data-testid="coa-collapse-all-btn"
            >
              {t('accounting.chart.collapseAll')}
            </button>
          </div>
        </div>
      </div>

      <div className="ref-card">
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('accounting.chart.code')}</th>
                <th>{t('accounting.chart.name')}</th>
                <th className="col-hide-sm">{t('accounting.chart.type')}</th>
                <th className="col-hide-sm">{t('accounting.chart.normalBalance')}</th>
                <th className="col-hide-sm">{t('accounting.chart.status')}</th>
                <th>{t('accounting.chart.balanceIqd')}</th>
                <th className="col-actions">{t('tableActions.column')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={canManage ? 7 : 6} style={{ textAlign: 'center', padding: 28 }}>
                    {t('common.loading')}
                  </td>
                </tr>
              ) : (
                coaPagination.pagedItems.map(({ account, depth, hasChildren }) => {
                  const isCollapsed = collapsedIds.has(account.id);
                  return (
                  <tr key={account.id} data-testid={`account-row-${account.code}`}>
                    <td dir="ltr" className="num-cell">
                      {account.code}
                    </td>
                    <td>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          paddingInlineStart: depth * 22,
                          fontWeight: account.is_postable ? 600 : 800,
                          color: account.is_postable ? '#0f172a' : '#0b2142',
                        }}
                      >
                        {hasChildren ? (
                          <button
                            type="button"
                            onClick={() => toggleCollapse(account.id)}
                            aria-label={isCollapsed ? t('accounting.chart.expandAll') : t('accounting.chart.collapseAll')}
                            style={{
                              background: '#f1f5f9',
                              border: '1px solid #cbd5e1',
                              borderRadius: 6,
                              width: 22,
                              height: 22,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              cursor: 'pointer',
                              color: '#0b2142',
                              flexShrink: 0,
                            }}
                            data-testid={`coa-toggle-${account.code}`}
                          >
                            {isCollapsed ? <ChevronLeft size={14} /> : <ChevronDown size={14} />}
                          </button>
                        ) : (
                          <span style={{ width: 22, display: 'inline-block', flexShrink: 0 }} />
                        )}
                        {!account.is_postable && <FolderTree size={15} color="#0f9d8f" />}
                        <span>{account.name}</span>
                        {account.is_system && (
                          <span className="pill-badge pill-slate" style={{ fontSize: 11, padding: '2px 7px' }}>
                            <Shield size={11} />
                            {t('accounting.chart.systemBadge')}
                          </span>
                        )}
                        {!account.is_postable && (
                          <span className="pill-badge pill-blue" style={{ fontSize: 11, padding: '2px 7px' }}>
                            {t('accounting.chart.group')}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="col-hide-sm">{t(`accounting.chart.types.${account.account_type}`)}</td>
                    <td className="col-hide-sm">
                      <span className={`pill-badge ${account.normal_balance === 'DEBIT' ? 'pill-green' : 'pill-amber'}`}>
                        {t(`accounting.chart.balances.${account.normal_balance}`)}
                      </span>
                    </td>
                    <td className="col-hide-sm">
                      <span className={`status-pill ${account.is_active ? 'status-active' : 'status-inactive'}`}>
                        {account.is_active ? t('settings.branchesSection.active') : t('settings.branchesSection.inactive')}
                      </span>
                    </td>
                    <td dir="ltr" className="num-cell" data-testid={`account-balance-${account.code}`}>
                      {formatDecimalString(account.balance_iqd, true)}
                    </td>
                    <td className="col-actions">
                      <RowActions
                        rowTestId={account.code}
                        actions={[
                          {
                            key: 'statement',
                            label: t('tableActions.accountStatement'),
                            icon: <BookOpen size={14} />,
                            tone: 'navy',
                            onClick: () => onOpenDailyJournal?.(),
                          },
                          {
                            key: 'edit',
                            label: t('tableActions.edit'),
                            icon: <Edit3 size={14} />,
                            tone: 'blue',
                            hidden: !canManage,
                            onClick: () => openEditModal(account),
                          },
                          {
                            key: 'toggle',
                            label: account.is_active ? t('tableActions.deactivate') : t('tableActions.activate'),
                            icon: <Power size={14} />,
                            tone: 'amber',
                            hidden: !canManage,
                            onClick: () => handleToggleActive(account),
                          },
                          {
                            key: 'delete',
                            label: t('tableActions.delete'),
                            icon: <Trash2 size={14} />,
                            tone: 'red',
                            hidden: !canManage,
                            disabled: account.is_system,
                            disabledReason: t('tableActions.systemAccountProtected'),
                            onClick: () => handleDeleteAccount(account),
                          },
                        ]}
                      />
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="mobile-cards-list">
          {loading ? (
            <div style={{ textAlign: 'center', padding: 20, color: '#64748b' }}>{t('common.loading')}</div>
          ) : (
            coaPagination.pagedItems.map(({ account }) => (
              <div key={`mob-${account.id}`} className="mobile-data-card">
                <div className="mobile-card-top">
                  <span className="pill-doc" dir="ltr">{account.code}</span>
                  <span className={`pill-badge ${account.normal_balance === 'DEBIT' ? 'pill-green' : 'pill-amber'}`}>
                    {t(`accounting.chart.balances.${account.normal_balance}`)}
                  </span>
                </div>
                <div className="mobile-card-title" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span>{account.name}</span>
                  {account.is_system && <span className="pill-badge pill-slate" style={{ fontSize: 10.5 }}>{t('accounting.chart.systemBadge')}</span>}
                </div>
                <div className="mobile-card-grid">
                  <div><span>{t('accounting.chart.type')}</span><strong>{t(`accounting.chart.types.${account.account_type}`)}</strong></div>
                  <div><span>{t('accounting.chart.balanceIqd')}</span><strong dir="ltr">{formatDecimalString(account.balance_iqd, true)}</strong></div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                  <RowActions
                    rowTestId={`mob-${account.code}`}
                    actions={[
                      { key: 'statement', label: t('tableActions.accountStatement'), icon: <BookOpen size={14} />, tone: 'navy', onClick: () => onOpenDailyJournal?.() },
                      { key: 'edit', label: t('tableActions.edit'), icon: <Edit3 size={14} />, tone: 'blue', hidden: !canManage, onClick: () => openEditModal(account) },
                      { key: 'toggle', label: account.is_active ? t('tableActions.deactivate') : t('tableActions.activate'), icon: <Power size={14} />, tone: 'amber', hidden: !canManage, onClick: () => handleToggleActive(account) },
                      { key: 'delete', label: t('tableActions.delete'), icon: <Trash2 size={14} />, tone: 'red', hidden: !canManage, disabled: account.is_system, disabledReason: t('tableActions.systemAccountProtected'), onClick: () => handleDeleteAccount(account) },
                    ]}
                  />
                </div>
              </div>
            ))
          )}
        </div>
        <ListPagination {...coaPagination.paginationProps} testIdPrefix="coa" />
      </div>

      {modalOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={() => setModalOpen(false)}>
          <div className="modal-card" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div className="ledar-modal-header">
              <h2 className="card-title" style={{ margin: 0 }}>
                {editing ? t('accounting.chart.editAccount') : t('accounting.chart.addAccount')}
              </h2>
              <button type="button" className="topbar-mini-btn" onClick={() => setModalOpen(false)} aria-label={t('common.cancel')}>
                <X size={16} />
              </button>
            </div>

            {modalError && (
              <div className="alert alert-error" style={{ marginBottom: 12 }}>
                {modalError}
              </div>
            )}

            <form onSubmit={handleSaveModal} className="auth-form">
              <div className="field">
                <label className="field-label">{t('accounting.chart.code')}</label>
                <input
                  className="input"
                  dir="ltr"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  disabled={Boolean(editing?.is_system)}
                  required
                />
              </div>

              <div className="field">
                <label className="field-label">{t('accounting.chart.name')}</label>
                <input
                  className="input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>

              {!editing && (
                <>
                  <div className="field">
                    <label className="field-label">{t('accounting.chart.parent')}</label>
                    <select className="select" value={parentId} onChange={(e) => setParentId(e.target.value)}>
                      <option value="">{t('accounting.chart.noParent')}</option>
                      {groupAccounts.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.code} — {g.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="form-grid">
                    <div className="field">
                      <label className="field-label">{t('accounting.chart.type')}</label>
                      <select
                        className="select"
                        value={accountType}
                        onChange={(e) => {
                          const next = e.target.value as AccountTypeCode;
                          setAccountType(next);
                          setNormalBalance(next === 'ASSET' || next === 'EXPENSE' ? 'DEBIT' : 'CREDIT');
                        }}
                      >
                        {ACCOUNT_TYPES.map((tp) => (
                          <option key={tp} value={tp}>
                            {t(`accounting.chart.types.${tp}`)}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="field">
                      <label className="field-label">{t('accounting.chart.normalBalance')}</label>
                      <select
                        className="select"
                        value={normalBalance}
                        onChange={(e) => setNormalBalance(e.target.value as NormalBalanceCode)}
                      >
                        <option value="DEBIT">{t('accounting.chart.balances.DEBIT')}</option>
                        <option value="CREDIT">{t('accounting.chart.balances.CREDIT')}</option>
                      </select>
                    </div>
                  </div>

                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={isPostable}
                      onChange={(e) => setIsPostable(e.target.checked)}
                    />
                    <span>{t('accounting.chart.postableLabel')}</span>
                  </label>
                </>
              )}

              <div className="modal-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>
                  {t('common.cancel')}
                </button>
                <button type="submit" className="btn-ref-teal" disabled={saving}>
                  {t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <ConfirmActionDialog config={confirmCfg} onClose={() => setConfirmCfg(null)} />
    </div>
  );
};
