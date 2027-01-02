import React, { useEffect, useMemo, useState } from 'react';
import { Printer, X } from 'lucide-react';
import { apiRequest } from '../../api/client';
import type { SalesInvoiceItem } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { printHtmlDocument } from '../../utils/printPageShell';
import {
  type CompanyPrintProfile,
  getStoredCompanyProfile,
  getStoredPrintSettings,
  mergePrintSettings,
  renderSalesInvoiceDocument,
  renderThermalSalesReceiptDocument,
  syncCompanyPrintCache,
} from '../../utils/printRenderer';
import { formatDecimalString } from '../accounting/formatters';

interface PrintInvoiceModalProps {
  invoice: SalesInvoiceItem;
  mode: 'A4' | 'THERMAL';
  onClose: () => void;
}

export const PrintInvoiceModal: React.FC<PrintInvoiceModalProps> = ({
  invoice,
  mode: initialMode,
  onClose,
}) => {
  const { t } = useI18n();
  const { session } = useAuth();
  const [mode, setMode] = useState<'A4' | 'THERMAL'>(initialMode);
  const [liveInvoice, setLiveInvoice] = useState<SalesInvoiceItem>(invoice);
  const [liveCompany, setLiveCompany] = useState<CompanyPrintProfile | null>(null);

  useEffect(() => {
    setLiveInvoice(invoice);
    let cancelled = false;
    if (invoice?.id) {
      apiRequest<SalesInvoiceItem>(`/api/v1/sales/invoices/${invoice.id}/`)
        .then((fresh) => {
          if (!cancelled && fresh) setLiveInvoice(fresh);
        })
        .catch(() => {
          // keep passed invoice prop if offline
        });
    }
    apiRequest<CompanyPrintProfile>('/api/v1/tenants/company/')
      .then((co) => {
        if (!cancelled && co) {
          setLiveCompany(co);
          syncCompanyPrintCache(co);
        }
      })
      .catch(() => {
        // fallback to session / localStorage
      });
    return () => {
      cancelled = true;
    };
  }, [invoice]);

  const statusLabel = useMemo(() => {
    const normalized = String(liveInvoice.status || '').trim().toUpperCase();
    const listKey = `sales.invoices.statuses.${normalized}`;
    const listTranslated = t(listKey);
    if (listTranslated && listTranslated !== listKey) return listTranslated;
    const key = `printStudio.status${normalized}`;
    const translated = t(key);
    return translated && translated !== key ? translated : normalized;
  }, [liveInvoice.status, t]);

  const { previewDoc, printDoc } = useMemo(() => {
    const storedCo = getStoredCompanyProfile(t('brand.name'));
    const activeCo = liveCompany || session?.active_company;
    const companyProfile = {
      name: activeCo?.name || storedCo.name || t('brand.name'),
      phone: activeCo?.phone || storedCo.phone || '',
      address: activeCo?.address || storedCo.address || '',
      tax_number: activeCo?.tax_number || storedCo.tax_number || '',
      logo_url: activeCo?.logo_url ?? storedCo.logo_url ?? null,
      logo_data_url: activeCo?.logo_data_url ?? storedCo.logo_data_url ?? null,
      invoice_footer_note: activeCo?.invoice_footer_note || storedCo.invoice_footer_note || '',
      print_template: activeCo?.print_template || storedCo.print_template || 'A4',
      print_settings: activeCo?.print_settings,
    };

    const storedSettings = getStoredPrintSettings();
    const merged = activeCo?.print_settings
      ? mergePrintSettings(companyProfile)
      : storedSettings;

    const paidNum = Number(liveInvoice.paid_amount || 0);
    const remNum = Number(liveInvoice.remaining_amount || 0);
    const paymentMethodLabel =
      remNum <= 0
        ? t('printStudio.payCash')
        : paidNum > 0
        ? t('printStudio.payPartial')
        : t('printStudio.payCredit');

    const totalNum = Number(liveInvoice.total_amount || 0);
    const impliedAllowance = Math.max(0, Number((totalNum - paidNum - remNum).toFixed(2)));
    const adjVouchers = (
      (liveInvoice as SalesInvoiceItem & {
        adjustment_vouchers?: Array<{ status: string; voucher_kind: string; amount: string; voucher_number: string }>;
      }).adjustment_vouchers ?? []
    ).filter((v) => v.status === 'POSTED' && v.voucher_kind === 'SALES_ALLOWANCE');
    const voucherAllowances = adjVouchers.reduce((acc, v) => acc + Number(v.amount || 0), 0);
    const allowanceVal = voucherAllowances > 0 ? voucherAllowances : impliedAllowance;
    const allowanceNumbers = adjVouchers.map((v) => v.voucher_number).join('، ');

    const printableInvoice = {
      document_kind: 'SALES' as const,
      invoice_number: liveInvoice.invoice_number,
      invoice_date: liveInvoice.invoice_date,
      invoice_time: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
      cashier_name: liveInvoice.created_by_name || session?.user?.full_name || '',
      sales_rep_name: liveInvoice.sales_rep_name || '',
      payment_mode: liveInvoice.payment_mode,
      payment_method: paymentMethodLabel,
      status_label: statusLabel,
      customer_name: liveInvoice.customer_name,
      party_phone: liveInvoice.customer_phone || liveInvoice.delivery_phone || '',
      party_address: liveInvoice.customer_address || liveInvoice.delivery_address || '',
      branch_name: liveInvoice.branch_name,
      warehouse_name: liveInvoice.warehouse_name,
      currency: liveInvoice.currency === 'USD' ? '$' : t('common.iqdShort'),
      currency_code: liveInvoice.currency,
      subtotal: formatDecimalString(liveInvoice.subtotal, true),
      discount: formatDecimalString(liveInvoice.discount_amount, true),
      total: formatDecimalString(liveInvoice.total_amount, true),
      paid: formatDecimalString(liveInvoice.paid_amount, true),
      allowances: allowanceVal > 0 ? formatDecimalString(String(allowanceVal), true) : undefined,
      allowances_label: allowanceNumbers
        ? `${t('reports.salesAllowances')} (${allowanceNumbers})`
        : t('reports.salesAllowances'),
      remaining: formatDecimalString(liveInvoice.remaining_amount, true),
      previous_balance:
        liveInvoice.customer_previous_balance !== undefined && liveInvoice.customer_previous_balance !== null
          ? formatDecimalString(liveInvoice.customer_previous_balance, true)
          : '0',
      current_balance:
        liveInvoice.customer_current_balance !== undefined && liveInvoice.customer_current_balance !== null
          ? formatDecimalString(liveInvoice.customer_current_balance, true)
          : formatDecimalString(liveInvoice.remaining_amount, true),
      notes: liveInvoice.notes,
      lines: liveInvoice.lines.map((l) => ({
        code: l.product_code || '—',
        name: l.product_name,
        qty: formatDecimalString(l.quantity, true),
        unit: l.uom_name || '',
        price: formatDecimalString(l.unit_price, true),
        discount: formatDecimalString(l.line_discount, true),
        total: formatDecimalString(l.line_total, true),
      })),
    };

    const labels = {
      invoiceTitle: t('sales.print.invoiceTitle'),
      invoiceNumber: t('reports.col.invoiceNumber'),
      date: t('accounting.entry.date'),
      cashier: t('printStudio.cashierLabel'),
      paymentMethod: t('printStudio.paymentMethodLabel'),
      status: t('printStudio.statusLabel'),
      customer: t('sales.invoices.customer'),
      branch: t('printStudio.branchLabel'),
      currency: t('accounting.entry.currency'),
      subtotal: t('sales.invoices.subtotal'),
      discount: t('sales.invoices.discount'),
      total: t('sales.invoices.total'),
      paid: t('sales.invoices.paid'),
      remaining: t('sales.invoices.remaining'),
      sellerSig: t('printStudio.sellerSig'),
      receiverSig: t('printStudio.receiverSig'),
      cols: {
        code: t('reports.col.code'),
        product: t('reports.col.productName'),
        qty: t('reports.col.qtyTotal'),
        price: t('printStudio.unitPrice'),
        total: t('reports.col.total'),
      },
    };

    if (mode === 'THERMAL') {
      return {
        previewDoc: renderThermalSalesReceiptDocument(printableInvoice, companyProfile, merged.thermal, labels, {
          autoPrint: false,
        }),
        printDoc: renderThermalSalesReceiptDocument(printableInvoice, companyProfile, merged.thermal, labels, {
          autoPrint: true,
        }),
      };
    }

    return {
      previewDoc: renderSalesInvoiceDocument(printableInvoice, companyProfile, merged.invoice, labels, {
        modeOverride: 'A4',
        autoPrint: false,
      }),
      printDoc: renderSalesInvoiceDocument(printableInvoice, companyProfile, merged.invoice, labels, {
        modeOverride: 'A4',
        autoPrint: true,
      }),
    };
  }, [liveCompany, liveInvoice, mode, session?.active_company, session?.user?.full_name, statusLabel, t]);

  const handlePrintNow = () => {
    printHtmlDocument(printDoc, mode === 'THERMAL' ? 'width=420,height=680' : 'width=940,height=760');
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" data-testid={`print-modal-${mode}`}>
      <div
        className={`print-area-active ${mode === 'A4' ? 'print-sheet-a4' : 'print-sheet-thermal'}`}
        style={{
          maxHeight: '92dvh',
          overflowY: 'auto',
          width: mode === 'THERMAL' ? 'min(420px, 95vw)' : 'min(1020px, 96vw)',
          maxWidth: '96vw',
          padding: 16,
        }}
      >
        <div
          className="no-print"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
            marginBottom: 12,
          }}
        >
          <strong style={{ color: '#0b2142' }}>
            {mode === 'A4' ? t('sales.invoices.printA4') : t('sales.invoices.printThermal')} —{' '}
            <span dir="ltr">{invoice.invoice_number}</span>
          </strong>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ display: 'inline-flex', border: '1px solid #cbd5e1', borderRadius: 8, overflow: 'hidden' }}>
              <button
                type="button"
                className={mode === 'A4' ? 'btn-ref-teal' : 'btn-ref-outline'}
                style={{ border: 'none', borderRadius: 0, padding: '6px 12px', fontSize: 12.5 }}
                onClick={() => setMode('A4')}
                data-testid="print-mode-a4"
              >
                A4
              </button>
              <button
                type="button"
                className={mode === 'THERMAL' ? 'btn-ref-teal' : 'btn-ref-outline'}
                style={{ border: 'none', borderRadius: 0, padding: '6px 12px', fontSize: 12.5 }}
                onClick={() => setMode('THERMAL')}
                data-testid="print-mode-thermal"
              >
                80mm
              </button>
            </div>
            <button type="button" className="btn-ref-teal" onClick={handlePrintNow} data-testid="invoice-print-now-btn">
              <Printer size={15} />
              <span>{t('sales.print.printNow')}</span>
            </button>
            <button type="button" className="btn-ref-outline" onClick={onClose} data-testid="invoice-print-close-btn">
              <X size={15} />
              <span>{t('sales.print.close')}</span>
            </button>
          </div>
        </div>

        <iframe
          title={`${invoice.invoice_number} ${mode}`}
          sandbox=""
          srcDoc={previewDoc}
          style={{
            width: '100%',
            minHeight: mode === 'THERMAL' ? 460 : 560,
            border: '1px solid #cbd5e1',
            borderRadius: 10,
            background: '#ffffff',
            display: 'block',
          }}
          data-testid="unified-invoice-print-frame"
        />
      </div>
    </div>
  );
};
