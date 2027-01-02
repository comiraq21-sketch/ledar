import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight, Building2, Coins, ExternalLink, Landmark, Pencil, Plus, Printer, Trash2, Vault, X } from 'lucide-react';
import { ConfirmActionDialog, type ConfirmActionConfig } from '../../components/ConfirmActionDialog';
import { ApiError, apiRequest } from '../../api/client';
import type { CashBankAccountItem, CashBankStatementResponse, TreasuryVoucherItem } from '../../api/types';
import { DateField } from '../../components/DateField';
import { ListPagination, useListPagination } from '../../components/ListPagination';
import { MoneyInput } from '../../components/MoneyInput';
import { PrintDocumentModal } from '../../components/PrintDocumentModal';
import { RowActions } from '../../components/RowActions';
import { SearchCombobox } from '../../components/SearchCombobox';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { useAuth } from '../../context/AuthContext';
import { emitToast } from '../../context/ToastContext';
import { useI18n } from '../../i18n/I18nContext';
import { buildVoucherPrintDocs, type VoucherDesignKey } from '../../utils/voucherPrintRenderer';
import { exportTableToExcel, printTableReport } from '../../utils/tableExport';
import { formatDecimalString } from '../accounting/formatters';

import { currencySymbol } from '../../utils/currency';
interface CashBanksViewProps {
  kind: 'CASHBOX' | 'BANK';
  initialAction?: 'FX' | 'TRANSFER';
  onOpenJournalEntry?: (entryId: string, label?: string) => void;
}

interface AccountsListResponse {
  summary: { count: number; total_iqd: string; total_usd: string };
  accounts: CashBankAccountItem[];
}

export const CashBanksView: React.FC<CashBanksViewProps> = ({ kind, initialAction, onOpenJournalEntry }) => {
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

  // Add / Edit Bank or Cashbox Modal
  const [addOpen, setAddOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<CashBankAccountItem | null>(null);
  const [confirmCfg, setConfirmCfg] = useState<ConfirmActionConfig | null>(null);
  const [newName, setNewName] = useState('');
  const [newBankName, setNewBankName] = useState('');
  const [newAccNum, setNewAccNum] = useState('');
  const [newCurrency, setNewCurrency] = useState<'IQD' | 'USD'>('IQD');

  // Transfer Modal & Transfers History
  const [transfers, setTransfers] = useState<TreasuryVoucherItem[]>([]);
  const [lastTransfer, setLastTransfer] = useState<TreasuryVoucherItem | null>(null);
  const [printModal, setPrintModal] = useState<{ title: string; preview: string; print: string } | null>(null);
  const [transferOpen, setTransferOpen] = useState(Boolean(initialAction));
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
      const [filtered, all, trRes] = await Promise.all([
        apiRequest<AccountsListResponse>(`/api/v1/treasury/accounts/?kind=${kind}`),
        apiRequest<AccountsListResponse>('/api/v1/treasury/accounts/'),
        apiRequest<{ vouchers: TreasuryVoucherItem[] }>('/api/v1/treasury/vouchers/?voucher_type=TRANSFER').catch(() => ({ vouchers: [] })),
      ]);
      setData(filtered);
      setAllAccounts(all.accounts);
      setTransfers(trRes.vouchers ?? []);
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
      if (editingAccount) {
        await apiRequest(`/api/v1/treasury/accounts/${editingAccount.id}/`, {
          method: 'PATCH',
          body: {
            name: newName.trim(),
            bank_name: newBankName.trim(),
            account_number: newAccNum.trim(),
          },
        });
      } else {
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
      }
      setAddOpen(false);
      setEditingAccount(null);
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
      const created = await apiRequest<TreasuryVoucherItem>('/api/v1/treasury/vouchers/', {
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
      setLastTransfer(created || null);
      if (created) {
        emitToast({
          kind: 'success',
          title: 'تم حفظ سند التحويل وترحيله',
          message: `${created.voucher_number} — ${formatDecimalString(created.amount, true)} ${currencySymbol(created.currency)}`,
          action: {
            label: t('printStudio.vouchers.printVoucherBtn'),
            onClick: () => openTransferVoucherPrint(created),
          },
        });
      }
      await loadAccounts();
      await loadStatement();
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const openTransferVoucherPrint = (tr: TreasuryVoucherItem) => {
    const docs = buildVoucherPrintDocs(
      'cash_transfer',
      {
        voucher_number: tr.voucher_number,
        voucher_date: tr.voucher_date,
        branch_name: tr.branch_name,
        voucher_type: t('printStudio.vouchers.types.cash_transfer'),
        from_cashbox: tr.cash_account_name,
        to_cashbox: tr.destination_cash_account_name || '',
        transfer_method: t('printStudio.vouchers.directTransferMethod'),
        transfer_reference: tr.journal_entry_number || '',
        amount: tr.amount,
        currency: tr.currency,
        description: tr.description || '',
      },
      session?.active_company?.name ?? t('brand.name'),
      dir
    );
    setPrintModal({
      title: `${t('printStudio.vouchers.types.cash_transfer')} — ${tr.voucher_number}`,
      preview: docs.preview,
      print: docs.print,
    });
  };

  const detectStatementVoucherKey = (docType: string, docNumber: string): VoucherDesignKey | null => {
    const up = (docNumber || '').toUpperCase();
    const dt = (docType || '').toUpperCase();
    if (/^(TR)/.test(up) || dt.includes('TRANSFER')) return 'cash_transfer';
    if (/^(FX)/.test(up) || dt.includes('EXCHANGE')) return 'currency_exchange';
    if (/^(SA|SC|PA|PC)/.test(up) || dt.includes('ALLOWANCE') || dt.includes('DISCOUNT_VOUCHER')) {
      return 'discount_allowance';
    }
    if (/^(RV|RCV)/.test(up) || dt.includes('RECEIPT')) return 'receipt';
    if (/^(PV|PAY|EX)/.test(up) || dt.includes('PAYMENT') || dt.includes('EXPENSE')) return 'payment';
    return null;
  };

  const openStatementVoucherPrint = (l: CashBankStatementResponse['lines'][number]) => {
    if (!statement) return;
    const vKey = detectStatementVoucherKey(l.doc_type, l.doc_number);
    if (!vKey) {
      handleExportStatement('print');
      return;
    }
    if (vKey === 'cash_transfer') {
      const matched = transfers.find((tr) => tr.voucher_number === l.doc_number);
      if (matched) {
        openTransferVoucherPrint(matched);
        return;
      }
    }
    const amt = Number(l.debit) > 0 ? l.debit : l.credit;
    const docs = buildVoucherPrintDocs(
      vKey,
      {
        voucher_number: l.doc_number,
        voucher_date: l.date,
        branch_name: statement.account.branch_name,
        cashbox_name: statement.account.name,
        from_cashbox: vKey === 'cash_transfer' && Number(l.credit) > 0 ? statement.account.name : '',
        to_cashbox: vKey === 'cash_transfer' && Number(l.debit) > 0 ? statement.account.name : '',
        payment_method: statement.account.kind === 'BANK' ? t('printStudio.vouchers.bankMethod') : t('printStudio.payCash'),
        amount: amt,
        currency: statement.account.currency,
        description: l.description || '',
      },
      session?.active_company?.name ?? t('brand.name'),
      dir
    );
    setPrintModal({
      title: `${t(`printStudio.vouchers.types.${vKey}`)} — ${l.doc_number}`,
      preview: docs.preview,
      print: docs.print,
    });
  };

  const accounts = data?.accounts ?? [];
  const title = isBank ? t('treasury.banksTitle') : t('treasury.cashboxesTitle');
  const stmtPagination = useListPagination(statement?.lines ?? [], 25);
  const transfersPagination = useListPagination(transfers, 25);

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
      {void lastTransfer}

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
                    {formatDecimalString(acc.balance, true)} {currencySymbol(acc.currency)}
                  </div>
                  <div className="kpi-sub-pill" dir="ltr" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span>{acc.code} {acc.account_number ? `• ${acc.account_number}` : ''}</span>
                    {canManage && (
                      <span onClick={(e) => e.stopPropagation()} style={{ display: 'inline-flex', gap: 4 }}>
                        <button
                          type="button"
                          className="icon-btn"
                          title={t('tableActions.edit')}
                          style={{ padding: 3 }}
                          onClick={() => {
                            setEditingAccount(acc);
                            setNewName(acc.name);
                            setNewBankName(acc.bank_name || '');
                            setNewAccNum(acc.account_number || '');
                            setNewCurrency(acc.currency as 'IQD' | 'USD');
                            setModalError(null);
                            setAddOpen(true);
                          }}
                        >
                          <Pencil size={13} color="#2563eb" />
                        </button>
                        {!acc.is_default && (
                          <button
                            type="button"
                            className="icon-btn"
                            title={t('tableActions.delete')}
                            style={{ padding: 3 }}
                            onClick={() =>
                              setConfirmCfg({
                                title: t('tableActions.confirmDeleteTitle'),
                                targetName: acc.name,
                                impact: `${acc.code} — ${acc.name}`,
                                confirmLabel: t('tableActions.delete'),
                                tone: 'danger',
                                requireReason: true,
                                onConfirm: async (reason) => {
                                  await apiRequest(`/api/v1/treasury/accounts/${acc.id}/`, {
                                    method: 'DELETE',
                                    body: { reason },
                                  });
                                  await loadAccounts();
                                },
                              })
                            }
                          >
                            <Trash2 size={13} color="#dc2626" />
                          </button>
                        )}
                      </span>
                    )}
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
                {t('treasury.currentBalance')}: <strong style={{ color: '#0b2142' }}>{formatDecimalString(statement.balance, true)} {currencySymbol(statement.account.currency)}</strong>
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
                  stmtPagination.pagedItems.map((l, idx) => (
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
                              key: 'print-voucher',
                              label: t('printStudio.vouchers.printVoucherBtn'),
                              icon: <Printer size={14} />,
                              tone: 'teal',
                              hidden: !detectStatementVoucherKey(l.doc_type, l.doc_number),
                              onClick: () => openStatementVoucherPrint(l),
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
              stmtPagination.pagedItems.map((l, idx) => (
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
                      <strong dir="ltr" style={{ color: '#0b2142' }}>{formatDecimalString(l.running_balance, true)} {currencySymbol(statement.account.currency)}</strong>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
          <ListPagination {...stmtPagination.paginationProps} testIdPrefix="treasury-statement" />
        </div>
      )}

      {/* Posted Transfers List with direct A5 Transfer Voucher Print */}
      {transfers.length > 0 && (
        <div className="ref-card" style={{ marginTop: 18 }} data-testid="treasury-transfers-history">
          <div style={{ padding: '14px 18px', borderBottom: '1px solid #eef2f6', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <strong style={{ color: '#0b2142', fontSize: 15 }}>{t('printStudio.vouchers.types.cash_transfer')}</strong>
            <span className="pill-badge pill-teal" dir="ltr">{transfers.length}</span>
          </div>
          <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
            <table className="navy-table">
              <thead>
                <tr>
                  <th>{t('treasury.voucherNumber')}</th>
                  <th>{t('treasury.voucherDate')}</th>
                  <th>{t('treasury.sourceAccount')}</th>
                  <th>{t('treasury.destAccount')}</th>
                  <th>{t('treasury.amount')}</th>
                  <th>{t('treasury.description')}</th>
                  <th className="col-actions">{t('tableActions.column')}</th>
                </tr>
              </thead>
              <tbody>
                {transfersPagination.pagedItems.map((tr) => (
                  <tr key={tr.id}>
                    <td><span className="pill-doc" dir="ltr">{tr.voucher_number}</span></td>
                    <td dir="ltr">{tr.voucher_date}</td>
                    <td>{tr.cash_account_name}</td>
                    <td>{tr.destination_cash_account_name || '—'}</td>
                    <td dir="ltr" className="num-cell" style={{ fontWeight: 800, color: '#0b2142' }}>
                      {formatDecimalString(tr.amount, true)} {currencySymbol(tr.currency)}
                    </td>
                    <td>{tr.description || '—'}</td>
                    <td className="col-actions">
                      <RowActions
                        rowTestId={`transfer-${tr.voucher_number}`}
                        actions={[
                          {
                            key: 'print',
                            label: t('printStudio.vouchers.printVoucherBtn'),
                            icon: <Printer size={14} />,
                            tone: 'blue',
                            onClick: () => openTransferVoucherPrint(tr),
                          },
                          {
                            key: 'je',
                            label: t('tableActions.openJournal'),
                            icon: <ExternalLink size={14} />,
                            tone: 'navy',
                            hidden: !tr.journal_entry_id,
                            onClick: () => tr.journal_entry_id && onOpenJournalEntry?.(tr.journal_entry_id, tr.journal_entry_number ?? undefined),
                          },
                          {
                            key: 'delete',
                            label: t('tableActions.delete'),
                            icon: <Trash2 size={14} />,
                            tone: 'red',
                            hidden: !canManage || tr.status === 'CANCELLED',
                            onClick: () =>
                              setConfirmCfg({
                                title: t('tableActions.confirmDeleteTitle'),
                                targetName: tr.voucher_number,
                                impact: t('tableActions.impactReverseEntry'),
                                confirmLabel: t('tableActions.delete'),
                                tone: 'danger',
                                requireReason: true,
                                onConfirm: async (reason) => {
                                  await apiRequest(`/api/v1/treasury/vouchers/${tr.id}/`, {
                                    method: 'DELETE',
                                    body: { reason },
                                  });
                                  await loadAccounts();
                                  await loadStatement();
                                },
                              }),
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
            {transfersPagination.pagedItems.map((tr) => (
              <div key={`mob-tr-${tr.id}`} className="mobile-data-card">
                <div className="mobile-card-top">
                  <span className="pill-doc" dir="ltr">{tr.voucher_number}</span>
                  <strong dir="ltr">{formatDecimalString(tr.amount, true)} {currencySymbol(tr.currency)}</strong>
                </div>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#0b2142', marginTop: 4 }}>
                  {tr.cash_account_name} → {tr.destination_cash_account_name || '—'}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn-ref-outline"
                    style={{ padding: '6px 12px', fontSize: 12.5 }}
                    onClick={() => openTransferVoucherPrint(tr)}
                  >
                    <Printer size={14} />
                    <span>{t('printStudio.vouchers.printVoucherBtn')}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
          <ListPagination {...transfersPagination.paginationProps} testIdPrefix="treasury-transfers" />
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
                    <option value="IQD">{t('common.iqdShort')}</option>
                    <option value="USD">$</option>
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
                  selectedText={srcAccObj ? `${srcAccObj.name} (${formatDecimalString(srcAccObj.balance, true)} ${currencySymbol(srcAccObj.currency)})` : ''}
                  onSelect={(a) => setSrcId(a.id)}
                  onClear={() => setSrcId('')}
                  filterFn={(a, q) => a.name.toLowerCase().includes(q) || a.code.toLowerCase().includes(q)}
                  getKey={(a) => a.id}
                  renderOption={(a) => (
                    <div className="scb-opt">
                      <div className="scb-opt-top"><span className="scb-opt-title">{a.name}</span><span dir="ltr">{currencySymbol(a.currency)}</span></div>
                      <div className="scb-opt-meta"><span dir="ltr">{a.code}</span><strong dir="ltr">{formatDecimalString(a.balance, true)} {currencySymbol(a.currency)}</strong></div>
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
                  selectedText={dstAccObj ? `${dstAccObj.name} (${currencySymbol(dstAccObj.currency)})` : ''}
                  onSelect={(a) => setDstId(a.id)}
                  onClear={() => setDstId('')}
                  filterFn={(a, q) => a.name.toLowerCase().includes(q) || a.code.toLowerCase().includes(q)}
                  getKey={(a) => a.id}
                  renderOption={(a) => (
                    <div className="scb-opt">
                      <div className="scb-opt-top"><span className="scb-opt-title">{a.name}</span><span dir="ltr">{currencySymbol(a.currency)}</span></div>
                      <div className="scb-opt-meta"><span dir="ltr">{a.code}</span><strong dir="ltr">{formatDecimalString(a.balance, true)} {currencySymbol(a.currency)}</strong></div>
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

      {printModal && (
        <PrintDocumentModal
          title={printModal.title}
          previewHtml={printModal.preview}
          printHtml={printModal.print}
          mode="A5_LANDSCAPE"
          onClose={() => setPrintModal(null)}
        />
      )}
      <ConfirmActionDialog config={confirmCfg} onClose={() => setConfirmCfg(null)} />
    </div>
  );
};
