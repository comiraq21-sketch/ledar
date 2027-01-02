import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Calendar, CheckCircle2, Coins, FileText, MapPin, MessageCircle, Printer, Receipt, RotateCcw, Truck } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { PurchaseInvoiceDetail } from '../../api/types';
import { PrintDocumentModal } from '../../components/PrintDocumentModal';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import {
  getStoredCompanyProfile,
  getStoredPrintSettings,
  renderSalesInvoiceDocument,
  renderThermalSalesReceiptDocument,
} from '../../utils/printRenderer';
import { buildVoucherPrintDocs } from '../../utils/voucherPrintRenderer';
import { formatDecimalString } from '../accounting/formatters';

import { currencySymbol } from '../../utils/currency';
interface PurchaseInvoiceDetailViewProps {
  invoiceId: string;
  onBack: () => void;
  onOpenJournalEntry?: (entryId: string, label?: string) => void;
}

export const PurchaseInvoiceDetailView: React.FC<PurchaseInvoiceDetailViewProps> = ({
  invoiceId,
  onBack,
  onOpenJournalEntry,
}) => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canPost = hasPermission('purchases.manage');
  const canCancel = hasPermission('purchases.cancel');

  const [invoice, setInvoice] = useState<PurchaseInvoiceDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [printMode, setPrintMode] = useState<'A4' | 'THERMAL' | null>(null);
  const [voucherPrintModal, setVoucherPrintModal] = useState<{ title: string; preview: string; print: string } | null>(null);

  const loadInvoice = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setInvoice(await apiRequest<PurchaseInvoiceDetail>(`/api/v1/purchases/invoices/${invoiceId}/`));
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
      setInvoice(await apiRequest<PurchaseInvoiceDetail>(`/api/v1/purchases/invoices/${invoice.id}/post/`, { method: 'POST' }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    if (!invoice || !window.confirm(t('purchases.invoices.confirmCancel'))) return;
    setBusy(true);
    setError(null);
    try {
      setInvoice(await apiRequest<PurchaseInvoiceDetail>(`/api/v1/purchases/invoices/${invoice.id}/cancel/`, { method: 'POST' }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  const printDocs = useMemo(() => {
    if (!invoice || !printMode) return null;
    const company = getStoredCompanyProfile(session?.active_company?.name ?? t('brand.name'));
    const bundle = getStoredPrintSettings();
    const adjVouchers = (
      (invoice as PurchaseInvoiceDetail & {
        adjustment_vouchers?: Array<{ status?: string; voucher_kind: string; amount: string; voucher_number: string }>;
      }).adjustment_vouchers ?? []
    ).filter((v) => v.voucher_kind === 'PURCHASE_ALLOWANCE');
    const allowSum = adjVouchers.reduce((acc, v) => acc + Number(v.amount || 0), 0);
    const allowNums = adjVouchers.map((v) => v.voucher_number).join('، ');
    const currLabel = invoice.currency === 'USD' ? '$' : t('common.iqdShort');

    const printable = {
      invoice_number: invoice.invoice_number,
      invoice_date: invoice.invoice_date,
      invoice_time: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
      document_kind: 'PURCHASE' as const,
      cashier_name: invoice.created_by_name || session?.user?.full_name || '',
      payment_mode: invoice.payment_mode,
      payment_method:
        Number(invoice.remaining_amount) <= 0
          ? t('printStudio.payCash')
          : Number(invoice.paid_amount) > 0
          ? t('printStudio.payPartial')
          : t('printStudio.payCredit'),
      status_label: t(`purchases.invoices.statuses.${invoice.status}`),
      customer_name: invoice.supplier_name,
      party_phone: invoice.supplier_phone || '',
      party_address: invoice.supplier_address || '',
      branch_name: invoice.branch_name,
      warehouse_name: invoice.warehouse_name,
      currency: currLabel,
      currency_code: invoice.currency,
      subtotal: formatDecimalString(invoice.subtotal, true),
      discount: formatDecimalString(invoice.discount_amount, true),
      extra_charges:
        Number(invoice.extra_charges_total || 0) > 0
          ? formatDecimalString(invoice.extra_charges_total || '0', true)
          : undefined,
      extra_charges_label: t('salesDetail.extraCharges'),
      total: formatDecimalString(invoice.total_amount, true),
      paid: formatDecimalString(invoice.paid_amount, true),
      allowances: allowSum > 0 ? formatDecimalString(String(allowSum), true) : undefined,
      allowances_label: allowNums ? `${t('vouchers.purchasesTitle')} (${allowNums})` : t('vouchers.purchasesTitle'),
      remaining: formatDecimalString(invoice.remaining_amount, true),
      previous_balance:
        invoice.supplier_previous_balance !== undefined && invoice.supplier_previous_balance !== null
          ? formatDecimalString(invoice.supplier_previous_balance, true)
          : '0',
      current_balance:
        invoice.supplier_current_balance !== undefined && invoice.supplier_current_balance !== null
          ? formatDecimalString(invoice.supplier_current_balance, true)
          : formatDecimalString(invoice.remaining_amount, true),
      notes: invoice.notes,
      lines: invoice.lines.map((l) => {
        const uom = (l as typeof l & { uom_name?: string }).uom_name || l.unit_name || '';
        return {
          code: l.product_code || '—',
          name: l.product_name,
          qty: formatDecimalString(l.quantity, true),
          unit: uom,
          price: formatDecimalString(l.unit_cost, true),
          discount: formatDecimalString(l.line_discount, true),
          total: formatDecimalString(l.line_total, true),
        };
      }),
    };
    const labels = {
      invoiceTitle: t('purchases.print.invoiceTitle'),
      invoiceNumber: t('purchases.invoices.number'),
      date: t('purchases.invoices.date'),
      cashier: t('printStudio.cashierLabel'),
      paymentMethod: t('printStudio.paymentMethodLabel'),
      status: t('printStudio.statusLabel'),
      customer: t('purchases.invoices.supplier'),
      branch: t('printStudio.branchLabel'),
      currency: t('accounting.entry.currency'),
      subtotal: t('sales.invoices.subtotal'),
      discount: t('sales.invoices.discount'),
      total: t('purchases.invoices.total'),
      paid: t('purchases.invoices.paid'),
      remaining: t('purchases.invoices.remaining'),
      sellerSig: t('printStudio.sellerSig'),
      receiverSig: t('printStudio.receiverSig'),
      cols: {
        code: t('reports.col.code'),
        product: t('reports.col.productName'),
        qty: t('reports.col.qtyTotal'),
        price: t('purchases.invoices.unitCost'),
        total: t('reports.col.total'),
      },
    };
    if (printMode === 'THERMAL') {
      return {
        preview: renderThermalSalesReceiptDocument(printable, company, bundle.thermal, labels, { autoPrint: false }),
        print: renderThermalSalesReceiptDocument(printable, company, bundle.thermal, labels, { autoPrint: true }),
      };
    }
    const purCfg = bundle.purchase_invoice ?? bundle.invoice;
    return {
      preview: renderSalesInvoiceDocument(printable, company, purCfg, labels, { modeOverride: 'A4', autoPrint: false }),
      print: renderSalesInvoiceDocument(printable, company, purCfg, labels, { modeOverride: 'A4', autoPrint: true }),
    };
  }, [invoice, printMode, session?.active_company?.name, session?.user?.full_name, t]);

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

  return (
    <div data-testid="purchase-invoice-detail-view">
      <div className="ref-page-header">
        <div>
          <div className="ref-page-title-row">
            <h1 className="ref-page-title">
              {t('purchases.invoices.title')} <span dir="ltr">{invoice.invoice_number}</span>
            </h1>
            <span className={`pill-badge ${statusCls}`}>
              {t(`purchases.invoices.statuses.${invoice.status}`)}
            </span>
          </div>
        </div>

        <div className="ref-toolbar">
          <button type="button" className="btn-ref-outline" onClick={onBack}>
            <ArrowLeft size={15} />
            <span>{t('common.back')}</span>
          </button>

          {invoice.status !== 'DRAFT' && (
            <>
              <button
                type="button"
                className="btn-ref-outline"
                onClick={() => setPrintMode('A4')}
                data-testid="purchase-print-a4-btn"
              >
                <Printer size={15} />
                <span>{t('sales.invoices.printA4')}</span>
              </button>
              <button
                type="button"
                className="btn-ref-outline"
                onClick={() => setPrintMode('THERMAL')}
                data-testid="purchase-print-thermal-btn"
              >
                <Receipt size={15} />
                <span>{t('sales.invoices.printThermal')}</span>
              </button>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(
                  `${session?.active_company?.name ?? t('brand.name')}\n${t('purchases.invoices.title')}: ${invoice.invoice_number}\n${t('purchases.invoices.supplier')}: ${invoice.supplier_name}\n${t('purchases.invoices.total')}: ${formatDecimalString(invoice.total_amount, true)} ${invoice.currency === 'USD' ? '$' : t('common.iqdShort')}\n${t('purchases.invoices.remaining')}: ${formatDecimalString(invoice.remaining_amount, true)} ${invoice.currency === 'USD' ? '$' : t('common.iqdShort')}`
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-ref-outline"
                style={{ textDecoration: 'none', color: '#059669', borderColor: '#10b981' }}
                data-testid="purchase-whatsapp-share-btn"
              >
                <MessageCircle size={15} />
                <span>{t('sales.invoices.whatsapp')}</span>
              </a>
            </>
          )}

          {canPost && invoice.status === 'DRAFT' && (
            <button type="button" className="btn-ref-teal" disabled={busy} onClick={() => void handlePost()}>
              <CheckCircle2 size={15} />
              <span>{t('purchases.invoices.postInvoice')}</span>
            </button>
          )}

          {canCancel && invoice.status === 'POSTED' && (
            <button type="button" className="btn-ref-outline" disabled={busy} onClick={() => void handleCancel()}>
              <RotateCcw size={15} />
              <span>{t('purchases.invoices.cancelInvoice')}</span>
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}

      {/* Cancellation Details Banner (read-only) */}
      {invoice.status === 'CANCELLED' && (() => {
        const ci = (invoice as PurchaseInvoiceDetail & {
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
            data-testid="purchase-invoice-cancellation-banner"
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: 14 }}>
                <span className="pill-badge pill-red">{t('purchases.invoices.statuses.CANCELLED')}</span>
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

      {/* Metadata Card */}
      <div className="ref-card" style={{ marginBottom: 18 }}>
        <div className="meta-strip">
          <div>
            <div className="meta-item-label"><Truck size={13} color="#d97706" /> {t('purchases.invoices.supplier')}</div>
            <div className="meta-item-value">{invoice.supplier_name}</div>
          </div>
          {invoice.supplier_invoice_number && (
            <div>
              <div className="meta-item-label"><FileText size={13} color="#d97706" /> {t('purchases.invoices.supplierInvoiceNumber')}</div>
              <div className="meta-item-value" dir="ltr">{invoice.supplier_invoice_number}</div>
            </div>
          )}
          <div>
            <div className="meta-item-label"><MapPin size={13} color="#0d9488" /> {t('purchases.invoices.branch')}</div>
            <div className="meta-item-value">{invoice.branch_name} ({invoice.warehouse_name})</div>
          </div>
          <div>
            <div className="meta-item-label"><Calendar size={13} color="#0d9488" /> {t('purchases.invoices.date')}</div>
            <div className="meta-item-value" dir="ltr">{invoice.invoice_date}</div>
          </div>
          {invoice.due_date && (
            <div>
              <div className="meta-item-label"><Calendar size={13} color="#d97706" /> {t('salesDetail.dueDateLabel')}</div>
              <div className="meta-item-value" dir="ltr">{invoice.due_date}</div>
            </div>
          )}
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
                  onClick={() =>
                    invoice.journal_entry_id &&
                    onOpenJournalEntry?.(invoice.journal_entry_id, invoice.journal_entry_number ?? undefined)
                  }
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
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>#</th>
                <th>{t('inventory.code')}</th>
                <th>{t('inventory.name')}</th>
                <th>{t('sales.invoices.unit')}</th>
                <th>{t('sales.invoices.qty')}</th>
                <th>{t('purchases.invoices.unitCost')}</th>
                <th>{t('purchases.invoices.lineDiscount')}</th>
                <th>{t('purchases.invoices.lineTotal')}</th>
              </tr>
            </thead>
            <tbody>
              {invoice.lines.map((l, idx) => {
                const uom = (l as typeof l & { uom_name?: string }).uom_name || l.unit_name || '—';
                return (
                <tr key={l.id}>
                  <td>{idx + 1}</td>
                  <td><span className="pill-doc" dir="ltr">{l.product_code}</span></td>
                  <td style={{ fontWeight: 700, color: '#0b2142' }}>{l.product_name}</td>
                  <td style={{ fontWeight: 600, color: '#0f766e' }}>{uom}</td>
                  <td dir="ltr" className="num-cell">{formatDecimalString(l.quantity, true)}</td>
                  <td dir="ltr" className="num-cell">{formatDecimalString(l.unit_cost, true)}</td>
                  <td dir="ltr" className="num-cell">{formatDecimalString(l.line_discount, true)}</td>
                  <td dir="ltr" className="num-cell" style={{ fontWeight: 700 }}>{formatDecimalString(l.line_total, true)}</td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Dedicated Mobile Purchase Detail Line Cards (with Unit clearly displayed) */}
        <div className="mobile-cards-list" style={{ padding: 12 }} data-testid="mobile-purchase-detail-lines">
          {invoice.lines.map((l, idx) => {
            const uom = (l as typeof l & { uom_name?: string }).uom_name || l.unit_name || '—';
            const curr = invoice.currency === 'USD' ? '$' : t('common.iqdShort');
            return (
              <div key={`mob-line-${l.id}`} className="mobile-data-card">
                <div className="mobile-card-top">
                  <span style={{ fontWeight: 800, color: '#0b2142', fontSize: 13 }}>#{idx + 1}</span>
                  <span className="pill-badge pill-green">{uom}</span>
                </div>
                <div className="mobile-card-title">{l.product_name}</div>
                <div className="mobile-card-grid">
                  <div>
                    <span>{t('sales.invoices.qty')}</span>
                    <strong dir="ltr">{formatDecimalString(l.quantity, true)} {uom}</strong>
                  </div>
                  <div>
                    <span>{t('purchases.invoices.unitCost')}</span>
                    <strong dir="ltr">{formatDecimalString(l.unit_cost, true)} {curr}</strong>
                  </div>
                  <div>
                    <span>{t('purchases.invoices.lineTotal')}</span>
                    <strong dir="ltr" style={{ color: '#0b2142' }}>{formatDecimalString(l.line_total, true)} {curr}</strong>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Totals Footer */}
        <div className="ref-card-pad" style={{ borderTop: '1px solid var(--ledar-border)', display: 'flex', flexWrap: 'wrap', gap: 20, justifyContent: 'flex-end' }}>
          <div>
            <span style={{ color: 'var(--ledar-muted)', marginInlineEnd: 6 }}>{t('purchases.invoices.subtotal')}:</span>
            <strong dir="ltr">{formatDecimalString(invoice.subtotal, true)} {invoice.currency === 'USD' ? '$' : t('common.iqdShort')}</strong>
          </div>
          <div>
            <span style={{ color: 'var(--ledar-muted)', marginInlineEnd: 6 }}>{t('purchases.invoices.discount')}:</span>
            <strong dir="ltr">{formatDecimalString(invoice.discount_amount, true)} {invoice.currency === 'USD' ? '$' : t('common.iqdShort')}</strong>
          </div>
          {Number(invoice.extra_charges_total || 0) > 0 && (
            <div>
              <span style={{ color: 'var(--ledar-muted)', marginInlineEnd: 6 }}>{t('salesDetail.extraCharges')}:</span>
              <strong dir="ltr" style={{ color: '#0b2142' }}>{formatDecimalString(invoice.extra_charges_total || '0', true)} {invoice.currency === 'USD' ? '$' : t('common.iqdShort')}</strong>
            </div>
          )}
          <div>
            <span style={{ color: 'var(--ledar-muted)', marginInlineEnd: 6 }}>{t('purchases.invoices.total')}:</span>
            <strong dir="ltr" style={{ color: '#0b2142' }}>{formatDecimalString(invoice.total_amount, true)} {currencySymbol(invoice.currency)}</strong>
          </div>
          <div>
            <span style={{ color: 'var(--ledar-muted)', marginInlineEnd: 6 }}>{t('purchases.invoices.paid')}:</span>
            <strong dir="ltr" style={{ color: '#059669' }}>{formatDecimalString(invoice.paid_amount, true)} {currencySymbol(invoice.currency)}</strong>
          </div>
          <div>
            <span style={{ color: 'var(--ledar-muted)', marginInlineEnd: 6 }}>{t('purchases.invoices.remaining')}:</span>
            <strong dir="ltr" style={{ color: Number(invoice.remaining_amount) > 0 ? '#dc2626' : '#059669' }}>
              {formatDecimalString(invoice.remaining_amount, true)} {currencySymbol(invoice.currency)}
            </strong>
          </div>
        </div>
      </div>

      {/* Extra Charges, Notes & Supplier Attachments */}
      {((invoice.extra_charges_json && invoice.extra_charges_json.length > 0) ||
        invoice.notes ||
        invoice.internal_notes ||
        (invoice.attachments_json && invoice.attachments_json.length > 0)) && (
        <div className="ref-card ref-card-pad" style={{ marginBottom: 18, display: 'grid', gap: 14 }}>
          {invoice.extra_charges_json && invoice.extra_charges_json.length > 0 && (
            <div>
              <div style={{ fontWeight: 700, color: '#0b2142', marginBottom: 8 }}>{t('salesDetail.extraCharges')}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {invoice.extra_charges_json.map((ch, i) => (
                  <span key={`${ch.account_id}-${i}`} className="pill-badge pill-amber" style={{ gap: 6 }}>
                    <span>{ch.description || ch.account_name || t('salesDetail.extraCharges')}</span>
                    <strong dir="ltr">{formatDecimalString(ch.amount, true)} {currencySymbol(invoice.currency)}</strong>
                  </span>
                ))}
              </div>
            </div>
          )}
          {(invoice.notes || invoice.internal_notes) && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              {invoice.notes && (
                <div>
                  <div style={{ fontSize: 12, color: 'var(--ledar-muted)', fontWeight: 700, marginBottom: 4 }}>
                    {t('salesDetail.printableNoteLabel')}
                  </div>
                  <div style={{ fontSize: 13.5, color: '#0f172a' }}>{invoice.notes}</div>
                </div>
              )}
              {invoice.internal_notes && (
                <div>
                  <div style={{ fontSize: 12, color: '#b45309', fontWeight: 700, marginBottom: 4 }}>
                    {t('salesDetail.internalNoteLabel')}
                  </div>
                  <div style={{ fontSize: 13.5, color: '#78350f' }}>{invoice.internal_notes}</div>
                </div>
              )}
            </div>
          )}
          {invoice.attachments_json && invoice.attachments_json.length > 0 && (
            <div>
              <div style={{ fontWeight: 700, color: '#0b2142', marginBottom: 8 }}>{t('purchasesDetail.supplierAttachmentsTitle')}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                {invoice.attachments_json.map((att, i) => (
                  <a
                    key={`${att.name}-${i}`}
                    href={att.data_url}
                    download={att.name}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '6px 10px',
                      borderRadius: 10,
                      border: '1px solid #cbd5e1',
                      background: '#f8fafc',
                      color: '#0b2142',
                      textDecoration: 'none',
                      fontSize: 12.5,
                      fontWeight: 600,
                    }}
                  >
                    {att.data_url?.startsWith('data:image/') ? (
                      <img src={att.data_url} alt={att.name} style={{ width: 28, height: 28, objectFit: 'cover', borderRadius: 6 }} />
                    ) : (
                      <FileText size={16} color="#0d9488" />
                    )}
                    <span>{att.name}</span>
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Adjustment Vouchers (Discount / Allowance impact) */}
      {Array.isArray((invoice as { adjustment_vouchers?: Array<unknown> }).adjustment_vouchers) && ((invoice as { adjustment_vouchers?: Array<unknown> }).adjustment_vouchers?.length ?? 0) > 0 && (
        <div className="ref-card" style={{ marginBottom: 18 }} data-testid="purchase-invoice-vouchers-impact">
          <div className="ref-card-pad" style={{ borderBottom: '1px solid var(--ledar-border)', fontWeight: 700, color: '#0b2142' }}>
            {t('vouchers.purchasesTitle')}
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
                              party_name: invoice.supplier_name,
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

      {/* Related Returns & Payments */}
      {(invoice.returns.length > 0 || invoice.payments.length > 0) && (
        <div className="detail-two-col-grid">
          <div className="ref-card">
            <div className="ref-card-pad" style={{ borderBottom: '1px solid var(--ledar-border)', fontWeight: 700, color: '#0b2142' }}>
              {t('purchases.invoices.returnsTitle')}
            </div>
            <div className="table-wrap" style={{ marginTop: 0 }}>
              <table className="navy-table">
                <thead>
                  <tr>
                    <th>{t('purchases.returns.number')}</th>
                    <th>{t('purchases.invoices.date')}</th>
                    <th>{t('purchases.invoices.total')}</th>
                    <th>{t('inventory.movements.journalEntry')}</th>
                  </tr>
                </thead>
                <tbody>
                  {invoice.returns.length === 0 ? (
                    <tr><td colSpan={4} style={{ textAlign: 'center', color: 'var(--ledar-muted)' }}>{t('common.noData')}</td></tr>
                  ) : (
                    invoice.returns.map((r) => (
                      <tr key={r.id}>
                        <td><span className="pill-doc" dir="ltr">{r.return_number}</span></td>
                        <td dir="ltr">{r.return_date}</td>
                        <td dir="ltr" className="num-cell">{formatDecimalString(r.total_amount, true)}</td>
                        <td>{r.journal_entry_number ? <span className="pill-badge pill-green" dir="ltr">{r.journal_entry_number}</span> : '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="ref-card" data-testid="purchase-invoice-linked-payments">
            <div
              className="ref-card-pad"
              style={{
                borderBottom: '1px solid var(--ledar-border)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <span style={{ fontWeight: 700, color: '#0b2142' }}>{t('purchases.invoices.paymentsTitle')}</span>
              <span className="pill-badge pill-green" dir="ltr" data-testid="purchase-invoice-linked-payments-total">
                {formatDecimalString(
                  String(
                    invoice.payments
                      .filter((p) => (p as { status?: string }).status !== 'CANCELLED')
                      .reduce((acc, p) => acc + Number(p.amount || 0), 0)
                  ),
                  true
                )}{' '}
                {currencySymbol(invoice.currency)}
              </span>
            </div>
            <div className="table-wrap" style={{ marginTop: 0 }}>
              <table className="navy-table">
                <thead>
                  <tr>
                    <th>{t('purchases.payments.number')}</th>
                    <th>{t('purchases.invoices.date')}</th>
                    <th>{t('treasury.cashAccount')}</th>
                    <th>{t('purchases.payments.amount')}</th>
                    <th>{t('inventory.movements.journalEntry')}</th>
                    <th>{t('common.print')}</th>
                  </tr>
                </thead>
                <tbody>
                  {invoice.payments.length === 0 ? (
                    <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--ledar-muted)' }}>{t('common.noData')}</td></tr>
                  ) : (
                    invoice.payments.map((p) => {
                      const ext = p as {
                        cash_account_name?: string;
                        journal_entry_id?: string | null;
                        notes?: string;
                      };
                      return (
                        <tr key={p.id}>
                          <td><span className="pill-doc" dir="ltr">{p.payment_number}</span></td>
                          <td dir="ltr">{p.payment_date}</td>
                          <td>{ext.cash_account_name || '—'}</td>
                          <td dir="ltr" className="num-cell" style={{ color: '#059669', fontWeight: 700 }}>
                            {formatDecimalString(p.amount, true)} {currencySymbol(p.currency)}
                          </td>
                          <td>
                            {ext.journal_entry_id && onOpenJournalEntry ? (
                              <button
                                type="button"
                                className="pill-doc"
                                style={{ border: 'none', cursor: 'pointer' }}
                                onClick={() => onOpenJournalEntry(ext.journal_entry_id!, p.journal_entry_number ?? undefined)}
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
                            <button
                              type="button"
                              className="btn-ref-outline"
                              style={{ padding: '4px 9px', fontSize: 12 }}
                              onClick={() => {
                                const docs = buildVoucherPrintDocs(
                                  'payment',
                                  {
                                    voucher_number: p.payment_number,
                                    voucher_date: p.payment_date,
                                    branch_name: invoice.branch_name,
                                    voucher_type: t('printStudio.vouchers.types.payment'),
                                    party_name: invoice.supplier_name,
                                    invoice_number: invoice.invoice_number,
                                    cashbox_name: ext.cash_account_name || t('treasury.defaultCashboxLabel'),
                                    payment_method: t('printStudio.payCash'),
                                    amount: p.amount,
                                    currency: p.currency,
                                    description: ext.notes || '',
                                  },
                                  session?.active_company?.name ?? t('brand.name'),
                                  dir
                                );
                                setVoucherPrintModal({
                                  title: `${t('printStudio.vouchers.types.payment')} — ${p.payment_number}`,
                                  preview: docs.preview,
                                  print: docs.print,
                                });
                              }}
                            >
                              <Printer size={13} />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {printMode && printDocs && (
        <PrintDocumentModal
          title={`${t('purchases.print.invoiceTitle')} ${invoice.invoice_number}`}
          previewHtml={printDocs.preview}
          printHtml={printDocs.print}
          mode={printMode}
          onClose={() => setPrintMode(null)}
        />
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
