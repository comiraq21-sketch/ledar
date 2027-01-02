import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Banknote, BookOpen, CheckCircle2, Copy, Eye, FileText, Plus, Printer, RotateCcw, Search, ShoppingBag, SlidersHorizontal, Trash2, Wallet, XCircle } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { PurchaseInvoiceDetail, PurchaseInvoiceSummary } from '../../api/types';
import { ConfirmActionDialog, type ConfirmActionConfig } from '../../components/ConfirmActionDialog';
import { DateField } from '../../components/DateField';
import { MoneyInput } from '../../components/MoneyInput';
import { RowActions } from '../../components/RowActions';
import { DocumentStatusFilter } from '../../components/DocumentStatusFilter';
import { ListPagination, useListPagination } from '../../components/ListPagination';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { exportTableToExcel, printTableReport } from '../../utils/tableExport';
import { formatDecimalString } from '../accounting/formatters';

import { currencySymbol } from '../../utils/currency';
interface PurchaseInvoicesListViewProps {
  onOpenInvoice: (invoiceId: string, invoiceNumber: string) => void;
  onNewInvoice: () => void;
  onOpenJournalEntry?: (entryId: string, label?: string) => void;
  onGoReturns?: () => void;
}

interface PurchaseInvoicesListResponse {
  summary: {
    count: number;
    total_iqd: string;
    returns_iqd?: string;
    allowances_iqd?: string;
    net_iqd?: string;
    paid_iqd: string;
    remaining_iqd: string;
    total_usd: string;
  };
  invoices: PurchaseInvoiceSummary[];
}

export const PurchaseInvoicesListView: React.FC<PurchaseInvoicesListViewProps> = ({
  onOpenInvoice,
  onNewInvoice,
  onOpenJournalEntry,
  onGoReturns,
}) => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('purchases.manage');
  const canCancel = hasPermission('purchases.cancel');
  const canReturn = hasPermission('purchases.return');
  const [confirmCfg, setConfirmCfg] = useState<ConfirmActionConfig | null>(null);

  const [data, setData] = useState<PurchaseInvoicesListResponse | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ACTIVE');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [advOpen, setAdvOpen] = useState(false);
  const [currencyFilter, setCurrencyFilter] = useState<'ALL' | 'IQD' | 'USD'>('ALL');
  const [paymentFilter, setPaymentFilter] = useState<'ALL' | 'PAID' | 'UNPAID'>('ALL');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadInvoices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter && statusFilter !== 'ACTIVE' && statusFilter !== 'ALL') {
        qs.set('status', statusFilter);
      }
      if (dateFrom) qs.set('date_from', dateFrom);
      if (dateTo) qs.set('date_to', dateTo);
      const qstr = qs.toString();
      const res = await apiRequest<PurchaseInvoicesListResponse>(
        `/api/v1/purchases/invoices/${qstr ? `?${qstr}` : ''}`
      );
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, dateFrom, dateTo, t]);

  useEffect(() => {
    void loadInvoices();
  }, [loadInvoices, session?.active_branch?.id]);

  const statusBadgeClass = (s: PurchaseInvoiceSummary['status']) => {
    if (s === 'POSTED') return 'pill-green';
    if (s === 'DRAFT') return 'pill-amber';
    if (s === 'PARTIALLY_RETURNED') return 'pill-blue';
    return 'pill-red';
  };

  const handleExport = (mode: 'excel' | 'print') => {
    const invs = displayedInvoices;
    const headers = [
      t('purchases.invoices.number'),
      t('purchases.invoices.date'),
      t('purchases.invoices.supplier'),
      t('purchases.invoices.branch'),
      t('purchases.invoices.total'),
      t('purchases.invoices.paid'),
      t('purchases.invoices.remaining'),
      t('purchases.invoices.status'),
    ];
    const rows = invs.map((inv) => [
      inv.invoice_number,
      inv.invoice_date,
      inv.supplier_name,
      inv.branch_name,
      `${formatDecimalString(inv.total_amount, true)} ${currencySymbol(inv.currency)}`,
      `${formatDecimalString(inv.paid_amount, true)} ${currencySymbol(inv.currency)}`,
      `${formatDecimalString(inv.remaining_amount, true)} ${currencySymbol(inv.currency)}`,
      t(`purchases.invoices.statuses.${inv.status}`),
    ]);
    if (mode === 'excel') {
      exportTableToExcel('ledar-purchase-invoices.csv', headers, rows);
    } else {
      printTableReport(t('purchases.invoices.title'), session?.active_company?.name ?? t('brand.name'), headers, rows, dir);
    }
  };

  const handleDuplicate = async (inv: PurchaseInvoiceSummary) => {
    setError(null);
    try {
      const detail = await apiRequest<PurchaseInvoiceDetail>(`/api/v1/purchases/invoices/${inv.id}/`);
      const created = await apiRequest<PurchaseInvoiceDetail>('/api/v1/purchases/invoices/', {
        method: 'POST',
        body: {
          invoice_date: new Date().toISOString().slice(0, 10),
          supplier_name: detail.supplier_name,
          currency: detail.currency,
          exchange_rate: detail.exchange_rate,
          discount_amount: detail.discount_amount,
          paid_amount: '0',
          auto_post: false,
          notes: `${detail.invoice_number} (نسخة)`,
          lines: detail.lines.map((l) => ({
            product_id: l.product_id,
            quantity: l.quantity,
            unit_cost: l.unit_cost,
            line_discount: l.line_discount,
          })),
        },
      });
      await loadInvoices();
      onOpenInvoice(created.id, created.invoice_number);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    }
  };

  const activeAdvCount = [
    dateFrom,
    dateTo,
    statusFilter && statusFilter !== 'ACTIVE' ? statusFilter : '',
    currencyFilter !== 'ALL' ? currencyFilter : '',
    paymentFilter !== 'ALL' ? paymentFilter : '',
    minAmount,
    maxAmount,
  ].filter(Boolean).length;

  const displayedInvoices = useMemo(() => {
    return (data?.invoices ?? []).filter((inv) => {
      if (statusFilter === 'ACTIVE' && inv.status === 'CANCELLED') return false;
      if (currencyFilter !== 'ALL' && inv.currency !== currencyFilter) return false;
      const rem = Number(inv.remaining_amount ?? 0);
      if (paymentFilter === 'PAID' && rem > 0) return false;
      if (paymentFilter === 'UNPAID' && rem <= 0) return false;
      const tot = Number(inv.total_amount ?? 0);
      if (minAmount !== '' && tot < Number(minAmount)) return false;
      if (maxAmount !== '' && tot > Number(maxAmount)) return false;
      return true;
    });
  }, [data, statusFilter, currencyFilter, paymentFilter, minAmount, maxAmount]);

  const pagination = useListPagination(displayedInvoices, 25);

  const applyDatePreset = (preset: 'today' | 'week' | 'month' | 'year') => {
    const today = new Date();
    const toStr = today.toISOString().slice(0, 10);
    const from = new Date(today);
    if (preset === 'week') from.setDate(today.getDate() - 7);
    else if (preset === 'month') from.setDate(1);
    else if (preset === 'year') { from.setMonth(0); from.setDate(1); }
    setDateFrom(from.toISOString().slice(0, 10));
    setDateTo(toStr);
  };

  const resetAdvanced = () => {
    setDateFrom('');
    setDateTo('');
    setStatusFilter('');
    setCurrencyFilter('ALL');
    setPaymentFilter('ALL');
    setMinAmount('');
    setMaxAmount('');
  };

  return (
    <div className="sales-pro-view" data-testid="purchase-invoices-list-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#d97706' }}>
            <ShoppingBag size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('purchases.invoices.title')}</h1>
            <p className="card-subtitle">{session?.active_company?.name}</p>
          </div>
        </div>
        <div className="ref-toolbar">
          <div className="topbar-search">
            <Search size={15} className="topbar-search-icon" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('purchases.invoices.searchPlaceholder')}
              style={{ width: 190, backgroundColor: '#ffffff' }}
              data-testid="purchase-invoices-search"
            />
          </div>
          <DocumentStatusFilter
            value={statusFilter}
            onChange={setStatusFilter}
            cancelledCount={(data?.invoices ?? []).filter((i) => i.status === 'CANCELLED').length}
            testIdPrefix="purchase-invoices"
            extraOptions={[
              { value: 'DRAFT', label: t('purchases.invoices.statuses.DRAFT') },
              { value: 'POSTED', label: t('purchases.invoices.statuses.POSTED') },
              { value: 'PARTIALLY_RETURNED', label: t('purchases.invoices.statuses.PARTIALLY_RETURNED') },
              { value: 'RETURNED', label: t('purchases.invoices.statuses.RETURNED') },
            ]}
          />
          <button
            type="button"
            className={`adv-search-btn ${advOpen || activeAdvCount > 0 ? 'active' : ''}`}
            onClick={() => setAdvOpen((v) => !v)}
            data-testid="purchase-invoices-adv-search-btn"
          >
            <SlidersHorizontal size={15} />
            <span>{t('advSearch.button')}</span>
            {activeAdvCount > 0 && <span className="adv-search-badge">{activeAdvCount}</span>}
          </button>
          <TableToolbarActions
            onExportExcel={() => handleExport('excel')}
            onPrintPdf={() => handleExport('print')}
            testIdPrefix="purchase-invoices"
          />
          {canManage && (() => {
            let draftTime = '';
            try {
              const raw = localStorage.getItem(`ledar_npi_draft_${session?.active_company?.id ?? 'default'}`);
              if (raw) {
                const parsed = JSON.parse(raw);
                const hasContent =
                  parsed &&
                  ((Array.isArray(parsed.lines) && parsed.lines.some((l: { product_id?: string }) => l.product_id)) ||
                    Boolean(parsed.supplierName && String(parsed.supplierName).trim()));
                if (hasContent) draftTime = String(parsed.savedAt || '');
              }
            } catch {
              // ignore
            }
            return (
              <>
                {draftTime && (
                  <button
                    type="button"
                    className="btn-ref-outline"
                    style={{ background: '#fffbeb', borderColor: '#f59e0b', color: '#b45309' }}
                    onClick={() => {
                      try {
                        sessionStorage.setItem('ledar_resume_purchase_draft', '1');
                      } catch {
                        // ignore
                      }
                      onNewInvoice();
                    }}
                    data-testid="purchase-resume-draft-btn"
                  >
                    <RotateCcw size={15} />
                    <span>{t('salesDetail.resumeDraftBtn', { time: draftTime })}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn-ref-teal"
                  onClick={() => {
                    try {
                      sessionStorage.removeItem('ledar_resume_purchase_draft');
                    } catch {
                      // ignore
                    }
                    window.dispatchEvent(new CustomEvent('ledar:blank-purchase-invoice'));
                    onNewInvoice();
                  }}
                  data-testid="new-purchase-invoice-btn"
                >
                  <Plus size={15} />
                  <span>{t('salesDetail.newBlankInvoice')}</span>
                </button>
              </>
            );
          })()}
        </div>
      </div>

      {advOpen && (
        <div className="adv-search-panel" data-testid="purchase-invoices-adv-search-panel">
          <div className="adv-search-header">
            <span className="adv-search-title">
              <SlidersHorizontal size={16} /> {t('advSearch.title')}
            </span>
            <div className="adv-presets-row">
              <button type="button" className="adv-preset-chip" onClick={() => applyDatePreset('today')}>{t('advSearch.today')}</button>
              <button type="button" className="adv-preset-chip" onClick={() => applyDatePreset('week')}>{t('advSearch.thisWeek')}</button>
              <button type="button" className="adv-preset-chip" onClick={() => applyDatePreset('month')}>{t('advSearch.thisMonth')}</button>
              <button type="button" className="adv-preset-chip" onClick={() => applyDatePreset('year')}>{t('advSearch.thisYear')}</button>
              <button type="button" className="btn btn-secondary" style={{ fontSize: 12, padding: '4px 10px' }} onClick={resetAdvanced}>
                <RotateCcw size={13} /> {t('advSearch.reset')}
              </button>
            </div>
          </div>
          <div className="adv-search-grid">
            <div className="field">
              <label className="field-label">{t('purchases.invoices.status')}</label>
              <select className="select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">{t('common.all')}</option>
                <option value="POSTED">{t('purchases.invoices.statuses.POSTED')}</option>
                <option value="DRAFT">{t('purchases.invoices.statuses.DRAFT')}</option>
                <option value="PARTIALLY_RETURNED">{t('purchases.invoices.statuses.PARTIALLY_RETURNED')}</option>
                <option value="RETURNED">{t('purchases.invoices.statuses.RETURNED')}</option>
                <option value="CANCELLED">{t('purchases.invoices.statuses.CANCELLED')}</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label">{t('purchases.common.dateFrom')}</label>
              <DateField value={dateFrom} onChange={setDateFrom} placeholder={t('purchases.common.dateFrom')} />
            </div>
            <div className="field">
              <label className="field-label">{t('purchases.common.dateTo')}</label>
              <DateField value={dateTo} onChange={setDateTo} placeholder={t('purchases.common.dateTo')} />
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
              <label className="field-label">{t('advSearch.paymentState')}</label>
              <select className="select" value={paymentFilter} onChange={(e) => setPaymentFilter(e.target.value as 'ALL' | 'PAID' | 'UNPAID')}>
                <option value="ALL">{t('common.all')}</option>
                <option value="PAID">{t('advSearch.fullyPaid')}</option>
                <option value="UNPAID">{t('advSearch.hasRemaining')}</option>
              </select>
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

      {/* KPI Summary Cards (Unified with Returns & Allowances + Net Remaining) */}
      <div className="sales-pro-kpi-strip desktop-table-only" style={{ marginBottom: 18 }} data-testid="purchase-invoices-kpi-strip">
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}>
            <FileText size={18} />
          </span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('purchases.invoices.kpiCount')}</span>
            <span className="sales-pro-kpi-value" dir="ltr">{displayedInvoices.length}</span>
          </div>
        </div>
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0d9488' }}>
            <ShoppingBag size={18} />
          </span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('kpiExtra.netAfterReturns')}</span>
            <span className="sales-pro-kpi-value" dir="ltr">
              {formatDecimalString(data?.summary.net_iqd ?? data?.summary.total_iqd ?? '0', true)} {t('purchases.common.iqd')}
            </span>
          </div>
        </div>
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#d97706' }}>
            <RotateCcw size={18} />
          </span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('kpiExtra.returnsAndAllowances')}</span>
            <span className="sales-pro-kpi-value" dir="ltr" style={{ color: '#d97706' }}>
              {formatDecimalString(
                String((Number(data?.summary.returns_iqd ?? 0) || 0) + (Number(data?.summary.allowances_iqd ?? 0) || 0)),
                true
              )}{' '}
              {t('purchases.common.iqd')}
            </span>
          </div>
        </div>
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#059669' }}>
            <Banknote size={18} />
          </span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('purchases.invoices.kpiPaid')}</span>
            <span className="sales-pro-kpi-value" dir="ltr" style={{ color: '#059669' }}>
              {formatDecimalString(data?.summary.paid_iqd ?? '0', true)} {t('purchases.common.iqd')}
            </span>
          </div>
        </div>
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#dc2626' }}>
            <Wallet size={18} />
          </span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('purchases.invoices.kpiRemaining')}</span>
            <span className="sales-pro-kpi-value" dir="ltr" style={{ color: '#dc2626' }}>
              {formatDecimalString(data?.summary.remaining_iqd ?? '0', true)} {t('purchases.common.iqd')}
            </span>
          </div>
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}

      {/* Table */}
      <div className="ref-card">
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('purchases.invoices.number')}</th>
                <th className="col-hide-sm">{t('purchases.invoices.date')}</th>
                <th>{t('purchases.invoices.supplier')}</th>
                <th className="col-hide-md">{t('purchases.invoices.branch')}</th>
                <th>{t('purchases.invoices.total')}</th>
                <th className="col-hide-sm">{t('purchases.invoices.paid')}</th>
                <th className="col-hide-sm">{t('purchases.invoices.remaining')}</th>
                <th className="col-hide-sm">{t('purchases.invoices.status')}</th>
                <th className="col-actions">{t('tableActions.column')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={9} style={{ textAlign: 'center', padding: 24 }}>{t('common.loading')}</td>
                </tr>
              ) : displayedInvoices.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ textAlign: 'center', padding: 24, color: 'var(--ledar-muted)' }}>
                    {t('common.noData')}
                  </td>
                </tr>
              ) : (
                pagination.pageItems.map((inv) => (
                  <tr
                    key={inv.id}
                    onClick={() => onOpenInvoice(inv.id, inv.invoice_number)}
                    style={{ cursor: 'pointer' }}
                    data-testid={`purchase-invoice-row-${inv.invoice_number}`}
                  >
                    <td>
                      <span className="pill-doc" dir="ltr">{inv.invoice_number}</span>
                    </td>
                    <td dir="ltr" className="col-hide-sm">{inv.invoice_date}</td>
                    <td style={{ fontWeight: 700, color: '#0b2142' }}>{inv.supplier_name}</td>
                    <td className="col-hide-md">{inv.branch_name}</td>
                    <td dir="ltr" className="num-cell" style={{ fontWeight: 700 }}>
                      {formatDecimalString(inv.total_amount, true)} {inv.currency === 'USD' ? '$' : t('common.iqdShort')}
                    </td>
                    <td dir="ltr" className="num-cell col-hide-sm" style={{ color: '#059669' }}>
                      {formatDecimalString(inv.paid_amount, true)} {inv.currency === 'USD' ? '$' : t('common.iqdShort')}
                    </td>
                    <td dir="ltr" className="num-cell col-hide-sm" style={{ color: Number(inv.remaining_amount) > 0 ? '#dc2626' : '#059669', fontWeight: 700 }}>
                      {formatDecimalString(inv.remaining_amount, true)} {inv.currency === 'USD' ? '$' : t('common.iqdShort')}
                    </td>
                    <td className="col-hide-sm">
                      <span className={`pill-badge ${statusBadgeClass(inv.status)}`}>
                        {t(`purchases.invoices.statuses.${inv.status}`)}
                      </span>
                    </td>
                    <td className="col-actions">
                      <RowActions
                        rowTestId={inv.invoice_number}
                        actions={[
                          {
                            key: 'view',
                            label: t('tableActions.view'),
                            icon: <Eye size={14} />,
                            tone: 'navy',
                            onClick: () => onOpenInvoice(inv.id, inv.invoice_number),
                          },
                          {
                            key: 'postDraft',
                            label: t('purchases.invoices.postInvoice'),
                            icon: <CheckCircle2 size={14} />,
                            tone: 'green',
                            hidden: !canManage || inv.status !== 'DRAFT',
                            onClick: async () => {
                              await apiRequest(`/api/v1/purchases/invoices/${inv.id}/post/`, { method: 'POST' });
                              await loadInvoices();
                            },
                          },
                          {
                            key: 'print',
                            label: t('tableActions.printA4'),
                            icon: <Printer size={14} />,
                            tone: 'blue',
                            onClick: () =>
                              printTableReport(
                                `${t('purchases.print.invoiceTitle')} ${inv.invoice_number}`,
                                session?.active_company?.name ?? t('brand.name'),
                                [t('purchases.invoices.supplier'), t('purchases.invoices.date'), t('purchases.invoices.total'), t('purchases.invoices.paid'), t('purchases.invoices.remaining')],
                                [[inv.supplier_name, inv.invoice_date, `${formatDecimalString(inv.total_amount, true)} ${currencySymbol(inv.currency)}`, `${formatDecimalString(inv.paid_amount, true)} ${currencySymbol(inv.currency)}`, `${formatDecimalString(inv.remaining_amount, true)} ${currencySymbol(inv.currency)}`]],
                                dir,
                                { statusBadge: t(`purchases.invoices.statuses.${inv.status}`) }
                              ),
                          },
                          {
                            key: 'je',
                            label: t('tableActions.openJournal'),
                            icon: <BookOpen size={14} />,
                            tone: 'teal',
                            hidden: !inv.journal_entry_id,
                            onClick: () =>
                              inv.journal_entry_id &&
                              onOpenJournalEntry?.(inv.journal_entry_id, inv.journal_entry_number ?? undefined),
                          },
                          {
                            key: 'return',
                            label: t('tableActions.createReturn'),
                            icon: <RotateCcw size={14} />,
                            tone: 'amber',
                            hidden: !canReturn || (inv.status !== 'POSTED' && inv.status !== 'PARTIALLY_RETURNED'),
                            onClick: () => onGoReturns?.(),
                          },
                          {
                            key: 'duplicate',
                            label: t('tableActions.duplicate'),
                            icon: <Copy size={14} />,
                            tone: 'teal',
                            hidden: !canManage,
                            onClick: () => void handleDuplicate(inv),
                          },
                          {
                            key: 'cancel',
                            label: t('tableActions.cancel'),
                            icon: <XCircle size={14} />,
                            tone: 'red',
                            hidden: !canCancel || inv.status !== 'POSTED',
                            onClick: () =>
                              setConfirmCfg({
                                title: t('tableActions.confirmCancelTitle'),
                                targetName: `${inv.invoice_number} — ${inv.supplier_name}`,
                                impact: t('tableActions.impactCancelInvoice'),
                                confirmLabel: t('tableActions.cancel'),
                                tone: 'danger',
                                requireReason: true,
                                onConfirm: async (reason) => {
                                  setError(null);
                                  try {
                                    await apiRequest(`/api/v1/purchases/invoices/${inv.id}/cancel/`, {
                                      method: 'POST',
                                      body: { reason },
                                    });
                                    await loadInvoices();
                                  } catch (err) {
                                    setError(err instanceof ApiError ? err.message : t('common.error'));
                                  }
                                },
                              }),
                            testId: `cancel-purchase-inv-${inv.invoice_number}`,
                          },
                          {
                            key: 'delete',
                            label: t('tableActions.delete'),
                            icon: <Trash2 size={14} />,
                            tone: 'red',
                            hidden: !canManage || inv.status !== 'DRAFT',
                            onClick: () =>
                              setConfirmCfg({
                                title: t('tableActions.confirmDeleteTitle'),
                                targetName: inv.invoice_number,
                                impact: t('tableActions.impactDeleteDraft'),
                                confirmLabel: t('tableActions.delete'),
                                tone: 'danger',
                                showReason: true,
                                onConfirm: async () => {
                                  setError(null);
                                  try {
                                    await apiRequest(`/api/v1/purchases/invoices/${inv.id}/`, { method: 'DELETE' });
                                    await loadInvoices();
                                  } catch (err) {
                                    setError(err instanceof ApiError ? err.message : t('common.error'));
                                  }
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

        {/* Dedicated Compact Mobile Cards (Matches Sales Invoices) */}
        <div className="mobile-cards-list" data-testid="mobile-purchase-invoices-cards">
          {loading ? (
            <div className="mobile-empty">{t('common.loading')}</div>
          ) : displayedInvoices.length === 0 ? (
            <div className="mobile-empty">{t('common.noData')}</div>
          ) : (
            displayedInvoices.map((inv) => {
              const curr = inv.currency === 'USD' ? '$' : t('common.iqdShort');
              return (
                <div
                  key={inv.id}
                  className="mobile-data-card"
                  onClick={() => onOpenInvoice(inv.id, inv.invoice_number)}
                  data-testid={`mobile-pinv-card-${inv.invoice_number}`}
                >
                  <div className="mobile-card-top">
                    <span className="pill-doc" dir="ltr">{inv.invoice_number}</span>
                    <span className={`pill-badge ${statusBadgeClass(inv.status)}`}>
                      {t(`purchases.invoices.statuses.${inv.status}`)}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <strong style={{ color: '#0b2142', fontSize: 14 }}>{inv.supplier_name}</strong>
                    <span dir="ltr" style={{ fontSize: 12, color: '#64748b' }}>{inv.invoice_date}</span>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <div className="mobile-card-grid" style={{ flex: 1, marginBottom: 0 }}>
                      <div>
                        <span>{t('purchases.invoices.total')}</span>
                        <strong dir="ltr">{formatDecimalString(inv.total_amount, true)} {curr}</strong>
                      </div>
                      <div>
                        <span>{t('purchases.invoices.paid')}</span>
                        <strong dir="ltr" style={{ color: '#059669' }}>{formatDecimalString(inv.paid_amount, true)}</strong>
                      </div>
                      <div>
                        <span>{t('purchases.invoices.remaining')}</span>
                        <strong dir="ltr" style={{ color: Number(inv.remaining_amount) > 0 ? '#dc2626' : '#059669' }}>
                          {formatDecimalString(inv.remaining_amount, true)}
                        </strong>
                      </div>
                    </div>
                    <div onClick={(e) => e.stopPropagation()} style={{ flexShrink: 0 }}>
                      <RowActions
                        rowTestId={`mob-${inv.invoice_number}`}
                        buttonVariant="pill"
                        actions={[
                          { key: 'view', label: t('tableActions.view'), icon: <Eye size={14} />, tone: 'navy', onClick: () => onOpenInvoice(inv.id, inv.invoice_number) },
                          {
                            key: 'postDraft',
                            label: t('purchases.invoices.postInvoice'),
                            icon: <CheckCircle2 size={14} />,
                            tone: 'green',
                            hidden: !canManage || inv.status !== 'DRAFT',
                            onClick: async () => {
                              await apiRequest(`/api/v1/purchases/invoices/${inv.id}/post/`, { method: 'POST' });
                              await loadInvoices();
                            },
                          },
                          { key: 'je', label: t('tableActions.openJournal'), icon: <BookOpen size={14} />, tone: 'teal', hidden: !inv.journal_entry_id, onClick: () => inv.journal_entry_id && onOpenJournalEntry?.(inv.journal_entry_id, inv.journal_entry_number ?? undefined) },
                          { key: 'return', label: t('tableActions.createReturn'), icon: <RotateCcw size={14} />, tone: 'amber', hidden: !canReturn || (inv.status !== 'POSTED' && inv.status !== 'PARTIALLY_RETURNED'), onClick: () => onGoReturns?.() },
                          { key: 'duplicate', label: t('tableActions.duplicate'), icon: <Copy size={14} />, tone: 'teal', hidden: !canManage, onClick: () => void handleDuplicate(inv) },
                        ]}
                      />
                    </div>
                  </div>
                </div>
              );
            })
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
          testId="purchase-invoices-pagination"
        />
      </div>
      <ConfirmActionDialog config={confirmCfg} onClose={() => setConfirmCfg(null)} />
    </div>
  );
};
