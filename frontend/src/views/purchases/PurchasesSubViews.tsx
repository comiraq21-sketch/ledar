import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, CheckCircle2, Eye, MessageCircle, Minus, Plus, Printer, RotateCcw, Trash2 } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type {
  PurchaseInvoiceDetail,
  PurchaseInvoiceSummary,
  PurchaseReturnItem,
  SupplierPaymentItem,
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
import { buildVoucherPrintDocs } from '../../utils/voucherPrintRenderer';
import { exportTableToExcel, printTableReport } from '../../utils/tableExport';
import { formatDecimalString } from '../accounting/formatters';

import { currencySymbol } from '../../utils/currency';
interface ReturnDraftLine {
  key: string;
  invoice_line_id: string;
  quantity: string;
}

function makeReturnRow(idx: number): ReturnDraftLine {
  return {
    key: `prl-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    invoice_line_id: '',
    quantity: '1',
  };
}

// ==========================================
// 1. Purchase Returns View
// ==========================================
interface PurchasesSubViewProps {
  onOpenInvoice?: (invoiceId: string, invoiceNumber: string) => void;
  onOpenJournalEntry?: (entryId: string, label?: string) => void;
}

export const PurchaseReturnsView: React.FC<PurchasesSubViewProps> = ({
  onOpenInvoice,
  onOpenJournalEntry,
}) => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canReturn = hasPermission('purchases.return');

  const [returns, setReturns] = useState<PurchaseReturnItem[]>([]);
  const [returnStatusFilter, setReturnStatusFilter] = useState('ACTIVE');
  const [invoices, setInvoices] = useState<PurchaseInvoiceSummary[]>([]);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState('');
  const [selectedDetail, setSelectedDetail] = useState<PurchaseInvoiceDetail | null>(null);
  const [draftLines, setDraftLines] = useState<ReturnDraftLine[]>([makeReturnRow(0)]);
  const [settlementType, setSettlementType] = useState<'CASH' | 'AP_DEBIT'>('CASH');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [retRes, invRes] = await Promise.all([
        apiRequest<{ returns: PurchaseReturnItem[] }>('/api/v1/purchases/returns/'),
        apiRequest<{ invoices: PurchaseInvoiceSummary[] }>('/api/v1/purchases/invoices/'),
      ]);
      setReturns(retRes.returns);
      setInvoices(invRes.invoices.filter((i) => i.status !== 'DRAFT' && i.status !== 'CANCELLED'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!selectedInvoiceId) {
      setSelectedDetail(null);
      setDraftLines([makeReturnRow(0)]);
      return;
    }
    let active = true;
    apiRequest<PurchaseInvoiceDetail>(`/api/v1/purchases/invoices/${selectedInvoiceId}/`)
      .then((d) => {
        if (!active) return;
        setSelectedDetail(d);
        setDraftLines([makeReturnRow(0)]);
      })
      .catch(() => {
        if (active) setSelectedDetail(null);
      });
    return () => {
      active = false;
    };
  }, [selectedInvoiceId]);

  const selectedInvoiceObj = useMemo(
    () => invoices.find((i) => i.id === selectedInvoiceId) ?? null,
    [invoices, selectedInvoiceId]
  );

  const returnableLines = useMemo(
    () => (selectedDetail?.lines ?? []).filter((l) => Number(l.returnable_quantity) > 0),
    [selectedDetail]
  );

  const linesById = useMemo(() => {
    const m: Record<string, PurchaseInvoiceDetail['lines'][number]> = {};
    for (const l of selectedDetail?.lines ?? []) m[l.id] = l;
    return m;
  }, [selectedDetail]);

  const updateRow = (key: string, patch: Partial<ReturnDraftLine>) => {
    setDraftLines((prev) => {
      const next = prev.map((r) => (r.key === key ? { ...r, ...patch } : r));
      const last = next[next.length - 1];
      if (last && last.invoice_line_id) {
        return [...next, makeReturnRow(next.length)];
      }
      return next;
    });
  };

  const removeRow = (key: string) => {
    setDraftLines((prev) => {
      const next = prev.filter((r) => r.key !== key);
      if (next.length === 0 || next[next.length - 1].invoice_line_id) {
        return [...next, makeReturnRow(next.length)];
      }
      return next;
    });
  };

  const filledRows = useMemo(
    () => draftLines.filter((r) => Boolean(r.invoice_line_id) && Number(r.quantity) > 0),
    [draftLines]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedInvoiceId || filledRows.length === 0) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      await apiRequest('/api/v1/purchases/returns/', {
        method: 'POST',
        body: JSON.stringify({
          invoice_id: selectedInvoiceId,
          settlement_type: settlementType,
          notes: notes.trim(),
          lines: filledRows.map((r) => ({ invoice_line_id: r.invoice_line_id, quantity: r.quantity })),
        }),
      });
      setSuccess(t('purchases.returns.success'));
      setSelectedInvoiceId('');
      setSelectedDetail(null);
      setDraftLines([makeReturnRow(0)]);
      setNotes('');
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportReturns = (mode: 'excel' | 'print') => {
    if (loading) return;
    const filtered = returns.filter((r) =>
      matchesDocumentStatusFilter((r as { status?: string }).status, returnStatusFilter)
    );
    const headers = [
      t('purchases.returns.number'),
      t('purchases.invoices.date'),
      t('purchases.returns.originalInvoice'),
      t('purchases.invoices.supplier'),
      t('purchases.returns.settlement'),
      t('purchases.invoices.total'),
      t('inventory.movements.journalEntry'),
    ];
    const rows = filtered.map((r) => [
      r.return_number,
      r.return_date,
      r.invoice_number,
      r.supplier_name,
      r.settlement_type === 'CASH' ? t('purchases.returns.settlementCash') : t('purchases.returns.settlementAp'),
      `${formatDecimalString(r.total_amount, true)} ${currencySymbol(r.currency)}`,
      r.journal_entry_number ?? '—',
    ]);
    if (mode === 'excel') exportTableToExcel('ledar-purchase-returns.csv', headers, rows);
    else printTableReport(t('purchases.returns.title'), session?.active_company?.name ?? t('brand.name'), headers, rows, dir);
  };

  const filteredReturns = useMemo(
    () => returns.filter((r) => matchesDocumentStatusFilter((r as { status?: string }).status, returnStatusFilter)),
    [returns, returnStatusFilter]
  );
  const returnsPag = useListPagination(filteredReturns, 25);
  const returnsTotalIqd = useMemo(
    () => filteredReturns.filter((r) => r.currency === 'IQD').reduce((s, r) => s + (Number(r.total_amount) || 0), 0),
    [filteredReturns]
  );

  return (
    <div className="sales-pro-view" data-testid="purchase-returns-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#d97706' }}>
            <RotateCcw size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('purchases.returns.title')}</h1>
          </div>
        </div>
        <div className="ref-toolbar">
          <DocumentStatusFilter
            value={returnStatusFilter}
            onChange={setReturnStatusFilter}
            cancelledCount={returns.filter((r) => ((r as { status?: string }).status || 'POSTED') === 'CANCELLED').length}
            testIdPrefix="purchase-returns"
            extraOptions={[{ value: 'POSTED', label: t('purchases.invoices.statuses.POSTED') }]}
          />
          <TableToolbarActions
            disabled={loading}
            onExportExcel={() => handleExportReturns('excel')}
            onPrintPdf={() => handleExportReturns('print')}
            testIdPrefix="purchase-returns"
          />
        </div>
      </div>

      <UnifiedSummaryCards
        testId="purchase-returns-kpi-strip"
        cards={[
          { label: t('kpiExtra.totalCount'), value: filteredReturns.length, icon: <RotateCcw size={18} />, tone: 'navy' },
          {
            label: t('kpiExtra.totalAmount'),
            value: `${formatDecimalString(String(returnsTotalIqd), true)} ${t('common.iqdShort')}`,
            icon: <CheckCircle2 size={18} />,
            tone: 'amber',
            valueColor: '#d97706',
          },
        ]}
      />

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}
      {void success}

      {canReturn && (
        <form className="ref-card ref-card-pad" style={{ marginBottom: 18 }} onSubmit={(e) => void handleSubmit(e)}>
          <div className="form-grid" style={{ gridTemplateColumns: '2fr 1fr 1fr' }}>
            <div className="field">
              <label>{t('purchases.returns.originalInvoice')} *</label>
              <SearchCombobox<PurchaseInvoiceSummary>
                items={invoices}
                selectedText={selectedInvoiceObj ? `${selectedInvoiceObj.invoice_number} — ${selectedInvoiceObj.supplier_name}` : ''}
                onSelect={(inv) => setSelectedInvoiceId(inv.id)}
                onClear={() => setSelectedInvoiceId('')}
                filterFn={(inv, q) =>
                  inv.invoice_number.toLowerCase().includes(q) ||
                  inv.supplier_name.toLowerCase().includes(q) ||
                  inv.supplier_invoice_number.toLowerCase().includes(q)
                }
                getKey={(inv) => inv.id}
                renderOption={(inv) => (
                  <div className="scb-opt">
                    <div className="scb-opt-top">
                      <span className="scb-opt-title" dir="ltr">{inv.invoice_number}</span>
                      <span>{inv.supplier_name}</span>
                    </div>
                    <div className="scb-opt-meta">
                      <span dir="ltr">{inv.invoice_date}</span>
                      <span dir="ltr">{t('purchases.invoices.total')}: {formatDecimalString(inv.total_amount, true)}</span>
                      <span dir="ltr" style={{ color: '#dc2626', fontWeight: 700 }}>
                        {t('purchases.invoices.remaining')}: {formatDecimalString(inv.remaining_amount, true)} {currencySymbol(inv.currency)}
                      </span>
                    </div>
                  </div>
                )}
                placeholder={t('purchases.search.invoicePlaceholder')}
                emptyText={t('sales.search.noResults')}
                testId="purchase-return-invoice-search"
              />
            </div>
            <div className="field">
              <label>{t('purchases.returns.settlement')}</label>
              <select
                className="select"
                value={settlementType}
                onChange={(e) => setSettlementType(e.target.value as 'CASH' | 'AP_DEBIT')}
              >
                <option value="CASH">{t('purchases.returns.settlementCash')}</option>
                <option value="AP_DEBIT">{t('purchases.returns.settlementAp')}</option>
              </select>
            </div>
            <div className="field">
              <label>{t('accounting.entry.description')}</label>
              <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>

          {selectedDetail && (
            <div className="table-wrap" style={{ marginTop: 12 }}>
              <table className="navy-table">
                <thead>
                  <tr>
                    <th style={{ minWidth: 260 }}>{t('inventory.name')}</th>
                    <th>{t('purchases.returns.returnableQty')}</th>
                    <th style={{ width: 165 }}>{t('purchases.returns.returnQty')}</th>
                    <th>{t('purchases.invoices.unitCost')}</th>
                    <th style={{ width: 48 }} />
                  </tr>
                </thead>
                <tbody>
                  {draftLines.map((row, idx) => {
                    const invLine = linesById[row.invoice_line_id];
                    const isBlank = !row.invoice_line_id && idx === draftLines.length - 1;
                    const maxAllowed = invLine
                      ? Math.min(Number(invLine.returnable_quantity), Number(invLine.available_in_warehouse))
                      : 0;
                    return (
                      <tr key={row.key} data-testid={`purchase-return-row-${idx}`}>
                        <td>
                          <SearchCombobox<PurchaseInvoiceDetail['lines'][number]>
                            items={returnableLines}
                            selectedText={invLine ? `${invLine.product_name} (${invLine.product_code})` : ''}
                            onSelect={(l) => updateRow(row.key, { invoice_line_id: l.id, quantity: '1' })}
                            onClear={() => updateRow(row.key, { invoice_line_id: '' })}
                            filterFn={(l, q) =>
                              l.product_name.toLowerCase().includes(q) || l.product_code.toLowerCase().includes(q)
                            }
                            getKey={(l) => l.id}
                            renderOption={(l) => (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                <ProductThumbnail src={l.product_image_url} name={l.product_name} size="xs" />
                                <div className="scb-opt" style={{ flex: 1, minWidth: 0 }}>
                                  <div className="scb-opt-top">
                                    <span className="scb-opt-title">{l.product_name}</span>
                                    <span className="scb-opt-code" dir="ltr">{l.product_code}</span>
                                  </div>
                                  <div className="scb-opt-meta">
                                    <span>{t('purchases.returns.returnableQty')}: <strong dir="ltr">{formatDecimalString(l.returnable_quantity, true)}</strong></span>
                                    <span dir="ltr">{formatDecimalString(l.unit_cost, true)} {currencySymbol(selectedDetail.currency)}</span>
                                  </div>
                                </div>
                              </div>
                            )}
                            placeholder={t('purchases.search.productPlaceholder')}
                            emptyText={t('sales.search.noResults')}
                            testId={`purchase-return-product-${idx}`}
                          />
                        </td>
                        <td dir="ltr" className="num-cell">
                          {invLine ? formatDecimalString(invLine.returnable_quantity, true) : '—'}
                        </td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            <button
                              type="button"
                              className="btn-ref-outline"
                              style={{ padding: '4px 6px', minWidth: 28 }}
                              disabled={!invLine}
                              onClick={() => updateRow(row.key, { quantity: String(Math.max(1, Number(row.quantity) - 1)) })}
                            >
                              <Minus size={12} />
                            </button>
                            <input
                              type="number"
                              step="any"
                              min="0"
                              max={maxAllowed || undefined}
                              className="input"
                              dir="ltr"
                              style={{ textAlign: 'center', padding: '6px 6px' }}
                              disabled={!invLine}
                              value={row.quantity}
                              onChange={(e) => updateRow(row.key, { quantity: e.target.value })}
                              data-testid={`purchase-return-qty-${idx}`}
                            />
                            <button
                              type="button"
                              className="btn-ref-outline"
                              style={{ padding: '4px 6px', minWidth: 28 }}
                              disabled={!invLine}
                              onClick={() => updateRow(row.key, { quantity: String(Number(row.quantity) + 1) })}
                            >
                              <Plus size={12} />
                            </button>
                          </div>
                        </td>
                        <td dir="ltr" className="num-cell">
                          {invLine ? formatDecimalString(invLine.unit_cost, true) : '—'}
                        </td>
                        <td>
                          {!isBlank && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ color: '#dc2626' }}
                              onClick={() => removeRow(row.key)}
                            >
                              <Trash2 size={15} />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div style={{ marginTop: 14, display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="submit"
              className="btn-ref-teal"
              disabled={submitting || !selectedInvoiceId || filledRows.length === 0}
              data-testid="submit-purchase-return-btn"
            >
              <RotateCcw size={15} />
              <span>{t('purchases.returns.submit')}</span>
            </button>
          </div>
        </form>
      )}

      {/* Returns History Table */}
      <div className="ref-card">
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('purchases.returns.number')}</th>
                <th>{t('purchases.invoices.date')}</th>
                <th>{t('purchases.returns.originalInvoice')}</th>
                <th>{t('purchases.invoices.supplier')}</th>
                <th>{t('purchases.returns.settlement')}</th>
                <th>{t('purchases.invoices.total')}</th>
                <th>{t('inventory.movements.journalEntry')}</th>
                <th>{t('tableActions.column')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 20 }}>{t('common.loading')}</td></tr>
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
                    <td style={{ fontWeight: 700, color: '#0b2142' }}>{r.supplier_name}</td>
                    <td>
                      <span className={`pill-badge ${r.settlement_type === 'CASH' ? 'pill-green' : 'pill-blue'}`}>
                        {r.settlement_type === 'CASH'
                          ? t('purchases.returns.settlementCash')
                          : t('purchases.returns.settlementAp')}
                      </span>
                    </td>
                    <td dir="ltr" className="num-cell" style={{ fontWeight: 700 }}>
                      {formatDecimalString(r.total_amount, true)} {currencySymbol(r.currency)}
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
                        rowTestId={r.return_number}
                        actions={[
                          {
                            key: 'view',
                            label: t('tableActions.view'),
                            icon: <Eye size={14} />,
                            tone: 'navy',
                            onClick: () => onOpenInvoice?.(r.invoice_id, r.invoice_number),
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
                                `${t('purchases.returns.title')} ${r.return_number}`,
                                session?.active_company?.name ?? t('brand.name'),
                                [t('purchases.returns.number'), t('purchases.invoices.date'), t('purchases.returns.originalInvoice'), t('purchases.invoices.supplier'), t('purchases.returns.settlement'), t('purchases.invoices.total')],
                                [[r.return_number, r.return_date, r.invoice_number, r.supplier_name, r.settlement_type === 'CASH' ? t('purchases.returns.settlementCash') : t('purchases.returns.settlementAp'), `${formatDecimalString(r.total_amount, true)} ${currencySymbol(r.currency)}`]],
                                dir
                              ),
                          },
                          {
                            key: 'whatsapp',
                            label: t('sales.invoices.whatsapp'),
                            icon: <MessageCircle size={14} />,
                            tone: 'green',
                            onClick: () => {
                              const amtText = r.currency === 'USD' ? `$${formatDecimalString(r.total_amount, true)}` : `${formatDecimalString(r.total_amount, true)} ${t('common.iqdShort')}`;
                              const msg = `${session?.active_company?.name ?? t('brand.name')}\n${t('purchases.returns.title')}: ${r.return_number}\n${t('purchases.invoices.supplier')}: ${r.supplier_name}\n${t('purchases.invoices.date')}: ${r.return_date}\n${t('purchases.invoices.total')}: ${amtText}`;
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
                  <span className={`pill-badge ${r.settlement_type === 'CASH' ? 'pill-green' : 'pill-blue'}`}>
                    {r.settlement_type === 'CASH' ? t('purchases.returns.settlementCash') : t('purchases.returns.settlementAp')}
                  </span>
                </div>
                <div className="mobile-card-title">{r.supplier_name}</div>
                <div className="mobile-card-grid">
                  <div><span>{t('purchases.invoices.date')}</span><strong dir="ltr">{r.return_date}</strong></div>
                  <div><span>{t('purchases.returns.originalInvoice')}</span><strong dir="ltr">{r.invoice_number}</strong></div>
                  <div><span>{t('purchases.invoices.total')}</span><strong dir="ltr">{formatDecimalString(r.total_amount, true)} {currencySymbol(r.currency)}</strong></div>
                  <div><span>{t('inventory.movements.journalEntry')}</span><strong dir="ltr">{r.journal_entry_number ?? '—'}</strong></div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                  <RowActions
                    rowTestId={`mob-${r.return_number}`}
                    actions={[
                      { key: 'view', label: t('tableActions.view'), icon: <Eye size={14} />, tone: 'navy', onClick: () => onOpenInvoice?.(r.invoice_id, r.invoice_number) },
                      { key: 'je', label: t('tableActions.openJournal'), icon: <BookOpen size={14} />, tone: 'teal', hidden: !r.journal_entry_id, onClick: () => r.journal_entry_id && onOpenJournalEntry?.(r.journal_entry_id, r.journal_entry_number ?? undefined) },
                      { key: 'print', label: t('tableActions.printPdf'), icon: <Printer size={14} />, tone: 'blue', onClick: () => printTableReport(`${t('purchases.returns.title')} ${r.return_number}`, session?.active_company?.name ?? t('brand.name'), [t('purchases.returns.number'), t('purchases.invoices.date'), t('purchases.returns.originalInvoice'), t('purchases.invoices.supplier'), t('purchases.returns.settlement'), t('purchases.invoices.total')], [[r.return_number, r.return_date, r.invoice_number, r.supplier_name, r.settlement_type === 'CASH' ? t('purchases.returns.settlementCash') : t('purchases.returns.settlementAp'), `${formatDecimalString(r.total_amount, true)} ${currencySymbol(r.currency)}`]], dir) },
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
          testId="purchase-returns-pagination"
        />
      </div>
    </div>
  );
};

// ==========================================
// 2. Supplier Payments View
// ==========================================
export const SupplierPaymentsView: React.FC<PurchasesSubViewProps> = ({
  onOpenInvoice,
  onOpenJournalEntry,
}) => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canPay = hasPermission('purchases.payment');

  const [payments, setPayments] = useState<SupplierPaymentItem[]>([]);
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('ACTIVE');
  const [invoices, setInvoices] = useState<PurchaseInvoiceSummary[]>([]);
  const [supplierFilter, setSupplierFilter] = useState('');
  const [invoiceId, setInvoiceId] = useState('');
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [lastPayment, setLastPayment] = useState<SupplierPaymentItem | null>(null);
  const [printModal, setPrintModal] = useState<{ title: string; preview: string; print: string } | null>(null);

  const openPaymentPrint = (p: SupplierPaymentItem) => {
    const docs = buildVoucherPrintDocs(
      'payment',
      {
        voucher_number: p.payment_number,
        voucher_date: p.payment_date,
        branch_name: session?.active_branch?.name || '',
        voucher_type: t('printStudio.vouchers.types.payment'),
        party_name: p.supplier_name,
        invoice_number: p.invoice_number || '',
        cashbox_name: t('treasury.defaultCashboxLabel'),
        payment_method: t('printStudio.payCash'),
        amount: p.amount,
        currency: p.currency,
        description: p.notes || '',
      },
      session?.active_company?.name ?? t('brand.name'),
      dir
    );
    setPrintModal({
      title: `${t('printStudio.vouchers.types.payment')} — ${p.payment_number}`,
      preview: docs.preview,
      print: docs.print,
    });
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [payRes, invRes] = await Promise.all([
        apiRequest<{ payments: SupplierPaymentItem[] }>('/api/v1/purchases/payments/'),
        apiRequest<{ invoices: PurchaseInvoiceSummary[] }>('/api/v1/purchases/invoices/'),
      ]);
      setPayments(payRes.payments);
      setInvoices(invRes.invoices.filter((i) => Number(i.remaining_amount) > 0 && i.status !== 'CANCELLED' && i.status !== 'DRAFT'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const supplierNames = useMemo(
    () => Array.from(new Set([...invoices.map((i) => i.supplier_name), ...payments.map((p) => p.supplier_name)])).sort(),
    [invoices, payments]
  );

  const filteredInvoices = useMemo(() => {
    if (!supplierFilter.trim()) return invoices;
    const q = supplierFilter.trim().toLowerCase();
    return invoices.filter((i) => i.supplier_name.toLowerCase().includes(q));
  }, [invoices, supplierFilter]);

  const selectedPaymentInvoice = useMemo(
    () => invoices.find((i) => i.id === invoiceId) ?? null,
    [invoices, invoiceId]
  );

  const handleSelectInvoice = (id: string) => {
    setInvoiceId(id);
    const found = invoices.find((i) => i.id === id);
    if (found) {
      setSupplierFilter(found.supplier_name);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!amount || (!invoiceId && !supplierFilter.trim())) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const created = await apiRequest<SupplierPaymentItem>('/api/v1/purchases/payments/', {
        method: 'POST',
        body: JSON.stringify({
          invoice_id: invoiceId || null,
          supplier_name: supplierFilter.trim(),
          amount,
          notes: notes.trim(),
        }),
      });
      setLastPayment(created || null);
      if (created) {
        emitToast({
          kind: 'success',
          title: 'تم حفظ سند الصرف وترحيله',
          message: `${created.payment_number} — ${created.supplier_name} — ${formatDecimalString(created.amount, true)} ${currencySymbol(created.currency)}`,
          action: {
            label: t('printStudio.vouchers.printVoucherBtn'),
            onClick: () => openPaymentPrint(created),
          },
        });
      }
      setInvoiceId('');
      setAmount('');
      setNotes('');
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportPayments = (mode: 'excel' | 'print') => {
    if (loading) return;
    const filtered = payments.filter((p) =>
      matchesDocumentStatusFilter((p as { status?: string }).status, paymentStatusFilter)
    );
    const headers = [
      t('purchases.payments.number'),
      t('purchases.invoices.date'),
      t('purchases.returns.originalInvoice'),
      t('purchases.invoices.supplier'),
      t('purchases.payments.amount'),
      t('inventory.movements.journalEntry'),
    ];
    const rows = filtered.map((p) => [
      p.payment_number,
      p.payment_date,
      p.invoice_number ?? '—',
      p.supplier_name,
      `${formatDecimalString(p.amount, true)} ${currencySymbol(p.currency)}`,
      p.journal_entry_number ?? '—',
    ]);
    if (mode === 'excel') exportTableToExcel('ledar-supplier-payments.csv', headers, rows);
    else printTableReport(t('purchases.payments.title'), session?.active_company?.name ?? t('brand.name'), headers, rows, dir);
  };

  const filteredPayments = useMemo(
    () => payments.filter((p) => matchesDocumentStatusFilter((p as { status?: string }).status, paymentStatusFilter)),
    [payments, paymentStatusFilter]
  );
  const paymentsPag = useListPagination(filteredPayments, 25);
  const paymentsTotals = useMemo(() => {
    let iqd = 0;
    let usd = 0;
    for (const p of filteredPayments) {
      if (p.currency === 'USD') usd += Number(p.amount) || 0;
      else iqd += Number(p.amount) || 0;
    }
    return { iqd, usd };
  }, [filteredPayments]);

  return (
    <div className="sales-pro-view" data-testid="supplier-payments-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#059669' }}>
            <CheckCircle2 size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('purchases.payments.title')}</h1>
          </div>
        </div>
        <div className="ref-toolbar">
          <DocumentStatusFilter
            value={paymentStatusFilter}
            onChange={setPaymentStatusFilter}
            cancelledCount={payments.filter((p) => ((p as { status?: string }).status || 'POSTED') === 'CANCELLED').length}
            testIdPrefix="supplier-payments"
            extraOptions={[{ value: 'POSTED', label: t('purchases.invoices.statuses.POSTED') }]}
          />
          <TableToolbarActions
            onExportExcel={() => handleExportPayments('excel')}
            onPrintPdf={() => handleExportPayments('print')}
            testIdPrefix="supplier-payments"
          />
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}
      {void success}
      {void lastPayment}

      <UnifiedSummaryCards
        testId="supplier-payments-kpi-strip"
        cards={[
          { label: t('kpiExtra.totalCount'), value: filteredPayments.length, icon: <BookOpen size={18} />, tone: 'navy' },
          {
            label: `${t('kpiExtra.totalAmount')} (${t('common.iqdShort')})`,
            value: `${formatDecimalString(String(paymentsTotals.iqd), true)} ${t('common.iqdShort')}`,
            icon: <CheckCircle2 size={18} />,
            tone: 'emerald',
            valueColor: '#059669',
          },
          ...(paymentsTotals.usd > 0
            ? [
                {
                  label: `${t('kpiExtra.totalAmount')} ($)`,
                  value: `${formatDecimalString(String(paymentsTotals.usd), true)} $`,
                  icon: <CheckCircle2 size={18} />,
                  tone: 'teal' as const,
                },
              ]
            : []),
        ]}
      />

      {canPay && (
        <form className="ref-card ref-card-pad" style={{ marginBottom: 18 }} onSubmit={(e) => void handleSubmit(e)}>
          <div className="form-grid" style={{ gridTemplateColumns: '1.3fr 1.5fr 1fr 1.2fr' }}>
            <div className="field">
              <label>{t('purchases.invoices.supplier')}</label>
              <SearchCombobox<string>
                items={supplierNames}
                selectedText={supplierFilter}
                onSelect={(val) => setSupplierFilter(val)}
                onFreeTextChange={(txt) => setSupplierFilter(txt)}
                onClear={() => {
                  setSupplierFilter('');
                  setInvoiceId('');
                }}
                filterFn={(item, q) => item.toLowerCase().includes(q)}
                getKey={(item) => item}
                renderOption={(item) => <div className="scb-opt-title">{item}</div>}
                placeholder={t('purchases.search.supplierPlaceholder')}
                emptyText={t('sales.search.noResults')}
                testId="payment-supplier-search"
              />
            </div>
            <div className="field">
              <label>{t('purchases.returns.originalInvoice')}</label>
              <SearchCombobox<PurchaseInvoiceSummary>
                items={filteredInvoices}
                selectedText={selectedPaymentInvoice ? `${selectedPaymentInvoice.invoice_number} — ${selectedPaymentInvoice.supplier_name}` : ''}
                onSelect={(inv) => handleSelectInvoice(inv.id)}
                onClear={() => setInvoiceId('')}
                filterFn={(inv, q) =>
                  inv.invoice_number.toLowerCase().includes(q) ||
                  inv.supplier_name.toLowerCase().includes(q) ||
                  inv.supplier_invoice_number.toLowerCase().includes(q)
                }
                getKey={(inv) => inv.id}
                renderOption={(inv) => (
                  <div className="scb-opt">
                    <div className="scb-opt-top">
                      <span className="scb-opt-title" dir="ltr">{inv.invoice_number}</span>
                      <span>{inv.supplier_name}</span>
                    </div>
                    <div className="scb-opt-meta">
                      <span dir="ltr">{inv.invoice_date}</span>
                      <span dir="ltr" style={{ color: '#dc2626', fontWeight: 700 }}>
                        {t('purchases.invoices.remaining')}: {formatDecimalString(inv.remaining_amount, true)} {currencySymbol(inv.currency)}
                      </span>
                    </div>
                  </div>
                )}
                placeholder={t('purchases.search.invoicePlaceholder')}
                emptyText={t('sales.search.noResults')}
                testId="payment-invoice-search"
              />
            </div>
            <div className="field">
              <label>{t('purchases.payments.amount')} *</label>
              <MoneyInput
                className="input"
                currency={selectedPaymentInvoice?.currency ?? 'IQD'}
                value={amount}
                onValueChange={setAmount}
                data-testid="payment-amount-input"
              />
            </div>
            <div className="field">
              <label>{t('accounting.entry.description')}</label>
              <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>

          <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="submit"
              className="btn-ref-teal"
              disabled={submitting || !amount || (!invoiceId && !supplierFilter.trim())}
              data-testid="submit-supplier-payment-btn"
            >
              <CheckCircle2 size={15} />
              <span>{t('purchases.payments.submit')}</span>
            </button>
          </div>
        </form>
      )}

      {/* Payments Table */}
      <div className="ref-card">
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('purchases.payments.number')}</th>
                <th>{t('purchases.invoices.date')}</th>
                <th>{t('purchases.returns.originalInvoice')}</th>
                <th>{t('purchases.invoices.supplier')}</th>
                <th>{t('purchases.payments.amount')}</th>
                <th>{t('inventory.movements.journalEntry')}</th>
                <th>{t('tableActions.column')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} style={{ textAlign: 'center', padding: 20 }}>{t('common.loading')}</td></tr>
              ) : filteredPayments.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: 20, color: 'var(--ledar-muted)' }}>
                    {paymentStatusFilter === 'CANCELLED' ? t('common.noCancelledDocs') : t('common.noData')}
                  </td>
                </tr>
              ) : (
                paymentsPag.pageItems.map((p) => (
                  <tr key={p.id}>
                    <td><span className="pill-doc" dir="ltr">{p.payment_number}</span></td>
                    <td dir="ltr">{p.payment_date}</td>
                    <td dir="ltr">{p.invoice_number ?? '—'}</td>
                    <td style={{ fontWeight: 700, color: '#0b2142' }}>{p.supplier_name}</td>
                    <td dir="ltr" className="num-cell" style={{ color: '#059669', fontWeight: 700 }}>
                      {formatDecimalString(p.amount, true)} {currencySymbol(p.currency)}
                    </td>
                    <td>
                      {p.journal_entry_number && p.journal_entry_id ? (
                        <button
                          type="button"
                          className="pill-badge pill-green"
                          style={{ border: 'none', cursor: 'pointer' }}
                          dir="ltr"
                          onClick={() => onOpenJournalEntry?.(p.journal_entry_id!, p.journal_entry_number!)}
                        >
                          {p.journal_entry_number}
                        </button>
                      ) : p.journal_entry_number ? (
                        <span className="pill-badge pill-green" dir="ltr">{p.journal_entry_number}</span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>
                      <RowActions
                        rowTestId={p.payment_number}
                        actions={[
                          {
                            key: 'view',
                            label: t('tableActions.view'),
                            icon: <Eye size={14} />,
                            tone: 'navy',
                            hidden: !p.invoice_id,
                            onClick: () => p.invoice_id && onOpenInvoice?.(p.invoice_id, p.invoice_number ?? p.payment_number),
                          },
                          {
                            key: 'je',
                            label: t('tableActions.openJournal'),
                            icon: <BookOpen size={14} />,
                            tone: 'teal',
                            hidden: !p.journal_entry_id,
                            onClick: () =>
                              p.journal_entry_id &&
                              onOpenJournalEntry?.(p.journal_entry_id, p.journal_entry_number ?? undefined),
                          },
                          {
                            key: 'print',
                            label: t('printStudio.vouchers.printVoucherBtn'),
                            icon: <Printer size={14} />,
                            tone: 'blue',
                            onClick: () => openPaymentPrint(p),
                          },
                          {
                            key: 'whatsapp',
                            label: t('sales.invoices.whatsapp'),
                            icon: <MessageCircle size={14} />,
                            tone: 'green',
                            onClick: () => {
                              const amtText = p.currency === 'USD' ? `$${formatDecimalString(p.amount, true)}` : `${formatDecimalString(p.amount, true)} ${t('common.iqdShort')}`;
                              const msg = `${session?.active_company?.name ?? t('brand.name')}\n${t('purchases.payments.title')}: ${p.payment_number}\n${t('purchases.invoices.supplier')}: ${p.supplier_name}\n${t('purchases.invoices.date')}: ${p.payment_date}\n${t('purchases.payments.amount')}: ${amtText}`;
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
          ) : filteredPayments.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 20, color: '#64748b' }}>
              {paymentStatusFilter === 'CANCELLED' ? t('common.noCancelledDocs') : t('common.noData')}
            </div>
          ) : (
            paymentsPag.pageItems.map((p) => (
              <div key={p.id} className="mobile-data-card">
                <div className="mobile-card-top">
                  <span className="pill-doc" dir="ltr">{p.payment_number}</span>
                  <strong dir="ltr" style={{ color: '#059669' }}>{formatDecimalString(p.amount, true)} {currencySymbol(p.currency)}</strong>
                </div>
                <div className="mobile-card-title">{p.supplier_name}</div>
                <div className="mobile-card-grid">
                  <div><span>{t('purchases.invoices.date')}</span><strong dir="ltr">{p.payment_date}</strong></div>
                  <div><span>{t('purchases.returns.originalInvoice')}</span><strong dir="ltr">{p.invoice_number ?? '—'}</strong></div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                  <RowActions
                    rowTestId={`mob-${p.payment_number}`}
                    actions={[
                      { key: 'view', label: t('tableActions.view'), icon: <Eye size={14} />, tone: 'navy', hidden: !p.invoice_id, onClick: () => p.invoice_id && onOpenInvoice?.(p.invoice_id, p.invoice_number ?? p.payment_number) },
                      { key: 'je', label: t('tableActions.openJournal'), icon: <BookOpen size={14} />, tone: 'teal', hidden: !p.journal_entry_id, onClick: () => p.journal_entry_id && onOpenJournalEntry?.(p.journal_entry_id, p.journal_entry_number ?? undefined) },
                      { key: 'print', label: t('printStudio.vouchers.printVoucherBtn'), icon: <Printer size={14} />, tone: 'blue', onClick: () => openPaymentPrint(p) },
                    ]}
                  />
                </div>
              </div>
            ))
          )}
        </div>
        <ListPagination
          page={paymentsPag.page}
          pageSize={paymentsPag.pageSize}
          totalItems={paymentsPag.totalItems}
          totalPages={paymentsPag.totalPages}
          startIndex={paymentsPag.startIndex}
          endIndex={paymentsPag.endIndex}
          onPageChange={paymentsPag.setPage}
          onPageSizeChange={paymentsPag.setPageSize}
          testId="supplier-payments-pagination"
        />
      </div>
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
