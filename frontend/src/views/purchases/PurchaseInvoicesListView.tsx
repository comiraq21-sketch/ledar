import React, { useCallback, useEffect, useState } from 'react';
import { Banknote, FileText, Plus, Search, ShoppingBag, Wallet } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { PurchaseInvoiceSummary } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { formatDecimalString } from '../accounting/formatters';

interface PurchaseInvoicesListViewProps {
  onOpenInvoice: (invoiceId: string, invoiceNumber: string) => void;
  onNewInvoice: () => void;
}

interface PurchaseInvoicesListResponse {
  summary: {
    count: number;
    total_iqd: string;
    paid_iqd: string;
    remaining_iqd: string;
    total_usd: string;
  };
  invoices: PurchaseInvoiceSummary[];
}

export const PurchaseInvoicesListView: React.FC<PurchaseInvoicesListViewProps> = ({
  onOpenInvoice,
  onNewInvoice,
}) => {
  const { t } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('purchases.manage');

  const [data, setData] = useState<PurchaseInvoicesListResponse | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadInvoices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter) qs.set('status', statusFilter);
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

  return (
    <div data-testid="purchase-invoices-list-view">
      <div className="ref-page-header">
        <div>
          <h1 className="ref-page-title">{t('purchases.invoices.title')}</h1>
          <p className="ref-page-subtitle">{session?.active_company?.name}</p>
        </div>
        <div className="ref-toolbar">
          {canManage && (
            <button
              type="button"
              className="btn-ref-teal"
              onClick={onNewInvoice}
              data-testid="new-purchase-invoice-btn"
            >
              <Plus size={15} />
              <span>{t('purchases.invoices.newInvoice')}</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="kpi-grid-4" style={{ marginBottom: 18 }}>
        <div className="kpi-card">
          <div className="kpi-top">
            <div>
              <div className="kpi-label">{t('purchases.invoices.kpiCount')}</div>
              <div className="kpi-value" dir="ltr">{data?.summary.count ?? 0}</div>
            </div>
            <div className="kpi-icon-box" style={{ background: '#0b2142', color: '#ffffff' }}>
              <FileText size={20} />
            </div>
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <div>
              <div className="kpi-label">{t('purchases.invoices.kpiTotal')}</div>
              <div className="kpi-value" dir="ltr">
                {formatDecimalString(data?.summary.total_iqd ?? '0', true)} {t('purchases.common.iqd')}
              </div>
            </div>
            <div className="kpi-icon-box" style={{ background: '#d97706', color: '#ffffff' }}>
              <ShoppingBag size={20} />
            </div>
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <div>
              <div className="kpi-label">{t('purchases.invoices.kpiPaid')}</div>
              <div className="kpi-value" dir="ltr">
                {formatDecimalString(data?.summary.paid_iqd ?? '0', true)} {t('purchases.common.iqd')}
              </div>
            </div>
            <div className="kpi-icon-box" style={{ background: '#059669', color: '#ffffff' }}>
              <Banknote size={20} />
            </div>
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <div>
              <div className="kpi-label">{t('purchases.invoices.kpiRemaining')}</div>
              <div className="kpi-value" dir="ltr" style={{ color: '#dc2626' }}>
                {formatDecimalString(data?.summary.remaining_iqd ?? '0', true)} {t('purchases.common.iqd')}
              </div>
            </div>
            <div className="kpi-icon-box" style={{ background: '#dc2626', color: '#ffffff' }}>
              <Wallet size={20} />
            </div>
          </div>
        </div>
      </div>

      {/* Filters Card */}
      <div className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
        <div className="form-grid" style={{ gridTemplateColumns: '2fr 1fr 1fr 1fr', alignItems: 'end' }}>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>{t('purchases.common.search')}</label>
            <div style={{ position: 'relative' }}>
              <Search size={15} style={{ position: 'absolute', insetInlineStart: 10, top: '50%', transform: 'translateY(-50%)', color: '#64748b' }} />
              <input
                className="input"
                style={{ paddingInlineStart: 32 }}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('purchases.invoices.searchPlaceholder')}
                data-testid="purchase-invoices-search"
              />
            </div>
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>{t('purchases.invoices.status')}</label>
            <select className="select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">{t('common.all')}</option>
              <option value="POSTED">{t('purchases.invoices.statuses.POSTED')}</option>
              <option value="DRAFT">{t('purchases.invoices.statuses.DRAFT')}</option>
              <option value="PARTIALLY_RETURNED">{t('purchases.invoices.statuses.PARTIALLY_RETURNED')}</option>
              <option value="RETURNED">{t('purchases.invoices.statuses.RETURNED')}</option>
              <option value="CANCELLED">{t('purchases.invoices.statuses.CANCELLED')}</option>
            </select>
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>{t('purchases.common.dateFrom')}</label>
            <input type="date" className="input" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>{t('purchases.common.dateTo')}</label>
            <input type="date" className="input" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
          </div>
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}

      {/* Table */}
      <div className="ref-card">
        <div className="table-wrap" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('purchases.invoices.number')}</th>
                <th>{t('purchases.invoices.date')}</th>
                <th>{t('purchases.invoices.supplier')}</th>
                <th>{t('purchases.invoices.branch')}</th>
                <th>{t('purchases.invoices.total')}</th>
                <th>{t('purchases.invoices.paid')}</th>
                <th>{t('purchases.invoices.remaining')}</th>
                <th>{t('purchases.invoices.status')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: 24 }}>{t('common.loading')}</td>
                </tr>
              ) : (data?.invoices.length ?? 0) === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: 24, color: 'var(--ledar-muted)' }}>
                    {t('common.noData')}
                  </td>
                </tr>
              ) : (
                data!.invoices.map((inv) => (
                  <tr
                    key={inv.id}
                    onClick={() => onOpenInvoice(inv.id, inv.invoice_number)}
                    style={{ cursor: 'pointer' }}
                    data-testid={`purchase-invoice-row-${inv.invoice_number}`}
                  >
                    <td>
                      <span className="pill-doc" dir="ltr">{inv.invoice_number}</span>
                    </td>
                    <td dir="ltr">{inv.invoice_date}</td>
                    <td style={{ fontWeight: 700, color: '#0b2142' }}>{inv.supplier_name}</td>
                    <td>{inv.branch_name}</td>
                    <td dir="ltr" className="num-cell" style={{ fontWeight: 700 }}>
                      {formatDecimalString(inv.total_amount, true)} {inv.currency}
                    </td>
                    <td dir="ltr" className="num-cell" style={{ color: '#059669' }}>
                      {formatDecimalString(inv.paid_amount, true)} {inv.currency}
                    </td>
                    <td dir="ltr" className="num-cell" style={{ color: Number(inv.remaining_amount) > 0 ? '#dc2626' : '#059669', fontWeight: 700 }}>
                      {formatDecimalString(inv.remaining_amount, true)} {inv.currency}
                    </td>
                    <td>
                      <span className={`pill-badge ${statusBadgeClass(inv.status)}`}>
                        {t(`purchases.invoices.statuses.${inv.status}`)}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
