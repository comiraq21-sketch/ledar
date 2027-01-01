import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  Calendar,
  CheckCircle2,
  Coins,
  MapPin,
  MessageCircle,
  Printer,
  Receipt,
  RotateCcw,
  User,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { SalesInvoiceItem } from '../../api/types';
import { PrintDocumentModal } from '../../components/PrintDocumentModal';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { buildVoucherPrintDocs } from '../../utils/voucherPrintRenderer';
import { formatDecimalString } from '../accounting/formatters';
import { PrintInvoiceModal } from './PrintInvoiceModal';

import { currencySymbol } from '../../utils/currency';
interface SalesInvoiceDetailViewProps {
  invoiceId: string;
  onBack: () => void;
  onOpenJournalEntry?: (entryId: string, label?: string) => void;
}

export const SalesInvoiceDetailView: React.FC<SalesInvoiceDetailViewProps> = ({
  invoiceId,
  onBack,
  onOpenJournalEntry,
}) => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canViewPrices = hasPermission('sales.view_prices');
  const canCancel = hasPermission('sales.return_cancel');
  const canPost = hasPermission('sales.manage');

  const [invoice, setInvoice] = useState<SalesInvoiceItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [printMode, setPrintMode] = useState<'A4' | 'THERMAL' | null>(null);
  const [voucherPrintModal, setVoucherPrintModal] = useState<{ title: string; preview: string; print: string } | null>(null);
  const [returnOpen, setReturnOpen] = useState(false);
  const [returnSettlement, setReturnSettlement] = useState<'CASH' | 'AR_CREDIT'>('CASH');
  const [returnQtyMap, setReturnQtyMap] = useState<Record<string, string>>({});
  const [returnBusy, setReturnBusy] = useState(false);

  const handleSubmitReturnFromDetail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoice) return;
    const lines = invoice.lines
      .filter((l) => Number(returnQtyMap[l.id] || '0') > 0)
      .map((l) => ({ invoice_line_id: l.id, quantity: (returnQtyMap[l.id] || '0').trim() }));
    if (lines.length === 0) return;
    setReturnBusy(true);
    setError(null);
    try {
      await apiRequest('/api/v1/sales/returns/', {
        method: 'POST',
        body: {
          invoice_id: invoice.id,
          return_date: new Date().toISOString().slice(0, 10),
          settlement_type: returnSettlement,
          lines,
        },
      });
      setReturnOpen(false);
      setReturnQtyMap({});
      await loadInvoice();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setReturnBusy(false);
    }
  };

  const loadInvoice = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setInvoice(await apiRequest<SalesInvoiceItem>(`/api/v1/sales/invoices/${invoiceId}/`));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [invoiceId, t]);

  useEffect(() => {
    void loadInvoice();
  }, [loadInvoice]);

  const handlePost = async () => {
    if (!invoice) return;
    setBusy(true);
    setError(null);
    try {
      setInvoice(await apiRequest<SalesInvoiceItem>(`/api/v1/sales/invoices/${invoice.id}/post/`, { method: 'POST' }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    if (!invoice || !window.confirm(t('sales.invoices.confirmCancel'))) return;
    setBusy(true);
    setError(null);
    try {
      setInvoice(await apiRequest<SalesInvoiceItem>(`/api/v1/sales/invoices/${invoice.id}/cancel/`, { method: 'POST' }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <div className="ref-card ref-card-pad">{t('common.loading')}</div>;
  if (!invoice) return <div className="ref-card ref-card-pad alert alert-error">{error ?? t('common.error')}</div>;

  const statusCls =
    invoice.status === 'POSTED'
      ? 'pill-green'
      : invoice.status === 'DRAFT'
      ? 'pill-amber'
      : invoice.status === 'PARTIALLY_RETURNED'
      ? 'pill-blue'
      : 'pill-red';

  const whatsappMessage = t('sales.invoices.whatsappText', {
    number: invoice.invoice_number,
    company: session?.active_company?.name ?? t('brand.name'),
    total: formatDecimalString(invoice.total_amount, true),
    remaining: formatDecimalString(invoice.remaining_amount, true),
    currency: invoice.currency,
  });
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(whatsappMessage)}`;

  return (
    <div data-testid="sales-invoice-detail-view">
      <div className="ref-page-header">
        <div>
          <div className="ref-page-title-row">
            <h1 className="ref-page-title">
              {t('sales.print.invoiceTitle')} <span dir="ltr">{invoice.invoice_number}</span>
            </h1>
            <span className={`pill-badge ${statusCls}`}>
              {t(`sales.invoices.statuses.${invoice.status}`)}
            </span>
          </div>
        </div>

        <div className="ref-toolbar">
          <button type="button" className="btn-ref-outline" onClick={onBack}>
            <ArrowLeft size={15} />
            <span>{t('common.back')}</span>
          </button>

          {canCancel && (invoice.status === 'POSTED' || invoice.status === 'PARTIALLY_RETURNED') && (
            <button
              type="button"
              className="btn-ref-outline"
              style={{ color: '#d97706', borderColor: '#f59e0b' }}
              onClick={() => {
                const initQty: Record<string, string> = {};
                for (const l of invoice.lines) {
                  initQty[l.id] = formatDecimalString(l.quantity, true).replace(/,/g, '');
                }
                setReturnQtyMap(initQty);
                setReturnSettlement(Number(invoice.remaining_amount || 0) > 0 ? 'AR_CREDIT' : 'CASH');
                setReturnOpen(true);
              }}
              data-testid="detail-create-return-btn"
            >
              <ArrowRightLeft size={15} />
              <span>{t('tableActions.createReturn')}</span>
            </button>
          )}

          {canViewPrices && (
            <>
              <button
                type="button"
                className="btn-ref-outline"
                onClick={() => setPrintMode('A4')}
                data-testid="print-a4-btn"
              >
                <Printer size={15} />
                <span>{t('sales.invoices.printA4')}</span>
              </button>
              <button
                type="button"
                className="btn-ref-outline"
                onClick={() => setPrintMode('THERMAL')}
                data-testid="print-thermal-btn"
              >
                <Receipt size={15} />
                <span>{t('sales.invoices.printThermal')}</span>
              </button>
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-ref-outline"
                style={{ textDecoration: 'none', color: '#059669', borderColor: '#10b981' }}
                data-testid="whatsapp-share-btn"
              >
                <MessageCircle size={15} />
                <span>{t('sales.invoices.whatsapp')}</span>
              </a>
            </>
          )}

          {canPost && invoice.status === 'DRAFT' && (
            <button type="button" className="btn-ref-teal" disabled={busy} onClick={() => void handlePost()}>
              <CheckCircle2 size={15} />
              <span>{t('sales.invoices.postInvoice')}</span>
            </button>
          )}

          {canCancel && invoice.status === 'POSTED' && (
            <button type="button" className="btn-ref-outline" disabled={busy} onClick={() => void handleCancel()}>
              <RotateCcw size={15} />
              <span>{t('sales.invoices.cancelInvoice')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Cancellation Details Banner (read-only) */}
      {invoice.status === 'CANCELLED' && (() => {
        const ci = (invoice as SalesInvoiceItem & {
          cancellation_info?: {
            cancelled_by: string;
            cancelled_at: string;
            reason: string;
            reversal_entry_id?: string | null;
            reversal_entry_number?: string | null;
          } | null;
        }).cancellation_info;
        return (
          <div
            className="ref-card ref-card-pad"
            style={{
              marginBottom: 16,
              border: '1px solid #fecaca',
              background: '#fef2f2',
              color: '#991b1b',
            }}
            data-testid="sales-invoice-cancellation-banner"
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: 14 }}>
                <span className="pill-badge pill-red">{t('sales.invoices.statuses.CANCELLED')}</span>
                <span>{t('invoices.cancellationDetails')}</span>
              </div>
              {ci?.reversal_entry_id && onOpenJournalEntry && (
                <button
                  type="button"
                  className="pill-doc"
                  style={{ border: 'none', cursor: 'pointer' }}
                  onClick={() => onOpenJournalEntry(ci.reversal_entry_id!, ci.reversal_entry_number ?? undefined)}
                >
                  {t('invoices.reversalEntry')}: {ci.reversal_entry_number}
                </button>
              )}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, marginTop: 10, fontSize: 13 }}>
              <span><strong>{t('invoices.cancelledBy')}:</strong> {ci?.cancelled_by || '—'}</span>
              <span><strong>{t('invoices.cancelledAt')}:</strong> <span dir="ltr">{ci?.cancelled_at || '—'}</span></span>
              {ci?.reason && <span><strong>{t('vouchers.reason')}:</strong> {ci.reason}</span>}
            </div>
          </div>
        );
      })()}

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}

      {/* Metadata Card */}
      <div className="ref-card" style={{ marginBottom: 18 }}>
        <div className="meta-strip">
          <div>
            <div className="meta-item-label"><User size={13} color="#0d9488" /> {t('sales.invoices.customer')}</div>
            <div className="meta-item-value">{invoice.customer_name}</div>
          </div>
          <div>
            <div className="meta-item-label"><MapPin size={13} color="#0d9488" /> {t('sales.invoices.branch')}</div>
            <div className="meta-item-value">{invoice.branch_name} — {invoice.warehouse_name}</div>
          </div>
          <div>
            <div className="meta-item-label"><Calendar size={13} color="#0d9488" /> {t('sales.invoices.date')}</div>
            <div className="meta-item-value" dir="ltr">{invoice.invoice_date}</div>
          </div>
          <div>
            <div className="meta-item-label"><Coins size={13} color="#0d9488" /> {t('accounting.entry.currency')}</div>
            <div className="meta-item-value" dir="ltr">{invoice.currency === 'USD' ? '$' : t('common.iqdShort')}</div>
          </div>
          {invoice.journal_entry_number && (
            <div>
              <div className="meta-item-label">{t('inventory.movements.journalEntry')}</div>
              <div className="meta-item-value">
                <button
                  type="button"
                  className="pill-doc"
                  style={{ border: 'none', cursor: 'pointer' }}
                  onClick={() => invoice.journal_entry_id && onOpenJournalEntry?.(invoice.journal_entry_id, invoice.journal_entry_number ?? undefined)}
                >
                  {invoice.journal_entry_number}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Lines Table */}
      <div className="ref-card" style={{ marginBottom: 18 }}>
        <div className="table-wrap" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>#</th>
                <th>{t('inventory.code')}</th>
                <th>{t('inventory.name')}</th>
                <th>{t('sales.invoices.unit')}</th>
                <th>{t('sales.invoices.qty')}</th>
                {canCancel && (invoice.status === 'POSTED' || invoice.status === 'PARTIALLY_RETURNED') && (
            <button
              type="button"
              className="btn-ref-outline"
              style={{ color: '#d97706', borderColor: '#f59e0b' }}
              onClick={() => {
                const initQty: Record<string, string> = {};
                for (const l of invoice.lines) {
                  initQty[l.id] = formatDecimalString(l.quantity, true).replace(/,/g, '');
                }
                setReturnQtyMap(initQty);
                setReturnSettlement(Number(invoice.remaining_amount || 0) > 0 ? 'AR_CREDIT' : 'CASH');
                setReturnOpen(true);
              }}
              data-testid="detail-create-return-btn"
            >
              <ArrowRightLeft size={15} />
              <span>{t('tableActions.createReturn')}</span>
            </button>
          )}

          {canViewPrices && (
                  <>
                    <th>{t('sales.invoices.unitPrice')}</th>
                    <th>{t('sales.invoices.lineDiscount')}</th>
                    <th>{t('sales.invoices.lineTotal')}</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {invoice.lines.map((l, idx) => (
                <tr key={l.id}>
                  <td>{idx + 1}</td>
                  <td><span className="pill-doc" dir="ltr">{l.product_code}</span></td>
                  <td style={{ fontWeight: 700, color: '#0b2142' }}>{l.product_name}</td>
                  <td>{l.uom_name || '—'}</td>
                  <td dir="ltr" className="num-cell">{formatDecimalString(l.quantity, true)}</td>
                  {canCancel && (invoice.status === 'POSTED' || invoice.status === 'PARTIALLY_RETURNED') && (
            <button
              type="button"
              className="btn-ref-outline"
              style={{ color: '#d97706', borderColor: '#f59e0b' }}
              onClick={() => {
                const initQty: Record<string, string> = {};
                for (const l of invoice.lines) {
                  initQty[l.id] = formatDecimalString(l.quantity, true).replace(/,/g, '');
                }
                setReturnQtyMap(initQty);
                setReturnSettlement(Number(invoice.remaining_amount || 0) > 0 ? 'AR_CREDIT' : 'CASH');
                setReturnOpen(true);
              }}
              data-testid="detail-create-return-btn"
            >
              <ArrowRightLeft size={15} />
              <span>{t('tableActions.createReturn')}</span>
            </button>
          )}

          {canViewPrices && (
                    <>
                      <td dir="ltr" className="num-cell">{formatDecimalString(l.unit_price, true)}</td>
                      <td dir="ltr" className="num-cell">{formatDecimalString(l.line_discount, true)}</td>
                      <td dir="ltr" className="num-cell">{formatDecimalString(l.line_total, true)}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Adjustment Vouchers (Discount / Allowance impact) */}
      {canViewPrices && Array.isArray((invoice as { adjustment_vouchers?: Array<{ id: string; voucher_number: string; voucher_kind: string; voucher_date: string; amount: string; currency: string; balance_direction: string; reason: string; journal_entry_id?: string | null; journal_entry_number?: string | null }> }).adjustment_vouchers) && ((invoice as { adjustment_vouchers?: Array<unknown> }).adjustment_vouchers?.length ?? 0) > 0 && (
        <div className="ref-card" style={{ marginBottom: 18 }} data-testid="sales-invoice-vouchers-impact">
          <div className="ref-card-pad" style={{ borderBottom: '1px solid var(--ledar-border)', fontWeight: 700, color: '#0b2142' }}>
            {t('vouchers.salesTitle')}
          </div>
          <div className="table-wrap" style={{ marginTop: 0 }}>
            <table className="navy-table">
              <thead>
                <tr>
                  <th>{t('vouchers.voucherNumber')}</th>
                  <th>{t('vouchers.kind')}</th>
                  <th>{t('accounting.entry.date')}</th>
                  <th>{t('vouchers.amount')}</th>
                  <th>{t('vouchers.reason')}</th>
                  <th>{t('vouchers.journalEntry')}</th>
                  <th>{t('common.print')}</th>
                </tr>
              </thead>
              <tbody>
                {((invoice as { adjustment_vouchers?: Array<{ id: string; voucher_number: string; voucher_kind: string; voucher_date: string; amount: string; currency: string; balance_direction: string; reason: string; journal_entry_id?: string | null; journal_entry_number?: string | null }> }).adjustment_vouchers ?? []).map((av) => (
                  <tr key={av.id}>
                    <td><span className="pill-doc" dir="ltr">{av.voucher_number}</span></td>
                    <td>{t(`vouchers.kinds.${av.voucher_kind}`)}</td>
                    <td dir="ltr">{av.voucher_date}</td>
                    <td dir="ltr" className="num-cell" style={{ fontWeight: 700, color: av.balance_direction === '-' ? '#059669' : '#dc2626' }}>
                      {av.balance_direction} {formatDecimalString(av.amount, true)} {currencySymbol(av.currency)}
                    </td>
                    <td>{av.reason}</td>
                    <td>
                      {av.journal_entry_id && onOpenJournalEntry ? (
                        <button
                          type="button"
                          className="pill-doc"
                          style={{ border: 'none', cursor: 'pointer' }}
                          onClick={() => onOpenJournalEntry(av.journal_entry_id!, av.journal_entry_number ?? undefined)}
                        >
                          {av.journal_entry_number}
                        </button>
                      ) : (
                        av.journal_entry_number || '—'
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn-ref-outline"
                        style={{ padding: '4px 9px', fontSize: 12 }}
                        onClick={() => {
                          const docs = buildVoucherPrintDocs(
                            'discount_allowance',
                            {
                              voucher_number: av.voucher_number,
                              voucher_date: av.voucher_date,
                              branch_name: invoice.branch_name,
                              voucher_type: t(`vouchers.kinds.${av.voucher_kind}`),
                              party_name: invoice.customer_name,
                              invoice_number: invoice.invoice_number,
                              amount: av.amount,
                              currency: av.currency,
                              description: av.reason || '',
                            },
                            session?.active_company?.name ?? t('brand.name'),
                            dir
                          );
                          setVoucherPrintModal({
                            title: `${t(`vouchers.kinds.${av.voucher_kind}`)} — ${av.voucher_number}`,
                            preview: docs.preview,
                            print: docs.print,
                          });
                        }}
                      >
                        <Printer size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Linked Customer Receipts & Treasury Receipt Vouchers */}
      {canViewPrices && (() => {
        const linkedReceipts = ((invoice as SalesInvoiceItem & {
          linked_receipts?: Array<{
            id: string;
            source: string;
            number: string;
            date: string;
            amount: string;
            currency: string;
            cash_account_name: string;
            status: string;
            notes: string;
            journal_entry_id?: string | null;
            journal_entry_number?: string | null;
          }>;
        }).linked_receipts ?? []);
        if (linkedReceipts.length === 0) return null;
        const linkedSum = linkedReceipts
          .filter((r) => r.status !== 'CANCELLED')
          .reduce((acc, r) => acc + Number(r.amount || 0), 0);
        return (
          <div className="ref-card" style={{ marginBottom: 18 }} data-testid="sales-invoice-linked-receipts">
            <div
              className="ref-card-pad"
              style={{
                borderBottom: '1px solid var(--ledar-border)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <span style={{ fontWeight: 800, color: '#0b2142' }}>{t('invoices.linkedReceiptsTitle')}</span>
              <span className="pill-badge pill-green" dir="ltr" data-testid="sales-invoice-linked-receipts-total">
                {formatDecimalString(String(linkedSum), true)} {currencySymbol(invoice.currency)}
              </span>
            </div>
            <div className="table-wrap" style={{ marginTop: 0 }}>
              <table className="navy-table">
                <thead>
                  <tr>
                    <th>{t('treasury.voucherNumber')}</th>
                    <th>{t('accounting.entry.date')}</th>
                    <th>{t('treasury.cashAccount')}</th>
                    <th>{t('treasury.amount')}</th>
                    <th>{t('accounting.entry.status')}</th>
                    <th>{t('vouchers.journalEntry')}</th>
                    <th>{t('common.print')}</th>
                  </tr>
                </thead>
                <tbody>
                  {linkedReceipts.map((r) => (
                    <tr key={r.id}>
                      <td><span className="pill-doc" dir="ltr">{r.number}</span></td>
                      <td dir="ltr">{r.date}</td>
                      <td>{r.cash_account_name}</td>
                      <td dir="ltr" className="num-cell" style={{ fontWeight: 700, color: '#059669' }}>
                        {formatDecimalString(r.amount, true)} {currencySymbol(r.currency)}
                      </td>
                      <td>
                        <span className={`pill-badge ${r.status === 'CANCELLED' ? 'pill-red' : 'pill-green'}`}>
                          {t(`sales.invoices.statuses.${r.status === 'CANCELLED' ? 'CANCELLED' : 'POSTED'}`)}
                        </span>
                      </td>
                      <td>
                        {r.journal_entry_id && onOpenJournalEntry ? (
                          <button
                            type="button"
                            className="pill-doc"
                            style={{ border: 'none', cursor: 'pointer' }}
                            onClick={() => onOpenJournalEntry(r.journal_entry_id!, r.journal_entry_number ?? undefined)}
                          >
                            {r.journal_entry_number}
                          </button>
                        ) : (
                          r.journal_entry_number || '—'
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn-ref-outline"
                          style={{ padding: '4px 9px', fontSize: 12 }}
                          onClick={() => {
                            const docs = buildVoucherPrintDocs(
                              'receipt',
                              {
                                voucher_number: r.number,
                                voucher_date: r.date,
                                branch_name: invoice.branch_name,
                                voucher_type: t('printStudio.vouchers.types.receipt'),
                                party_name: invoice.customer_name,
                                invoice_number: invoice.invoice_number,
                                cashbox_name: r.cash_account_name,
                                payment_method: t('printStudio.payCash'),
                                amount: r.amount,
                                currency: r.currency,
                                description: r.notes || '',
                              },
                              session?.active_company?.name ?? t('brand.name'),
                              dir
                            );
                            setVoucherPrintModal({
                              title: `${t('printStudio.vouchers.types.receipt')} — ${r.number}`,
                              preview: docs.preview,
                              print: docs.print,
                            });
                          }}
                        >
                          <Printer size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {/* Totals KPI Cards */}
      {canViewPrices && (
        <div className="kpi-grid-4" style={{ marginBottom: 28 }}>
          <div className="kpi-card">
            <div>
              <div className="kpi-label">{t('sales.invoices.subtotal')}</div>
              <div className="kpi-value" dir="ltr">
                {formatDecimalString(invoice.subtotal, true)} {currencySymbol(invoice.currency)}
              </div>
            </div>
          </div>
          <div className="kpi-card">
            <div>
              <div className="kpi-label">{t('sales.invoices.total')}</div>
              <div className="kpi-value" dir="ltr">
                {formatDecimalString(invoice.total_amount, true)} {currencySymbol(invoice.currency)}
              </div>
            </div>
          </div>
          <div className="kpi-card">
            <div>
              <div className="kpi-label">{t('sales.invoices.paid')}</div>
              <div className="kpi-value" style={{ color: '#059669' }} dir="ltr">
                {formatDecimalString(invoice.paid_amount, true)} {currencySymbol(invoice.currency)}
              </div>
            </div>
          </div>
          <div className="kpi-card">
            <div>
              <div className="kpi-label">{t('sales.invoices.remaining')}</div>
              <div className="kpi-value" style={{ color: '#dc2626' }} dir="ltr">
                {formatDecimalString(invoice.remaining_amount, true)} {invoice.currency === 'USD' ? '$' : t('common.iqdShort')}
              </div>
            </div>
          </div>
        </div>
      )}

      {returnOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={() => setReturnOpen(false)}>
          <div className="modal-card" style={{ maxWidth: 620 }} onClick={(e) => e.stopPropagation()} data-testid="detail-return-modal">
            <div className="ledar-modal-header">
              <h2 className="card-title" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                <ArrowRightLeft size={18} color="#d97706" /> {t('tableActions.createReturn')} — <span dir="ltr">{invoice.invoice_number}</span>
              </h2>
              <button type="button" className="ledar-modal-close-btn" onClick={() => setReturnOpen(false)} aria-label={t('common.close')}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSubmitReturnFromDetail} className="modal-scroll-body" style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 6 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('sales.returns.settlement')}</label>
                <select className="select" value={returnSettlement} onChange={(e) => setReturnSettlement(e.target.value as 'CASH' | 'AR_CREDIT')}>
                  <option value="CASH">{t('sales.returns.settlements.CASH')}</option>
                  <option value="AR_CREDIT">{t('sales.returns.settlements.AR_CREDIT')}</option>
                </select>
              </div>
              <div className="table-wrap" style={{ marginTop: 0 }}>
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
                    {invoice.lines.map((l) => (
                      <tr key={l.id}>
                        <td style={{ fontWeight: 700 }}>{l.product_name}</td>
                        <td style={{ fontWeight: 600, color: '#0f766e' }}>{l.uom_name || '—'}</td>
                        <td dir="ltr" className="num-cell">{formatDecimalString(l.quantity, true)}</td>
                        <td style={{ width: 120 }}>
                          <input
                            className="input"
                            dir="ltr"
                            inputMode="decimal"
                            placeholder="0"
                            value={returnQtyMap[l.id] ?? ''}
                            onChange={(e) => setReturnQtyMap((prev) => ({ ...prev, [l.id]: e.target.value }))}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setReturnOpen(false)}>
                  {t('common.cancel')}
                </button>
                <button type="submit" className="btn-ref-teal" disabled={returnBusy}>
                  <CheckCircle2 size={15} /> {returnBusy ? t('common.loading') : t('sales.returns.submit')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {printMode && (
        <PrintInvoiceModal invoice={invoice} mode={printMode} onClose={() => setPrintMode(null)} />
      )}
      {voucherPrintModal && (
        <PrintDocumentModal
          title={voucherPrintModal.title}
          previewHtml={voucherPrintModal.preview}
          printHtml={voucherPrintModal.print}
          mode="A5_LANDSCAPE"
          onClose={() => setVoucherPrintModal(null)}
        />
      )}
    </div>
  );
};
