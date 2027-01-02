import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Banknote, BookOpen, CheckCircle2, FileText, MessageCircle, Pencil, Printer, Trash2, XCircle } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type {
  CashBankAccountItem,
  ContactItem,
  ExpenseCategoryItem,
  PurchaseInvoiceSummary,
  SalesInvoiceItem,
  TreasuryVoucherItem,
} from '../../api/types';
import { ConfirmActionDialog, type ConfirmActionConfig } from '../../components/ConfirmActionDialog';
import { DateField } from '../../components/DateField';
import { DocumentStatusFilter } from '../../components/DocumentStatusFilter';
import { ListPagination, useListPagination } from '../../components/ListPagination';
import { UnifiedSummaryCards } from '../../components/UnifiedSummaryCards';
import { MoneyInput } from '../../components/MoneyInput';
import { PrintDocumentModal } from '../../components/PrintDocumentModal';
import { RowActions } from '../../components/RowActions';
import { SearchCombobox } from '../../components/SearchCombobox';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { useAuth } from '../../context/AuthContext';
import { emitToast } from '../../context/ToastContext';
import { useI18n } from '../../i18n/I18nContext';
import {
  getStoredCompanyProfile,
  getStoredPrintSettings,
  renderThermalVoucherDocument,
} from '../../utils/printRenderer';
import { buildVoucherPrintDocs } from '../../utils/voucherPrintRenderer';
import { exportTableToExcel, printTableReport } from '../../utils/tableExport';
import { formatDecimalString } from '../accounting/formatters';

import { currencySymbol } from '../../utils/currency';
interface TreasuryVouchersViewProps {
  mode: 'RECEIPT' | 'PAYMENT' | 'EXPENSE';
  onOpenJournalEntry?: (entryId: string, label?: string) => void;
}

interface VouchersListResponse {
  summary: { count: number; total_iqd: string; total_usd: string };
  categories?: ExpenseCategoryItem[];
  vouchers: TreasuryVoucherItem[];
}

export const TreasuryVouchersView: React.FC<TreasuryVouchersViewProps> = ({
  mode,
  onOpenJournalEntry,
}) => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canCreate = mode === 'RECEIPT' ? (hasPermission('treasury.manage') || hasPermission('treasury.receipt')) : hasPermission('treasury.manage');
  const canCancel = hasPermission('treasury.cancel');

  const [data, setData] = useState<VouchersListResponse | null>(null);
  const [accounts, setAccounts] = useState<CashBankAccountItem[]>([]);
  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [salesInvoices, setSalesInvoices] = useState<SalesInvoiceItem[]>([]);
  const [purchaseInvoices, setPurchaseInvoices] = useState<PurchaseInvoiceSummary[]>([]);
  const [categories, setCategories] = useState<ExpenseCategoryItem[]>([]);

  // Filters
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'ALL' | 'POSTED' | 'CANCELLED'>('ACTIVE');

  // Form
  const [cashAccountId, setCashAccountId] = useState('');
  const [contactId, setContactId] = useState('');
  const [invoiceId, setInvoiceId] = useState('');
  const [expenseCategoryId, setExpenseCategoryId] = useState('');
  const [amount, setAmount] = useState('');
  const [voucherDate, setVoucherDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState('');
  const [editingVoucherId, setEditingVoucherId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastPostedVoucher, setLastPostedVoucher] = useState<TreasuryVoucherItem | null>(null);
  const [printModal, setPrintModal] = useState<{ title: string; preview: string; print: string } | null>(null);
  const [confirmCfg, setConfirmCfg] = useState<ConfirmActionConfig | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ voucher_type: mode });
      if (dateFrom) qs.set('date_from', dateFrom);
      if (dateTo) qs.set('date_to', dateTo);
      if (catFilter) qs.set('expense_category_id', catFilter);

      const [vRes, accRes] = await Promise.all([
        apiRequest<VouchersListResponse>(`/api/v1/treasury/vouchers/?${qs.toString()}`),
        apiRequest<{ accounts: CashBankAccountItem[] }>('/api/v1/treasury/accounts/'),
      ]);
      setData(vRes);
      setAccounts(accRes.accounts);
      if (Array.isArray(vRes.categories) && vRes.categories.length > 0) {
        setCategories(vRes.categories);
      }
      if (!cashAccountId && accRes.accounts.length > 0) {
        setCashAccountId(accRes.accounts[0].id);
      }

      if (mode === 'RECEIPT') {
        const [cRes, invRes] = await Promise.all([
          apiRequest<{ contacts: ContactItem[] }>('/api/v1/contacts/?contact_type=CUSTOMER').catch(() => ({ contacts: [] })),
          apiRequest<SalesInvoiceItem[]>('/api/v1/sales/invoices/').catch(() => []),
        ]);
        setContacts(cRes.contacts);
        setSalesInvoices(invRes.filter((i) => Number(i.remaining_amount) > 0 && i.status !== 'CANCELLED' && i.status !== 'DRAFT'));
      } else if (mode === 'PAYMENT') {
        const [cRes, pinvRes] = await Promise.all([
          apiRequest<{ contacts: ContactItem[] }>('/api/v1/contacts/?contact_type=SUPPLIER').catch(() => ({ contacts: [] })),
          apiRequest<{ invoices: PurchaseInvoiceSummary[] }>('/api/v1/purchases/invoices/').catch(() => ({ invoices: [] })),
        ]);
        setContacts(cRes.contacts);
        setPurchaseInvoices(pinvRes.invoices.filter((i) => Number(i.remaining_amount) > 0 && i.status !== 'CANCELLED' && i.status !== 'DRAFT'));
      } else if (!vRes.categories || vRes.categories.length === 0) {
        const cats = await apiRequest<ExpenseCategoryItem[]>('/api/v1/treasury/expense-categories/').catch(() => []);
        if (Array.isArray(cats) && cats.length > 0) {
          setCategories(cats);
        }
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    }
  }, [mode, dateFrom, dateTo, catFilter, cashAccountId, t]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, session?.active_company?.id, session?.active_branch?.id]);

  const selectedAccount = accounts.find((a) => a.id === cashAccountId) ?? null;
  const selectedContact = contacts.find((c) => c.id === contactId) ?? null;
  const selectedCategory = categories.find((c) => c.id === expenseCategoryId) ?? null;

  const balanceGuardError = useMemo(() => {
    if (mode === 'RECEIPT' || !selectedAccount) return null;
    const amtNum = Number(amount);
    if (!Number.isFinite(amtNum) || amtNum <= 0) return null;
    if (amtNum > Number(selectedAccount.balance)) {
      return t('treasury.insufficientBalance', {
        account: selectedAccount.name,
        balance: formatDecimalString(selectedAccount.balance, true),
        currency: selectedAccount.currency,
      });
    }
    return null;
  }, [mode, selectedAccount, amount, t]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cashAccountId || !amount || balanceGuardError) return;
    setSubmitting(true);
    setError(null);
    try {
      const url = editingVoucherId ? `/api/v1/treasury/vouchers/${editingVoucherId}/` : '/api/v1/treasury/vouchers/';
      const method = editingVoucherId ? 'PATCH' : 'POST';
      const created = await apiRequest<TreasuryVoucherItem>(url, {
        method,
        body: {
          voucher_type: mode,
          voucher_date: voucherDate,
          cash_account_id: cashAccountId,
          amount: amount.trim(),
          contact_id: contactId || null,
          sales_invoice_id: mode === 'RECEIPT' ? (invoiceId || null) : null,
          purchase_invoice_id: mode === 'PAYMENT' ? (invoiceId || null) : null,
          expense_category_id: mode === 'EXPENSE' ? (expenseCategoryId || null) : null,
          description: description.trim(),
        },
      });
      setLastPostedVoucher(created || null);
      setEditingVoucherId(null);
      if (created) {
        emitToast({
          kind: 'success',
          title: 'تم حفظ السند وترحيله',
          message: `${created.voucher_number} — ${formatDecimalString(created.amount, true)} ${currencySymbol(created.currency)}`,
          action: {
            label: t('printStudio.vouchers.printVoucherBtn'),
            onClick: () => openVoucherPrint(created),
          },
        });
      }
      setAmount('');
      setInvoiceId('');
      setDescription('');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSubmitting(false);
    }
  };

  const title =
    mode === 'RECEIPT'
      ? t('treasury.receiptsTitle')
      : mode === 'PAYMENT'
      ? t('treasury.paymentsTitle')
      : t('treasury.expensesTitle');

  const allVouchers = data?.vouchers ?? [];
  const cancelledCount = useMemo(
    () => allVouchers.filter((v) => v.status === 'CANCELLED').length,
    [allVouchers]
  );
  const vouchers = useMemo(() => {
    if (statusFilter === 'ACTIVE') return allVouchers.filter((v) => v.status !== 'CANCELLED');
    if (statusFilter === 'ALL') return allVouchers;
    return allVouchers.filter((v) => v.status === statusFilter);
  }, [allVouchers, statusFilter]);
  const pagination = useListPagination(vouchers, 25);

  const handleExport = (out: 'excel' | 'print') => {
    const headers = [
      t('treasury.voucherNumber'),
      t('treasury.voucherDate'),
      t('treasury.cashAccount'),
      mode === 'EXPENSE' ? t('treasury.expenseCategory') : t('treasury.party'),
      t('treasury.amount'),
      t('treasury.description'),
      t('accounting.entry.status'),
    ];
    const rows = vouchers.map((v) => [
      v.voucher_number,
      v.voucher_date,
      v.cash_account_name,
      mode === 'EXPENSE' ? (v.expense_category_name ?? '—') : (v.contact_name ?? '—'),
      `${formatDecimalString(v.amount, true)} ${currencySymbol(v.currency)}`,
      v.description || '—',
      t(`treasury.statuses.${v.status}`),
    ]);
    if (out === 'excel') exportTableToExcel(`ledar-${mode.toLowerCase()}s.csv`, headers, rows);
    else printTableReport(title, session?.active_company?.name ?? t('brand.name'), headers, rows, dir);
  };

  const openVoucherPrint = (v: TreasuryVoucherItem) => {
    void printVoucherThermal;
    const voucherKey = mode === 'RECEIPT' ? 'receipt' : 'payment';
    const accObj = accounts.find((a) => a.id === v.cash_account_id);
    const payMethod = accObj?.kind === 'BANK' ? t('printStudio.vouchers.bankMethod') : t('printStudio.payCash');
    const docs = buildVoucherPrintDocs(
      voucherKey,
      {
        voucher_number: v.voucher_number,
        voucher_date: v.voucher_date,
        branch_name: v.branch_name,
        voucher_type: mode === 'RECEIPT' ? t('printStudio.vouchers.types.receipt') : mode === 'EXPENSE' ? t('treasury.expensesTitle') : t('printStudio.vouchers.types.payment'),
        party_name: mode === 'EXPENSE' ? (v.expense_category_name || '') : (v.contact_name || ''),
        cashbox_name: v.cash_account_name,
        payment_method: payMethod,
        invoice_number: v.sales_invoice_number || v.purchase_invoice_number || '',
        amount: v.amount,
        currency: v.currency,
        description: v.description || '',
      },
      session?.active_company?.name ?? t('brand.name'),
      dir
    );
    setPrintModal({
      title: `${title} — ${v.voucher_number}`,
      preview: docs.preview,
      print: docs.print,
    });
  };

  const printVoucherThermal = (v: TreasuryVoucherItem) => {
    const win = window.open('', '_blank', 'width=400,height=640');
    if (!win) return;
    const company = getStoredCompanyProfile(session?.active_company?.name ?? t('brand.name'));
    const thermalCfg = getStoredPrintSettings().thermal;
    const html = renderThermalVoucherDocument(
      {
        voucher_number: v.voucher_number,
        voucher_type_label: title,
        voucher_date: v.voucher_date,
        cashier_name: session?.user?.full_name || '',
        party_name: v.contact_name || v.expense_category_name || '—',
        cash_account_name: v.cash_account_name,
        amount: formatDecimalString(v.amount, true),
        currency: v.currency,
        description: v.description,
        status_label: t(`treasury.statuses.${v.status}`),
      },
      { ...company, name: session?.active_company?.name ?? company.name },
      thermalCfg,
      {
        voucherNumber: t('treasury.voucherNumber'),
        date: t('treasury.voucherDate'),
        cashier: t('printStudio.cashierLabel'),
        party: mode === 'EXPENSE' ? t('treasury.expenseCategory') : t('treasury.party'),
        cashAccount: t('treasury.cashAccount'),
        amount: t('treasury.amount'),
        description: t('treasury.description'),
        status: t('accounting.entry.status'),
      },
      { dir, autoPrint: true }
    );
    win.document.open();
    win.document.write(html);
    win.document.close();
  };

  const shareWhatsApp = (v: TreasuryVoucherItem) => {
    const msg = t('treasury.whatsappVoucher', {
      number: v.voucher_number,
      company: session?.active_company?.name ?? t('brand.name'),
      amount: formatDecimalString(v.amount, true),
      currency: v.currency,
      desc: v.description || v.contact_name || '',
    });
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
  };

  return (
    <div data-testid={`treasury-${mode.toLowerCase()}s-view`}>
      <div className="ref-page-header">
        <div>
          <h1 className="ref-page-title">{title}</h1>
        </div>
        <div className="ref-toolbar">
          <DateField value={dateFrom} onChange={setDateFrom} placeholder={t('ai.dateFrom')} />
          <DateField value={dateTo} onChange={setDateTo} placeholder={t('ai.dateTo')} />
          <DocumentStatusFilter
            value={statusFilter}
            onChange={(val) => setStatusFilter(val as 'ACTIVE' | 'ALL' | 'POSTED' | 'CANCELLED')}
            cancelledCount={cancelledCount}
            testIdPrefix={`treasury-${mode.toLowerCase()}`}
            extraOptions={[
              { value: 'POSTED', label: t('sales.invoices.statuses.POSTED') },
            ]}
          />
          {mode === 'EXPENSE' && (
            <select
              className="select"
              style={{ width: 'auto', minWidth: 140 }}
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              data-testid="expense-category-filter"
            >
              <option value="">{t('common.all')}</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
          <TableToolbarActions
            onExportExcel={() => handleExport('excel')}
            onPrintPdf={() => handleExport('print')}
            testIdPrefix={`treasury-${mode.toLowerCase()}`}
          />
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}
      {void lastPostedVoucher}
      <UnifiedSummaryCards
        testIdPrefix={`treasury-${mode.toLowerCase()}`}
        items={[
          {
            label: t('kpiExtra.vouchersCount'),
            value: String(vouchers.length),
            tone: 'navy',
            icon: <FileText size={20} />,
          },
          {
            label: t('kpiExtra.totalIqd'),
            value: `${formatDecimalString(data?.summary.total_iqd ?? '0', true)} ${t('common.iqdShort')}`,
            tone: mode === 'RECEIPT' ? 'green' : mode === 'EXPENSE' ? 'amber' : 'red',
            icon: <Banknote size={20} />,
          },
          {
            label: t('kpiExtra.totalUsd'),
            value: `$${formatDecimalString(data?.summary.total_usd ?? '0', true)}`,
            tone: 'blue',
            icon: <Banknote size={20} />,
          },
          {
            label: t('kpiExtra.cancelledCount'),
            value: String(cancelledCount),
            tone: cancelledCount > 0 ? 'red' : 'navy',
            icon: <XCircle size={20} />,
          },
        ]}
      />
      {balanceGuardError && (
        <div className="alert alert-error" style={{ marginBottom: 14 }} data-testid="treasury-balance-error">
          {balanceGuardError}
        </div>
      )}

      {canCreate && (
        <form className="ref-card ref-card-pad" style={{ marginBottom: 18 }} onSubmit={handleSubmit}>
          <div className="form-grid" style={{ gridTemplateColumns: '1.3fr 1.3fr 1.3fr 0.9fr 1fr', alignItems: 'end' }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>{t('treasury.cashAccount')} *</label>
              <SearchCombobox<CashBankAccountItem>
                items={accounts}
                selectedText={selectedAccount ? `${selectedAccount.name} (${formatDecimalString(selectedAccount.balance, true)} ${currencySymbol(selectedAccount.currency)})` : ''}
                onSelect={(a) => setCashAccountId(a.id)}
                onClear={() => setCashAccountId('')}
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
                testId="voucher-account-search"
              />
            </div>

            {mode === 'EXPENSE' ? (
              <div className="field" style={{ marginBottom: 0 }}>
                <label>{t('treasury.expenseCategory')}</label>
                <SearchCombobox<ExpenseCategoryItem>
                  items={categories}
                  selectedText={selectedCategory ? selectedCategory.name : ''}
                  onSelect={(c) => setExpenseCategoryId(c.id)}
                  onClear={() => setExpenseCategoryId('')}
                  filterFn={(c, q) => c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q)}
                  getKey={(c) => c.id}
                  renderOption={(c) => <div className="scb-opt-title">{c.name}</div>}
                  placeholder={t('treasury.searchCategoryPlaceholder')}
                  emptyText={t('sales.search.noResults')}
                  testId="voucher-category-search"
                />
              </div>
            ) : (
              <div className="field" style={{ marginBottom: 0 }}>
                <label>{t('treasury.party')}</label>
                <SearchCombobox<ContactItem>
                  items={contacts}
                  selectedText={selectedContact ? `${selectedContact.code} — ${selectedContact.name}` : ''}
                  onSelect={(c) => setContactId(c.id)}
                  onClear={() => setContactId('')}
                  filterFn={(c, q) => c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q)}
                  getKey={(c) => c.id}
                  renderOption={(c) => (
                    <div className="scb-opt">
                      <div className="scb-opt-top"><span className="scb-opt-title">{c.name}</span><span dir="ltr">{c.code}</span></div>
                      <div className="scb-opt-meta"><strong dir="ltr">{formatDecimalString(c.balance_iqd, true)} {t('common.iqdShort')}</strong></div>
                    </div>
                  )}
                  placeholder={t('treasury.searchContactPlaceholder')}
                  emptyText={t('sales.search.noResults')}
                  testId="voucher-contact-search"
                />
              </div>
            )}

            {mode === 'RECEIPT' ? (
              <div className="field" style={{ marginBottom: 0 }}>
                <label>{t('treasury.linkedInvoice')}</label>
                <SearchCombobox<SalesInvoiceItem>
                  items={salesInvoices}
                  selectedText={salesInvoices.find((i) => i.id === invoiceId)?.invoice_number ?? ''}
                  onSelect={(inv) => setInvoiceId(inv.id)}
                  onClear={() => setInvoiceId('')}
                  filterFn={(i, q) => i.invoice_number.toLowerCase().includes(q) || i.customer_name.toLowerCase().includes(q)}
                  getKey={(i) => i.id}
                  renderOption={(i) => (
                    <div className="scb-opt">
                      <div className="scb-opt-top"><span className="scb-opt-title" dir="ltr">{i.invoice_number}</span><span>{i.customer_name}</span></div>
                      <div className="scb-opt-meta"><strong dir="ltr" style={{ color: '#dc2626' }}>{formatDecimalString(i.remaining_amount, true)} {currencySymbol(i.currency)}</strong></div>
                    </div>
                  )}
                  placeholder={t('treasury.searchInvoicePlaceholder')}
                  emptyText={t('sales.search.noResults')}
                  testId="voucher-invoice-search"
                />
              </div>
            ) : mode === 'PAYMENT' ? (
              <div className="field" style={{ marginBottom: 0 }}>
                <label>{t('treasury.linkedInvoice')}</label>
                <SearchCombobox<PurchaseInvoiceSummary>
                  items={purchaseInvoices}
                  selectedText={purchaseInvoices.find((i) => i.id === invoiceId)?.invoice_number ?? ''}
                  onSelect={(inv) => setInvoiceId(inv.id)}
                  onClear={() => setInvoiceId('')}
                  filterFn={(i, q) => i.invoice_number.toLowerCase().includes(q) || i.supplier_name.toLowerCase().includes(q)}
                  getKey={(i) => i.id}
                  renderOption={(i) => (
                    <div className="scb-opt">
                      <div className="scb-opt-top"><span className="scb-opt-title" dir="ltr">{i.invoice_number}</span><span>{i.supplier_name}</span></div>
                      <div className="scb-opt-meta"><strong dir="ltr" style={{ color: '#dc2626' }}>{formatDecimalString(i.remaining_amount, true)} {currencySymbol(i.currency)}</strong></div>
                    </div>
                  )}
                  placeholder={t('treasury.searchInvoicePlaceholder')}
                  emptyText={t('sales.search.noResults')}
                  testId="voucher-invoice-search"
                />
              </div>
            ) : (
              <div className="field" style={{ marginBottom: 0 }}>
                <label>{t('treasury.voucherDate')}</label>
                <DateField value={voucherDate} onChange={setVoucherDate} testId="voucher-date-input" />
              </div>
            )}

            <div className="field" style={{ marginBottom: 0 }}>
              <label>{t('treasury.amount')} *</label>
              <MoneyInput className="input" currency={selectedAccount?.currency ?? 'IQD'} value={amount} onValueChange={setAmount} required data-testid="voucher-amount-input" />
            </div>

            <div className="field" style={{ marginBottom: 0 }}>
              <label>{t('treasury.description')}</label>
              <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
          </div>

          <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="submit"
              className="btn-ref-teal"
              disabled={submitting || !cashAccountId || !amount || Boolean(balanceGuardError)}
              data-testid="voucher-submit-btn"
            >
              <CheckCircle2 size={15} />
              <span>
                {mode === 'RECEIPT'
                  ? t('treasury.postReceipt')
                  : mode === 'PAYMENT'
                  ? t('treasury.postPayment')
                  : t('treasury.postExpense')}
              </span>
            </button>
          </div>
        </form>
      )}

      {/* Vouchers Table */}
      <div className="ref-card">
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('treasury.voucherNumber')}</th>
                <th className="col-hide-sm">{t('treasury.voucherDate')}</th>
                <th className="col-hide-sm">{t('treasury.cashAccount')}</th>
                <th>{mode === 'EXPENSE' ? t('treasury.expenseCategory') : t('treasury.party')}</th>
                <th>{t('treasury.amount')}</th>
                <th className="col-hide-md">{t('treasury.description')}</th>
                <th className="col-hide-sm">{t('accounting.entry.status')}</th>
                <th className="col-actions">{t('tableActions.column')}</th>
              </tr>
            </thead>
            <tbody>
              {vouchers.length === 0 ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>{t('common.noData')}</td></tr>
              ) : (
                pagination.pageItems.map((v) => (
                  <tr key={v.id} data-testid={`voucher-row-${v.voucher_number}`}>
                    <td><span className="pill-doc" dir="ltr">{v.voucher_number}</span></td>
                    <td dir="ltr" className="col-hide-sm">{v.voucher_date}</td>
                    <td className="col-hide-sm">{v.cash_account_name}</td>
                    <td style={{ fontWeight: 700, color: '#0b2142' }}>
                      {mode === 'EXPENSE' ? (v.expense_category_name ?? '—') : (v.contact_name ?? '—')}
                    </td>
                    <td dir="ltr" className="num-cell" style={{ fontWeight: 800, color: mode === 'RECEIPT' ? '#059669' : '#dc2626' }}>
                      {formatDecimalString(v.amount, true)} {currencySymbol(v.currency)}
                    </td>
                    <td className="col-hide-md">{v.description || '—'}</td>
                    <td className="col-hide-sm">
                      <span className={`pill-badge ${v.status === 'POSTED' ? 'pill-green' : 'pill-red'}`}>
                        {t(`treasury.statuses.${v.status}`)}
                      </span>
                    </td>
                    <td className="col-actions">
                      <RowActions
                        rowTestId={v.voucher_number}
                        actions={[
                          {
                            key: 'je',
                            label: t('tableActions.openJournal'),
                            icon: <BookOpen size={14} />,
                            tone: 'teal',
                            hidden: !v.journal_entry_id,
                            onClick: () => v.journal_entry_id && onOpenJournalEntry?.(v.journal_entry_id, v.journal_entry_number ?? undefined),
                          },
                          {
                            key: 'print',
                            label: t('printStudio.vouchers.printVoucherBtn'),
                            icon: <Printer size={14} />,
                            tone: 'blue',
                            onClick: () => openVoucherPrint(v),
                          },
                          {
                            key: 'edit',
                            label: t('tableActions.edit'),
                            icon: <Pencil size={14} />,
                            tone: 'blue',
                            hidden: !canCreate || v.status !== 'POSTED',
                            onClick: () => {
                              setEditingVoucherId(v.id);
                              setCashAccountId(v.cash_account_id);
                              setContactId(v.contact_id || '');
                              setExpenseCategoryId(v.expense_category_id || '');
                              setAmount(String(v.amount));
                              setVoucherDate(v.voucher_date);
                              setDescription(v.description || '');
                              window.scrollTo({ top: 0, behavior: 'smooth' });
                            },
                          },
                          {
                            key: 'whatsapp',
                            label: t('tableActions.whatsapp'),
                            icon: <MessageCircle size={14} />,
                            tone: 'green',
                            onClick: () => shareWhatsApp(v),
                          },
                          {
                            key: 'delete',
                            label: t('tableActions.delete'),
                            icon: <Trash2 size={14} />,
                            tone: 'red',
                            hidden: !canCancel || v.status !== 'POSTED',
                            onClick: () =>
                              setConfirmCfg({
                                title: t('tableActions.confirmDeleteTitle'),
                                targetName: v.voucher_number,
                                impact: t('tableActions.impactReverseEntry'),
                                confirmLabel: t('tableActions.delete'),
                                tone: 'danger',
                                requireReason: true,
                                onConfirm: async (reason) => {
                                  await apiRequest(`/api/v1/treasury/vouchers/${v.id}/`, {
                                    method: 'DELETE',
                                    body: { reason },
                                  });
                                  await loadAll();
                                },
                              }),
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

        {/* Dedicated Mobile Voucher Cards */}
        <div className="mobile-cards-list" data-testid={`mobile-${mode.toLowerCase()}-cards`}>
          {vouchers.length === 0 ? (
            <div className="mobile-empty">{t('common.noData')}</div>
          ) : (
            pagination.pageItems.map((v) => (
              <div key={v.id} className="mobile-data-card">
                <div className="mobile-card-top">
                  <span className="pill-doc" dir="ltr">{v.voucher_number}</span>
                  <span className={`pill-badge ${v.status === 'POSTED' ? 'pill-green' : 'pill-red'}`}>
                    {t(`treasury.statuses.${v.status}`)}
                  </span>
                </div>
                <div style={{ fontWeight: 700, color: '#0b2142', marginBottom: 4 }}>
                  {mode === 'EXPENSE' ? (v.expense_category_name ?? '—') : (v.contact_name ?? '—')}
                </div>
                {v.description && <div style={{ fontSize: 12, color: '#64748b', marginBottom: 6 }}>{v.description}</div>}
                <div className="mobile-card-grid">
                  <div>
                    <span>{t('treasury.voucherDate')}</span>
                    <strong dir="ltr">{v.voucher_date}</strong>
                  </div>
                  <div>
                    <span>{t('treasury.amount')}</span>
                    <strong dir="ltr" style={{ color: mode === 'RECEIPT' ? '#059669' : '#dc2626' }}>
                      {formatDecimalString(v.amount, true)} {currencySymbol(v.currency)}
                    </strong>
                  </div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                  <RowActions
                    rowTestId={`mob-${v.voucher_number}`}
                    actions={[
                      { key: 'je', label: t('tableActions.openJournal'), icon: <BookOpen size={14} />, tone: 'teal', hidden: !v.journal_entry_id, onClick: () => v.journal_entry_id && onOpenJournalEntry?.(v.journal_entry_id, v.journal_entry_number ?? undefined) },
                      { key: 'print-thermal', label: t('sales.invoices.printThermal'), icon: <Printer size={14} />, tone: 'teal', onClick: () => printVoucherThermal(v) },
                      { key: 'print', label: t('printStudio.vouchers.printVoucherBtn'), icon: <Printer size={14} />, tone: 'blue', onClick: () => openVoucherPrint(v) },
                      { key: 'whatsapp', label: t('tableActions.whatsapp'), icon: <MessageCircle size={14} />, tone: 'green', onClick: () => shareWhatsApp(v) },
                    ]}
                  />
                </div>
              </div>
            ))
          )}
        </div>
        <ListPagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          totalItems={pagination.totalItems}
          totalPages={pagination.totalPages}
          startIndex={pagination.startIndex}
          endIndex={pagination.endIndex}
          onPageChange={pagination.setPage}
          onPageSizeChange={pagination.setPageSize}
          testId={`treasury-${mode.toLowerCase()}-pagination`}
        />
      </div>

      <ConfirmActionDialog config={confirmCfg} onClose={() => setConfirmCfg(null)} />
      {printModal && (
        <PrintDocumentModal
          title={printModal.title}
          previewHtml={printModal.preview}
          printHtml={printModal.print}
          mode="A5_LANDSCAPE"
          onClose={() => setPrintModal(null)}
        />
      )}
    </div>
  );
};
