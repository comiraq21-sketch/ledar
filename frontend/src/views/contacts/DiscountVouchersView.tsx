import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Eye,
  MessageCircle,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import { DateField } from '../../components/DateField';
import { MoneyInput } from '../../components/MoneyInput';
import { PrintDocumentModal } from '../../components/PrintDocumentModal';
import { RowActions } from '../../components/RowActions';
import { DocumentStatusFilter, matchesDocumentStatusFilter } from '../../components/DocumentStatusFilter';
import { ListPagination, useListPagination } from '../../components/ListPagination';
import { SearchCombobox } from '../../components/SearchCombobox';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { useAuth } from '../../context/AuthContext';
import { emitToast } from '../../context/ToastContext';
import { useI18n } from '../../i18n/I18nContext';
import { buildVoucherPrintDocs } from '../../utils/voucherPrintRenderer';
import { exportTableToExcel, printTableReport } from '../../utils/tableExport';
import { formatDecimalString } from '../accounting/formatters';

import { currencySymbol } from '../../utils/currency';
interface DiscountVouchersViewProps {
  domain: 'SALES' | 'PURCHASES';
  onOpenJournalEntry?: (entryId: string, label?: string) => void;
  onOpenInvoice?: (invoiceId: string, label?: string) => void;
}

interface VoucherItem {
  id: string;
  voucher_number: string;
  voucher_kind: 'SALES_ALLOWANCE' | 'SALES_CHARGE' | 'PURCHASE_ALLOWANCE' | 'PURCHASE_CHARGE';
  status: 'DRAFT' | 'POSTED' | 'CANCELLED';
  branch_id: string;
  branch_name: string;
  voucher_date: string;
  currency: 'IQD' | 'USD';
  exchange_rate: string;
  party_name: string;
  invoice_id: string | null;
  invoice_number: string | null;
  invoice_total: string | null;
  invoice_remaining: string | null;
  amount: string;
  percentage: string | null;
  balance_direction: '+' | '-';
  reason: string;
  notes: string;
  journal_entry_id: string | null;
  journal_entry_number: string | null;
  reversal_journal_entry_id: string | null;
  reversal_journal_entry_number: string | null;
  cancel_reason: string;
  created_by_name: string | null;
  posted_by_name: string | null;
}

interface InvoiceOption {
  id: string;
  invoice_number: string;
  party_name: string;
  invoice_date: string;
  currency: string;
  total_amount: string;
  remaining_amount: string;
  status: string;
}

interface PreviewData {
  voucher_kind: string;
  invoice_number: string;
  party_name: string;
  currency: string;
  invoice_remaining_before: string;
  invoice_remaining_after: string;
  amount: string;
  balance_direction: '+' | '-';
  party_balance_before_iqd: string;
  party_balance_after_iqd: string;
  journal_lines: Array<{
    account_code: string;
    account_name: string;
    party_name: string;
    debit: string;
    credit: string;
    description: string;
  }>;
}

export const DiscountVouchersView: React.FC<DiscountVouchersViewProps> = ({
  domain,
  onOpenJournalEntry,
  onOpenInvoice,
}) => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const isSales = domain === 'SALES';
  const apiBase = isSales ? '/api/v1/sales/discount-vouchers' : '/api/v1/purchases/discount-vouchers';
  const permPrefix = isSales ? 'sales' : 'purchases';

  const canCreate = hasPermission(`${permPrefix}.discount_voucher_create`);
  const canPost = hasPermission(`${permPrefix}.discount_voucher_post`);
  const canCancel = hasPermission(`${permPrefix}.discount_voucher_cancel`);
  const canPrint = hasPermission(`${permPrefix}.discount_voucher_print`);

  const allowKind = isSales ? 'SALES_ALLOWANCE' : 'PURCHASE_ALLOWANCE';
  const chargeKind = isSales ? 'SALES_CHARGE' : 'PURCHASE_CHARGE';

  const [vouchers, setVouchers] = useState<VoucherItem[]>([]);
  const [invoices, setInvoices] = useState<InvoiceOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ACTIVE');
  const [advOpen, setAdvOpen] = useState(false);
  const [kindFilter, setKindFilter] = useState('');
  const [currencyFilter, setCurrencyFilter] = useState<'ALL' | 'IQD' | 'USD'>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [lastSavedVoucher, setLastSavedVoucher] = useState<VoucherItem | null>(null);
  const [printModal, setPrintModal] = useState<{ title: string; preview: string; print: string } | null>(null);

  // Create modal
  const [modalOpen, setModalOpen] = useState(false);
  const [voucherKind, setVoucherKind] = useState<VoucherItem['voucher_kind']>(allowKind);
  const [selectedParty, setSelectedParty] = useState('');
  const [selectedInvoice, setSelectedInvoice] = useState<InvoiceOption | null>(null);
  const [calcMode, setCalcMode] = useState<'AMOUNT' | 'PERCENT'>('AMOUNT');
  const [amount, setAmount] = useState('');
  const [percentage, setPercentage] = useState('');
  const [reason, setReason] = useState('');
  const [voucherDate, setVoucherDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Cancel modal
  const [cancelTarget, setCancelTarget] = useState<VoucherItem | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter && statusFilter !== 'ACTIVE' && statusFilter !== 'ALL') qs.set('status', statusFilter);
      const vList = await apiRequest<VoucherItem[]>(`${apiBase}/?${qs.toString()}`);
      setVouchers(Array.isArray(vList) ? vList : []);

      // Load eligible posted invoices separately so any invoice-endpoint difference never breaks vouchers list
      try {
        const invResp = await apiRequest<
          Array<Record<string, unknown>> | { invoices?: Array<Record<string, unknown>> }
        >(isSales ? '/api/v1/sales/invoices/' : '/api/v1/purchases/invoices/');
        const rawInvList = Array.isArray(invResp)
          ? invResp
          : Array.isArray(invResp?.invoices)
          ? invResp.invoices
          : [];
        setInvoices(
          rawInvList
            .filter((i) => {
              const st = String(i.status || '');
              return st !== 'DRAFT' && st !== 'CANCELLED';
            })
            .map((i) => ({
              id: String(i.id),
              invoice_number: String(i.invoice_number),
              party_name: String(isSales ? i.customer_name : i.supplier_name),
              invoice_date: String(i.invoice_date),
              currency: String(i.currency || 'IQD'),
              total_amount: String(i.total_amount || '0'),
              remaining_amount: String(i.remaining_amount || '0'),
              status: String(i.status),
            }))
        );
      } catch {
        setInvoices([]);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [apiBase, isSales, search, statusFilter, t]);

  useEffect(() => {
    void loadData();
  }, [loadData, session?.active_company?.id, session?.active_branch?.id]);

  const partyOptions = useMemo(() => {
    const names = Array.from(new Set(invoices.map((i) => i.party_name))).sort();
    return names.map((n) => ({ id: n, name: n }));
  }, [invoices]);

  const filteredInvoices = useMemo(() => {
    const byParty = selectedParty
      ? invoices.filter((i) => i.party_name.trim().toLowerCase() === selectedParty.trim().toLowerCase())
      : invoices;
    // For allowances (reductions), show every posted invoice with remaining > 0 regardless of status
    if (voucherKind === allowKind) {
      return byParty.filter((i) => Number(i.remaining_amount || 0) > 0);
    }
    return byParty;
  }, [invoices, selectedParty, voucherKind, allowKind]);

  const handlePreview = async () => {
    if (!selectedInvoice) {
      setModalError(t('vouchers.selectInvoiceFirst'));
      return;
    }
    setModalError(null);
    try {
      const data = await apiRequest<PreviewData>(`${apiBase}/preview/`, {
        method: 'POST',
        body: {
          voucher_kind: voucherKind,
          invoice_id: selectedInvoice.id,
          amount: calcMode === 'AMOUNT' ? amount : undefined,
          percentage: calcMode === 'PERCENT' ? percentage : undefined,
          reason,
        },
      });
      setPreview(data);
    } catch (err) {
      setPreview(null);
      setModalError(err instanceof ApiError ? err.message : t('common.error'));
    }
  };

  const handleSave = async (postNow: boolean) => {
    if (!selectedInvoice) {
      setModalError(t('vouchers.selectInvoiceFirst'));
      return;
    }
    setSaving(true);
    setModalError(null);
    try {
      const created = await apiRequest<VoucherItem>(`${apiBase}/`, {
        method: 'POST',
        body: {
          voucher_kind: voucherKind,
          invoice_id: selectedInvoice.id,
          voucher_date: voucherDate,
          amount: calcMode === 'AMOUNT' ? amount : undefined,
          percentage: calcMode === 'PERCENT' ? percentage : undefined,
          reason: reason.trim(),
          notes: notes.trim(),
          post_now: postNow,
        },
      });
      setModalOpen(false);
      setPreview(null);
      setLastSavedVoucher(created || null);
      if (created && canPrint) {
        emitToast({
          kind: 'success',
          title: postNow ? 'تم إنشاء السند وترحيله' : 'تم حفظ مسودة السند',
          message: `${created.voucher_number} — ${created.party_name} — ${formatDecimalString(created.amount, true)} ${currencySymbol(created.currency)}`,
          action: {
            label: t('printStudio.vouchers.printVoucherBtn'),
            onClick: () => printSingleVoucherA4(created),
          },
        });
      }
      await loadData();
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const handlePostExisting = async (v: VoucherItem) => {
    setError(null);
    try {
      const posted = await apiRequest<VoucherItem>(`${apiBase}/${v.id}/post/`, { method: 'POST', body: {} });
      const target = posted || { ...v, status: 'POSTED' as const };
      setLastSavedVoucher(target);
      if (canPrint) {
        emitToast({
          kind: 'success',
          title: 'تم الاعتماد والترحيل بنجاح',
          message: `${target.voucher_number} — ${target.party_name} — ${formatDecimalString(target.amount, true)} ${currencySymbol(target.currency)}`,
          action: {
            label: t('printStudio.vouchers.printVoucherBtn'),
            onClick: () => printSingleVoucherA4(target),
          },
        });
      }
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    }
  };

  const handleConfirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;
    setSaving(true);
    setError(null);
    try {
      await apiRequest(`${apiBase}/${cancelTarget.id}/cancel/`, {
        method: 'POST',
        body: { reason: cancelReason.trim() },
      });
      setCancelTarget(null);
      setCancelReason('');
      setSuccess(t('vouchers.cancelledSuccess'));
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const printSingleVoucherA4 = (v: VoucherItem) => {
    const companyName = session?.active_company?.name || t('brand.name');
    const kindTitle = t(`vouchers.kinds.${v.voucher_kind}`);
    const desc = [v.reason, v.notes].filter(Boolean).join(' — ');
    const docs = buildVoucherPrintDocs(
      'discount_allowance',
      {
        voucher_number: v.voucher_number,
        voucher_date: v.voucher_date,
        branch_name: v.branch_name,
        voucher_type: kindTitle,
        party_name: v.party_name,
        invoice_number: v.invoice_number || '',
        amount: v.amount,
        currency: v.currency,
        description: desc,
      },
      companyName,
      dir
    );
    setPrintModal({
      title: `${kindTitle} — ${v.voucher_number}`,
      preview: docs.preview,
      print: docs.print,
    });
  };

  const shareWhatsApp = (v: VoucherItem) => {
    const companyName = session?.active_company?.name || 'LEDAR | ليدار';
    const msg = [
      `${companyName}`,
      `${t(`vouchers.kinds.${v.voucher_kind}`)}: ${v.voucher_number}`,
      `${t('vouchers.statusLabel')}: ${t(`vouchers.status.${v.status}`)}`,
      `${isSales ? t('reports.col.customer') : t('reports.col.supplier')}: ${v.party_name}`,
      `${t('vouchers.invoice')}: ${v.invoice_number || '—'}`,
      `${t('vouchers.amount')}: ${v.balance_direction}${formatDecimalString(v.amount, true)} ${currencySymbol(v.currency)}`,
      `${t('vouchers.reason')}: ${v.reason}`,
    ].join('\n');
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
  };

  const exportRows = () =>
    displayedVouchers.map((v) => [
      v.voucher_number,
      t(`vouchers.kinds.${v.voucher_kind}`),
      v.voucher_date,
      v.party_name,
      v.invoice_number || '—',
      `${v.balance_direction}${formatDecimalString(v.amount, true)} ${currencySymbol(v.currency)}`,
      v.reason,
      t(`vouchers.status.${v.status}`),
    ]);

  const activeAdvCount = [
    kindFilter,
    statusFilter && statusFilter !== 'ACTIVE' ? statusFilter : '',
    currencyFilter !== 'ALL' ? currencyFilter : '',
    dateFrom,
    dateTo,
    minAmount,
    maxAmount,
  ].filter(Boolean).length;

  const cancelledCount = useMemo(
    () => vouchers.filter((v) => v.status === 'CANCELLED').length,
    [vouchers]
  );

  const displayedVouchers = useMemo(() => {
    return vouchers.filter((v) => {
      if (!matchesDocumentStatusFilter(v.status, statusFilter)) return false;
      if (kindFilter && v.voucher_kind !== kindFilter) return false;
      if (currencyFilter !== 'ALL' && v.currency !== currencyFilter) return false;
      if (dateFrom && v.voucher_date < dateFrom) return false;
      if (dateTo && v.voucher_date > dateTo) return false;
      const amt = Number(v.amount || 0);
      if (minAmount !== '' && amt < Number(minAmount)) return false;
      if (maxAmount !== '' && amt > Number(maxAmount)) return false;
      return true;
    });
  }, [vouchers, kindFilter, currencyFilter, dateFrom, dateTo, minAmount, maxAmount]);
  const pagination = useListPagination(displayedVouchers, 25);

  const resetAdvanced = () => {
    setKindFilter('');
    setStatusFilter('ACTIVE');
    setCurrencyFilter('ALL');
    setDateFrom('');
    setDateTo('');
    setMinAmount('');
    setMaxAmount('');
  };

  return (
    <div className="sales-pro-view" data-testid={`discount-vouchers-${domain.toLowerCase()}-view`}>
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: isSales ? '#7c3aed' : '#d97706' }}>
            <Receipt size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">
              {isSales ? t('vouchers.salesTitle') : t('vouchers.purchasesTitle')}
            </h1>
            <p className="card-subtitle">
              {isSales ? t('vouchers.salesSubtitle') : t('vouchers.purchasesSubtitle')}
            </p>
          </div>
        </div>
        <div className="ref-toolbar">
          <div className="topbar-search">
            <Search size={15} className="topbar-search-icon" />
            <input
              type="text"
              placeholder={t('vouchers.searchPlaceholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ width: 190, backgroundColor: '#ffffff' }}
            />
          </div>
          <DocumentStatusFilter
            value={statusFilter}
            onChange={setStatusFilter}
            cancelledCount={cancelledCount}
            testIdPrefix={isSales ? 'sales-discount-vouchers' : 'purchases-discount-vouchers'}
            extraOptions={[
              { value: 'DRAFT', label: t('vouchers.status.DRAFT') },
              { value: 'POSTED', label: t('vouchers.status.POSTED') },
            ]}
          />
          <button
            type="button"
            className={`adv-search-btn ${advOpen || activeAdvCount > 0 ? 'active' : ''}`}
            onClick={() => setAdvOpen((v) => !v)}
            data-testid="vouchers-adv-search-btn"
          >
            <SlidersHorizontal size={15} />
            <span>{t('advSearch.button')}</span>
            {activeAdvCount > 0 && <span className="adv-search-badge">{activeAdvCount}</span>}
          </button>
          <TableToolbarActions
            onExportExcel={() =>
              exportTableToExcel(
                isSales ? 'sales_discount_vouchers' : 'purchase_discount_vouchers',
                [
                  t('vouchers.voucherNumber'),
                  t('vouchers.kind'),
                  t('accounting.entry.date'),
                  isSales ? t('reports.col.customer') : t('reports.col.supplier'),
                  t('vouchers.invoice'),
                  t('vouchers.amount'),
                  t('vouchers.reason'),
                  t('vouchers.statusLabel'),
                ],
                exportRows()
              )
            }
            onPrintPdf={() =>
              printTableReport(
                isSales ? t('vouchers.salesTitle') : t('vouchers.purchasesTitle'),
                session?.active_company?.name || 'LEDAR | ليدار',
                [
                  t('vouchers.voucherNumber'),
                  t('vouchers.kind'),
                  t('accounting.entry.date'),
                  isSales ? t('reports.col.customer') : t('reports.col.supplier'),
                  t('vouchers.invoice'),
                  t('vouchers.amount'),
                  t('vouchers.statusLabel'),
                ],
                displayedVouchers.map((v) => [
                  v.voucher_number,
                  t(`vouchers.kinds.${v.voucher_kind}`),
                  v.voucher_date,
                  v.party_name,
                  v.invoice_number || '',
                  `${v.balance_direction}${formatDecimalString(v.amount, true)} ${currencySymbol(v.currency)}`,
                  t(`vouchers.status.${v.status}`),
                ]),
                dir
              )
            }
          />
          {canCreate && (
            <button
              type="button"
              className="btn-ref-teal"
              onClick={() => {
                setVoucherKind(allowKind);
                setSelectedParty('');
                setSelectedInvoice(null);
                setAmount('');
                setPercentage('');
                setReason('');
                setNotes('');
                setPreview(null);
                setModalError(null);
                setModalOpen(true);
                void loadData();
              }}
              data-testid="new-discount-voucher-btn"
            >
              <Plus size={15} /> {t('vouchers.newBtn')}
            </button>
          )}
        </div>
      </div>

      {advOpen && (
        <div className="adv-search-panel" data-testid="vouchers-adv-search-panel">
          <div className="adv-search-header">
            <span className="adv-search-title">
              <SlidersHorizontal size={16} /> {t('advSearch.title')}
            </span>
            <button type="button" className="btn btn-secondary" style={{ fontSize: 12, padding: '4px 10px' }} onClick={resetAdvanced}>
              <RotateCcw size={13} /> {t('advSearch.reset')}
            </button>
          </div>
          <div className="adv-search-grid">
            <div className="field">
              <label className="field-label">{t('vouchers.kind')}</label>
              <select className="select" value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
                <option value="">{t('common.all')}</option>
                <option value={allowKind}>{t(`vouchers.kinds.${allowKind}`)}</option>
                <option value={chargeKind}>{t(`vouchers.kinds.${chargeKind}`)}</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label">{t('vouchers.statusLabel')}</label>
              <select className="select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="ACTIVE">{t('sales.invoices.filterActive')}</option>
                <option value="ALL">{t('vouchers.allStatuses')}</option>
                <option value="DRAFT">{t('vouchers.status.DRAFT')}</option>
                <option value="POSTED">{t('vouchers.status.POSTED')}</option>
                <option value="CANCELLED">{t('vouchers.status.CANCELLED')}</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label">{t('accounting.entry.currency')}</label>
              <select className="select" value={currencyFilter} onChange={(e) => setCurrencyFilter(e.target.value as 'ALL' | 'IQD' | 'USD')}>
                <option value="ALL">{t('common.all')}</option>
                <option value="IQD">{t('common.iqdShort')}</option>
                <option value="USD">$</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label">{t('ai.dateFrom')}</label>
              <DateField value={dateFrom} onChange={setDateFrom} placeholder={t('ai.dateFrom')} />
            </div>
            <div className="field">
              <label className="field-label">{t('ai.dateTo')}</label>
              <DateField value={dateTo} onChange={setDateTo} placeholder={t('ai.dateTo')} />
            </div>
            <div className="field">
              <label className="field-label">{t('advSearch.minAmount')}</label>
              <MoneyInput className="input" currency="IQD" value={minAmount} onValueChange={setMinAmount} placeholder="0" />
            </div>
            <div className="field">
              <label className="field-label">{t('advSearch.maxAmount')}</label>
              <MoneyInput className="input" currency="IQD" value={maxAmount} onValueChange={setMaxAmount} placeholder="∞" />
            </div>
          </div>
        </div>
      )}

      <div className="sales-pro-kpi-strip">
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}><Receipt size={18} /></span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('vouchers.voucherNumber')}</span>
            <span className="sales-pro-kpi-value" dir="ltr">{displayedVouchers.length}</span>
          </div>
        </div>
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#059669' }}><CheckCircle2 size={18} /></span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('vouchers.status.POSTED')}</span>
            <span className="sales-pro-kpi-value" dir="ltr">
              {displayedVouchers.filter((v) => v.status === 'POSTED').length}
            </span>
          </div>
        </div>
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0d9488' }}><BookOpen size={18} /></span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t(`vouchers.kinds.${allowKind}`)} ({t('common.iqdShort')})</span>
            <span className="sales-pro-kpi-value" dir="ltr">
              {formatDecimalString(
                String(
                  displayedVouchers
                    .filter((v) => v.status === 'POSTED' && v.currency === 'IQD' && v.voucher_kind === allowKind)
                    .reduce((acc, v) => acc + (Number(v.amount) || 0), 0)
                ),
                true
              )} {t('common.iqdShort')}
            </span>
          </div>
        </div>
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#dc2626' }}><RotateCcw size={18} /></span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t(`vouchers.kinds.${chargeKind}`)} ({t('common.iqdShort')})</span>
            <span className="sales-pro-kpi-value" dir="ltr">
              {formatDecimalString(
                String(
                  displayedVouchers
                    .filter((v) => v.status === 'POSTED' && v.currency === 'IQD' && v.voucher_kind === chargeKind)
                    .reduce((acc, v) => acc + (Number(v.amount) || 0), 0)
                ),
                true
              )} {t('common.iqdShort')}
            </span>
          </div>
        </div>
      </div>

      <div className="ref-card">
        {error && <div className="alert alert-error" style={{ marginBottom: 12 }}>{error}</div>}
        {void success}
        {void lastSavedVoucher}

        {loading ? (
          <p className="card-subtitle">{t('common.loading')}</p>
        ) : displayedVouchers.length === 0 ? (
          <p className="card-subtitle">
            {statusFilter === 'CANCELLED' ? t('common.noCancelledDocs') : t('vouchers.empty')}
          </p>
        ) : (
          <>
            <div className="table-wrap desktop-table-only">
              <table className="navy-table">
                <thead>
                  <tr>
                    <th>{t('vouchers.voucherNumber')}</th>
                    <th>{t('vouchers.kind')}</th>
                    <th>{t('accounting.entry.date')}</th>
                    <th>{isSales ? t('reports.col.customer') : t('reports.col.supplier')}</th>
                    <th>{t('vouchers.invoice')}</th>
                    <th>{t('vouchers.amount')}</th>
                    <th>{t('vouchers.statusLabel')}</th>
                    <th className="col-actions">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.pageItems.map((v) => (
                    <tr key={v.id}>
                      <td><span className="pill-doc" dir="ltr">{v.voucher_number}</span></td>
                      <td>{t(`vouchers.kinds.${v.voucher_kind}`)}</td>
                      <td dir="ltr">{v.voucher_date}</td>
                      <td style={{ fontWeight: 700 }}>{v.party_name}</td>
                      <td>
                        {v.invoice_id && onOpenInvoice ? (
                          <button
                            type="button"
                            className="btn-link"
                            onClick={() => onOpenInvoice(v.invoice_id!, v.invoice_number || undefined)}
                          >
                            {v.invoice_number}
                          </button>
                        ) : (
                          v.invoice_number || '—'
                        )}
                      </td>
                      <td
                        dir="ltr"
                        className="num-cell"
                        style={{ fontWeight: 700, color: v.balance_direction === '-' ? '#059669' : '#dc2626' }}
                      >
                        {v.balance_direction} {formatDecimalString(v.amount, true)} {currencySymbol(v.currency)}
                      </td>
                      <td>
                        <span
                          className={`status-pill ${
                            v.status === 'POSTED'
                              ? 'status-active'
                              : v.status === 'DRAFT'
                              ? 'status-draft'
                              : 'status-inactive'
                          }`}
                        >
                          {t(`vouchers.status.${v.status}`)}
                        </span>
                      </td>
                      <td className="col-actions">
                        <RowActions
                          actions={[
                            {
                              key: 'post',
                              label: t('vouchers.postBtn'),
                              icon: <CheckCircle2 size={14} />,
                              tone: 'green',
                              hidden: !canPost || v.status !== 'DRAFT',
                              onClick: () => { void handlePostExisting(v); },
                            },
                            {
                              key: 'print',
                              label: t('vouchers.printA4'),
                              icon: <Printer size={14} />,
                              tone: 'navy',
                              hidden: !canPrint,
                              onClick: () => printSingleVoucherA4(v),
                            },
                            {
                              key: 'whatsapp',
                              label: t('vouchers.whatsappShare'),
                              icon: <MessageCircle size={14} />,
                              tone: 'teal',
                              onClick: () => shareWhatsApp(v),
                            },
                            {
                              key: 'je',
                              label: `${t('vouchers.journalEntry')} (${v.journal_entry_number || ''})`,
                              icon: <BookOpen size={14} />,
                              tone: 'blue',
                              hidden: !v.journal_entry_id || !onOpenJournalEntry,
                              onClick: () => {
                                if (v.journal_entry_id) {
                                  onOpenJournalEntry?.(v.journal_entry_id, v.journal_entry_number || undefined);
                                }
                              },
                            },
                            {
                              key: 'cancel',
                              label: t('vouchers.cancelBtn'),
                              icon: <RotateCcw size={14} />,
                              tone: 'red',
                              hidden: !canCancel || v.status === 'CANCELLED',
                              onClick: () => {
                                setCancelTarget(v);
                                setCancelReason('');
                              },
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
              {pagination.pageItems.map((v) => (
                <div key={v.id} className="mobile-data-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="pill-doc" dir="ltr">{v.voucher_number}</span>
                    <span className={`status-pill ${v.status === 'POSTED' ? 'status-active' : v.status === 'DRAFT' ? 'status-draft' : 'status-inactive'}`}>
                      {t(`vouchers.status.${v.status}`)}
                    </span>
                  </div>
                  <div style={{ fontWeight: 700, marginTop: 6 }}>{v.party_name} — {t(`vouchers.kinds.${v.voucher_kind}`)}</div>
                  <div className="card-subtitle" dir="ltr">
                    {v.voucher_date} · {v.invoice_number} · <strong>{v.balance_direction}{formatDecimalString(v.amount, true)} {currencySymbol(v.currency)}</strong>
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                    {canPrint && (
                      <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => printSingleVoucherA4(v)}>
                        <Printer size={14} /> {t('vouchers.printA4')}
                      </button>
                    )}
                    <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => shareWhatsApp(v)}>
                      <MessageCircle size={14} /> WhatsApp
                    </button>
                    {canCancel && v.status !== 'CANCELLED' && (
                      <button
                        type="button"
                        className="btn btn-danger"
                        style={{ flex: 1 }}
                        onClick={() => {
                          setCancelTarget(v);
                          setCancelReason('');
                        }}
                      >
                        <RotateCcw size={14} /> {t('vouchers.cancelBtn')}
                      </button>
                    )}
                  </div>
                </div>
              ))}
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
              testId="discount-vouchers-pagination"
            />
          </>
        )}
      </div>

      {/* New Voucher Modal */}
      {modalOpen && (
        <div className="modal-backdrop" onClick={() => setModalOpen(false)}>
          <div className="modal-card" style={{ maxWidth: 680 }} onClick={(e) => e.stopPropagation()}>
            <div className="ledar-modal-header">
              <h3 className="card-title" style={{ margin: 0 }}>
                {isSales ? t('vouchers.newSalesTitle') : t('vouchers.newPurchasesTitle')}
              </h3>
              <button type="button" className="topbar-mini-btn" onClick={() => setModalOpen(false)} aria-label={t('common.cancel')}>
                <X size={16} />
              </button>
            </div>
            {modalError && <div className="alert alert-error" style={{ marginBottom: 12 }}>{modalError}</div>}

            <div className="form-grid">
              <div className="field">
                <label className="field-label">{t('vouchers.kind')}</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className={`btn ${voucherKind === allowKind ? 'btn-primary' : 'btn-secondary'}`}
                    style={{ flex: 1 }}
                    onClick={() => { setVoucherKind(allowKind); setPreview(null); }}
                  >
                    {t(`vouchers.kinds.${allowKind}`)} (−)
                  </button>
                  <button
                    type="button"
                    className={`btn ${voucherKind === chargeKind ? 'btn-primary' : 'btn-secondary'}`}
                    style={{ flex: 1 }}
                    onClick={() => { setVoucherKind(chargeKind); setPreview(null); }}
                  >
                    {t(`vouchers.kinds.${chargeKind}`)} (+)
                  </button>
                </div>
              </div>

              <div className="field">
                <label className="field-label">{t('accounting.entry.date')}</label>
                <DateField value={voucherDate} onChange={setVoucherDate} testId="discount-voucher-date" />
              </div>

              <div className="field">
                <label className="field-label">{isSales ? t('reports.col.customer') : t('reports.col.supplier')}</label>
                <SearchCombobox
                  items={partyOptions}
                  selectedText={selectedParty}
                  onSelect={(item) => {
                    setSelectedParty(item.name);
                    setSelectedInvoice(null);
                    setPreview(null);
                  }}
                  onClear={() => {
                    setSelectedParty('');
                    setSelectedInvoice(null);
                    setPreview(null);
                  }}
                  filterFn={(item, q) => item.name.toLowerCase().includes(q.toLowerCase())}
                  renderOption={(item) => <span>{item.name}</span>}
                  getKey={(item) => item.id}
                  placeholder={t('vouchers.searchParty')}
                  emptyText={t('common.noResults')}
                />
              </div>

              <div className="field">
                <label className="field-label">{t('vouchers.invoice')} *</label>
                <SearchCombobox
                  items={filteredInvoices}
                  selectedText={selectedInvoice ? `${selectedInvoice.invoice_number} (${selectedInvoice.party_name})` : ''}
                  onSelect={(inv) => {
                    setSelectedInvoice(inv);
                    setSelectedParty(inv.party_name);
                    setPreview(null);
                  }}
                  onClear={() => {
                    setSelectedInvoice(null);
                    setPreview(null);
                  }}
                  filterFn={(inv, q) =>
                    inv.invoice_number.toLowerCase().includes(q.toLowerCase()) ||
                    inv.party_name.toLowerCase().includes(q.toLowerCase())
                  }
                  renderOption={(inv) => (
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                      <span>
                        <strong>{inv.invoice_number}</strong> — {inv.party_name}
                        {inv.status === 'PARTIALLY_RETURNED' && (
                          <span className="status-pill status-draft" style={{ marginInlineStart: 6, fontSize: 11 }}>
                            {t('sales.status.PARTIALLY_RETURNED')}
                          </span>
                        )}
                      </span>
                      <span dir="ltr" style={{ fontSize: 12, color: '#64748b' }}>
                        {t('reports.remaining')}: {formatDecimalString(inv.remaining_amount, true)} {currencySymbol(inv.currency)}
                      </span>
                    </div>
                  )}
                  getKey={(inv) => inv.id}
                  placeholder={t('vouchers.searchInvoice')}
                  emptyText={t('common.noResults')}
                />
              </div>

              <div className="field">
                <label className="field-label">{t('vouchers.calcMode')}</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className={`btn ${calcMode === 'AMOUNT' ? 'btn-primary' : 'btn-secondary'}`}
                    style={{ flex: 1 }}
                    onClick={() => { setCalcMode('AMOUNT'); setPreview(null); }}
                  >
                    {t('vouchers.amount')}
                  </button>
                  <button
                    type="button"
                    className={`btn ${calcMode === 'PERCENT' ? 'btn-primary' : 'btn-secondary'}`}
                    style={{ flex: 1 }}
                    onClick={() => { setCalcMode('PERCENT'); setPreview(null); }}
                  >
                    {t('vouchers.percentage')} %
                  </button>
                </div>
              </div>

              <div className="field">
                <label className="field-label">
                  {calcMode === 'AMOUNT' ? `${t('vouchers.amount')} (${selectedInvoice?.currency || 'IQD'})` : `${t('vouchers.percentage')} (%)`}
                </label>
                {calcMode === 'AMOUNT' ? (
                  <MoneyInput
                    className="input"
                    currency={selectedInvoice?.currency || 'IQD'}
                    value={amount}
                    onValueChange={(raw) => {
                      setAmount(raw);
                      setPreview(null);
                    }}
                  />
                ) : (
                  <input
                    type="number"
                    step="0.01"
                    className="input"
                    dir="ltr"
                    value={percentage}
                    onChange={(e) => {
                      setPercentage(e.target.value);
                      setPreview(null);
                    }}
                  />
                )}
              </div>

              <div className="field" style={{ gridColumn: '1 / -1' }}>
                <label className="field-label">{t('vouchers.reason')} *</label>
                <input
                  className="input"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  required
                />
              </div>

              <div className="field" style={{ gridColumn: '1 / -1' }}>
                <label className="field-label">{t('vouchers.notes')}</label>
                <input
                  className="input"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>
            </div>

            {preview && (
              <div className="alert alert-gold" style={{ marginTop: 14 }}>
                <div style={{ fontWeight: 700, marginBottom: 6 }}>
                  {t('vouchers.previewImpact')}: {preview.balance_direction} {formatDecimalString(preview.amount, true)} {currencySymbol(preview.currency)}
                </div>
                <div style={{ fontSize: 13, marginBottom: 8 }} dir="ltr">
                  {t('vouchers.invoiceRemaining')}: {formatDecimalString(preview.invoice_remaining_before, true)} → <strong>{formatDecimalString(preview.invoice_remaining_after, true)} {currencySymbol(preview.currency)}</strong>
                </div>
                <table className="navy-table" style={{ fontSize: 12 }}>
                  <thead>
                    <tr>
                      <th>{t('accounting.account')}</th>
                      <th>{t('accounting.debit')}</th>
                      <th>{t('accounting.credit')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.journal_lines.map((ln, idx) => (
                      <tr key={idx}>
                        <td>{ln.account_code} — {ln.account_name} {ln.party_name ? `(${ln.party_name})` : ''}</td>
                        <td dir="ltr" className="num-cell">{formatDecimalString(ln.debit, true)}</td>
                        <td dir="ltr" className="num-cell">{formatDecimalString(ln.credit, true)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>
                {t('common.cancel')}
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => void handlePreview()}>
                <Eye size={14} /> {t('vouchers.previewJournal')}
              </button>
              <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => void handleSave(false)}>
                {t('vouchers.saveDraft')}
              </button>
              {canPost && (
                <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void handleSave(true)}>
                  <CheckCircle2 size={14} /> {t('vouchers.postNow')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Cancel Modal */}
      {cancelTarget && (
        <div className="modal-backdrop" onClick={() => setCancelTarget(null)}>
          <div className="modal-card" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div className="ledar-modal-header">
              <h3 className="card-title" style={{ margin: 0 }}>{t('vouchers.cancelTitle')} ({cancelTarget.voucher_number})</h3>
              <button type="button" className="topbar-mini-btn" onClick={() => setCancelTarget(null)} aria-label={t('common.cancel')}>
                <X size={16} />
              </button>
            </div>
            <p className="card-subtitle" style={{ marginBottom: 12 }}>{t('vouchers.cancelHint')}</p>
            <form onSubmit={handleConfirmCancel} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field">
                <label className="field-label">{t('vouchers.cancelReason')} *</label>
                <input
                  className="input"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  required
                />
              </div>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setCancelTarget(null)}>
                  {t('common.cancel')}
                </button>
                <button type="submit" className="btn btn-danger" disabled={saving}>
                  {t('vouchers.confirmCancel')}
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
    </div>
  );
};
