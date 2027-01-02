import React, { useMemo, useState } from 'react';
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
import { formatDecimalString } from '../accounting/formatters';

interface PrintPurchaseInvoiceModalProps {
  invoice: PurchaseInvoiceDetail;
  initialMode?: 'A4' | 'THERMAL';
  onClose: () => void;
}

export const PrintPurchaseInvoiceModal: React.FC<PrintPurchaseInvoiceModalProps> = ({
  invoice,
  initialMode = 'A4',
  onClose,
}) => {
  const { t } = useI18n();
  const { session } = useAuth();
  const [mode, setMode] = useState<'A4' | 'THERMAL'>(initialMode);

  const docs = useMemo(() => {
    const company = getStoredCompanyProfile(session?.active_company?.name ?? t('brand.name'));
    const bundle = getStoredPrintSettings();
    const currLabel = invoice.currency === 'USD' ? '$' : t('common.iqdShort');
    const adjVouchers = (
      (invoice as PurchaseInvoiceDetail & {
        adjustment_vouchers?: Array<{ status?: string; voucher_kind: string; amount: string; voucher_number: string }>;
      }).adjustment_vouchers ?? []
    ).filter((v) => v.voucher_kind === 'PURCHASE_ALLOWANCE');
    const allowSum = adjVouchers.reduce((acc, v) => acc + Number(v.amount || 0), 0);
    const allowNums = adjVouchers.map((v) => v.voucher_number).join('، ');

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

    if (mode === 'THERMAL') {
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
  }, [invoice, mode, session?.active_company?.name, session?.user?.full_name, t]);

  return (
    <PrintDocumentModal
      title={`${t('purchases.print.invoiceTitle')} ${invoice.invoice_number}`}
      previewHtml={docs.preview}
      printHtml={docs.print}
      mode={mode}
      onModeChange={setMode}
      onClose={onClose}
    />
  );
};
