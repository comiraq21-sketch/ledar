import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight, Building2, Coins, ExternalLink, Landmark, Plus, Printer, Vault, X } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { CashBankAccountItem, CashBankStatementResponse } from '../../api/types';
import { DateField } from '../../components/DateField';
import { MoneyInput } from '../../components/MoneyInput';
import { RowActions } from '../../components/RowActions';
import { SearchCombobox } from '../../components/SearchCombobox';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { exportTableToExcel, printTableReport } from '../../utils/tableExport';
import { formatDecimalString } from '../accounting/formatters';

interface CashBanksViewProps {
  kind: 'CASHBOX' | 'BANK';
  onOpenJournalEntry?: (entryId: string, label?: string) => void;
}

interface AccountsListResponse {
  summary: { count: number; total_iqd: string; total_usd: string };
  accounts: CashBankAccountItem[];
}

export const CashBanksView: React.FC<CashBanksViewProps> = ({ kind, onOpenJournalEntry }) => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('treasury.manage');
  const isBank = kind === 'BANK';

  const [data, setData] = useState<AccountsListResponse | null>(null);
  const [allAccounts, setAllAccounts] = useState<CashBankAccountItem[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [statement, setStatement] = useState<CashBankStatementResponse | null>(null);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Add Bank Modal
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newBankName, setNewBankName] = useState('');
  const [newAccNum, setNewAccNum] = useState('');
  const [newCurrency, setNewCurrency] = useState<'IQD' | 'USD'>('IQD');

  // Transfer Modal
  const [transferOpen, setTransferOpen] = useState(false);
  const [srcId, setSrcId] = useState('');
  const [dstId, setDstId] = useState('');
  const [transferAmount, setTransferAmount] = useState('');
  const [transferDesc, setTransferDesc] = useState('');
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [filtered, all] = await Promise.all([
        apiRequest<AccountsListResponse>(`/api/v1/treasury/accounts/?kind=${kind}`),
        apiRequest<AccountsListResponse>('/api/v1/treasury/accounts/'),
      ]);
      setData(filtered);
      setAllAccounts(all.accounts);
      if (!selectedAccountId && filtered.accounts.length > 0) {
        setSelectedAccountId(filtered.accounts[0].id);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [kind, selectedAccountId, t]);

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts, session?.active_company?.id, session?.active_branch?.id]);

  const loadStatement = useCallback(async () => {
    if (!selectedAccountId) return;
    try {
      const qs = new URLSearchParams();
      if (dateFrom) qs.set('date_from', dateFrom);
      if (dateTo) qs.set('date_to', dateTo);
      const qstr = qs.toString();
      setStatement(
        await apiRequest<CashBankStatementResponse>(
          `/api/v1/treasury/accounts/${selectedAccountId}/statement/${qstr ? `?${qstr}` : ''}`
        )
      );
    } catch {
      setStatement(null);
    }
  }, [selectedAccountId, dateFrom, dateTo]);

  useEffect(() => {
    void loadStatement();
  }, [loadStatement]);

  const handleAddBank = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setModalError(null);
    try {
      await apiRequest('/api/v1/treasury/accounts/', {
        method: 'POST',
        body: {
          kind: 'BANK',
          name: newName.trim(),
          bank_name: newBankName.trim(),
          account_number: newAccNum.trim(),
          currency: newCurrency,
        },
      });
      setAddOpen(false);
      setNewName('');
      setNewBankName('');
      setNewAccNum('');
      await loadAccounts();
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const srcAccObj = allAccounts.find((a) => a.id === srcId) ?? null;
  const dstAccObj = allAccounts.find((a) => a.id === dstId) ?? null;
  const transferOverBalance =
    srcAccObj && Number(transferAmount) > Number(srcAccObj.balance)
      ? t('treasury.insufficientBalance', {
          account: srcAccObj.name,
          balance: formatDecimalString(srcAccObj.balance, true),
          currency: srcAccObj.currency,
        })
      : null;

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!srcId || !dstId || !transferAmount || transferOverBalance) return;
    setSaving(true);
    setModalError(null);
    try {
      await apiRequest('/api/v1/treasury/vouchers/', {
        method: 'POST',
        body: {
          voucher_type: 'TRANSFER',
          cash_account_id: srcId,
          destination_cash_account_id: dstId,
          amount: transferAmount.trim(),
          description: transferDesc.trim(),
        },
      });
      setTransferOpen(false);
      setTransferAmount('');
      setTransferDesc('');
      await loadAccounts();
      await loadStatement();
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const accounts = data?.accounts ?? [];
  const title = isBank ? t('treasury.banksTitle') : t('treasury.cashboxesTitle');

  const handleExportStatement = (mode: 'excel' | 'print') => {
    if (!statement) return;
    const headers = [
      t('contacts.statement.date'),
      t('contacts.statement.docNumber'),
      t('contacts.statement.description'),
      t('contacts.statement.debit'),
      t('contacts.statement.credit'),
      t('contacts.statement.runningBalance'),
    ];
    const cur = statement.account.currency;
    const fmtZ = (v: string | number) => (Number(v) === 0 ? '—' : `${formatDecimalString(String(v), true)} ${cur}`);
    const rows = statement.lines.map((l) => [
      l.date,
      l.doc_number,
      l.description,
      fmtZ(l.debit),
      fmtZ(l.credit),
      `${formatDecimalString(l.running_balance, true)} ${cur}`,
    ]);
    if (mode === 'excel') exportTableToExcel(`treasury-${statement.account.code}.csv`, headers, rows);
    else
      printTableReport(
        `${statement.account.name} (${cur})`,
        session?.active_company?.name ?? t('brand.name'),
        headers,
        rows,
        dir,
        {
          summaryCards: [
            { label: t('treasury.totalIn'), value: `${formatDecimalString(statement.total_in, true)} ${cur}`, tone: 'green' },
            { label: t('treasury.totalOut'), value: `${formatDecimalString(statement.total_out, true)} ${cur}`, tone: 'red' },
            { label: t('treasury.currentBalance'), value: `${formatDecimalString(statement.balance, true)} ${cur}`, tone: 'navy' },
          ],
        }
      );
  };

  return (
    <div data-testid={isBank ? 'treasury-banks-view' : 'treasury-cashboxes-view'}>
      <div className="ref-page-header">
        <div>
          <h1 className="ref-page-title">{title}</h1>
          <p className="card-subtitle" style={{ marginTop: 4 }}>{session?.active_company?.name}</p>
        </div>
        <div className="ref-toolbar">
          {canManage && (
            <button
              type="button"
              className="btn-ref-outline"
              onClick={() => {
                setModalError(null);
                setTransferOpen(true);
              }}
              data-testid="treasury-transfer-btn"
            >
              <ArrowLeftRight size={15} />
              <span>{t('treasury.newTransfer')}</span>
            </button>
          )}
          {canManage && isBank && (
            <button
              type="button"
              className="btn-ref-teal"
              onClick={() => {
                setModalError(null);
                setAddOpen(true);
              }}
              data-testid="add-bank-btn"
            >
              <Plus size={16} />
              <span>{t('treasury.addBank')}</span>
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}

      {/* Account Balance Cards */}
      <div className="kpi-grid-4">
        {loading ? (
          <div className="kpi-card">{t('common.loading')}</div>
        ) : (
          accounts.map((acc) => {
            const active = acc.id === selectedAccountId;
            return (
              <div
                key={acc.id}
                className="kpi-card"
                style={{
                  cursor: 'pointer',
                  borderColor: active ? '#0d9488' : undefined,
                  boxShadow: active ? '0 0 0 2px rgba(13,148,136,0.22)' : undefined,
                }}
                onClick={() => setSelectedAccountId(acc.id)}
                data-testid={`treasury-card-${acc.code}`}
              >
                <div>
                  <div className="kpi-label">{acc.name}</div>
                  <div className="kpi-value" dir="ltr" data-testid={`treasury-bal-${acc.code}`}>
                    {formatDecimalString(acc.balance, true)} {acc.currency}
                  </div>
                  <div className="kpi-sub-pill" dir="ltr">
                    {acc.code} {acc.account_number ? `• ${acc.account_number}` : ''}
                  </div>
                </div>
                <span className={`kpi-icon-box ${acc.currency === 'USD' ? 'kpi-icon-blue' : isBank ? 'kpi-icon-navy' : 'kpi-icon-green'}`}>
                  {isBank ? <Landmark size={20} /> : acc.currency === 'USD' ? <Coins size={20} /> : <Vault size={20} />}
                </span>
              </div>
            );
          })
        )}
      </div>

      {/* Selected Account Statement */}
      {statement && (
        <div className="ref-card">
          <div
            style={{
              padding: '14px 18px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
              borderBottom: '1px solid #eef2f6',
            }}
          >
            <div>
              <div style={{ fontWeight: 800, color: '#0b2142', fontSize: 15 }}>
                {t('treasury.accountStatement')} — {statement.account.name}
              </div>
              <div style={{ fontSize: 12.5, color: '#64748b', marginTop: 2 }} dir="ltr">
                {t('treasury.totalIn')}: <strong style={{ color: '#059669' }}>{formatDecimalString(statement.total_in, true)}</strong> •{' '}
                {t('treasury.totalOut')}: <strong style={{ color: '#dc2626' }}>{formatDecimalString(statement.total_out, true)}</strong> •{' '}
                {t('treasury.currentBalance')}: <strong style={{ color: '#0b2142' }}>{formatDecimalString(statement.balance, true)} {statement.account.currency}</strong>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <DateField value={dateFrom} onChange={setDateFrom} placeholder={t('purchases.common.dateFrom')} testId="treasury-date-from" />
              <DateField value={dateTo} onChange={setDateTo} placeholder={t('purchases.common.dateTo')} testId="treasury-date-to" />
              <TableToolbarActions
                onExportExcel={() => handleExportStatement('excel')}
                onPrintPdf={() => handleExportStatement('print')}
                testIdPrefix="treasury-stmt"
              />
            </div>
          </div>

          <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
            <table className="navy-table">
              <thead>
                <tr>
                  <th className="col-hide-sm">{t('contacts.statement.date')}</th>
                  <th>{t('contacts.statement.docNumber')}</th>
                  <th className="col-hide-md">{t('contacts.statement.description')}</th>
                  <th>{t('contacts.statement.debit')}</th>
                  <th>{t('contacts.statement.credit')}</th>
                  <th>{t('contacts.statement.runningBalance')}</th>
                  <th className="col-actions">{t('tableActions.column')}</th>
                </tr>
              </thead>
              <tbody>
                {statement.lines.length === 0 ? (
                  <tr><td colSpan={7} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>{t('common.noData')}</td></tr>
                ) : (
                  statement.lines.map((l, idx) => (
                    <tr
                      key={`${l.doc_number}-${idx}`}
                      className="clickable-row"
                      onClick={() => onOpenJournalEntry?.(l.doc_id, l.entry_number)}
                    >
                      <td dir="ltr" className="col-hide-sm">{l.date}</td>
                      <td><span className="pill-doc" dir="ltr">{l.doc_number}</span></td>
                      <td className="col-hide-md">{l.description}</td>
                      <td dir="ltr" className="num-cell" style={{ color: '#059669' }}>
                        {Number(l.debit) > 0 ? formatDecimalString(l.debit, true) : '—'}
                      </td>
                      <td dir="ltr" className="num-cell" style={{ color: '#dc2626' }}>
                        {Number(l.credit) > 0 ? formatDecimalString(l.credit, true) : '—'}
                      </td>
                      <td dir="ltr" className="num-cell" style={{ fontWeight: 800, color: '#0b2142' }}>
                        {formatDecimalString(l.running_balance, true)}
                      </td>
                      <td className="col-actions">
                        <RowActions
                          rowTestId={`tr-line-${idx}`}
                          actions={[
                            {
                              key: 'je',
                              label: t('tableActions.openJournal'),
                              icon: <ExternalLink size={14} />,
                              tone: 'navy',
                              onClick: () => onOpenJournalEntry?.(l.doc_id, l.entry_number),
                            },
                            {
                              key: 'print',
                              label: t('tableActions.printPdf'),
                              icon: <Printer size={14} />,
                              tone: 'blue',
                              onClick: () => handleExportStatement('print'),
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="mobile-cards-list">
            {statement.lines.length === 0 ? (
              <div style={{ textAlign: 'center', padding: 20, color: '#64748b' }}>{t('common.noData')}</div>
            ) : (
              statement.lines.map((l, idx) => (
                <div
                  key={`mob-${l.doc_number}-${idx}`}
                  className="mobile-data-card"
                  onClick={() => onOpenJournalEntry?.(l.doc_id, l.entry_number)}
                >
                  <div className="mobile-card-top">
                    <span className="pill-doc" dir="ltr">{l.doc_number}</span>
                    <span dir="ltr" style={{ fontSize: 12, color: '#64748b' }}>{l.date}</span>
                  </div>
                  <div className="mobile-card-title">{l.description}</div>
                  <div className="mobile-card-grid">
                    <div>
                      <span>{t('contacts.statement.debit')}</span>
                      <strong dir="ltr" style={{ color: '#059669' }}>{Number(l.debit) > 0 ? formatDecimalString(l.debit, true) : '—'}</strong>
                    </div>
                    <div>
                      <span>{t('contacts.statement.credit')}</span>
                      <strong dir="ltr" style={{ color: '#dc2626' }}>{Number(l.credit) > 0 ? formatDecimalString(l.credit, true) : '—'}</strong>
                    </div>
                    <div>
                      <span>{t('contacts.statement.runningBalance')}</span>
                      <strong dir="ltr" style={{ color: '#0b2142' }}>{formatDecimalString(l.running_balance, true)} {statement.account.currency}</strong>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Add Bank Modal */}
      {addOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={() => setAddOpen(false)}>
          <div className="modal-card" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div className="ledar-modal-header">
              <h2 className="card-title" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Building2 size={18} color="#0d9488" />
                <span>{t('treasury.addBank')}</span>
              </h2>
              <button type="button" className="topbar-mini-btn" onClick={() => setAddOpen(false)} aria-label={t('common.cancel')}>
                <X size={16} />
              </button>
            </div>
            {modalError && <div className="alert alert-error" style={{ marginBottom: 12 }}>{modalError}</div>}
            <form onSubmit={handleAddBank} className="auth-form">
              <div className="field">
                <label className="field-label">{t('contacts.name')} *</label>
                <input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} required />
              </div>
              <div className="form-grid">
                <div className="field">
                  <label className="field-label">{t('treasury.bankName')}</label>
                  <input className="input" value={newBankName} onChange={(e) => setNewBankName(e.target.value)} />
                </div>
                <div className="field">
                  <label className="field-label">{t('accounting.entry.currency')}</label>
                  <select className="select" value={newCurrency} onChange={(e) => setNewCurrency(e.target.value as 'IQD' | 'USD')}>
                    <option value="IQD">IQD</option>
                    <option value="USD">USD</option>
                  </select>
                </div>
              </div>
              <div className="field">
                <label className="field-label">{t('treasury.accountNumber')}</label>
                <input className="input" dir="ltr" value={newAccNum} onChange={(e) => setNewAccNum(e.target.value)} />
              </div>
              <div className="modal-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setAddOpen(false)}>{t('common.cancel')}</button>
                <button type="submit" className="btn-ref-teal" disabled={saving}>{t('common.save')}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Transfer Modal */}
      {transferOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" data-testid="treasury-transfer-modal" onClick={() => setTransferOpen(false)}>
          <div className="modal-card" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <div className="ledar-modal-header">
              <h2 className="card-title" style={{ margin: 0 }}>{t('treasury.newTransfer')}</h2>
              <button type="button" className="topbar-mini-btn" onClick={() => setTransferOpen(false)} aria-label={t('common.cancel')}>
                <X size={16} />
              </button>
            </div>
            {modalError && <div className="alert alert-error" style={{ marginBottom: 12 }}>{modalError}</div>}
            {transferOverBalance && <div className="alert alert-error" style={{ marginBottom: 12 }}>{transferOverBalance}</div>}
            <form onSubmit={handleTransfer} className="auth-form">
              <div className="field">
                <label className="field-label">{t('treasury.sourceAccount')} *</label>
                <SearchCombobox<CashBankAccountItem>
                  items={allAccounts}
                  selectedText={srcAccObj ? `${srcAccObj.name} (${formatDecimalString(srcAccObj.balance, true)} ${srcAccObj.currency})` : ''}
                  onSelect={(a) => setSrcId(a.id)}
                  onClear={() => setSrcId('')}
                  filterFn={(a, q) => a.name.toLowerCase().includes(q) || a.code.toLowerCase().includes(q)}
                  getKey={(a) => a.id}
                  renderOption={(a) => (
                    <div className="scb-opt">
                      <div className="scb-opt-top"><span className="scb-opt-title">{a.name}</span><span dir="ltr">{a.currency}</span></div>
                      <div className="scb-opt-meta"><span dir="ltr">{a.code}</span><strong dir="ltr">{formatDecimalString(a.balance, true)} {a.currency}</strong></div>
                    </div>
                  )}
                  placeholder={t('treasury.searchAccountPlaceholder')}
                  emptyText={t('sales.search.noResults')}
                />
              </div>
              <div className="field">
                <label className="field-label">{t('treasury.destAccount')} *</label>
                <SearchCombobox<CashBankAccountItem>
                  items={allAccounts.filter((a) => a.id !== srcId && (!srcAccObj || a.currency === srcAccObj.currency))}
                  selectedText={dstAccObj ? `${dstAccObj.name} (${dstAccObj.currency})` : ''}
                  onSelect={(a) => setDstId(a.id)}
                  onClear={() => setDstId('')}
                  filterFn={(a, q) => a.name.toLowerCase().includes(q) || a.code.toLowerCase().includes(q)}
                  getKey={(a) => a.id}
                  renderOption={(a) => (
                    <div className="scb-opt">
                      <div className="scb-opt-top"><span className="scb-opt-title">{a.name}</span><span dir="ltr">{a.currency}</span></div>
                      <div className="scb-opt-meta"><span dir="ltr">{a.code}</span><strong dir="ltr">{formatDecimalString(a.balance, true)} {a.currency}</strong></div>
                    </div>
                  )}
                  placeholder={t('treasury.searchAccountPlaceholder')}
                  emptyText={t('sales.search.noResults')}
                />
              </div>
              <div className="field">
                <label className="field-label">{t('treasury.amount')} *</label>
                <MoneyInput className="input" currency={srcAccObj?.currency ?? 'IQD'} value={transferAmount} onValueChange={setTransferAmount} required />
              </div>
              <div className="field">
                <label className="field-label">{t('treasury.description')}</label>
                <input className="input" value={transferDesc} onChange={(e) => setTransferDesc(e.target.value)} />
              </div>
              <div className="modal-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setTransferOpen(false)}>{t('common.cancel')}</button>
                <button type="submit" className="btn-ref-teal" disabled={saving || !srcId || !dstId || !transferAmount || Boolean(transferOverBalance)}>
                  {t('treasury.postTransfer')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
