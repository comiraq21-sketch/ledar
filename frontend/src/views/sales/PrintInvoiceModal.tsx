import React, { useMemo } from 'react';
import { Printer, X } from 'lucide-react';
import type { SalesInvoiceItem } from '../../api/types';
import { BrandLogo } from '../../components/BrandLogo';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import {
  buildExternalPreviewDocument,
  escapeHtmlText,
  renderExternalTemplate,
} from '../../utils/externalPrintTemplates';
import { formatDecimalString } from '../accounting/formatters';

interface PrintInvoiceModalProps {
  invoice: SalesInvoiceItem;
  mode: 'A4' | 'THERMAL';
  onClose: () => void;
}

export const PrintInvoiceModal: React.FC<PrintInvoiceModalProps> = ({
  invoice,
  mode,
  onClose,
}) => {
  const { t, dir } = useI18n();
  const { session } = useAuth();
  const companyName = session?.active_company?.name ?? t('brand.name');

  const externalInvoiceHtml = useMemo(() => {
    try {
      const raw = localStorage.getItem('ledar_print_settings');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const inv = parsed?.invoice;
      if (!inv?.external_template_enabled || !inv?.external_template_html?.trim()) return null;
      const itemsTable = `<table>
        <thead><tr>
          <th>#</th>
          <th>${escapeHtmlText(t('inventory.name'))}</th>
          <th>${escapeHtmlText(t('sales.invoices.qty'))}</th>
          <th>${escapeHtmlText(t('sales.invoices.unitPrice'))}</th>
          <th>${escapeHtmlText(t('sales.invoices.lineDiscount'))}</th>
          <th>${escapeHtmlText(t('sales.invoices.lineTotal'))}</th>
        </tr></thead>
        <tbody>
          ${invoice.lines
            .map(
              (l, idx) =>
                `<tr><td>${idx + 1}</td><td>${escapeHtmlText(l.product_name)}</td><td dir="ltr">${escapeHtmlText(
                  formatDecimalString(l.quantity, true)
                )}</td><td dir="ltr">${escapeHtmlText(formatDecimalString(l.unit_price, true))}</td><td dir="ltr">${escapeHtmlText(
                  formatDecimalString(l.line_discount, true)
                )}</td><td dir="ltr">${escapeHtmlText(formatDecimalString(l.line_total, true))}</td></tr>`
            )
            .join('')}
        </tbody>
      </table>`;
      const logoHtml = `<div style="display:inline-flex;align-items:center;gap:6px;padding:6px 10px;border-radius:10px;background:${
        inv.primary_color || '#0b2142'
      };color:#fff;font-weight:900;font-size:13px">LEDAR <span style="color:#e2b75b">| ليدار</span></div>`;
      return renderExternalTemplate(inv.external_template_html, {
        company_name: companyName,
        company_logo: logoHtml,
        company_phone: '',
        company_address: '',
        company_tax_id: '',
        invoice_number: invoice.invoice_number,
        invoice_date: invoice.invoice_date,
        branch_name: invoice.branch_name,
        customer_name: invoice.customer_name,
        items_table: itemsTable,
        subtotal: formatDecimalString(invoice.subtotal, true),
        discount: formatDecimalString(invoice.discount_amount, true),
        total: formatDecimalString(invoice.total_amount, true),
        paid: formatDecimalString(invoice.paid_amount, true),
        remaining: formatDecimalString(invoice.remaining_amount, true),
        currency: invoice.currency,
        footer_note: inv.footer_note || t('sales.print.noteFooter'),
        print_date: new Date().toISOString().slice(0, 10),
      });
    } catch {
      return null;
    }
  }, [companyName, invoice, t]);

  const handlePrintNow = () => {
    if (externalInvoiceHtml) {
      const win = window.open('', '_blank', 'width=920,height=740');
      if (win) {
        win.document.open();
        win.document.write(buildExternalPreviewDocument(externalInvoiceHtml, dir, invoice.invoice_number, 12, true));
        win.document.close();
        return;
      }
    }
    window.print();
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" data-testid={`print-modal-${mode}`}>
      <div
        className={`print-area-active ${mode === 'A4' ? 'print-sheet-a4' : 'print-sheet-thermal'}`}
        style={{ maxHeight: '90vh', overflowY: 'auto' }}
      >
        <div
          className="no-print"
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}
        >
          <strong style={{ color: '#0b2142' }}>
            {mode === 'A4' ? t('sales.invoices.printA4') : t('sales.invoices.printThermal')}
          </strong>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn-ref-teal" onClick={handlePrintNow}>
              <Printer size={15} />
              <span>{t('sales.print.printNow')}</span>
            </button>
            <button type="button" className="btn-ref-outline" onClick={onClose}>
              <X size={15} />
              <span>{t('sales.print.close')}</span>
            </button>
          </div>
        </div>

        {externalInvoiceHtml ? (
          <iframe
            title={invoice.invoice_number}
            sandbox=""
            srcDoc={buildExternalPreviewDocument(externalInvoiceHtml, dir, invoice.invoice_number, 10, false)}
            style={{ width: '100%', minHeight: 540, border: '1px solid #e2e8f0', borderRadius: 10, background: '#fff' }}
            data-testid="external-invoice-print-frame"
          />
        ) : mode === 'A4' ? (
          <div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                borderBottom: '2px solid #0b2142',
                paddingBottom: 12,
                marginBottom: 16,
              }}
            >
              <div>
                <h2 style={{ margin: 0, color: '#0b2142', fontSize: 20 }}>{companyName}</h2>
                <div style={{ fontSize: 13, color: '#475569', marginTop: 4 }}>
                  {invoice.branch_name} — {invoice.warehouse_name}
                </div>
              </div>
              <BrandLogo className="sidebar-logo" />
              <div style={{ textAlign: 'end' }}>
                <div style={{ fontWeight: 800, fontSize: 18, color: '#0b2142' }}>
                  {t('sales.print.invoiceTitle')}
                </div>
                <div dir="ltr" style={{ fontWeight: 700, fontSize: 13.5, color: '#0d9488' }}>
                  {invoice.invoice_number}
                </div>
                <div dir="ltr" style={{ fontSize: 12.5, color: '#64748b' }}>
                  {invoice.invoice_date}
                </div>
              </div>
            </div>

            <div style={{ marginBottom: 14, fontSize: 13.5 }}>
              <strong>{t('sales.invoices.customer')}:</strong> {invoice.customer_name} |{' '}
              <strong>{t('accounting.entry.currency')}:</strong> {invoice.currency}
            </div>

            <table className="navy-table" style={{ marginBottom: 16 }}>
              <thead>
                <tr>
                  <th>#</th>
                  <th>{t('inventory.name')}</th>
                  <th>{t('sales.invoices.qty')}</th>
                  <th>{t('sales.invoices.unitPrice')}</th>
                  <th>{t('sales.invoices.lineDiscount')}</th>
                  <th>{t('sales.invoices.lineTotal')}</th>
                </tr>
              </thead>
              <tbody>
                {invoice.lines.map((l, idx) => (
                  <tr key={l.id}>
                    <td>{idx + 1}</td>
                    <td>{l.product_name}</td>
                    <td dir="ltr" className="num-cell">{formatDecimalString(l.quantity, true)}</td>
                    <td dir="ltr" className="num-cell">{formatDecimalString(l.unit_price, true)}</td>
                    <td dir="ltr" className="num-cell">{formatDecimalString(l.line_discount, true)}</td>
                    <td dir="ltr" className="num-cell">{formatDecimalString(l.line_total, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <div style={{ width: 280, border: '1px solid #cbd5e1', borderRadius: 10, padding: 12, fontSize: 13.5 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                  <span>{t('sales.invoices.subtotal')}</span>
                  <strong dir="ltr">{formatDecimalString(invoice.subtotal, true)} {invoice.currency}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                  <span>{t('sales.invoices.discount')}</span>
                  <strong dir="ltr">{formatDecimalString(invoice.discount_amount, true)} {invoice.currency}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #cbd5e1', paddingTop: 6, marginBottom: 6, fontSize: 15, color: '#0b2142' }}>
                  <strong>{t('sales.invoices.total')}</strong>
                  <strong dir="ltr">{formatDecimalString(invoice.total_amount, true)} {invoice.currency}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, color: '#059669' }}>
                  <span>{t('sales.invoices.paid')}</span>
                  <strong dir="ltr">{formatDecimalString(invoice.paid_amount, true)} {invoice.currency}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: '#dc2626' }}>
                  <span>{t('sales.invoices.remaining')}</span>
                  <strong dir="ltr">{formatDecimalString(invoice.remaining_amount, true)} {invoice.currency}</strong>
                </div>
              </div>
            </div>

            <div style={{ marginTop: 20, borderTop: '1px solid #e2e8f0', paddingTop: 10, textAlign: 'center', fontSize: 12, color: '#64748b' }}>
              {t('sales.print.noteFooter')}
            </div>
          </div>
        ) : (
          /* 80mm Thermal Receipt */
          <div>
            <div style={{ textAlign: 'center', borderBottom: '1px dashed #64748b', paddingBottom: 8, marginBottom: 8 }}>
              <div style={{ fontWeight: 800, fontSize: 15, color: '#0b2142' }}>{companyName}</div>
              <div>{invoice.branch_name}</div>
              <div dir="ltr" style={{ fontWeight: 700, marginTop: 4 }}>{invoice.invoice_number}</div>
              <div dir="ltr">{invoice.invoice_date}</div>
            </div>

            <div style={{ marginBottom: 8 }}>
              {t('sales.invoices.customer')}: <strong>{invoice.customer_name}</strong>
            </div>

            <div style={{ borderTop: '1px dashed #64748b', borderBottom: '1px dashed #64748b', padding: '6px 0', marginBottom: 8 }}>
              {invoice.lines.map((l) => (
                <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                  <span>
                    {l.product_name} × {formatDecimalString(l.quantity, true)}
                  </span>
                  <strong dir="ltr">{formatDecimalString(l.line_total, true)}</strong>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, fontSize: 14, marginBottom: 4 }}>
              <span>{t('sales.invoices.total')}</span>
              <span dir="ltr">{formatDecimalString(invoice.total_amount, true)} {invoice.currency}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
              <span>{t('sales.invoices.paid')}</span>
              <span dir="ltr">{formatDecimalString(invoice.paid_amount, true)} {invoice.currency}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
              <span>{t('sales.invoices.remaining')}</span>
              <span dir="ltr">{formatDecimalString(invoice.remaining_amount, true)} {invoice.currency}</span>
            </div>

            <div style={{ textAlign: 'center', borderTop: '1px dashed #64748b', paddingTop: 8, fontSize: 11.5 }}>
              {t('sales.print.thermalThanks')}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
