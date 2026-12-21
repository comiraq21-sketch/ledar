import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { apiRequest } from '../../api/client';
import type { SalesInvoiceItem } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { formatDecimalString } from '../accounting/formatters';

interface SalesInvoicesListViewProps {
  onOpenInvoice: (invoiceId: string, invoiceNumber: string) => void;
  onNewInvoice: () => void;
}

export const SalesInvoicesListView: React.FC<SalesInvoicesListViewProps> = ({
  onOpenInvoice,
  onNewInvoice,
}) => {
  const { t } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('sales.manage');
  const canViewPrices = hasPermission('sales.view_prices');

  const [invoices, setInvoices] = useState<SalesInvoiceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const loadInvoices = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (statusFilter) params.set('status', statusFilter);
      setInvoices(await apiRequest<SalesInvoiceItem[]>(`/api/v1/sales/invoices/?${params.toString()}`));
    } catch {
      setInvoices([]);
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    void loadInvoices();
  }, [loadInvoices, session?.active_company?.id, session?.active_branch?.id]);

  return (
    <div data-testid="sales-invoices-list-view">
      <div className="ref-page-header">
        <div>
          <h1 className="ref-page-title">{t('sales.invoices.title')}</h1>
          <p className="card-subtitle" style={{ marginTop: 4 }}>{t('sales.invoices.subtitle')}</p>
        </div>

        <div className="ref-toolbar">
          <div className="topbar-search">
            <Search size={15} className="topbar-search-icon" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('common.quickSearch')}
              style={{ width: 200, backgroundColor: '#ffffff' }}
            />
          </div>

          <select className="select" style={{ width: 'auto' }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">{t('common.all')}</option>
            <option value="DRAFT">{t('sales.invoices.statuses.DRAFT')}</option>
            <option value="POSTED">{t('sales.invoices.statuses.POSTED')}</option>
            <option value="PARTIALLY_RETURNED">{t('sales.invoices.statuses.PARTIALLY_RETURNED')}</option>
            <option value="RETURNED">{t('sales.invoices.statuses.RETURNED')}</option>
            <option value="CANCELLED">{t('sales.invoices.statuses.CANCELLED')}</option>
          </select>

          {canManage && (
            <button type="button" className="btn-ref-teal" onClick={onNewInvoice}>
              <Plus size={16} />
              <span>{t('sales.invoices.newInvoice')}</span>
            </button>
          )}
        </div>
      </div>

      <div className="ref-card">
        <div className="table-wrap" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('sales.invoices.number')}</th>
                <th>{t('sales.invoices.date')}</th>
                <th>{t('sales.invoices.customer')}</th>
                <th>{t('sales.invoices.branch')}</th>
                {canViewPrices && (
                  <>
                    <th>{t('sales.invoices.total')}</th>
                    <th>{t('sales.invoices.paid')}</th>
                    <th>{t('sales.invoices.remaining')}</th>
                  </>
                )}
                <th>{t('accounting.entry.status')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={canViewPrices ? 8 : 5} style={{ textAlign: 'center', padding: 28 }}>
                    {t('common.loading')}
                  </td>
                </tr>
              ) : invoices.length === 0 ? (
                <tr>
                  <td colSpan={canViewPrices ? 8 : 5} style={{ textAlign: 'center', padding: 28, color: '#64748b' }}>
                    {t('sales.invoices.empty')}
                  </td>
                </tr>
              ) : (
                invoices.map((inv) => {
                  const cls =
                    inv.status === 'POSTED'
                      ? 'pill-green'
                      : inv.status === 'DRAFT'
                      ? 'pill-amber'
                      : inv.status === 'PARTIALLY_RETURNED'
                      ? 'pill-blue'
                      : 'pill-red';
                  return (
                    <tr
                      key={inv.id}
                      className="clickable-row"
                      onClick={() => onOpenInvoice(inv.id, inv.invoice_number)}
                      data-testid={`invoice-row-${inv.invoice_number}`}
                    >
                      <td><span className="pill-doc" dir="ltr">{inv.invoice_number}</span></td>
                      <td dir="ltr">{inv.invoice_date}</td>
                      <td style={{ fontWeight: 700, color: '#0b2142' }}>{inv.customer_name}</td>
                      <td>{inv.branch_name}</td>
                      {canViewPrices && (
                        <>
                          <td dir="ltr" className="num-cell">{formatDecimalString(inv.total_amount, true)} {inv.currency}</td>
                          <td dir="ltr" className="num-cell" style={{ color: '#059669' }}>{formatDecimalString(inv.paid_amount, true)}</td>
                          <td dir="ltr" className="num-cell" style={{ color: '#dc2626' }}>{formatDecimalString(inv.remaining_amount, true)}</td>
                        </>
                      )}
                      <td><span className={`pill-badge ${cls}`}>{t(`sales.invoices.statuses.${inv.status}`)}</span></td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
