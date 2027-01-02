import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, BookOpen, CheckCircle2, Eye, MessageCircle, Plus, Printer, Trash2, X } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type {
  CustomerReceiptItem,
  QuotationItem,
  SalesCatalogResponse,
  SalesInvoiceItem,
  SalesReturnItem,
  SellableProductItem,
} from '../../api/types';
import { ProductThumbnail } from '../../components/ProductThumbnail';
import { MoneyInput } from '../../components/MoneyInput';
import { PrintDocumentModal } from '../../components/PrintDocumentModal';
import { RowActions } from '../../components/RowActions';
import { SearchCombobox } from '../../components/SearchCombobox';
import { DocumentStatusFilter, matchesDocumentStatusFilter } from '../../components/DocumentStatusFilter';
import { ListPagination, useListPagination } from '../../components/ListPagination';
import { UnifiedSummaryCards } from '../../components/UnifiedSummaryCards';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { useAuth } from '../../context/AuthContext';
import { emitToast } from '../../context/ToastContext';
import { useI18n } from '../../i18n/I18nContext';
import { useDataSync } from '../../utils/dataSync';
import { buildVoucherPrintDocs } from '../../utils/voucherPrintRenderer';
import { exportTableToExcel, printTableReport } from '../../utils/tableExport';
import {
  decimalToScaledBigInt,
  formatDecimalString,
  scaledBigIntToString,
} from '../accounting/formatters';

import { currencySymbol } from '../../utils/currency';
interface SalesSubViewNavProps {
  onOpenInvoice?: (invoiceId: string, invoiceNumber: string) => void;
  onOpenJournalEntry?: (entryId: string, label?: string) => void;
}

export const SalesReturnsView: React.FC<SalesSubViewNavProps> = ({
  onOpenInvoice,
  onOpenJournalEntry,
}) => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canReturn = hasPermission('sales.return_cancel');

  const [returns, setReturns] = useState<SalesReturnItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [returnStatusFilter, setReturnStatusFilter] = useState('ACTIVE');
  const [returnSearch, setReturnSearch] = useState('');
  const [detailReturn, setDetailReturn] = useState<SalesReturnItem | null>(null);
  const [invoices, setInvoices] = useState<SalesInvoiceItem[]>([]);
  const [selectedInv, setSelectedInv] = useState<SalesInvoiceItem | null>(null);
  const [settlement, setSettlement] = useState<'CASH' | 'AR_CREDIT'>('CASH');
  const [qtyMap, setQtyMap] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [r, i] = await Promise.all([
        apiRequest<SalesReturnItem[]>('/api/v1/sales/returns/'),
        apiRequest<SalesInvoiceItem[]>('/api/v1/sales/invoices/'),
      ]);
      setReturns(r);
      const returnable = i.filter((inv) => inv.status !== 'DRAFT' && inv.status !== 'CANCELLED');
      setInvoices(returnable);
      try {
        const pendingId = sessionStorage.getItem('ledar_pending_return_invoice_id');
        if (pendingId) {
          sessionStorage.removeItem('ledar_pending_return_invoice_id');
          const full = await apiRequest<SalesInvoiceItem>(`/api/v1/sales/invoices/${pendingId}/`);
          if (full) {
            setSelectedInv(full);
            setSettlement(Number(full.remaining_amount || 0) > 0 ? 'AR_CREDIT' : 'CASH');
            const initQty: Record<string, string> = {};
            for (const l of full.lines) {
              initQty[l.id] = formatDecimalString(l.quantity, true).replace(/,/g, '');
            }
            setQtyMap(initQty);
          }
        }
      } catch {
        // ignore
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useDataSync(() => {
    void load();
  });

  const handleSelectReturnInvoice = async (inv: SalesInvoiceItem) => {
    let target = inv;
    if (!Array.isArray(inv.lines) || inv.lines.length === 0) {
      try {
        target = await apiRequest<SalesInvoiceItem>(`/api/v1/sales/invoices/${inv.id}/`);
      } catch {
        target = inv;
      }
    }
    setSelectedInv(target);
    const initQty: Record<string, string> = {};
    for (const l of target.lines ?? []) {
      initQty[l.id] = formatDecimalString(l.quantity, true).replace(/,/g, '');
    }
    setQtyMap(initQty);
  };

  const handleCreateReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedInv) return;
    setMsg(null);
    const lines = selectedInv.lines
      .filter((l) => Number(qtyMap[l.id] || '0') > 0)
      .map((l) => ({ invoice_line_id: l.id, quantity: (qtyMap[l.id] || '0').trim() }));
    if (lines.length === 0) return;

    try {
      await apiRequest('/api/v1/sales/returns/', {
        method: 'POST',
        body: {
          invoice_id: selectedInv.id,
          return_date: new Date().toISOString().slice(0, 10),
          settlement_type: settlement,
          lines,
        },
      });
      setMsg({ type: 'success', text: t('sales.returns.success') });
      setSelectedInv(null);
      setQtyMap({});
      await load();
    } catch (err) {
      setMsg({ type: 'error', text: err instanceof ApiError ? err.message : t('common.error') });
    }
  };

  const filteredReturns = useMemo(() => {
    const q = returnSearch.trim().toLowerCase();
    return returns.filter((r) => {
      if (!matchesDocumentStatusFilter((r as { status?: string }).status, returnStatusFilter)) return false;
      if (q) {
        const hay = `${r.return_number} ${r.invoice_number} ${r.customer_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [returns, returnSearch, returnStatusFilter]);
  const returnsPag = useListPagination(filteredReturns, 25);
  const returnsTotalIqd = useMemo(
    () => filteredReturns.reduce((s, r) => s + (Number(r.total_amount) || 0), 0),
    [filteredReturns]
  );

  return (
    <div className="sales-pro-view" data-testid="sales-returns-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#d97706' }}>
            <ArrowRightLeft size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('sales.returns.title')}</h1>
          </div>
        </div>
        <span className="pill-badge pill-amber" dir="ltr">{returns.length}</span>
      </div>

      <UnifiedSummaryCards
        testId="sales-returns-kpi-strip"
        cards={[
          { label: t('kpiExtra.totalCount'), value: filteredReturns.length, icon: <ArrowRightLeft size={18} />, tone: 'navy' },
          {
            label: t('kpiExtra.totalAmount'),
            value: `${formatDecimalString(String(returnsTotalIqd), true)} ${t('common.iqdShort')}`,
            icon: <CheckCircle2 size={18} />,
            tone: 'amber',
            valueColor: '#d97706',
          },
        ]}
      />

      {msg && msg.type === 'error' && (
        <div className="alert alert-error" style={{ marginBottom: 14 }}>
          {msg.text}
        </div>
      )}

      {canReturn && (
        <form onSubmit={handleCreateReturn} className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
          <div className="form-grid">
            <div className="field">
              <label className="field-label">{t('sales.returns.invoice')}</label>
              <SearchCombobox
                items={invoices}
                selectedText={selectedInv ? `${selectedInv.invoice_number} — ${selectedInv.customer_name}` : ''}
                onSelect={(inv) => {
                  void handleSelectReturnInvoice(inv);
                }}
                onClear={() => {
                  setSelectedInv(null);
                  setQtyMap({});
                }}
                filterFn={(inv, q) =>
                  inv.invoice_number.toLowerCase().includes(q) ||
                  inv.customer_name.toLowerCase().includes(q)
                }
                getKey={(inv) => inv.id}
                renderOption={(inv) => (
                  <div>
                    <div className="combo-row-main">
                      <span dir="ltr">{inv.invoice_number}</span>
                      <span>{inv.customer_name}</span>
                    </div>
                    <div className="combo-row-sub">
                      <span dir="ltr">{inv.invoice_date}</span>
                      <span dir="ltr">
                        {t('sales.invoices.total')}: {formatDecimalString(inv.total_amount, true)} |{' '}
                        {t('sales.invoices.remaining')}: {formatDecimalString(inv.remaining_amount, true)} {currencySymbol(inv.currency)}
                      </span>
                    </div>
                  </div>
                )}
                placeholder={t('sales.search.invoicePlaceholder')}
                emptyText={t('sales.search.noResults')}
                testId="return-invoice-search"
              />
            </div>

            <div className="field">
              <label className="field-label">{t('sales.returns.settlement')}</label>
              <select className="select" value={settlement} onChange={(e) => setSettlement(e.target.value as 'CASH' | 'AR_CREDIT')}>
                <option value="CASH">{t('sales.returns.settlements.CASH')}</option>
                <option value="AR_CREDIT">{t('sales.returns.settlements.AR_CREDIT')}</option>
              </select>
            </div>
          </div>

          {selectedInv && (
            <div style={{ marginTop: 14 }}>
              <table className="navy-table">
                <thead>
                  <tr>
                    <th>{t('inventory.name')}</th>
                    <th>{t('sales.invoices.unit')}</th>
                    <th>{t('sales.invoices.qty')}</th>
                    <th>{t('sales.returns.returnQty')}</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedInv.lines.map((l) => (
                    <tr key={l.id}>
                      <td>{l.product_name}</td>
                      <td style={{ fontWeight: 600, color: '#0f766e' }}>{l.uom_name || '—'}</td>
                      <td dir="ltr" className="num-cell">{formatDecimalString(l.quantity, true)}</td>
                      <td style={{ width: 140 }}>
                        <input
                          className="input"
                          dir="ltr"
                          inputMode="decimal"
                          placeholder="0"
                          value={qtyMap[l.id] ?? ''}
                          onChange={(e) => setQtyMap((prev) => ({ ...prev, [l.id]: e.target.value }))}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{ marginTop: 12 }}>
                <button type="submit" className="btn-ref-teal">
                  <CheckCircle2 size={15} />
                  <span>{t('sales.returns.submit')}</span>
                </button>
              </div>
            </div>
          )}
        </form>
      )}

      <div className="ref-card">
        <div style={{ padding: '12px 16px', display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #eef2f6' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <input
              className="input"
              style={{ minWidth: 200, maxWidth: 260 }}
              placeholder={t('common.search')}
              value={returnSearch}
              onChange={(e) => setReturnSearch(e.target.value)}
              data-testid="sales-returns-search"
            />
            <DocumentStatusFilter
              value={returnStatusFilter}
              onChange={setReturnStatusFilter}
              cancelledCount={returns.filter((r) => ((r as { status?: string }).status || 'POSTED') === 'CANCELLED').length}
              testIdPrefix="sales-returns"
              extraOptions={[{ value: 'POSTED', label: t('sales.invoices.statuses.POSTED') }]}
            />
          </div>
          <TableToolbarActions
            disabled={loading}
            onExportExcel={() => {
              const filtered = returns.filter((r) =>
                matchesDocumentStatusFilter((r as { status?: string }).status, returnStatusFilter)
              );
              exportTableToExcel(
                'ledar-sales-returns.csv',
                [t('sales.returns.number'), t('sales.invoices.date'), t('sales.returns.invoice'), t('sales.invoices.customer'), t('sales.returns.settlement'), t('sales.invoices.total'), t('inventory.movements.journalEntry')],
                filtered.map((r) => [r.return_number, r.return_date, r.invoice_number, r.customer_name, t(`sales.returns.settlements.${r.settlement_type}`), `${formatDecimalString(r.total_amount, true)} ${t('common.iqdShort')}`, r.journal_entry_number ?? '—'])
              );
            }}
            onPrintPdf={() => {
              if (loading) return;
              const filtered = returns.filter((r) =>
                matchesDocumentStatusFilter((r as { status?: string }).status, returnStatusFilter)
              );
              printTableReport(
                t('sales.returns.title'),
                session?.active_company?.name ?? t('brand.name'),
                [t('sales.returns.number'), t('sales.invoices.date'), t('sales.returns.invoice'), t('sales.invoices.customer'), t('sales.returns.settlement'), t('sales.invoices.total'), t('inventory.movements.journalEntry')],
                filtered.map((r) => [r.return_number, r.return_date, r.invoice_number, r.customer_name, t(`sales.returns.settlements.${r.settlement_type}`), `${formatDecimalString(r.total_amount, true)} ${t('common.iqdShort')}`, r.journal_entry_number ?? '—']),
                dir
              );
            }}
            testIdPrefix="sales-returns"
          />
        </div>
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('sales.returns.number')}</th>
                <th>{t('sales.invoices.date')}</th>
                <th>{t('sales.returns.invoice')}</th>
                <th>{t('sales.invoices.customer')}</th>
                <th>{t('sales.returns.settlement')}</th>
                <th>{t('sales.invoices.total')}</th>
                <th>{t('inventory.movements.journalEntry')}</th>
                <th>{t('tableActions.column')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: 20, color: 'var(--ledar-muted)' }}>
                    {t('common.loading')}
                  </td>
                </tr>
              ) : filteredReturns.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: 20, color: 'var(--ledar-muted)' }}>
                    {returnStatusFilter === 'CANCELLED' ? t('common.noCancelledDocs') : t('common.noData')}
                  </td>
                </tr>
              ) : (
                returnsPag.pageItems.map((r) => (
                <tr key={r.id}>
                  <td><span className="pill-doc" dir="ltr">{r.return_number}</span></td>
                  <td dir="ltr">{r.return_date}</td>
                  <td dir="ltr">{r.invoice_number}</td>
                  <td style={{ fontWeight: 700, color: '#0b2142' }}>{r.customer_name}</td>
                  <td><span className="pill-badge pill-amber">{t(`sales.returns.settlements.${r.settlement_type}`)}</span></td>
                  <td dir="ltr" className="num-cell">{formatDecimalString(r.total_amount, true)}</td>
                  <td>
                    {r.journal_entry_number && r.journal_entry_id ? (
                      <button
                        type="button"
                        className="pill-badge pill-green"
                        style={{ border: 'none', cursor: 'pointer' }}
                        dir="ltr"
                        onClick={() => onOpenJournalEntry?.(r.journal_entry_id!, r.journal_entry_number!)}
                      >
                        {r.journal_entry_number}
                      </button>
                    ) : r.journal_entry_number ? (
                      <span className="pill-badge pill-green" dir="ltr">{r.journal_entry_number}</span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>
                    <RowActions
                      rowTestId={r.return_number}
                      actions={[
                        {
                          key: 'view',
                          label: t('tableActions.view'),
                          icon: <Eye size={14} />,
                          tone: 'navy',
                          onClick: () => setDetailReturn(r),
                        },
                        {
                          key: 'je',
                          label: t('tableActions.openJournal'),
                          icon: <BookOpen size={14} />,
                          tone: 'teal',
                          hidden: !r.journal_entry_id,
                          onClick: () =>
                            r.journal_entry_id &&
                            onOpenJournalEntry?.(r.journal_entry_id, r.journal_entry_number ?? undefined),
                        },
                        {
                          key: 'print',
                          label: t('tableActions.printPdf'),
                          icon: <Printer size={14} />,
                          tone: 'blue',
                          onClick: () =>
                            printTableReport(
                              `${t('sales.returns.title')} ${r.return_number}`,
                              session?.active_company?.name ?? t('brand.name'),
                              [t('sales.returns.number'), t('sales.invoices.date'), t('sales.returns.invoice'), t('sales.invoices.customer'), t('sales.returns.settlement'), t('sales.invoices.total')],
                              [[r.return_number, r.return_date, r.invoice_number, r.customer_name, t(`sales.returns.settlements.${r.settlement_type}`), `${formatDecimalString(r.total_amount, true)} ${t('common.iqdShort')}`]],
                              dir
                            ),
                        },
                        {
                          key: 'whatsapp',
                          label: t('sales.invoices.whatsapp'),
                          icon: <MessageCircle size={14} />,
                          tone: 'green',
                          onClick: () => {
                            const msg = `${session?.active_company?.name ?? t('brand.name')}\n${t('sales.returns.title')}: ${r.return_number}\n${t('sales.invoices.customer')}: ${r.customer_name}\n${t('sales.invoices.date')}: ${r.return_date}\n${t('sales.invoices.total')}: ${formatDecimalString(r.total_amount, true)} ${t('common.iqdShort')}`;
                            window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
                          },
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
          {loading ? (
            <div style={{ textAlign: 'center', padding: 20, color: '#64748b' }}>{t('common.loading')}</div>
          ) : filteredReturns.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 20, color: '#64748b' }}>
              {returnStatusFilter === 'CANCELLED' ? t('common.noCancelledDocs') : t('common.noData')}
            </div>
          ) : (
            returnsPag.pageItems.map((r) => (
              <div key={r.id} className="mobile-data-card">
                <div className="mobile-card-top">
                  <span className="pill-doc" dir="ltr">{r.return_number}</span>
                  <span className="pill-badge pill-amber">{t(`sales.returns.settlements.${r.settlement_type}`)}</span>
                </div>
                <div className="mobile-card-title">{r.customer_name}</div>
                <div className="mobile-card-grid">
                  <div><span>{t('sales.invoices.date')}</span><strong dir="ltr">{r.return_date}</strong></div>
                  <div><span>{t('sales.returns.invoice')}</span><strong dir="ltr">{r.invoice_number}</strong></div>
                  <div><span>{t('sales.invoices.total')}</span><strong dir="ltr">{formatDecimalString(r.total_amount, true)} {t('common.iqdShort')}</strong></div>
                  <div><span>{t('inventory.movements.journalEntry')}</span><strong dir="ltr">{r.journal_entry_number ?? '—'}</strong></div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                  <RowActions
                    rowTestId={`mob-${r.return_number}`}
                    actions={[
                      { key: 'view', label: t('tableActions.view'), icon: <Eye size={14} />, tone: 'navy', onClick: () => setDetailReturn(r) },
                      { key: 'je', label: t('tableActions.openJournal'), icon: <BookOpen size={14} />, tone: 'teal', hidden: !r.journal_entry_id, onClick: () => r.journal_entry_id && onOpenJournalEntry?.(r.journal_entry_id, r.journal_entry_number ?? undefined) },
                      { key: 'print', label: t('tableActions.printPdf'), icon: <Printer size={14} />, tone: 'blue', onClick: () => printTableReport(`${t('sales.returns.title')} ${r.return_number}`, session?.active_company?.name ?? t('brand.name'), [t('sales.returns.number'), t('sales.invoices.date'), t('sales.returns.invoice'), t('sales.invoices.customer'), t('sales.returns.settlement'), t('sales.invoices.total')], [[r.return_number, r.return_date, r.invoice_number, r.customer_name, t(`sales.returns.settlements.${r.settlement_type}`), `${formatDecimalString(r.total_amount, true)} ${t('common.iqdShort')}`]], dir) },
                    ]}
                  />
                </div>
              </div>
            ))
          )}
        </div>
        <ListPagination
          page={returnsPag.page}
          pageSize={returnsPag.pageSize}
          totalItems={returnsPag.totalItems}
          totalPages={returnsPag.totalPages}
          startIndex={returnsPag.startIndex}
          endIndex={returnsPag.endIndex}
          onPageChange={returnsPag.setPage}
          onPageSizeChange={returnsPag.setPageSize}
          testId="sales-returns-pagination"
        />
      </div>

      {/* Dedicated Return Document Detail Modal (opens the return itself + link to original invoice) */}
      {detailReturn && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={() => setDetailReturn(null)}>
          <div className="modal-card" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
            <div className="ledar-modal-header">
              <h2 className="card-title" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                <ArrowRightLeft size={18} color="#d97706" /> {t('sales.returns.title')} — <span dir="ltr">{detailReturn.return_number}</span>
              </h2>
              <button type="button" className="ledar-modal-close-btn" onClick={() => setDetailReturn(null)} aria-label={t('common.close')}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-scroll-body" style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 6 }}>
              <div className="mobile-card-grid" style={{ background: '#f8fafc', padding: 12, borderRadius: 10, border: '1px solid #e2e8f0' }}>
                <div><span>{t('sales.returns.number')}</span><strong dir="ltr">{detailReturn.return_number}</strong></div>
                <div><span>{t('sales.invoices.date')}</span><strong dir="ltr">{detailReturn.return_date}</strong></div>
                <div><span>{t('sales.invoices.customer')}</span><strong>{detailReturn.customer_name}</strong></div>
                <div><span>{t('sales.returns.settlement')}</span><strong>{t(`sales.returns.settlements.${detailReturn.settlement_type}`)}</strong></div>
                <div><span>{t('sales.invoices.total')}</span><strong dir="ltr" style={{ color: '#dc2626' }}>{formatDecimalString(detailReturn.total_amount, true)} {t('common.iqdShort')}</strong></div>
                <div>
                  <span>{t('sales.returns.invoice')}</span>
                  <button
                    type="button"
                    className="pill-doc"
                    style={{ border: 'none', cursor: 'pointer' }}
                    dir="ltr"
                    onClick={() => {
                      const invId = detailReturn.invoice_id;
                      const invNum = detailReturn.invoice_number;
                      setDetailReturn(null);
                      onOpenInvoice?.(invId, invNum);
                    }}
                  >
                    {detailReturn.invoice_number}
                  </button>
                </div>
              </div>
              {detailReturn.lines && detailReturn.lines.length > 0 && (
                <div className="table-wrap" style={{ marginTop: 0 }}>
                  <table className="navy-table">
                    <thead>
                      <tr>
                        <th>{t('inventory.name')}</th>
                        <th>{t('sales.invoices.unit')}</th>
                        <th>{t('sales.invoices.qty')}</th>
                        <th>{t('sales.invoices.unitPrice')}</th>
                        <th>{t('sales.invoices.lineTotal')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detailReturn.lines.map((ln) => (
                        <tr key={ln.id}>
                          <td style={{ fontWeight: 700 }}>{ln.product_name}</td>
                          <td style={{ fontWeight: 600, color: '#0f766e' }}>
                            {(ln as typeof ln & { uom_name?: string }).uom_name || '—'}
                          </td>
                          <td dir="ltr" className="num-cell">{formatDecimalString(ln.quantity, true)}</td>
                          <td dir="ltr" className="num-cell">{formatDecimalString(ln.unit_price, true)}</td>
                          <td dir="ltr" className="num-cell" style={{ fontWeight: 700 }}>{formatDecimalString(ln.line_total, true)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="modal-actions">
                {detailReturn.journal_entry_id && (
                  <button
                    type="button"
                    className="btn-ref-outline"
                    onClick={() => {
                      const jeId = detailReturn.journal_entry_id!;
                      const jeNum = detailReturn.journal_entry_number ?? undefined;
                      setDetailReturn(null);
                      onOpenJournalEntry?.(jeId, jeNum);
                    }}
                  >
                    <BookOpen size={14} /> {t('tableActions.openJournal')}
                  </button>
                )}
                <button type="button" className="btn-ref-teal" onClick={() => setDetailReturn(null)}>
                  {t('common.close')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface QuoteDraftLine {
  key: string;
  product_id: string;
  quantity: string;
  unit_price: string;
}

function makeEmptyQuoteLine(): QuoteDraftLine {
  return { key: `${Date.now()}-${Math.random()}`, product_id: '', quantity: '1', unit_price: '0' };
}

export const QuotationsView: React.FC<{
  onConverted?: (inv: SalesInvoiceItem) => void;
  onOpenInvoice?: (invoiceId: string, invoiceNumber: string) => void;
}> = ({ onConverted, onOpenInvoice }) => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('sales.manage');

  const [quotations, setQuotations] = useState<QuotationItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'ALL' | 'OPEN' | 'CONVERTED' | 'CANCELLED'>('ACTIVE');
  const [catalog, setCatalog] = useState<SalesCatalogResponse | null>(null);
  const [knownCustomers, setKnownCustomers] = useState<string[]>([]);
  const [customerName, setCustomerName] = useState('');
  const [lines, setLines] = useState<QuoteDraftLine[]>(() => [makeEmptyQuoteLine()]);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [qs, cat, invs] = await Promise.all([
        apiRequest<QuotationItem[]>('/api/v1/sales/quotations/'),
        apiRequest<SalesCatalogResponse>('/api/v1/sales/catalog/'),
        apiRequest<SalesInvoiceItem[]>('/api/v1/sales/invoices/'),
      ]);
      setQuotations(qs);
      setCatalog(cat);
      setKnownCustomers(
        Array.from(new Set([...invs.map((i) => i.customer_name), ...qs.map((q) => q.customer_name)].filter(Boolean)))
      );
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const products = catalog?.products ?? [];
  const filledLines = useMemo(() => lines.filter((l) => l.product_id !== ''), [lines]);

  const ensureTrailing = (arr: QuoteDraftLine[]): QuoteDraftLine[] => {
    if (arr.length === 0) return [makeEmptyQuoteLine()];
    return arr[arr.length - 1].product_id !== '' ? [...arr, makeEmptyQuoteLine()] : arr;
  };

  const selectProd = (key: string, prod: SellableProductItem) => {
    setLines((prev) =>
      ensureTrailing(
        prev.map((l) => (l.key === key ? { ...l, product_id: prod.id, unit_price: prod.retail_price_iqd } : l))
      )
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim() || filledLines.length === 0) {
      setErr(t('sales.quotations.validationRequired'));
      return;
    }
    setErr(null);
    try {
      await apiRequest('/api/v1/sales/quotations/', {
        method: 'POST',
        body: {
          quotation_date: new Date().toISOString().slice(0, 10),
          customer_name: customerName.trim(),
          currency: 'IQD',
          price_tier: 'RETAIL',
          lines: filledLines.map((l) => ({
            product_id: l.product_id,
            quantity: l.quantity.trim() || '1',
            unit_price: l.unit_price.trim() || '0',
          })),
        },
      });
      setCustomerName('');
      setLines([makeEmptyQuoteLine()]);
      await load();
    } catch (ex) {
      setErr(ex instanceof ApiError ? ex.message : t('common.error'));
    }
  };

  const handleConvert = async (qid: string) => {
    try {
      const inv = await apiRequest<SalesInvoiceItem>(`/api/v1/sales/quotations/${qid}/convert/`, { method: 'POST' });
      await load();
      onConverted?.(inv);
    } catch (ex) {
      setErr(ex instanceof ApiError ? ex.message : t('common.error'));
    }
  };

  const filteredQuotations = useMemo(
    () => quotations.filter((q) => matchesDocumentStatusFilter(q.status, statusFilter)),
    [quotations, statusFilter]
  );
  const quotationsPag = useListPagination(filteredQuotations, 25);
  const quotationsTotalIqd = useMemo(
    () => filteredQuotations.filter((q) => q.currency === 'IQD').reduce((s, q) => s + (Number(q.total_amount) || 0), 0),
    [filteredQuotations]
  );
  const quotationsConverted = useMemo(
    () => filteredQuotations.filter((q) => q.status === 'CONVERTED').length,
    [filteredQuotations]
  );

  return (
    <div className="sales-pro-view" data-testid="sales-quotations-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#7c3aed' }}>
            <Plus size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('sales.quotations.title')}</h1>
          </div>
        </div>
        <span className="pill-badge pill-blue" dir="ltr">{quotations.length}</span>
      </div>

      <UnifiedSummaryCards
        testId="sales-quotations-kpi-strip"
        cards={[
          { label: t('kpiExtra.totalCount'), value: filteredQuotations.length, icon: <Plus size={18} />, tone: 'navy' },
          {
            label: t('kpiExtra.totalAmount'),
            value: `${formatDecimalString(String(quotationsTotalIqd), true)} ${t('common.iqdShort')}`,
            icon: <BookOpen size={18} />,
            tone: 'teal',
          },
          {
            label: t('sales.quotations.statuses.CONVERTED'),
            value: quotationsConverted,
            icon: <CheckCircle2 size={18} />,
            tone: 'emerald',
            valueColor: '#059669',
          },
        ]}
      />

      {err && <div className="alert alert-error" style={{ marginBottom: 14 }}>{err}</div>}

      {canManage && (
        <form onSubmit={handleCreate} className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
          <div className="form-grid" style={{ marginBottom: 14 }}>
            <div className="field">
              <label className="field-label">{t('sales.invoices.customer')}</label>
              <SearchCombobox
                items={knownCustomers}
                selectedText={customerName}
                onSelect={(name) => setCustomerName(name)}
                onFreeTextChange={(txt) => setCustomerName(txt)}
                onClear={() => setCustomerName('')}
                filterFn={(name, q) => name.toLowerCase().includes(q)}
                getKey={(name) => name}
                renderOption={(name) => <div className="combo-row-main">{name}</div>}
                placeholder={t('sales.search.customerPlaceholder')}
                emptyText={t('sales.search.noResults')}
                testId="quote-customer-search"
              />
            </div>
            <div style={{ display: 'flex', alignItems: 'flex-end' }}>
              <button
                type="submit"
                className="btn-ref-teal"
                data-testid="create-quotation-btn"
              >
                <Plus size={15} />
                <span>{t('sales.quotations.newQuotation')}</span>
              </button>
            </div>
          </div>

          <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
            <table className="navy-table">
              <thead>
                <tr>
                  <th style={{ minWidth: 260 }}>{t('inventory.name')}</th>
                  <th>{t('sales.invoices.available')}</th>
                  <th style={{ width: 110 }}>{t('sales.invoices.qty')}</th>
                  <th style={{ width: 140 }}>{t('sales.invoices.unitPrice')}</th>
                  <th>{t('sales.invoices.lineTotal')}</th>
                  <th style={{ width: 48 }} />
                </tr>
              </thead>
              <tbody>
                {lines.map((l, idx) => {
                  const p = products.find((it) => it.id === l.product_id);
                  const lt = l.product_id
                    ? scaledBigIntToString((decimalToScaledBigInt(l.quantity) * decimalToScaledBigInt(l.unit_price)) / 100n)
                    : '0';
                  const isLastEmpty = idx === lines.length - 1 && !l.product_id;
                  return (
                    <tr key={l.key} data-testid={`quote-line-row-${idx}`}>
                      <td>
                        <SearchCombobox
                          items={products}
                          minChars={2}
                          selectedText={p ? `${p.code} — ${p.name}` : ''}
                          onSelect={(prod) => selectProd(l.key, prod)}
                          onClear={() =>
                            setLines((prev) =>
                              prev.map((it) => (it.key === l.key ? { ...it, product_id: '', unit_price: '0' } : it))
                            )
                          }
                          filterFn={(prod, q) =>
                            prod.name.toLowerCase().includes(q) ||
                            prod.code.toLowerCase().includes(q) ||
                            Boolean(prod.barcode && prod.barcode.toLowerCase().includes(q))
                          }
                          getKey={(prod) => prod.id}
                          renderOption={(prod) => (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                              <ProductThumbnail src={prod.image_url} name={prod.name} size="xs" />
                              <div style={{ flex: 1, minWidth: 0, fontWeight: 700, color: '#0b2142', fontSize: 13.5 }}>
                                {prod.name}
                              </div>
                            </div>
                          )}
                          placeholder={t('sales.search.productPlaceholder')}
                          emptyText={t('sales.search.noResults')}
                          testId={`quote-line-product-${idx}`}
                        />
                      </td>
                      <td dir="ltr" className="num-cell">
                        {p ? formatDecimalString(p.available_quantity, true) : '—'}
                      </td>
                      <td>
                        <input
                          className="input"
                          dir="ltr"
                          inputMode="decimal"
                          disabled={!l.product_id}
                          value={l.product_id ? l.quantity : ''}
                          onChange={(e) =>
                            setLines((prev) =>
                              ensureTrailing(prev.map((it) => (it.key === l.key ? { ...it, quantity: e.target.value } : it)))
                            )
                          }
                        />
                      </td>
                      <td>
                        <MoneyInput
                          className="input"
                          currency="IQD"
                          disabled={!l.product_id}
                          value={l.product_id ? l.unit_price : ''}
                          onValueChange={(raw) =>
                            setLines((prev) =>
                              prev.map((it) => (it.key === l.key ? { ...it, unit_price: raw } : it))
                            )
                          }
                        />
                      </td>
                      <td dir="ltr" className="num-cell">
                        {l.product_id ? formatDecimalString(lt, true) : '—'}
                      </td>
                      <td>
                        {!isLastEmpty && (
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() => setLines((prev) => ensureTrailing(prev.filter((it) => it.key !== l.key)))}
                          >
                            <Trash2 size={15} color="#dc2626" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Dedicated Mobile Quotation Product Line Cards (Zero Horizontal Scroll) */}
          <div className="mobile-cards-list" style={{ padding: 0, marginTop: 8 }} data-testid="mobile-quote-lines">
            {lines.map((l, idx) => {
              const p = products.find((it) => it.id === l.product_id);
              const lt = l.product_id
                ? scaledBigIntToString((decimalToScaledBigInt(l.quantity) * decimalToScaledBigInt(l.unit_price)) / 100n)
                : '0';
              const isLastEmpty = idx === lines.length - 1 && !l.product_id;
              return (
                <div key={`mob-${l.key}`} className="mobile-data-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ fontWeight: 800, color: '#0b2142', fontSize: 13 }}>#{idx + 1}</span>
                    {p && (
                      <span className="pill-badge pill-green" dir="ltr">
                        {t('sales.invoices.available')}: {formatDecimalString(p.available_quantity, true)}
                      </span>
                    )}
                    {!isLastEmpty && (
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={t('common.delete')}
                        onClick={() => setLines((prev) => ensureTrailing(prev.filter((it) => it.key !== l.key)))}
                      >
                        <Trash2 size={16} color="#dc2626" />
                      </button>
                    )}
                  </div>

                  <SearchCombobox
                    items={products}
                    minChars={2}
                    selectedText={p ? `${p.code} — ${p.name}` : ''}
                    onSelect={(prod) => selectProd(l.key, prod)}
                    onClear={() =>
                      setLines((prev) =>
                        prev.map((it) => (it.key === l.key ? { ...it, product_id: '', unit_price: '0' } : it))
                      )
                    }
                    filterFn={(prod, q) =>
                      prod.name.toLowerCase().includes(q) ||
                      prod.code.toLowerCase().includes(q) ||
                      Boolean(prod.barcode && prod.barcode.toLowerCase().includes(q))
                    }
                    getKey={(prod) => prod.id}
                    renderOption={(prod) => (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <ProductThumbnail src={prod.image_url} name={prod.name} size="xs" />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="combo-row-main">
                            <span>{prod.name}</span>
                            <span dir="ltr" style={{ color: '#0d9488' }}>
                              {formatDecimalString(prod.retail_price_iqd, true)} {t('common.iqdShort')}
                            </span>
                          </div>
                          <div className="combo-row-sub">
                            <span dir="ltr">{prod.code}</span>
                            <span>
                              {t('sales.invoices.available')}:{' '}
                              <strong dir="ltr">{formatDecimalString(prod.available_quantity, true)}</strong>
                            </span>
                          </div>
                        </div>
                      </div>
                    )}
                    placeholder={t('sales.search.productPlaceholder')}
                    emptyText={t('sales.search.noResults')}
                    testId={`mob-quote-line-product-${idx}`}
                  />

                  {l.product_id && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <div className="field" style={{ marginBottom: 0 }}>
                        <label className="field-label">{t('sales.invoices.qty')}</label>
                        <input
                          className="input"
                          dir="ltr"
                          inputMode="decimal"
                          value={l.quantity}
                          onChange={(e) =>
                            setLines((prev) =>
                              ensureTrailing(prev.map((it) => (it.key === l.key ? { ...it, quantity: e.target.value } : it)))
                            )
                          }
                        />
                      </div>
                      <div className="field" style={{ marginBottom: 0 }}>
                        <label className="field-label">{t('sales.invoices.unitPrice')}</label>
                        <MoneyInput
                          className="input"
                          currency="IQD"
                          value={l.unit_price}
                          onValueChange={(raw) =>
                            setLines((prev) =>
                              prev.map((it) => (it.key === l.key ? { ...it, unit_price: raw } : it))
                            )
                          }
                        />
                      </div>
                      <div
                        style={{
                          gridColumn: '1 / -1',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          paddingTop: 6,
                          borderTop: '1px dashed #e2e8f0',
                        }}
                      >
                        <span style={{ fontSize: 12.5, color: '#64748b' }}>{t('sales.invoices.lineTotal')}</span>
                        <strong dir="ltr" style={{ fontSize: 14.5, color: '#0b2142' }}>
                          {formatDecimalString(lt, true)} {t('common.iqdShort')}
                        </strong>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </form>
      )}

      <div className="ref-card">
        <div style={{ padding: '12px 16px', display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #eef2f6' }}>
          <DocumentStatusFilter
            value={statusFilter}
            onChange={(val) => setStatusFilter(val as 'ACTIVE' | 'ALL' | 'OPEN' | 'CONVERTED' | 'CANCELLED')}
            cancelledCount={quotations.filter((q) => q.status === 'CANCELLED').length}
            testIdPrefix="quotations"
            extraOptions={[
              { value: 'OPEN', label: t('sales.quotations.statuses.OPEN') },
              { value: 'CONVERTED', label: t('sales.quotations.statuses.CONVERTED') },
            ]}
          />
          <TableToolbarActions
            onExportExcel={() => {
              const filtered = quotations.filter((q) => matchesDocumentStatusFilter(q.status, statusFilter));
              exportTableToExcel(
                'ledar-quotations.csv',
                [t('sales.quotations.number'), t('sales.invoices.date'), t('sales.invoices.customer'), t('sales.invoices.total'), t('accounting.entry.status')],
                filtered.map((q) => [q.quotation_number, q.quotation_date, q.customer_name, `${formatDecimalString(q.total_amount, true)} ${currencySymbol(q.currency)}`, t(`sales.quotations.statuses.${q.status}`)])
              );
            }}
            onPrintPdf={() => {
              const filtered = quotations.filter((q) => matchesDocumentStatusFilter(q.status, statusFilter));
              printTableReport(
                t('sales.quotations.title'),
                session?.active_company?.name ?? t('brand.name'),
                [t('sales.quotations.number'), t('sales.invoices.date'), t('sales.invoices.customer'), t('sales.invoices.total'), t('accounting.entry.status')],
                filtered.map((q) => [q.quotation_number, q.quotation_date, q.customer_name, `${formatDecimalString(q.total_amount, true)} ${currencySymbol(q.currency)}`, t(`sales.quotations.statuses.${q.status}`)]),
                dir
              );
            }}
            testIdPrefix="quotations"
          />
        </div>
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('sales.quotations.number')}</th>
                <th>{t('sales.invoices.date')}</th>
                <th>{t('sales.invoices.customer')}</th>
                <th>{t('sales.invoices.total')}</th>
                <th>{t('accounting.entry.status')}</th>
                <th>{t('tableActions.column')}</th>
              </tr>
            </thead>
            <tbody>
              {filteredQuotations.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: 20, color: 'var(--ledar-muted)' }}>
                    {statusFilter === 'CANCELLED' ? t('common.noCancelledDocs') : t('common.noData')}
                  </td>
                </tr>
              ) : (
                quotationsPag.pageItems.map((q) => (
                <tr key={q.id}>
                  <td><span className="pill-doc" dir="ltr">{q.quotation_number}</span></td>
                  <td dir="ltr">{q.quotation_date}</td>
                  <td style={{ fontWeight: 700, color: '#0b2142' }}>{q.customer_name}</td>
                  <td dir="ltr" className="num-cell">{formatDecimalString(q.total_amount, true)} {currencySymbol(q.currency)}</td>
                  <td><span className={`pill-badge ${q.status === 'CONVERTED' ? 'pill-green' : 'pill-blue'}`}>{t(`sales.quotations.statuses.${q.status}`)}</span></td>
                  <td>
                    <RowActions
                      rowTestId={q.quotation_number}
                      actions={[
                        {
                          key: 'convert',
                          label: t('tableActions.convertToInvoice'),
                          icon: <ArrowRightLeft size={14} />,
                          tone: 'teal',
                          hidden: !canManage || q.status !== 'OPEN',
                          onClick: () => void handleConvert(q.id),
                        },
                        {
                          key: 'viewInv',
                          label: t('tableActions.view'),
                          icon: <Eye size={14} />,
                          tone: 'navy',
                          hidden: !q.converted_invoice_id,
                          onClick: () =>
                            q.converted_invoice_id &&
                            onOpenInvoice?.(q.converted_invoice_id, q.converted_invoice_number ?? q.quotation_number),
                        },
                        {
                          key: 'print',
                          label: t('tableActions.printPdf'),
                          icon: <Printer size={14} />,
                          tone: 'blue',
                          onClick: () =>
                            printTableReport(
                              `${t('sales.quotations.title')} ${q.quotation_number}`,
                              session?.active_company?.name ?? t('brand.name'),
                              [t('sales.quotations.number'), t('sales.invoices.date'), t('sales.invoices.customer'), t('sales.invoices.total')],
                              [[q.quotation_number, q.quotation_date, q.customer_name, `${formatDecimalString(q.total_amount, true)} ${currencySymbol(q.currency)}`]],
                              dir
                            ),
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
          {filteredQuotations.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 20, color: '#64748b' }}>
              {statusFilter === 'CANCELLED' ? t('common.noCancelledDocs') : t('common.noData')}
            </div>
          ) : (
            quotationsPag.pageItems.map((q) => (
              <div key={q.id} className="mobile-data-card">
                <div className="mobile-card-top">
                  <span className="pill-doc" dir="ltr">{q.quotation_number}</span>
                  <span className={`pill-badge ${q.status === 'CONVERTED' ? 'pill-green' : 'pill-blue'}`}>{t(`sales.quotations.statuses.${q.status}`)}</span>
                </div>
                <div className="mobile-card-title">{q.customer_name}</div>
                <div className="mobile-card-grid">
                  <div><span>{t('sales.invoices.date')}</span><strong dir="ltr">{q.quotation_date}</strong></div>
                  <div><span>{t('sales.invoices.total')}</span><strong dir="ltr">{formatDecimalString(q.total_amount, true)} {currencySymbol(q.currency)}</strong></div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                  <RowActions
                    rowTestId={`mob-${q.quotation_number}`}
                    actions={[
                      { key: 'convert', label: t('tableActions.convertToInvoice'), icon: <ArrowRightLeft size={14} />, tone: 'teal', hidden: !canManage || q.status !== 'OPEN', onClick: () => void handleConvert(q.id) },
                      { key: 'viewInv', label: t('tableActions.view'), icon: <Eye size={14} />, tone: 'navy', hidden: !q.converted_invoice_id, onClick: () => q.converted_invoice_id && onOpenInvoice?.(q.converted_invoice_id, q.converted_invoice_number ?? q.quotation_number) },
                      { key: 'print', label: t('tableActions.printPdf'), icon: <Printer size={14} />, tone: 'blue', onClick: () => printTableReport(`${t('sales.quotations.title')} ${q.quotation_number}`, session?.active_company?.name ?? t('brand.name'), [t('sales.quotations.number'), t('sales.invoices.date'), t('sales.invoices.customer'), t('sales.invoices.total')], [[q.quotation_number, q.quotation_date, q.customer_name, `${formatDecimalString(q.total_amount, true)} ${currencySymbol(q.currency)}`]], dir) },
                    ]}
                  />
                </div>
              </div>
            ))
          )}
        </div>
        <ListPagination
          page={quotationsPag.page}
          pageSize={quotationsPag.pageSize}
          totalItems={quotationsPag.totalItems}
          totalPages={quotationsPag.totalPages}
          startIndex={quotationsPag.startIndex}
          endIndex={quotationsPag.endIndex}
          onPageChange={quotationsPag.setPage}
          onPageSizeChange={quotationsPag.setPageSize}
          testId="sales-quotations-pagination"
        />
      </div>
    </div>
  );
};

export const CustomerReceiptsView: React.FC<SalesSubViewNavProps> = ({
  onOpenInvoice,
  onOpenJournalEntry,
}) => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canReceipt = hasPermission('sales.receipt');

  const [receipts, setReceipts] = useState<CustomerReceiptItem[]>([]);
  const [receiptStatusFilter, setReceiptStatusFilter] = useState('ACTIVE');
  const [unpaidInvoices, setUnpaidInvoices] = useState<SalesInvoiceItem[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState('');
  const [selectedInv, setSelectedInv] = useState<SalesInvoiceItem | null>(null);
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [lastReceipt, setLastReceipt] = useState<CustomerReceiptItem | null>(null);
  const [detailReceipt, setDetailReceipt] = useState<CustomerReceiptItem | null>(null);
  const [printModal, setPrintModal] = useState<{ title: string; preview: string; print: string } | null>(null);

  const openReceiptPrint = (r: CustomerReceiptItem) => {
    const docs = buildVoucherPrintDocs(
      'receipt',
      {
        voucher_number: r.receipt_number,
        voucher_date: r.receipt_date,
        branch_name: session?.active_branch?.name || '',
        voucher_type: t('printStudio.vouchers.types.receipt'),
        party_name: r.customer_name,
        invoice_number: r.invoice_number || '',
        cashbox_name: t('treasury.defaultCashboxLabel'),
        payment_method: t('printStudio.payCash'),
        amount: r.amount,
        currency: r.currency,
        description: r.notes || '',
      },
      session?.active_company?.name ?? t('brand.name'),
      dir
    );
    setPrintModal({
      title: `${t('printStudio.vouchers.types.receipt')} — ${r.receipt_number}`,
      preview: docs.preview,
      print: docs.print,
    });
  };

  const load = useCallback(async () => {
    try {
      const [rcvs, invs] = await Promise.all([
        apiRequest<CustomerReceiptItem[]>('/api/v1/sales/receipts/'),
        apiRequest<SalesInvoiceItem[]>('/api/v1/sales/invoices/'),
      ]);
      setReceipts(rcvs);
      setUnpaidInvoices(
        invs.filter(
          (i) =>
            i.status !== 'DRAFT' &&
            i.status !== 'CANCELLED' &&
            Number(i.remaining_amount ?? '0') > 0
        )
      );
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const customersList = useMemo(
    () => Array.from(new Set(unpaidInvoices.map((i) => i.customer_name).filter(Boolean))),
    [unpaidInvoices]
  );

  const filteredInvoices = useMemo(
    () =>
      selectedCustomer.trim()
        ? unpaidInvoices.filter((i) => i.customer_name.toLowerCase().includes(selectedCustomer.trim().toLowerCase()))
        : unpaidInvoices,
    [unpaidInvoices, selectedCustomer]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedInv) return;
    setMsg(null);
    try {
      const created = await apiRequest<CustomerReceiptItem>('/api/v1/sales/receipts/', {
        method: 'POST',
        body: {
          receipt_date: new Date().toISOString().slice(0, 10),
          invoice_id: selectedInv.id,
          amount: amount.trim(),
          notes: notes.trim(),
        },
      });
      setLastReceipt(created || null);
      if (created) {
        emitToast({
          kind: 'success',
          title: 'تم حفظ سند القبض وترحيله',
          message: `${created.receipt_number} — ${created.customer_name} — ${formatDecimalString(created.amount, true)} ${currencySymbol(created.currency)}`,
          action: {
            label: t('printStudio.vouchers.printVoucherBtn'),
            onClick: () => openReceiptPrint(created),
          },
        });
      }
      setSelectedInv(null);
      setSelectedCustomer('');
      setAmount('');
      setNotes('');
      await load();
    } catch (err) {
      setMsg({ type: 'error', text: err instanceof ApiError ? err.message : t('common.error') });
    }
  };

  const filteredReceipts = useMemo(
    () => receipts.filter((r) => matchesDocumentStatusFilter((r as { status?: string }).status, receiptStatusFilter)),
    [receipts, receiptStatusFilter]
  );
  const receiptsPag = useListPagination(filteredReceipts, 25);
  const receiptsTotals = useMemo(() => {
    let iqd = 0;
    let usd = 0;
    for (const r of filteredReceipts) {
      if (r.currency === 'USD') usd += Number(r.amount) || 0;
      else iqd += Number(r.amount) || 0;
    }
    return { iqd, usd };
  }, [filteredReceipts]);

  return (
    <div className="sales-pro-view" data-testid="sales-receipts-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#059669' }}>
            <CheckCircle2 size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('sales.receipts.title')}</h1>
          </div>
        </div>
        <span className="pill-badge pill-green" dir="ltr">{filteredReceipts.length}</span>
      </div>

      <UnifiedSummaryCards
        testId="sales-receipts-kpi-strip"
        cards={[
          { label: t('kpiExtra.totalCount'), value: filteredReceipts.length, icon: <BookOpen size={18} />, tone: 'navy' },
          {
            label: `${t('kpiExtra.totalAmount')} (${t('common.iqdShort')})`,
            value: `${formatDecimalString(String(receiptsTotals.iqd), true)} ${t('common.iqdShort')}`,
            icon: <CheckCircle2 size={18} />,
            tone: 'emerald',
            valueColor: '#059669',
          },
          ...(receiptsTotals.usd > 0
            ? [
                {
                  label: `${t('kpiExtra.totalAmount')} ($)`,
                  value: `${formatDecimalString(String(receiptsTotals.usd), true)} $`,
                  icon: <CheckCircle2 size={18} />,
                  tone: 'teal' as const,
                },
              ]
            : []),
        ]}
      />

      {msg && msg.type === 'error' && (
        <div className="alert alert-error" style={{ marginBottom: 14 }}>
          {msg.text}
        </div>
      )}
      {void lastReceipt}

      {canReceipt && (
        <form onSubmit={handleSubmit} className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
          <div className="form-grid">
            <div className="field">
              <label className="field-label">{t('sales.invoices.customer')}</label>
              <SearchCombobox
                items={customersList}
                selectedText={selectedCustomer}
                onSelect={(name) => {
                  setSelectedCustomer(name);
                  setSelectedInv(null);
                }}
                onFreeTextChange={(txt) => setSelectedCustomer(txt)}
                onClear={() => {
                  setSelectedCustomer('');
                  setSelectedInv(null);
                }}
                filterFn={(name, q) => name.toLowerCase().includes(q)}
                getKey={(name) => name}
                renderOption={(name) => <div className="combo-row-main">{name}</div>}
                placeholder={t('sales.search.customerPlaceholder')}
                emptyText={t('sales.search.noResults')}
                testId="receipt-customer-search"
              />
            </div>

            <div className="field">
              <label className="field-label">{t('sales.returns.invoice')}</label>
              <SearchCombobox
                items={filteredInvoices}
                selectedText={selectedInv ? `${selectedInv.invoice_number} — ${selectedInv.customer_name}` : ''}
                onSelect={(inv) => {
                  setSelectedInv(inv);
                  setSelectedCustomer(inv.customer_name);
                }}
                onClear={() => setSelectedInv(null)}
                filterFn={(inv, q) =>
                  inv.invoice_number.toLowerCase().includes(q) ||
                  inv.customer_name.toLowerCase().includes(q)
                }
                getKey={(inv) => inv.id}
                renderOption={(inv) => (
                  <div>
                    <div className="combo-row-main">
                      <span dir="ltr">{inv.invoice_number}</span>
                      <span>{inv.customer_name}</span>
                    </div>
                    <div className="combo-row-sub">
                      <span dir="ltr">{inv.invoice_date}</span>
                      <span dir="ltr" style={{ color: '#dc2626', fontWeight: 700 }}>
                        {t('sales.invoices.remaining')}: {formatDecimalString(inv.remaining_amount, true)} {currencySymbol(inv.currency)}
                      </span>
                    </div>
                  </div>
                )}
                placeholder={t('sales.search.invoicePlaceholder')}
                emptyText={t('sales.search.noResults')}
                testId="receipt-invoice-search"
              />
            </div>

            <div className="field">
              <label className="field-label">{t('sales.receipts.amount')}</label>
              <MoneyInput className="input" currency={selectedInv?.currency ?? 'IQD'} value={amount} onValueChange={setAmount} required />
            </div>

            <div className="field">
              <label className="field-label">{t('inventory.transfer.notes')}</label>
              <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>

            <div>
              <button type="submit" className="btn-ref-teal" disabled={!selectedInv || !amount.trim()}>
                <CheckCircle2 size={15} />
                <span>{t('sales.receipts.submit')}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="ref-card">
        <div style={{ padding: '12px 16px', display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #eef2f6' }}>
          <DocumentStatusFilter
            value={receiptStatusFilter}
            onChange={setReceiptStatusFilter}
            cancelledCount={receipts.filter((r) => ((r as { status?: string }).status || 'POSTED') === 'CANCELLED').length}
            testIdPrefix="customer-receipts"
            extraOptions={[{ value: 'POSTED', label: t('sales.invoices.statuses.POSTED') }]}
          />
          <TableToolbarActions
            onExportExcel={() => {
              const filtered = receipts.filter((r) =>
                matchesDocumentStatusFilter((r as { status?: string }).status, receiptStatusFilter)
              );
              exportTableToExcel(
                'ledar-customer-receipts.csv',
                [t('sales.receipts.number'), t('sales.invoices.date'), t('sales.returns.invoice'), t('sales.invoices.customer'), t('sales.receipts.amount'), t('inventory.movements.journalEntry')],
                filtered.map((r) => [r.receipt_number, r.receipt_date, r.invoice_number ?? '—', r.customer_name, `${formatDecimalString(r.amount, true)} ${currencySymbol(r.currency)}`, r.journal_entry_number ?? '—'])
              );
            }}
            onPrintPdf={() => {
              const filtered = receipts.filter((r) =>
                matchesDocumentStatusFilter((r as { status?: string }).status, receiptStatusFilter)
              );
              printTableReport(
                t('sales.receipts.title'),
                session?.active_company?.name ?? t('brand.name'),
                [t('sales.receipts.number'), t('sales.invoices.date'), t('sales.returns.invoice'), t('sales.invoices.customer'), t('sales.receipts.amount'), t('inventory.movements.journalEntry')],
                filtered.map((r) => [r.receipt_number, r.receipt_date, r.invoice_number ?? '—', r.customer_name, `${formatDecimalString(r.amount, true)} ${currencySymbol(r.currency)}`, r.journal_entry_number ?? '—']),
                dir
              );
            }}
            testIdPrefix="customer-receipts"
          />
        </div>
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('sales.receipts.number')}</th>
                <th>{t('sales.invoices.date')}</th>
                <th>{t('sales.returns.invoice')}</th>
                <th>{t('sales.invoices.customer')}</th>
                <th>{t('sales.receipts.amount')}</th>
                <th>{t('inventory.movements.journalEntry')}</th>
                <th>{t('tableActions.column')}</th>
              </tr>
            </thead>
            <tbody>
              {filteredReceipts.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: 20, color: 'var(--ledar-muted)' }}>
                    {receiptStatusFilter === 'CANCELLED' ? t('common.noCancelledDocs') : t('common.noData')}
                  </td>
                </tr>
              ) : (
                receiptsPag.pageItems.map((r) => (
                <tr key={r.id}>
                  <td><span className="pill-doc" dir="ltr">{r.receipt_number}</span></td>
                  <td dir="ltr">{r.receipt_date}</td>
                  <td dir="ltr">{r.invoice_number ?? '—'}</td>
                  <td style={{ fontWeight: 700, color: '#0b2142' }}>{r.customer_name}</td>
                  <td dir="ltr" className="num-cell" style={{ color: '#059669' }}>
                    {formatDecimalString(r.amount, true)} {r.currency === 'USD' ? '$' : t('common.iqdShort')}
                  </td>
                  <td>
                    {r.journal_entry_number && r.journal_entry_id ? (
                      <button
                        type="button"
                        className="pill-badge pill-green"
                        style={{ border: 'none', cursor: 'pointer' }}
                        dir="ltr"
                        onClick={() => onOpenJournalEntry?.(r.journal_entry_id!, r.journal_entry_number!)}
                      >
                        {r.journal_entry_number}
                      </button>
                    ) : r.journal_entry_number ? (
                      <span className="pill-badge pill-green" dir="ltr">{r.journal_entry_number}</span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>
                    <RowActions
                      rowTestId={r.receipt_number}
                      actions={[
                        {
                          key: 'view',
                          label: t('tableActions.view'),
                          icon: <Eye size={14} />,
                          tone: 'navy',
                          onClick: () => setDetailReceipt(r),
                        },
                        {
                          key: 'je',
                          label: t('tableActions.openJournal'),
                          icon: <BookOpen size={14} />,
                          tone: 'teal',
                          hidden: !r.journal_entry_id,
                          onClick: () =>
                            r.journal_entry_id &&
                            onOpenJournalEntry?.(r.journal_entry_id, r.journal_entry_number ?? undefined),
                        },
                        {
                          key: 'print',
                          label: t('printStudio.vouchers.printVoucherBtn'),
                          icon: <Printer size={14} />,
                          tone: 'blue',
                          onClick: () => openReceiptPrint(r),
                        },
                        {
                          key: 'whatsapp',
                          label: t('sales.invoices.whatsapp'),
                          icon: <MessageCircle size={14} />,
                          tone: 'green',
                          onClick: () => {
                            const amtText = r.currency === 'USD' ? `$${formatDecimalString(r.amount, true)}` : `${formatDecimalString(r.amount, true)} ${t('common.iqdShort')}`;
                            const msg = `${session?.active_company?.name ?? t('brand.name')}\n${t('sales.receipts.title')}: ${r.receipt_number}\n${t('sales.invoices.customer')}: ${r.customer_name}\n${t('sales.invoices.date')}: ${r.receipt_date}\n${t('sales.receipts.amount')}: ${amtText}`;
                            window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
                          },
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
          {filteredReceipts.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 20, color: '#64748b' }}>
              {receiptStatusFilter === 'CANCELLED' ? t('common.noCancelledDocs') : t('common.noData')}
            </div>
          ) : (
            receiptsPag.pageItems.map((r) => (
              <div key={r.id} className="mobile-data-card">
                <div className="mobile-card-top">
                  <span className="pill-doc" dir="ltr">{r.receipt_number}</span>
                  <strong dir="ltr" style={{ color: '#059669' }}>{formatDecimalString(r.amount, true)} {currencySymbol(r.currency)}</strong>
                </div>
                <div className="mobile-card-title">{r.customer_name}</div>
                <div className="mobile-card-grid">
                  <div><span>{t('sales.invoices.date')}</span><strong dir="ltr">{r.receipt_date}</strong></div>
                  <div><span>{t('sales.returns.invoice')}</span><strong dir="ltr">{r.invoice_number ?? '—'}</strong></div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                  <RowActions
                    rowTestId={`mob-${r.receipt_number}`}
                    actions={[
                      { key: 'view', label: t('tableActions.view'), icon: <Eye size={14} />, tone: 'navy', onClick: () => setDetailReceipt(r) },
                      { key: 'je', label: t('tableActions.openJournal'), icon: <BookOpen size={14} />, tone: 'teal', hidden: !r.journal_entry_id, onClick: () => r.journal_entry_id && onOpenJournalEntry?.(r.journal_entry_id, r.journal_entry_number ?? undefined) },
                      { key: 'print', label: t('printStudio.vouchers.printVoucherBtn'), icon: <Printer size={14} />, tone: 'blue', onClick: () => openReceiptPrint(r) },
                    ]}
                  />
                </div>
              </div>
            ))
          )}
        </div>
        <ListPagination
          page={receiptsPag.page}
          pageSize={receiptsPag.pageSize}
          totalItems={receiptsPag.totalItems}
          totalPages={receiptsPag.totalPages}
          startIndex={receiptsPag.startIndex}
          endIndex={receiptsPag.endIndex}
          onPageChange={receiptsPag.setPage}
          onPageSizeChange={receiptsPag.setPageSize}
          testId="sales-receipts-pagination"
        />
      </div>
      {detailReceipt && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={() => setDetailReceipt(null)}>
          <div className="modal-card" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()} data-testid="receipt-detail-modal">
            <div className="ledar-modal-header">
              <h2 className="card-title" style={{ margin: 0 }}>
                {t('printStudio.vouchers.types.receipt')} — <span dir="ltr">{detailReceipt.receipt_number}</span>
              </h2>
              <button type="button" className="ledar-modal-close-btn" onClick={() => setDetailReceipt(null)} aria-label={t('common.close')}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-scroll-body" style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 6 }}>
              <div className="mobile-card-grid" style={{ background: '#f8fafc', padding: 12, borderRadius: 10, border: '1px solid #e2e8f0' }}>
                <div><span>{t('sales.receipts.number')}</span><strong dir="ltr">{detailReceipt.receipt_number}</strong></div>
                <div><span>{t('sales.invoices.date')}</span><strong dir="ltr">{detailReceipt.receipt_date}</strong></div>
                <div><span>{t('sales.invoices.customer')}</span><strong>{detailReceipt.customer_name}</strong></div>
                <div>
                  <span>{t('sales.receipts.amount')}</span>
                  <strong dir="ltr" style={{ color: '#059669' }}>
                    {formatDecimalString(detailReceipt.amount, true)} {detailReceipt.currency === 'USD' ? '$' : t('common.iqdShort')}
                  </strong>
                </div>
                {detailReceipt.invoice_number && (
                  <div>
                    <span>{t('sales.returns.invoice')}</span>
                    <button
                      type="button"
                      className="pill-doc"
                      style={{ border: 'none', cursor: 'pointer' }}
                      dir="ltr"
                      onClick={() => {
                        const invId = detailReceipt.invoice_id;
                        const invNum = detailReceipt.invoice_number || detailReceipt.receipt_number;
                        setDetailReceipt(null);
                        if (invId) onOpenInvoice?.(invId, invNum);
                      }}
                    >
                      {detailReceipt.invoice_number}
                    </button>
                  </div>
                )}
                {detailReceipt.journal_entry_number && (
                  <div>
                    <span>{t('inventory.movements.journalEntry')}</span>
                    <button
                      type="button"
                      className="pill-badge pill-green"
                      style={{ border: 'none', cursor: 'pointer' }}
                      dir="ltr"
                      onClick={() => {
                        const jeId = detailReceipt.journal_entry_id;
                        const jeNum = detailReceipt.journal_entry_number || '';
                        setDetailReceipt(null);
                        if (jeId) onOpenJournalEntry?.(jeId, jeNum);
                      }}
                    >
                      {detailReceipt.journal_entry_number}
                    </button>
                  </div>
                )}
              </div>
              {detailReceipt.notes && (
                <div style={{ fontSize: 13, color: '#334155', background: '#f8fafc', padding: 10, borderRadius: 8 }}>
                  <strong>{t('inventory.transfer.notes')}:</strong> {detailReceipt.notes}
                </div>
              )}
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn-ref-outline"
                  onClick={() => {
                    const target = detailReceipt;
                    setDetailReceipt(null);
                    openReceiptPrint(target);
                  }}
                >
                  <Printer size={14} /> {t('common.print')}
                </button>
                <button type="button" className="btn-ref-teal" onClick={() => setDetailReceipt(null)}>
                  {t('common.close')}
                </button>
              </div>
            </div>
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
