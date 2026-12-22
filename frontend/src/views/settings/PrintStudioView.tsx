import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  FileSpreadsheet,
  FileUp,
  Printer,
  Receipt,
  RotateCcw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { ApiError, apiRequest, apiUpload } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import {
  buildExternalPreviewDocument,
  downloadSampleTemplate,
  escapeHtmlText,
  inspectTablePlaceholderContext,
  INVOICE_TEMPLATE_VARS,
  renderExternalTemplate,
  REPORT_TEMPLATE_VARS,
  THERMAL_TEMPLATE_VARS,
} from '../../utils/externalPrintTemplates';
import {
  DEFAULT_PRINT_SETTINGS as UNIFIED_DEFAULTS,
  renderSalesInvoiceDocument,
  renderThermalSalesReceiptDocument,
  syncCompanyPrintCache,
  type ThermalPrintConfig,
} from '../../utils/printRenderer';
import { printTableReport } from '../../utils/tableExport';

export interface InvoicePrintConfig {
  template: 'A4' | 'THERMAL_80';
  primary_color: string;
  accent_color: string;
  show_logo: boolean;
  show_company_info: boolean;
  show_tax_number: boolean;
  show_product_image: boolean;
  show_barcode: boolean;
  show_signature: boolean;
  font_size: 'sm' | 'md' | 'lg';
  margin_mm: number;
  columns_order: Array<'code' | 'product' | 'qty' | 'price' | 'total'>;
  footer_note: string;
  language: 'ar' | 'en' | 'ckb';
  external_template_enabled?: boolean;
  external_template_name?: string;
  external_template_html?: string;
}

export interface ReportPrintConfig {
  primary_color: string;
  accent_color: string;
  show_logo: boolean;
  show_header: boolean;
  show_footer: boolean;
  show_page_numbers: boolean;
  show_print_date: boolean;
  font_size: 'sm' | 'md' | 'lg';
  margin_mm: number;
  header_note: string;
  footer_note: string;
  external_template_enabled?: boolean;
  external_template_name?: string;
  external_template_html?: string;
}

export interface PrintSettingsBundle {
  invoice: InvoicePrintConfig;
  thermal?: ThermalPrintConfig;
  report: ReportPrintConfig;
}

export const DEFAULT_PRINT_SETTINGS: PrintSettingsBundle = {
  invoice: {
    template: 'A4',
    primary_color: '#0b2142',
    accent_color: '#0d9488',
    show_logo: true,
    show_company_info: true,
    show_tax_number: true,
    show_product_image: true,
    show_barcode: false,
    show_signature: true,
    font_size: 'md',
    margin_mm: 14,
    columns_order: ['code', 'product', 'qty', 'price', 'total'],
    footer_note: 'شكراً لتعاملكم معنا — البضاعة المباعة لا ترد إلا خلال 7 أيام وفق الفاتورة الأصلية.',
    language: 'ar',
  },
  report: {
    primary_color: '#0b2142',
    accent_color: '#0d9488',
    show_logo: true,
    show_header: true,
    show_footer: true,
    show_page_numbers: true,
    show_print_date: true,
    font_size: 'md',
    margin_mm: 12,
    header_note: '',
    footer_note: 'LEDAR | ليدار — نظام المحاسبة السحابي',
  },
};

const COLOR_PRESETS = [
  { name: 'LEDAR Navy', primary: '#0b2142', accent: '#0d9488' },
  { name: 'Royal Gold', primary: '#1e293b', accent: '#c99a3b' },
  { name: 'Emerald Pro', primary: '#064e3b', accent: '#10b981' },
  { name: 'Corporate Blue', primary: '#1e3a8a', accent: '#2563eb' },
];

const SAMPLE_LINES = [
  { code: 'TEST-FR-SAM14', barcode: '880164314001', name: 'ثلاجة سامسونج 14 قدم', qty: '1', price: '850,000', total: '850,000' },
  { code: 'TEST-TV-TCL43', barcode: '692173284302', name: 'تلفزيون TCL 43 بوصة', qty: '2', price: '180,000', total: '360,000' },
];

interface CompanyApiResp {
  name: string;
  phone: string;
  address: string;
  tax_number: string;
  invoice_footer_note: string;
  print_template: 'A4' | 'THERMAL_80';
  print_settings?: Partial<PrintSettingsBundle>;
  logo_url: string | null;
}

export const PrintStudioView: React.FC = () => {
  const { t, dir, language } = useI18n();
  const { hasPermission, refreshSession } = useAuth();
  const canManage = hasPermission('company.manage');

  const [activeTab, setActiveTab] = useState<'invoice' | 'thermal' | 'report'>('invoice');
  const [company, setCompany] = useState<CompanyApiResp | null>(null);
  const [invCfg, setInvCfg] = useState<InvoicePrintConfig>(DEFAULT_PRINT_SETTINGS.invoice);
  const [thermalCfg, setThermalCfg] = useState<ThermalPrintConfig>(UNIFIED_DEFAULTS.thermal);
  const [repCfg, setRepCfg] = useState<ReportPrintConfig>(DEFAULT_PRINT_SETTINGS.report);
  const [saving, setSaving] = useState(false);
  const [uploadingExt, setUploadingExt] = useState(false);
  const [showImportPanel, setShowImportPanel] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [extWarnings, setExtWarnings] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<CompanyApiResp>('/api/v1/tenants/company/');
      setCompany(res);
      const mergedInv: InvoicePrintConfig = {
        ...DEFAULT_PRINT_SETTINGS.invoice,
        template: res.print_template || 'A4',
        footer_note: res.invoice_footer_note || DEFAULT_PRINT_SETTINGS.invoice.footer_note,
        ...(res.print_settings?.invoice || {}),
      };
      const mergedThermal: ThermalPrintConfig = {
        ...UNIFIED_DEFAULTS.thermal,
        ...(res.print_settings?.thermal || {}),
      };
      const mergedRep: ReportPrintConfig = {
        ...DEFAULT_PRINT_SETTINGS.report,
        ...(res.print_settings?.report || {}),
      };
      setInvCfg(mergedInv);
      setThermalCfg(mergedThermal);
      setRepCfg(mergedRep);
      syncCompanyPrintCache({ ...res, print_settings: { invoice: mergedInv, thermal: mergedThermal, report: mergedRep } });
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async () => {
    if (!canManage) return;
    setSaving(true);
    setMsg(null);
    const bundle: PrintSettingsBundle = { invoice: invCfg, thermal: thermalCfg, report: repCfg };
    try {
      await apiRequest('/api/v1/tenants/company/', {
        method: 'PATCH',
        body: {
          print_template: invCfg.template,
          invoice_footer_note: invCfg.footer_note,
          print_settings: bundle,
        },
      });
      syncCompanyPrintCache({
        ...(company || { name: t('brand.name') }),
        print_template: invCfg.template,
        invoice_footer_note: invCfg.footer_note,
        print_settings: bundle,
      });
      await refreshSession();
      setMsg({ type: 'success', text: t('settingsP9.savedSuccess') });
    } catch (err) {
      setMsg({ type: 'error', text: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setSaving(false);
    }
  };

  const handleCopyDesign = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify({ invoice: invCfg, thermal: thermalCfg, report: repCfg }, null, 2));
      setMsg({ type: 'success', text: t('printStudio.copied') });
    } catch {
      setMsg({ type: 'success', text: t('printStudio.copied') });
    }
  };

  const handleResetDefault = () => {
    setExtWarnings([]);
    if (activeTab === 'invoice') {
      setInvCfg({
        ...DEFAULT_PRINT_SETTINGS.invoice,
        external_template_enabled: false,
        external_template_name: '',
        external_template_html: '',
      });
    } else if (activeTab === 'thermal') {
      setThermalCfg({
        ...UNIFIED_DEFAULTS.thermal,
        external_template_enabled: false,
        external_template_name: '',
        external_template_html: '',
      });
    } else {
      setRepCfg({
        ...DEFAULT_PRINT_SETTINGS.report,
        external_template_enabled: false,
        external_template_name: '',
        external_template_html: '',
      });
    }
    setMsg({ type: 'success', text: t('printStudio.externalResetDone') });
  };

  const handleUploadExternalFile = async (file: File | null | undefined) => {
    if (!file) return;
    setUploadingExt(true);
    setMsg(null);
    setExtWarnings([]);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('target', activeTab);
      const res = await apiUpload<{
        valid: boolean;
        name: string;
        target: 'invoice' | 'report';
        html: string;
        warnings: string[];
        config_patch?: Record<string, unknown> | null;
      }>('/api/v1/tenants/company/print-template/validate/', form);

      if (res.warnings?.length) {
        setExtWarnings(res.warnings);
      }

      if (activeTab === 'invoice') {
        setInvCfg((prev) => ({
          ...prev,
          ...(res.config_patch && typeof res.config_patch === 'object' ? (res.config_patch as Partial<InvoicePrintConfig>) : {}),
          external_template_enabled: Boolean(res.html),
          external_template_name: res.name,
          external_template_html: res.html || '',
        }));
      } else if (activeTab === 'thermal') {
        setThermalCfg((prev) => ({
          ...prev,
          ...(res.config_patch && typeof res.config_patch === 'object' ? (res.config_patch as Partial<ThermalPrintConfig>) : {}),
          external_template_enabled: Boolean(res.html),
          external_template_name: res.name,
          external_template_html: res.html || '',
        }));
      } else {
        setRepCfg((prev) => ({
          ...prev,
          ...(res.config_patch && typeof res.config_patch === 'object' ? (res.config_patch as Partial<ReportPrintConfig>) : {}),
          external_template_enabled: Boolean(res.html),
          external_template_name: res.name,
          external_template_html: res.html || '',
        }));
      }
      setMsg({ type: 'success', text: t('printStudio.importSuccess') });
    } catch (err) {
      setMsg({
        type: 'error',
        text: err instanceof ApiError ? err.message : t('common.error'),
      });
    } finally {
      setUploadingExt(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleCopyToken = async (token: string) => {
    try {
      await navigator.clipboard.writeText(token);
    } catch {
      // ignore clipboard errors
    }
    setMsg({ type: 'success', text: `${t('printStudio.variableCopied')} ${token}` });
  };

  const moveColumn = (index: number, delta: -1 | 1) => {
    const next = [...invCfg.columns_order];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setInvCfg({ ...invCfg, columns_order: next });
  };

  const fontPx = (sz: 'sm' | 'md' | 'lg') => (sz === 'sm' ? 11.5 : sz === 'lg' ? 14 : 12.5);
  const invDir: 'rtl' | 'ltr' = invCfg.language === 'en' ? 'ltr' : 'rtl';

  const colLabels: Record<string, string> = {
    code: t('reports.col.code'),
    product: t('reports.col.productName'),
    qty: t('reports.col.qtyTotal'),
    price: t('printStudio.unitPrice'),
    total: t('reports.col.total'),
  };

  const buildSampleLogoHtml = (primaryColor: string) =>
    company?.logo_url
      ? `<img src="${company.logo_url}" alt="${escapeHtmlText(company.name)}" style="height:38px;max-width:110px;width:auto;object-fit:contain;display:block" />`
      : `<div style="display:inline-flex;align-items:center;gap:6px;padding:6px 10px;border-radius:10px;background:${primaryColor};color:#ffffff;font-weight:900;font-size:13px;white-space:nowrap"><span>LEDAR</span><span style="color:#e2b75b">| ليدار</span></div>`;

  const renderSampleInvoiceExternalHtml = () => {
    if (!invCfg.external_template_enabled || !invCfg.external_template_html?.trim()) return '';
    const ctx = inspectTablePlaceholderContext(invCfg.external_template_html, 'items_table');
    const rowsHtml = SAMPLE_LINES.map((ln) =>
      ctx.insideTable && ctx.headerColCount === 6
        ? `<tr><td dir="ltr">${escapeHtmlText(ln.code)}</td><td>${escapeHtmlText(ln.name)}</td><td dir="ltr">${escapeHtmlText(ln.qty)}</td><td dir="ltr">${escapeHtmlText(ln.price)}</td><td dir="ltr">0</td><td dir="ltr">${escapeHtmlText(ln.total)}</td></tr>`
        : `<tr>${invCfg.columns_order
            .map((c) => `<td>${escapeHtmlText(c === 'product' ? ln.name : ln[c as keyof typeof ln])}</td>`)
            .join('')}</tr>`
    ).join('');
    const itemsTable = ctx.insideTable
      ? rowsHtml
      : `<table><thead><tr>${invCfg.columns_order
          .map((c) => `<th>${escapeHtmlText(colLabels[c])}</th>`)
          .join('')}</tr></thead><tbody>${rowsHtml}</tbody></table>`;
    return renderExternalTemplate(invCfg.external_template_html, {
      company_name: company?.name || 'TEST - شركة ليدار التجريبية',
      company_logo: invCfg.show_logo ? buildSampleLogoHtml(invCfg.primary_color) : '',
      company_phone: company?.phone || '0770 123 4567',
      company_address: company?.address || 'بغداد — المنصور',
      company_tax_id: company?.tax_number || 'IQ-TAX-2026-0099',
      invoice_number: 'INV-2026-0001',
      invoice_date: '2026-12-22',
      status: t('sales.invoices.statuses.POSTED'),
      branch_name: 'TEST - فرع بغداد',
      customer_name: 'TEST - أسواق الرافدين',
      items_table: itemsTable,
      subtotal: '1,210,000',
      discount: '10,000',
      total: '1,200,000',
      paid: '1,000,000',
      remaining: '200,000',
      currency: 'د.ع',
      footer_note: invCfg.footer_note,
      print_date: '2026-12-22',
    });
  };

  const renderSampleReportExternalHtml = () => {
    if (!repCfg.external_template_enabled || !repCfg.external_template_html?.trim()) return '';
    const repCtx = inspectTablePlaceholderContext(repCfg.external_template_html, 'table_html');
    const repRows = `<tr><td dir="ltr">1101</td><td>الصندوق</td><td dir="ltr">13,101,000</td><td dir="ltr">3,580,000</td></tr>
        <tr><td dir="ltr">1104</td><td>المخزون</td><td dir="ltr">28,290,000</td><td dir="ltr">1,690,000</td></tr>
        <tr style="font-weight:800;background:#f1f5f9"><td colspan="2">${escapeHtmlText(t('reports.col.total'))}</td><td dir="ltr">45,521,000</td><td dir="ltr">45,521,000</td></tr>`;
    const tableHtml = repCtx.insideTable
      ? repRows
      : `<table>
      <thead><tr>
        <th>${escapeHtmlText(t('accounting.chart.code'))}</th>
        <th>${escapeHtmlText(t('accounting.chart.name'))}</th>
        <th>${escapeHtmlText(t('reports.debitTotal'))}</th>
        <th>${escapeHtmlText(t('reports.creditTotal'))}</th>
      </tr></thead>
      <tbody>${repRows}</tbody>
    </table>`;
    return renderExternalTemplate(repCfg.external_template_html, {
      company_name: company?.name || 'TEST - شركة ليدار التجريبية',
      company_logo: repCfg.show_logo ? buildSampleLogoHtml(repCfg.primary_color) : '',
      company_phone: company?.phone || '0770 123 4567',
      company_address: company?.address || 'بغداد — المنصور',
      report_title: t('reports.trialBalanceTitle'),
      header_note: repCfg.header_note || '',
      print_date: '2026-12-22',
      table_html: tableHtml,
      footer_note: repCfg.footer_note || 'LEDAR | ليدار',
      page_number: t('printStudio.pageOf'),
    });
  };

  const handleTestPrintInvoice = () => {
    const win = window.open('', '_blank', invCfg.template === 'THERMAL_80' ? 'width=420,height=680' : 'width=940,height=760');
    if (!win) return;
    const html = renderSalesInvoiceDocument(
      {
        invoice_number: 'INV-2026-0001',
        invoice_date: '2026-12-22',
        status_label: t('printStudio.statusPOSTED'),
        customer_name: 'TEST - أسواق الرافدين',
        branch_name: 'TEST - فرع بغداد',
        currency: 'د.ع',
        subtotal: '1,210,000',
        discount: '10,000',
        total: '1,200,000',
        paid: '1,000,000',
        remaining: '200,000',
        lines: SAMPLE_LINES,
      },
      {
        name: company?.name || 'TEST - شركة ليدار التجريبية',
        phone: company?.phone || '0770 123 4567',
        address: company?.address || 'بغداد — المنصور',
        tax_number: company?.tax_number || 'IQ-TAX-2026-0099',
        logo_url: company?.logo_url ?? null,
      },
      invCfg,
      {
        invoiceTitle: t('sales.print.invoiceTitle'),
        invoiceNumber: t('reports.col.invoiceNumber'),
        date: t('accounting.entry.date'),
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
          code: colLabels.code,
          product: colLabels.product,
          qty: colLabels.qty,
          price: colLabels.price,
          total: colLabels.total,
        },
      },
      { autoPrint: true }
    );
    win.document.open();
    win.document.write(html);
    win.document.close();
  };

  const handleTestPrintReport = () => {
    localStorage.setItem('ledar_print_settings', JSON.stringify({ invoice: invCfg, report: repCfg }));
    printTableReport(
      t('reports.trialBalanceTitle'),
      company?.name || t('brand.name'),
      [t('accounting.chart.code'), t('accounting.chart.name'), t('reports.debitTotal'), t('reports.creditTotal')],
      [
        ['1101', 'الصندوق', '13,101,000', '3,580,000'],
        ['1104', 'المخزون', '28,290,000', '1,690,000'],
        ['', t('reports.col.total'), '45,521,000', '45,521,000'],
      ],
      dir
    );
  };

  const logoElement = company?.logo_url ? (
    <img
      src={company.logo_url}
      alt={company.name}
      style={{ height: 38, maxWidth: 110, width: 'auto', objectFit: 'contain', display: 'block' }}
    />
  ) : (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '6px 10px',
        borderRadius: 10,
        background: activeTab === 'invoice' ? invCfg.primary_color : repCfg.primary_color,
        color: '#ffffff',
        fontWeight: 900,
        fontSize: 13,
        letterSpacing: 0.4,
        whiteSpace: 'nowrap',
      }}
      data-testid="preview-logo-badge"
    >
      <span>LEDAR</span>
      <span style={{ color: '#e2b75b' }}>| ليدار</span>
    </div>
  );

  const activeExtEnabled =
    activeTab === 'invoice'
      ? Boolean(invCfg.external_template_enabled && invCfg.external_template_html?.trim())
      : activeTab === 'thermal'
      ? Boolean(thermalCfg.external_template_enabled && thermalCfg.external_template_html?.trim())
      : Boolean(repCfg.external_template_enabled && repCfg.external_template_html?.trim());
  const activeExtName =
    activeTab === 'invoice'
      ? invCfg.external_template_name
      : activeTab === 'thermal'
      ? thermalCfg.external_template_name
      : repCfg.external_template_name;
  const activeVars =
    activeTab === 'invoice'
      ? INVOICE_TEMPLATE_VARS
      : activeTab === 'thermal'
      ? THERMAL_TEMPLATE_VARS
      : REPORT_TEMPLATE_VARS;
  const invoiceExternalRendered = renderSampleInvoiceExternalHtml();
  const reportExternalRendered = renderSampleReportExternalHtml();

  const buildThermalSampleDoc = (autoPrint: boolean) =>
    renderThermalSalesReceiptDocument(
      {
        invoice_number: 'INV-2026-0001',
        invoice_date: '2026-12-22',
        invoice_time: '14:35',
        cashier_name: 'TEST - مالك الشركة',
        payment_method: t('printStudio.payPartial'),
        status_label: t('sales.invoices.statuses.POSTED'),
        customer_name: 'TEST - أسواق الرافدين',
        branch_name: 'TEST - فرع بغداد',
        currency: 'IQD',
        subtotal: '1,210,000',
        discount: '10,000',
        total: '1,200,000',
        paid: '1,000,000',
        remaining: '200,000',
        lines: SAMPLE_LINES,
      },
      {
        name: company?.name || 'TEST - شركة ليدار التجريبية',
        phone: company?.phone || '0770 123 4567',
        address: company?.address || 'بغداد — المنصور',
        tax_number: company?.tax_number || 'IQ-TAX-2026-0099',
        logo_url: company?.logo_url ?? null,
      },
      thermalCfg,
      {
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
          code: colLabels.code,
          product: colLabels.product,
          qty: colLabels.qty,
          price: colLabels.price,
          total: colLabels.total,
        },
      },
      { autoPrint }
    );

  const handleTestPrintThermal = () => {
    const win = window.open('', '_blank', 'width=400,height=660');
    if (!win) return;
    win.document.open();
    win.document.write(buildThermalSampleDoc(true));
    win.document.close();
  };

  return (
    <div data-testid="print-studio-view">
      <div className="ref-page-header">
        <div>
          <h1 className="ref-page-title">{t('settingsP9.printSettingsTitle')}</h1>
          <p className="card-subtitle" style={{ marginTop: 4 }}>{t('printStudio.subtitle')}</p>
        </div>
        <div className="ref-toolbar">
          <button type="button" className="btn-ref-outline" onClick={() => void handleCopyDesign()} data-testid="print-copy-btn">
            <Copy size={14} /> <span>{t('printStudio.copyDesign')}</span>
          </button>
          <button type="button" className="btn-ref-outline" onClick={handleResetDefault} data-testid="print-reset-btn">
            <RotateCcw size={14} /> <span>{t('printStudio.resetDefault')}</span>
          </button>
          {canManage && (
            <button type="button" className="btn-ref-teal" disabled={saving} onClick={() => void handleSave()} data-testid="save-print-studio-btn">
              <CheckCircle2 size={15} /> <span>{t('settingsP9.saveChanges')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Three Inner Tabs + External Template Import Trigger */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={activeTab === 'invoice' ? 'btn-ref-teal' : 'btn-ref-outline'}
            onClick={() => { setActiveTab('invoice'); setExtWarnings([]); }}
            data-testid="print-tab-invoice"
          >
            <Receipt size={15} />
            <span>{t('printStudio.invoiceTab')}</span>
          </button>
          <button
            type="button"
            className={activeTab === 'thermal' ? 'btn-ref-teal' : 'btn-ref-outline'}
            onClick={() => { setActiveTab('thermal'); setExtWarnings([]); }}
            data-testid="print-tab-thermal"
          >
            <Printer size={15} />
            <span>{t('printStudio.thermalTab')}</span>
          </button>
          <button
            type="button"
            className={activeTab === 'report' ? 'btn-ref-teal' : 'btn-ref-outline'}
            onClick={() => { setActiveTab('report'); setExtWarnings([]); }}
            data-testid="print-tab-report"
          >
            <FileSpreadsheet size={15} />
            <span>{t('printStudio.reportTab')}</span>
          </button>
        </div>

        <button
          type="button"
          className={showImportPanel ? 'btn-ref-teal' : 'btn-ref-outline'}
          onClick={() => setShowImportPanel((v) => !v)}
          data-testid={
            activeTab === 'invoice'
              ? 'import-external-invoice-btn'
              : activeTab === 'thermal'
              ? 'import-external-thermal-btn'
              : 'import-external-report-btn'
          }
          style={showImportPanel ? { fontWeight: 700 } : { borderColor: '#0d9488', color: '#0b2142', fontWeight: 700 }}
        >
          <FileUp size={15} />
          <span>{t('printStudio.importExternalBtn')}</span>
          {activeExtEnabled && (
            <span className="pill-badge pill-teal" style={{ fontSize: 10.5, padding: '2px 7px' }}>
              {t('printStudio.externalActiveBadge')}
            </span>
          )}
        </button>
      </div>

      {/* EXTERNAL TEMPLATE IMPORT PANEL */}
      {showImportPanel && (
        <div
          className="ref-card ref-card-pad"
          style={{ marginBottom: 18, border: '1.5px solid #0d9488', background: '#f8fafc' }}
          data-testid="external-template-panel"
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Code2 size={18} color="#0d9488" />
              <strong style={{ color: '#0b2142', fontSize: 14.5 }}>
                {t('printStudio.importPanelTitle')} —{' '}
                {activeTab === 'invoice'
                  ? t('printStudio.invoiceTab')
                  : activeTab === 'thermal'
                  ? t('printStudio.thermalTab')
                  : t('printStudio.reportTab')}
              </strong>
            </div>
            <button
              type="button"
              className="btn-ref-outline"
              onClick={() => downloadSampleTemplate(activeTab)}
              data-testid="download-sample-template-btn"
            >
              <Download size={14} />
              <span>{t('printStudio.downloadSample')}</span>
            </button>
          </div>

          {/* Drag & Drop Upload Zone */}
          <div
            onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              void handleUploadExternalFile(e.dataTransfer.files?.[0]);
            }}
            onClick={() => fileInputRef.current?.click()}
            style={{
              border: `2px dashed ${dragActive ? '#0d9488' : '#94a3b8'}`,
              background: dragActive ? '#f0fdfa' : '#ffffff',
              borderRadius: 12,
              padding: '18px 14px',
              textAlign: 'center',
              cursor: 'pointer',
              marginBottom: 12,
            }}
            data-testid="external-template-dropzone"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".html,.htm,.json"
              style={{ display: 'none' }}
              data-testid="external-template-file-input"
              onChange={(e) => void handleUploadExternalFile(e.target.files?.[0])}
            />
            <Upload size={22} color="#0d9488" style={{ marginBottom: 6 }} />
            <div style={{ fontWeight: 700, color: '#0b2142', fontSize: 13.5 }}>
              {uploadingExt ? t('common.loading') : t('printStudio.importDropHint')}
            </div>
            {activeExtEnabled && activeExtName && (
              <div style={{ marginTop: 6 }}>
                <span className="pill-badge pill-teal" data-testid="active-external-template-name">
                  {t('printStudio.externalActiveBadge')}: {activeExtName}
                </span>
              </div>
            )}
          </div>

          {/* Security & Tenant Isolation Banner */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#0f766e', background: '#f0fdfa', border: '1px solid #ccfbf1', borderRadius: 8, padding: '8px 10px', marginBottom: 12 }}>
            <ShieldCheck size={16} style={{ flexShrink: 0 }} />
            <span>{t('printStudio.securitySanitized')} {t('printStudio.tenantScopedNote')}</span>
          </div>

          {extWarnings.length > 0 && (
            <div className="alert alert-error" style={{ marginBottom: 12, fontSize: 12 }} data-testid="sanitization-warnings">
              {extWarnings.join(' ')}
            </div>
          )}

          {/* Available Template Variables */}
          <div style={{ marginBottom: 14 }} data-testid="template-variables-list">
            <div style={{ fontSize: 12.5, fontWeight: 700, color: '#0b2142', marginBottom: 8 }}>
              {t('printStudio.variablesTitle')}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {activeVars.map((v) => (
                <button
                  key={v.token}
                  type="button"
                  onClick={() => void handleCopyToken(v.token)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '4px 9px',
                    borderRadius: 8,
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                    fontSize: 11.5,
                    cursor: 'pointer',
                    color: '#0b2142',
                  }}
                >
                  <code dir="ltr" style={{ fontWeight: 800, color: '#0d9488' }}>{v.token}</code>
                  <span style={{ color: '#475569' }}>{language === 'en' ? v.en : language === 'ckb' ? v.ckb : v.ar}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Action Buttons */}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {canManage && (
              <button
                type="button"
                className="btn-ref-teal"
                disabled={saving || !activeExtEnabled}
                onClick={() => void handleSave()}
                data-testid="save-imported-template-btn"
              >
                <CheckCircle2 size={15} />
                <span>{t('printStudio.saveImported')}</span>
              </button>
            )}
            <button
              type="button"
              className="btn-ref-outline"
              onClick={handleResetDefault}
              data-testid="reset-external-template-btn"
            >
              <RotateCcw size={14} />
              <span>{t('printStudio.resetDefault')}</span>
            </button>
          </div>
        </div>
      )}

      {msg && (
        <div className={`alert ${msg.type === 'success' ? 'alert-success' : 'alert-error'}`} style={{ marginBottom: 14 }}>
          {msg.text}
        </div>
      )}

      {/* TAB 1: SALES INVOICE PRINT DESIGN */}
      {activeTab === 'invoice' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 18, alignItems: 'start', maxWidth: '100%' }}>
          {/* Controls Panel */}
          <div className="ref-card ref-card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0, maxWidth: '100%' }}>
            <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('settingsP9.printTemplate')}</label>
                <select className="select" value={invCfg.template} onChange={(e) => setInvCfg({ ...invCfg, template: e.target.value as 'A4' | 'THERMAL_80' })} data-testid="inv-template-select">
                  <option value="A4">{t('settingsP9.templateA4')}</option>
                  <option value="THERMAL_80">{t('settingsP9.templateThermal')}</option>
                </select>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('printStudio.invoiceLanguage')}</label>
                <select className="select" value={invCfg.language} onChange={(e) => setInvCfg({ ...invCfg, language: e.target.value as 'ar' | 'en' | 'ckb' })}>
                  <option value="ar">العربية (RTL)</option>
                  <option value="en">English (LTR)</option>
                  <option value="ckb">کوردی (RTL)</option>
                </select>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('printStudio.fontSize')}</label>
                <select className="select" value={invCfg.font_size} onChange={(e) => setInvCfg({ ...invCfg, font_size: e.target.value as 'sm' | 'md' | 'lg' })}>
                  <option value="sm">{t('printStudio.sizeSm')}</option>
                  <option value="md">{t('printStudio.sizeMd')}</option>
                  <option value="lg">{t('printStudio.sizeLg')}</option>
                </select>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('printStudio.marginMm')}</label>
                <input type="number" className="input" dir="ltr" min={6} max={28} value={invCfg.margin_mm} onChange={(e) => setInvCfg({ ...invCfg, margin_mm: Number(e.target.value) || 12 })} />
              </div>
            </div>

            {/* Color Presets & Pickers */}
            <div>
              <label className="field-label">{t('printStudio.brandColors')}</label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                {COLOR_PRESETS.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    className="btn-ref-outline"
                    style={{ padding: '4px 9px', fontSize: 11.5 }}
                    onClick={() => setInvCfg({ ...invCfg, primary_color: p.primary, accent_color: p.accent })}
                  >
                    <span style={{ width: 10, height: 10, borderRadius: '50%', background: p.primary, display: 'inline-block' }} />
                    <span style={{ width: 10, height: 10, borderRadius: '50%', background: p.accent, display: 'inline-block' }} />
                    <span>{p.name}</span>
                  </button>
                ))}
                <input type="color" value={invCfg.primary_color} onChange={(e) => setInvCfg({ ...invCfg, primary_color: e.target.value })} title="Primary" />
                <input type="color" value={invCfg.accent_color} onChange={(e) => setInvCfg({ ...invCfg, accent_color: e.target.value })} title="Accent" />
              </div>
            </div>

            {/* Toggles */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, fontSize: 13 }}>
              {([
                ['show_logo', t('printStudio.showLogo')],
                ['show_company_info', t('printStudio.showCompanyInfo')],
                ['show_tax_number', t('printStudio.showTaxNumber')],
                ['show_product_image', t('printStudio.showProductImage')],
                ['show_barcode', t('printStudio.showBarcode')],
                ['show_signature', t('printStudio.showSignature')],
              ] as const).map(([key, lbl]) => (
                <label key={key} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(invCfg[key])}
                    onChange={(e) => setInvCfg({ ...invCfg, [key]: e.target.checked })}
                  />
                  <span>{lbl}</span>
                </label>
              ))}
            </div>

            {/* Columns Reorder */}
            <div>
              <label className="field-label">{t('printStudio.columnsOrder')}</label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {invCfg.columns_order.map((col, idx) => (
                  <div key={col} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '5px 10px', borderRadius: 8, background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: 12.5, fontWeight: 700 }}>
                    <span>{idx + 1}. {colLabels[col]}</span>
                    <div style={{ display: 'inline-flex', gap: 4 }}>
                      <button type="button" className="topbar-mini-btn" disabled={idx === 0} onClick={() => moveColumn(idx, -1)}><ArrowUp size={12} /></button>
                      <button type="button" className="topbar-mini-btn" disabled={idx === invCfg.columns_order.length - 1} onClick={() => moveColumn(idx, 1)}><ArrowDown size={12} /></button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('settingsP9.footerNote')}</label>
              <textarea className="input" rows={2} value={invCfg.footer_note} onChange={(e) => setInvCfg({ ...invCfg, footer_note: e.target.value })} />
            </div>

            <button type="button" className="btn-ref-outline" onClick={handleTestPrintInvoice} data-testid="test-print-invoice-btn">
              <Printer size={15} /> <span>{t('printStudio.testPrint')}</span>
            </button>
          </div>

          {/* LIVE INVOICE PREVIEW (Correctly Proportioned, Never Clipped!) */}
          <div className="ref-card ref-card-pad" style={{ background: '#f1f5f9' }} data-testid="invoice-live-preview">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
              <strong style={{ color: '#0b2142', fontSize: 13.5 }}>{t('settingsP9.printPreview')} ({invCfg.template === 'A4' ? 'A4' : '80mm'})</strong>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                {invoiceExternalRendered && <span className="pill-badge pill-gold">{t('printStudio.externalActiveBadge')}</span>}
                <span className="pill-badge pill-teal">{invCfg.language.toUpperCase()}</span>
              </div>
            </div>

            {invoiceExternalRendered ? (
              <iframe
                title="External Invoice Live Preview"
                sandbox=""
                srcDoc={buildExternalPreviewDocument(invoiceExternalRendered, invDir, 'LEDAR Invoice Preview', invCfg.margin_mm, false)}
                style={{
                  width: '100%',
                  minHeight: 480,
                  border: '1px solid #cbd5e1',
                  borderRadius: 10,
                  background: '#ffffff',
                  boxShadow: '0 8px 26px rgba(11, 33, 66, 0.12)',
                }}
                data-testid="invoice-external-preview-iframe"
              />
            ) : invCfg.template === 'THERMAL_80' ? (
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <iframe
                  title="Thermal 80mm Live Preview"
                  sandbox=""
                  srcDoc={renderSalesInvoiceDocument(
                    {
                      invoice_number: 'INV-2026-0001',
                      invoice_date: '2026-12-22',
                      invoice_time: '14:35',
                      cashier_name: 'TEST - مالك الشركة',
                      payment_method: t('printStudio.payPartial'),
                      status_label: t('sales.invoices.statuses.POSTED'),
                      customer_name: 'TEST - أسواق الرافدين',
                      branch_name: 'TEST - فرع بغداد',
                      currency: 'د.ع',
                      subtotal: '1,210,000',
                      discount: '10,000',
                      total: '1,200,000',
                      paid: '1,000,000',
                      remaining: '200,000',
                      lines: SAMPLE_LINES,
                    },
                    {
                      name: company?.name || 'TEST - شركة ليدار التجريبية',
                      phone: company?.phone || '0770 123 4567',
                      address: company?.address || 'بغداد — المنصور',
                      tax_number: company?.tax_number || 'IQ-TAX-2026-0099',
                      logo_url: company?.logo_url ?? null,
                    },
                    invCfg,
                    {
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
                        code: colLabels.code,
                        product: colLabels.product,
                        qty: colLabels.qty,
                        price: colLabels.price,
                        total: colLabels.total,
                      },
                    },
                    { modeOverride: 'THERMAL_80', autoPrint: false }
                  )}
                  style={{
                    width: 'min(324px, 100%)',
                    minHeight: 540,
                    border: '1px solid #cbd5e1',
                    borderRadius: 10,
                    background: '#ffffff',
                    boxShadow: '0 8px 26px rgba(11, 33, 66, 0.14)',
                  }}
                  data-testid="thermal-live-preview-iframe"
                />
              </div>
            ) : (
            <div
              dir={invDir}
              style={{
                background: '#ffffff',
                borderRadius: 10,
                boxShadow: '0 8px 26px rgba(11, 33, 66, 0.12)',
                padding: Math.max(14, invCfg.margin_mm + 6),
                maxWidth: '100%',
                margin: '0 auto',
                fontSize: fontPx(invCfg.font_size),
                color: '#0b2142',
                overflow: 'hidden',
              }}
            >
              {/* Header */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, borderBottom: `2px solid ${invCfg.primary_color}`, paddingBottom: 10, marginBottom: 12, flexWrap: 'wrap' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: fontPx(invCfg.font_size) + 3, color: invCfg.primary_color }}>
                    {company?.name || 'TEST - شركة ليدار التجريبية'}
                  </div>
                  {invCfg.show_company_info && (
                    <div style={{ fontSize: 11, color: '#475569', marginTop: 2 }}>
                      <span dir="ltr">{company?.phone || '0770 123 4567'}</span> • {company?.address || 'بغداد — المنصور'}
                    </div>
                  )}
                  {invCfg.show_tax_number && (
                    <div style={{ fontSize: 10.5, color: '#64748b' }} dir="ltr">
                      TAX: {company?.tax_number || 'IQ-TAX-2026-0099'}
                    </div>
                  )}
                </div>
                {invCfg.show_logo && <div style={{ flexShrink: 0 }}>{logoElement}</div>}
              </div>

              {/* Invoice Meta */}
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, background: '#f8fafc', padding: '8px 10px', borderRadius: 8, marginBottom: 12, fontSize: 11.5 }}>
                <div><strong>{t('reports.col.invoiceNumber')}:</strong> <span dir="ltr">INV-2026-0001</span></div>
                <div><strong>{t('accounting.entry.date')}:</strong> <span dir="ltr">2026-12-22</span></div>
                <div><strong>{t('reports.col.customer')}:</strong> TEST - أسواق الرافدين</div>
              </div>

              {/* Items Table */}
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: fontPx(invCfg.font_size) - 0.5 }}>
                  <thead>
                    <tr>
                      {invCfg.columns_order.map((c) => (
                        <th key={c} style={{ background: invCfg.primary_color, color: '#ffffff', padding: '7px 8px', textAlign: 'start', fontWeight: 700, whiteSpace: 'nowrap' }}>
                          {colLabels[c]}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {SAMPLE_LINES.map((ln) => (
                      <tr key={ln.code} style={{ borderBottom: '1px solid #e2e8f0' }}>
                        {invCfg.columns_order.map((c) => (
                          <td key={c} style={{ padding: '7px 8px', verticalAlign: 'middle' }} dir={c === 'product' ? invDir : 'ltr'}>
                            {c === 'product' ? (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                {invCfg.show_product_image && (
                                  <span style={{ width: 22, height: 22, borderRadius: 5, background: '#e2e8f0', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 800, color: invCfg.primary_color, flexShrink: 0 }}>
                                    P
                                  </span>
                                )}
                                <div>
                                  <div style={{ fontWeight: 700 }}>{ln.name}</div>
                                  {invCfg.show_barcode && <div style={{ fontSize: 10, color: '#64748b', fontFamily: 'monospace' }} dir="ltr">|||| {ln.barcode}</div>}
                                </div>
                              </div>
                            ) : (
                              <span style={{ fontWeight: c === 'total' ? 800 : 500 }}>{ln[c as keyof typeof ln]}</span>
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Summary Box */}
              <div style={{ marginTop: 12, padding: '10px 12px', borderRadius: 8, background: '#f8fafc', borderInlineStart: `4px solid ${invCfg.accent_color}`, display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, fontSize: 12 }}>
                <div><span style={{ color: '#64748b' }}>{t('reports.col.total')}</span><div style={{ fontWeight: 800 }} dir="ltr">1,200,000 د.ع</div></div>
                <div><span style={{ color: '#64748b' }}>{t('reports.paid')}</span><div style={{ fontWeight: 800, color: '#059669' }} dir="ltr">1,000,000 د.ع</div></div>
                <div><span style={{ color: '#64748b' }}>{t('reports.remaining')}</span><div style={{ fontWeight: 800, color: '#dc2626' }} dir="ltr">200,000 د.ع</div></div>
              </div>

              {invCfg.show_signature && (
                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 18, paddingTop: 10, fontSize: 11.5, color: '#475569' }}>
                  <span>{t('printStudio.sellerSig')}: ____________</span>
                  <span>{t('printStudio.receiverSig')}: ____________</span>
                </div>
              )}

              <div style={{ marginTop: 14, borderTop: '1px dashed #cbd5e1', paddingTop: 8, textAlign: 'center', fontSize: 11, color: '#475569' }}>
                {invCfg.footer_note}
              </div>
            </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: DEDICATED POS THERMAL 80MM DESIGN */}
      {activeTab === 'thermal' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 18, alignItems: 'start', maxWidth: '100%' }}>
          {/* Thermal Controls Panel */}
          <div className="ref-card ref-card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0, maxWidth: '100%' }}>
            <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('printStudio.invoiceLanguage')}</label>
                <select
                  className="select"
                  value={thermalCfg.language}
                  onChange={(e) => setThermalCfg({ ...thermalCfg, language: e.target.value as 'ar' | 'en' | 'ckb' })}
                >
                  <option value="ar">العربية (RTL)</option>
                  <option value="en">English (LTR)</option>
                  <option value="ckb">کوردی (RTL)</option>
                </select>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('printStudio.fontSize')}</label>
                <select
                  className="select"
                  value={thermalCfg.font_size}
                  onChange={(e) => setThermalCfg({ ...thermalCfg, font_size: e.target.value as 'sm' | 'md' | 'lg' })}
                  data-testid="thermal-font-size-select"
                >
                  <option value="sm">{t('printStudio.sizeSm')}</option>
                  <option value="md">{t('printStudio.sizeMd')}</option>
                  <option value="lg">{t('printStudio.sizeLg')}</option>
                </select>
              </div>
            </div>

            <div>
              <label className="field-label">{t('printStudio.brandColors')}</label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                {COLOR_PRESETS.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    className="btn-ref-outline"
                    style={{ padding: '4px 9px', fontSize: 11.5 }}
                    onClick={() => setThermalCfg({ ...thermalCfg, primary_color: p.primary })}
                  >
                    <span style={{ width: 10, height: 10, borderRadius: '50%', background: p.primary, display: 'inline-block' }} />
                    <span>{p.name}</span>
                  </button>
                ))}
                <input
                  type="color"
                  value={thermalCfg.primary_color}
                  onChange={(e) => setThermalCfg({ ...thermalCfg, primary_color: e.target.value })}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, fontSize: 13 }}>
              {([
                ['show_logo', t('printStudio.showLogo')],
                ['show_company_info', t('printStudio.showCompanyInfo')],
                ['show_tax_number', t('printStudio.showTaxNumber')],
                ['show_barcode', t('printStudio.showBarcode')],
                ['show_cashier', t('printStudio.showCashier')],
                ['show_customer', t('printStudio.showCustomer')],
                ['show_payment_method', t('printStudio.showPaymentMethod')],
              ] as const).map(([key, lbl]) => (
                <label key={key} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(thermalCfg[key])}
                    onChange={(e) => setThermalCfg({ ...thermalCfg, [key]: e.target.checked })}
                    data-testid={`thermal-toggle-${key}`}
                  />
                  <span>{lbl}</span>
                </label>
              ))}
            </div>

            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('printStudio.thankYouNote')}</label>
              <textarea
                className="input"
                rows={2}
                value={thermalCfg.footer_note}
                onChange={(e) => setThermalCfg({ ...thermalCfg, footer_note: e.target.value })}
                data-testid="thermal-footer-note-input"
              />
            </div>

            <button
              type="button"
              className="btn-ref-outline"
              onClick={handleTestPrintThermal}
              data-testid="test-print-thermal-btn"
            >
              <Printer size={15} /> <span>{t('printStudio.testPrintThermal')}</span>
            </button>
          </div>

          {/* LIVE NARROW 80MM THERMAL ROLL PREVIEW */}
          <div className="ref-card ref-card-pad" style={{ background: '#f1f5f9', minWidth: 0, maxWidth: '100%' }} data-testid="thermal-live-preview">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
              <strong style={{ color: '#0b2142', fontSize: 13.5 }}>{t('printStudio.thermalPreviewTitle')}</strong>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                {thermalCfg.external_template_enabled && thermalCfg.external_template_html?.trim() && (
                  <span className="pill-badge pill-gold">{t('printStudio.externalActiveBadge')}</span>
                )}
                <span className="pill-badge pill-teal">80mm</span>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <iframe
                title="Dedicated Thermal 80mm Preview"
                sandbox=""
                srcDoc={buildThermalSampleDoc(false)}
                style={{
                  width: 'min(316px, 100%)',
                  minHeight: 560,
                  border: '1px solid #cbd5e1',
                  borderRadius: 10,
                  background: '#ffffff',
                  boxShadow: '0 10px 28px rgba(11, 33, 66, 0.14)',
                }}
                data-testid="thermal-studio-preview-iframe"
              />
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: REPORTS & VOUCHERS PRINT DESIGN */}
      {activeTab === 'report' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 18, alignItems: 'start', maxWidth: '100%' }}>
          {/* Report Controls */}
          <div className="ref-card ref-card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0, maxWidth: '100%' }}>
            <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('printStudio.fontSize')}</label>
                <select className="select" value={repCfg.font_size} onChange={(e) => setRepCfg({ ...repCfg, font_size: e.target.value as 'sm' | 'md' | 'lg' })}>
                  <option value="sm">{t('printStudio.sizeSm')}</option>
                  <option value="md">{t('printStudio.sizeMd')}</option>
                  <option value="lg">{t('printStudio.sizeLg')}</option>
                </select>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('printStudio.marginMm')}</label>
                <input type="number" className="input" dir="ltr" min={6} max={28} value={repCfg.margin_mm} onChange={(e) => setRepCfg({ ...repCfg, margin_mm: Number(e.target.value) || 12 })} />
              </div>
            </div>

            <div>
              <label className="field-label">{t('printStudio.brandColors')}</label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                {COLOR_PRESETS.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    className="btn-ref-outline"
                    style={{ padding: '4px 9px', fontSize: 11.5 }}
                    onClick={() => setRepCfg({ ...repCfg, primary_color: p.primary, accent_color: p.accent })}
                  >
                    <span style={{ width: 10, height: 10, borderRadius: '50%', background: p.primary, display: 'inline-block' }} />
                    <span style={{ width: 10, height: 10, borderRadius: '50%', background: p.accent, display: 'inline-block' }} />
                    <span>{p.name}</span>
                  </button>
                ))}
                <input type="color" value={repCfg.primary_color} onChange={(e) => setRepCfg({ ...repCfg, primary_color: e.target.value })} />
                <input type="color" value={repCfg.accent_color} onChange={(e) => setRepCfg({ ...repCfg, accent_color: e.target.value })} />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, fontSize: 13 }}>
              {([
                ['show_logo', t('printStudio.showLogo')],
                ['show_header', t('printStudio.showHeader')],
                ['show_footer', t('printStudio.showFooter')],
                ['show_page_numbers', t('printStudio.showPageNumbers')],
                ['show_print_date', t('printStudio.showPrintDate')],
              ] as const).map(([key, lbl]) => (
                <label key={key} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(repCfg[key])}
                    onChange={(e) => setRepCfg({ ...repCfg, [key]: e.target.checked })}
                  />
                  <span>{lbl}</span>
                </label>
              ))}
            </div>

            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('printStudio.headerNote')}</label>
              <input className="input" value={repCfg.header_note} onChange={(e) => setRepCfg({ ...repCfg, header_note: e.target.value })} />
            </div>

            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('settingsP9.footerNote')}</label>
              <input className="input" value={repCfg.footer_note} onChange={(e) => setRepCfg({ ...repCfg, footer_note: e.target.value })} />
            </div>

            <button type="button" className="btn-ref-outline" onClick={handleTestPrintReport} data-testid="test-print-report-btn">
              <Printer size={15} /> <span>{t('printStudio.testPrint')}</span>
            </button>
          </div>

          {/* LIVE REPORT PREVIEW */}
          <div className="ref-card ref-card-pad" style={{ background: '#f1f5f9' }} data-testid="report-live-preview">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
              <strong style={{ color: '#0b2142', fontSize: 13.5 }}>{t('printStudio.reportPreviewTitle')}</strong>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                {reportExternalRendered && <span className="pill-badge pill-gold">{t('printStudio.externalActiveBadge')}</span>}
                <span className="pill-badge pill-teal">A4</span>
              </div>
            </div>

            {reportExternalRendered ? (
              <iframe
                title="External Report Live Preview"
                sandbox=""
                srcDoc={buildExternalPreviewDocument(reportExternalRendered, dir, 'LEDAR Report Preview', repCfg.margin_mm, false)}
                style={{
                  width: '100%',
                  minHeight: 460,
                  border: '1px solid #cbd5e1',
                  borderRadius: 10,
                  background: '#ffffff',
                  boxShadow: '0 8px 26px rgba(11, 33, 66, 0.12)',
                }}
                data-testid="report-external-preview-iframe"
              />
            ) : (
            <div
              dir={dir}
              style={{
                background: '#ffffff',
                borderRadius: 10,
                boxShadow: '0 8px 26px rgba(11, 33, 66, 0.12)',
                padding: Math.max(14, repCfg.margin_mm + 6),
                fontSize: fontPx(repCfg.font_size),
                color: '#0b2142',
              }}
            >
              {repCfg.show_header && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, borderBottom: `2px solid ${repCfg.primary_color}`, paddingBottom: 10, marginBottom: 12, flexWrap: 'wrap' }}>
                  <div>
                    <div style={{ fontWeight: 800, fontSize: fontPx(repCfg.font_size) + 3, color: repCfg.primary_color }}>
                      {company?.name || 'TEST - شركة ليدار التجريبية'}
                    </div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: repCfg.accent_color, marginTop: 2 }}>
                      {t('reports.trialBalanceTitle')}
                    </div>
                    {repCfg.header_note && <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>{repCfg.header_note}</div>}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                    {repCfg.show_logo && logoElement}
                    {repCfg.show_print_date && <span style={{ fontSize: 11, color: '#64748b' }} dir="ltr">2026-12-22</span>}
                  </div>
                </div>
              )}

              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: fontPx(repCfg.font_size) - 0.5 }}>
                <thead>
                  <tr>
                    <th style={{ background: repCfg.primary_color, color: '#fff', padding: '7px 8px', textAlign: 'start' }}>{t('accounting.chart.code')}</th>
                    <th style={{ background: repCfg.primary_color, color: '#fff', padding: '7px 8px', textAlign: 'start' }}>{t('accounting.chart.name')}</th>
                    <th style={{ background: repCfg.primary_color, color: '#fff', padding: '7px 8px', textAlign: 'start' }}>{t('reports.debitTotal')}</th>
                    <th style={{ background: repCfg.primary_color, color: '#fff', padding: '7px 8px', textAlign: 'start' }}>{t('reports.creditTotal')}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                    <td style={{ padding: '7px 8px' }} dir="ltr">1101</td>
                    <td style={{ padding: '7px 8px', fontWeight: 700 }}>الصندوق</td>
                    <td style={{ padding: '7px 8px' }} dir="ltr">13,101,000</td>
                    <td style={{ padding: '7px 8px' }} dir="ltr">3,580,000</td>
                  </tr>
                  <tr style={{ borderBottom: '1px solid #e2e8f0', background: '#f8fafc' }}>
                    <td style={{ padding: '7px 8px' }} dir="ltr">1104</td>
                    <td style={{ padding: '7px 8px', fontWeight: 700 }}>المخزون</td>
                    <td style={{ padding: '7px 8px' }} dir="ltr">28,290,000</td>
                    <td style={{ padding: '7px 8px' }} dir="ltr">1,690,000</td>
                  </tr>
                </tbody>
                <tfoot>
                  <tr style={{ background: '#f1f5f9', fontWeight: 800 }}>
                    <td colSpan={2} style={{ padding: '7px 8px' }}>{t('reports.col.total')}</td>
                    <td style={{ padding: '7px 8px' }} dir="ltr">45,521,000</td>
                    <td style={{ padding: '7px 8px' }} dir="ltr">45,521,000</td>
                  </tr>
                </tfoot>
              </table>

              {repCfg.show_footer && (
                <div style={{ marginTop: 14, borderTop: '1px dashed #cbd5e1', paddingTop: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: '#475569' }}>
                  <span>{repCfg.footer_note}</span>
                  {repCfg.show_page_numbers && <span>{t('printStudio.pageOf')}</span>}
                </div>
              )}
            </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
