import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Banknote,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  FileUp,
  Percent,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Upload,
} from 'lucide-react';
import { ApiError, apiRequest, apiUpload } from '../../api/client';
import type { PurchaseInvoiceDetail, SalesInvoiceItem } from '../../api/types';
import { ConfirmActionDialog } from '../../components/ConfirmActionDialog';
import { emitToast } from '../../context/ToastContext';
import { formatDecimalString } from '../accounting/formatters';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { printHtmlDocument } from '../../utils/printPageShell';
import {
  downloadSampleTemplate,
  INVOICE_TEMPLATE_VARS,
  REPORT_TEMPLATE_VARS,
  THERMAL_TEMPLATE_VARS,
} from '../../utils/externalPrintTemplates';
import {
  DEFAULT_PRINT_SETTINGS as UNIFIED_DEFAULTS,
  type InvoicePrintConfig,
  mergePrintSettings,
  type PrintFontFamily,
  type PrintPaperSize,
  type PrintSettingsBundle,
  type PrintTextAlign,
  renderReportDocument,
  renderSalesInvoiceDocument,
  renderThermalSalesReceiptDocument,
  type ReportPrintConfig,
  syncCompanyPrintCache,
  type ThermalPrintConfig,
} from '../../utils/printRenderer';
import {
  buildSampleVoucherData,
  DEFAULT_VOUCHER_PRINT_SETTINGS,
  downloadSampleVoucherTemplate,
  renderVoucherDocument,
  VOUCHER_TEMPLATE_VARS,
  type VoucherDesignKey,
  type VoucherDesignPreset,
  type VoucherPrintConfig,
  type VoucherPrintSettingsMap,
} from '../../utils/voucherPrintRenderer';

export { UNIFIED_DEFAULTS as DEFAULT_PRINT_SETTINGS };
const DEFAULT_PRINT_SETTINGS = UNIFIED_DEFAULTS;

const COLOR_PRESETS = [
  { name: 'LEDAR Navy', primary: '#0b2142', accent: '#0d9488' },
  { name: 'Royal Gold', primary: '#1e293b', accent: '#c99a3b' },
  { name: 'Emerald Pro', primary: '#064e3b', accent: '#10b981' },
  { name: 'Corporate Blue', primary: '#1e3a8a', accent: '#2563eb' },
];

const VOUCHER_GOLD_PRESETS = [
  { name: 'ذهبي كلاسيكي', accent: '#c99a3b', text: '#111827', bg: '#ffffff' },
  { name: 'ذهبي داكن', accent: '#a16207', text: '#111827', bg: '#ffffff' },
  { name: 'أسود رسمي', accent: '#374151', text: '#000000', bg: '#ffffff' },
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
  logo_data_url?: string | null;
}

export const PrintStudioView: React.FC = () => {
  const { t, dir, language } = useI18n();
  const { session, hasPermission, refreshSession } = useAuth();
  const canManage = hasPermission('company.manage');

  const [activeTab, setActiveTab] = useState<'invoice' | 'purchase_invoice' | 'thermal' | 'report' | 'vouchers'>('invoice');
  const [selectedVoucher, setSelectedVoucher] = useState<VoucherDesignKey>('discount_allowance');
  const [company, setCompany] = useState<CompanyApiResp | null>(null);
  const [liveSampleInvoice, setLiveSampleInvoice] = useState<SalesInvoiceItem | null>(null);
  const [liveSamplePurchase, setLiveSamplePurchase] = useState<PurchaseInvoiceDetail | null>(null);
  const [invCfg, setInvCfg] = useState<InvoicePrintConfig>(DEFAULT_PRINT_SETTINGS.invoice);
  const [purchaseInvCfg, setPurchaseInvCfg] = useState<InvoicePrintConfig>(
    DEFAULT_PRINT_SETTINGS.purchase_invoice || DEFAULT_PRINT_SETTINGS.invoice
  );
  const [thermalCfg, setThermalCfg] = useState<ThermalPrintConfig>(UNIFIED_DEFAULTS.thermal);
  const [repCfg, setRepCfg] = useState<ReportPrintConfig>(DEFAULT_PRINT_SETTINGS.report);
  const [vouchersCfg, setVouchersCfg] = useState<VoucherPrintSettingsMap>(DEFAULT_VOUCHER_PRINT_SETTINGS);
  const [saving, setSaving] = useState(false);
  const [uploadingExt, setUploadingExt] = useState(false);
  const [showImportPanel, setShowImportPanel] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [extWarnings, setExtWarnings] = useState<string[]>([]);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<CompanyApiResp>('/api/v1/tenants/company/');
      setCompany(res);
      const merged = mergePrintSettings(res);
      setInvCfg(merged.invoice);
      setPurchaseInvCfg(merged.purchase_invoice || merged.invoice);
      setThermalCfg(merged.thermal);
      setRepCfg(merged.report);
      if (merged.vouchers) setVouchersCfg(merged.vouchers);
      syncCompanyPrintCache({ ...res, print_settings: merged });
      // Fetch real latest posted Sales Invoice for live preview
      apiRequest<SalesInvoiceItem[]>('/api/v1/sales/invoices/')
        .then((list) => {
          const picked =
            list.find((i) => i.invoice_number === 'INV-2026-0001') ||
            list.find((i) => i.status !== 'DRAFT' && i.status !== 'CANCELLED') ||
            null;
          if (picked?.id) {
            return apiRequest<SalesInvoiceItem>(`/api/v1/sales/invoices/${picked.id}/`).then((detail) => {
              if (detail) setLiveSampleInvoice(detail);
            });
          }
          return undefined;
        })
        .catch(() => {
          // keep fallback sample
        });
      // Fetch real latest posted Purchase Invoice for live preview
      apiRequest<{ invoices: Array<{ id: string; invoice_number: string; status: string }> }>('/api/v1/purchases/invoices/')
        .then((resP) => {
          const listP = resP?.invoices ?? [];
          const pickedP =
            listP.find((i) => i.status !== 'DRAFT' && i.status !== 'CANCELLED') ||
            listP[0] ||
            null;
          if (pickedP?.id) {
            return apiRequest<PurchaseInvoiceDetail>(`/api/v1/purchases/invoices/${pickedP.id}/`).then((detail) => {
              if (detail) setLiveSamplePurchase(detail);
            });
          }
          return undefined;
        })
        .catch(() => {
          // keep fallback sample
        });
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, session?.active_company?.id, session?.active_company?.logo_url]);

  const effectiveCompanyProfile = {
    name: company?.name || session?.active_company?.name || 'TEST - شركة ليدار التجريبية',
    phone: company?.phone || session?.active_company?.phone || '0770 123 4567',
    address: company?.address || session?.active_company?.address || 'بغداد — المنصور',
    tax_number: company?.tax_number || session?.active_company?.tax_number || 'IQ-TAX-2026-0099',
    logo_url: session?.active_company?.logo_url ?? company?.logo_url ?? null,
    logo_data_url: session?.active_company?.logo_data_url ?? company?.logo_data_url ?? null,
  };

  const switchTab = (nextTab: 'invoice' | 'purchase_invoice' | 'thermal' | 'report' | 'vouchers') => {
    setActiveTab(nextTab);
    setExtWarnings([]);
  };

  const isPurchaseInvTab = activeTab === 'purchase_invoice';
  const activeInvCfg = isPurchaseInvTab ? purchaseInvCfg : invCfg;
  const setActiveInvCfg = isPurchaseInvTab ? setPurchaseInvCfg : setInvCfg;

  const activeVoucherCfg = vouchersCfg[selectedVoucher] ?? DEFAULT_VOUCHER_PRINT_SETTINGS[selectedVoucher];

  const updateActiveVoucher = (patch: Partial<VoucherPrintConfig>) => {
    setVouchersCfg((prev) => ({
      ...prev,
      [selectedVoucher]: {
        ...(prev[selectedVoucher] ?? DEFAULT_VOUCHER_PRINT_SETTINGS[selectedVoucher]),
        ...patch,
      },
    }));
  };

  const safeRenderDoc = (fn: () => string): string => {
    try {
      return fn();
    } catch {
      return `<!doctype html><html dir="${dir}"><body style="font-family:sans-serif;padding:16px;color:#0b2142">${t('common.error')}</body></html>`;
    }
  };

  const handleSave = async () => {
    if (!canManage) return;
    setSaving(true);
    setMsg(null);
    const bundle: PrintSettingsBundle = {
      invoice: invCfg,
      purchase_invoice: purchaseInvCfg,
      thermal: thermalCfg,
      report: repCfg,
      vouchers: vouchersCfg,
    };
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
        ...effectiveCompanyProfile,
        print_template: invCfg.template,
        invoice_footer_note: invCfg.footer_note,
        print_settings: bundle,
      });
      await refreshSession();
      setMsg({ type: 'success', text: t('settingsP9.savedSuccess') });
    } catch (err) {
      const text = err instanceof ApiError ? err.message : t('common.error');
      setMsg({ type: 'error', text });
      emitToast({ kind: 'error', message: text });
    } finally {
      setSaving(false);
    }
  };

  const handleCopyDesign = async () => {
    try {
      await navigator.clipboard.writeText(
        JSON.stringify({ invoice: invCfg, purchase_invoice: purchaseInvCfg, thermal: thermalCfg, report: repCfg, vouchers: vouchersCfg }, null, 2)
      );
      setMsg({ type: 'success', text: t('printStudio.copied') });
      emitToast({ kind: 'success', message: t('printStudio.copied') });
    } catch {
      setMsg({ type: 'success', text: t('printStudio.copied') });
    }
  };

  const handleResetDefaultConfirmed = () => {
    setResetConfirmOpen(false);
    setExtWarnings([]);
    if (activeTab === 'invoice') {
      setInvCfg({
        ...DEFAULT_PRINT_SETTINGS.invoice,
        external_template_enabled: false,
        external_template_name: '',
        external_template_html: '',
      });
    } else if (activeTab === 'purchase_invoice') {
      setPurchaseInvCfg({
        ...(DEFAULT_PRINT_SETTINGS.purchase_invoice || DEFAULT_PRINT_SETTINGS.invoice),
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
    } else if (activeTab === 'vouchers') {
      setVouchersCfg((prev) => ({
        ...prev,
        [selectedVoucher]: {
          ...DEFAULT_VOUCHER_PRINT_SETTINGS[selectedVoucher],
          external_template_enabled: false,
          external_template_name: '',
          external_template_html: '',
        },
      }));
    } else {
      setRepCfg({
        ...DEFAULT_PRINT_SETTINGS.report,
        external_template_enabled: false,
        external_template_name: '',
        external_template_html: '',
      });
    }
    setMsg({ type: 'success', text: t('printStudio.externalResetDone') });
    emitToast({ kind: 'success', message: t('printStudio.externalResetDone') });
  };

  const handleUploadExternalFile = async (file: File | null | undefined) => {
    if (!file) return;
    setUploadingExt(true);
    setMsg(null);
    setExtWarnings([]);
    try {
      const form = new FormData();
      form.append('file', file);
      const targetKey =
        activeTab === 'vouchers'
          ? `voucher_${selectedVoucher}`
          : activeTab === 'purchase_invoice'
          ? 'invoice'
          : activeTab;
      form.append('target', targetKey);
      const res = await apiUpload<{
        valid: boolean;
        name: string;
        target: string;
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
      } else if (activeTab === 'purchase_invoice') {
        setPurchaseInvCfg((prev) => ({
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
      } else if (activeTab === 'vouchers') {
        updateActiveVoucher({
          ...(res.config_patch && typeof res.config_patch === 'object' ? (res.config_patch as Partial<VoucherPrintConfig>) : {}),
          external_template_enabled: Boolean(res.html),
          external_template_name: res.name,
          external_template_html: res.html || '',
        });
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
      emitToast({ kind: 'success', message: t('printStudio.importSuccess') });
    } catch (err) {
      const text = err instanceof ApiError ? err.message : t('common.error');
      setMsg({ type: 'error', text });
      emitToast({ kind: 'error', message: text });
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
    const next = [...activeInvCfg.columns_order];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setActiveInvCfg({ ...activeInvCfg, columns_order: next });
  };

  const colLabels: Record<string, string> = {
    code: t('reports.col.code'),
    product: t('reports.col.productName'),
    qty: t('reports.col.qtyTotal'),
    price: t('printStudio.unitPrice'),
    total: t('reports.col.total'),
  };

  const sampleInvoiceData = (() => {
    if (liveSampleInvoice) {
      const currLbl = liveSampleInvoice.currency === 'USD' ? '$' : t('common.iqdShort');
      const totalNum = Number(liveSampleInvoice.total_amount || 0);
      const paidNum = Number(liveSampleInvoice.paid_amount || 0);
      const remNum = Number(liveSampleInvoice.remaining_amount || 0);
      const adjList = (
        (liveSampleInvoice as SalesInvoiceItem & {
          adjustment_vouchers?: Array<{ status?: string; voucher_kind: string; amount: string; voucher_number: string }>;
        }).adjustment_vouchers ?? []
      ).filter((v) => v.voucher_kind === 'SALES_ALLOWANCE');
      const allowSum = adjList.reduce((acc, v) => acc + Number(v.amount || 0), 0);
      const impliedAllow = Math.max(0, Number((totalNum - paidNum - remNum).toFixed(2)));
      const effectiveAllow = allowSum > 0 ? allowSum : impliedAllow;
      const allowNums = adjList.map((v) => v.voucher_number).join('، ');
      return {
        document_kind: 'SALES' as const,
        invoice_number: liveSampleInvoice.invoice_number,
        invoice_date: liveSampleInvoice.invoice_date,
        invoice_time: '14:35',
        cashier_name: liveSampleInvoice.created_by_name || session?.user?.full_name || 'TEST - مالك الشركة',
        sales_rep_name: liveSampleInvoice.sales_rep_name || '',
        payment_mode: liveSampleInvoice.payment_mode,
        payment_method: remNum <= 0 ? t('printStudio.payCash') : paidNum > 0 ? t('printStudio.payPartial') : t('printStudio.payCredit'),
        status_label: t(`sales.invoices.statuses.${liveSampleInvoice.status}`),
        customer_name: liveSampleInvoice.customer_name,
        party_phone: liveSampleInvoice.customer_phone || liveSampleInvoice.delivery_phone || '',
        party_address: liveSampleInvoice.customer_address || liveSampleInvoice.delivery_address || '',
        branch_name: liveSampleInvoice.branch_name,
        warehouse_name: liveSampleInvoice.warehouse_name,
        currency: currLbl,
        currency_code: liveSampleInvoice.currency,
        subtotal: formatDecimalString(liveSampleInvoice.subtotal, true),
        discount: formatDecimalString(liveSampleInvoice.discount_amount, true),
        total: formatDecimalString(liveSampleInvoice.total_amount, true),
        paid: formatDecimalString(liveSampleInvoice.paid_amount, true),
        allowances: effectiveAllow > 0 ? formatDecimalString(String(effectiveAllow), true) : undefined,
        allowances_label: allowNums ? `${t('reports.salesAllowances')} (${allowNums})` : t('reports.salesAllowances'),
        remaining: formatDecimalString(liveSampleInvoice.remaining_amount, true),
        previous_balance:
          liveSampleInvoice.customer_previous_balance !== undefined && liveSampleInvoice.customer_previous_balance !== null
            ? formatDecimalString(liveSampleInvoice.customer_previous_balance, true)
            : '0',
        current_balance:
          liveSampleInvoice.customer_current_balance !== undefined && liveSampleInvoice.customer_current_balance !== null
            ? formatDecimalString(liveSampleInvoice.customer_current_balance, true)
            : formatDecimalString(liveSampleInvoice.remaining_amount, true),
        notes: liveSampleInvoice.notes || '',
        lines:
          liveSampleInvoice.lines && liveSampleInvoice.lines.length > 0
            ? liveSampleInvoice.lines.map((l) => ({
                code: l.product_code || '—',
                name: l.product_name,
                qty: formatDecimalString(l.quantity, true),
                unit: l.uom_name || '',
                price: formatDecimalString(l.unit_price, true),
                total: formatDecimalString(l.line_total, true),
              }))
            : SAMPLE_LINES,
      };
    }
    return {
      document_kind: 'SALES' as const,
      invoice_number: 'INV-2026-0001',
      invoice_date: '2026-12-22',
      invoice_time: '14:35',
      cashier_name: session?.user?.full_name || 'TEST - مالك الشركة',
      sales_rep_name: '',
      payment_mode: 'PARTIAL' as const,
      payment_method: t('printStudio.payPartial'),
      status_label: t('sales.invoices.statuses.PARTIALLY_RETURNED'),
      customer_name: 'TEST - أسواق الرافدين',
      party_phone: '0770 123 4567',
      party_address: 'بغداد - الكرادة',
      branch_name: 'TEST - فرع بغداد',
      currency: t('common.iqdShort'),
      currency_code: 'IQD',
      subtotal: '1,200,000',
      discount: '0',
      total: '1,200,000',
      paid: '1,000,000',
      allowances: '1,000',
      allowances_label: `${t('reports.salesAllowances')} (SA-2026-0001)`,
      remaining: '199,000',
      previous_balance: '100,000',
      current_balance: '299,000',
      notes: '',
      lines: SAMPLE_LINES,
    };
  })();

  const samplePurchaseInvoiceData = (() => {
    if (liveSamplePurchase) {
      const currLbl = liveSamplePurchase.currency === 'USD' ? '$' : t('common.iqdShort');
      const paidNum = Number(liveSamplePurchase.paid_amount || 0);
      const remNum = Number(liveSamplePurchase.remaining_amount || 0);
      return {
        document_kind: 'PURCHASE' as const,
        invoice_number: liveSamplePurchase.invoice_number,
        invoice_date: liveSamplePurchase.invoice_date,
        invoice_time: '15:10',
        cashier_name: liveSamplePurchase.created_by_name || session?.user?.full_name || 'TEST - مالك الشركة',
        payment_mode: liveSamplePurchase.payment_mode,
        payment_method: remNum <= 0 ? t('printStudio.payCash') : paidNum > 0 ? t('printStudio.payPartial') : t('printStudio.payCredit'),
        status_label: t(`purchases.invoices.statuses.${liveSamplePurchase.status}`),
        customer_name: liveSamplePurchase.supplier_name,
        party_phone: liveSamplePurchase.supplier_phone || '',
        party_address: liveSamplePurchase.supplier_address || '',
        branch_name: liveSamplePurchase.branch_name,
        warehouse_name: liveSamplePurchase.warehouse_name,
        currency: currLbl,
        currency_code: liveSamplePurchase.currency,
        subtotal: formatDecimalString(liveSamplePurchase.subtotal, true),
        discount: formatDecimalString(liveSamplePurchase.discount_amount, true),
        total: formatDecimalString(liveSamplePurchase.total_amount, true),
        paid: formatDecimalString(liveSamplePurchase.paid_amount, true),
        remaining: formatDecimalString(liveSamplePurchase.remaining_amount, true),
        previous_balance:
          liveSamplePurchase.supplier_previous_balance !== undefined && liveSamplePurchase.supplier_previous_balance !== null
            ? formatDecimalString(liveSamplePurchase.supplier_previous_balance, true)
            : '0',
        current_balance:
          liveSamplePurchase.supplier_current_balance !== undefined && liveSamplePurchase.supplier_current_balance !== null
            ? formatDecimalString(liveSamplePurchase.supplier_current_balance, true)
            : formatDecimalString(liveSamplePurchase.remaining_amount, true),
        notes: liveSamplePurchase.notes || '',
        lines:
          liveSamplePurchase.lines && liveSamplePurchase.lines.length > 0
            ? liveSamplePurchase.lines.map((l) => ({
                code: l.product_code || '—',
                name: l.product_name,
                qty: formatDecimalString(l.quantity, true),
                unit: (l as typeof l & { uom_name?: string }).uom_name || l.unit_name || '',
                price: formatDecimalString(l.unit_cost, true),
                total: formatDecimalString(l.line_total, true),
              }))
            : SAMPLE_LINES,
      };
    }
    return {
      document_kind: 'PURCHASE' as const,
      invoice_number: 'PINV-2026-0001',
      invoice_date: '2026-12-22',
      invoice_time: '15:10',
      cashier_name: session?.user?.full_name || 'TEST - مالك الشركة',
      payment_mode: 'PARTIAL' as const,
      payment_method: t('printStudio.payPartial'),
      status_label: t('purchases.invoices.statuses.POSTED'),
      customer_name: 'شركة دجلة للتوريدات والاستيراد',
      party_phone: '0770 555 3322',
      party_address: 'بغداد - الشورجة التجارية',
      branch_name: 'TEST - فرع بغداد',
      currency: t('common.iqdShort'),
      currency_code: 'IQD',
      subtotal: '3,000,000',
      discount: '50,000',
      total: '2,950,000',
      paid: '1,000,000',
      remaining: '1,950,000',
      previous_balance: '0',
      current_balance: '1,950,000',
      notes: 'توريد بضاعة للمخزن الرئيسي',
      lines: SAMPLE_LINES,
    };
  })();

  const activeInvSampleData = isPurchaseInvTab ? samplePurchaseInvoiceData : sampleInvoiceData;
  const activeInvLabels = {
    invoiceTitle: isPurchaseInvTab ? t('purchases.print.invoiceTitle') : t('sales.print.invoiceTitle'),
    invoiceNumber: isPurchaseInvTab ? t('purchases.invoices.number') : t('reports.col.invoiceNumber'),
    date: t('accounting.entry.date'),
    cashier: t('printStudio.cashierLabel'),
    paymentMethod: t('printStudio.paymentMethodLabel'),
    status: t('printStudio.statusLabel'),
    customer: isPurchaseInvTab ? t('purchases.invoices.supplier') : t('sales.invoices.customer'),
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
      price: isPurchaseInvTab ? t('purchases.invoices.unitCost') : colLabels.price,
      total: colLabels.total,
    },
  };

  const handleTestPrintInvoice = () => {
    const html = renderSalesInvoiceDocument(
      activeInvSampleData,
      effectiveCompanyProfile,
      activeInvCfg,
      activeInvLabels,
      { autoPrint: true }
    );
    printHtmlDocument(html, activeInvCfg.template === 'THERMAL_80' ? 'width=420,height=680' : 'width=940,height=760');
  };

  const handleTestPrintReport = () => {
    const html = renderReportDocument(
      {
        title: t('reports.pnlTitle'),
        periodLabel: 'من 01/01/2026 إلى 31/12/2026',
        exchangeRate: 1310,
        formCode: 'FR-02',
        summaryCards: [
          { label: t('reports.netSales'), value: '1,850,000', unit: 'دينار عراقي', usdEquivalent: '1,412 USD', icon: 'coins' },
          { label: t('reports.operatingExpenses'), value: '1,320,500', unit: 'دينار عراقي', usdEquivalent: '1,008 USD', icon: 'wallet' },
          { label: t('reports.netProfit'), value: '529,500', unit: 'دينار عراقي', usdEquivalent: '404 USD', icon: 'trend', highlighted: true },
          { label: t('reports.bsTotalAssets'), value: '3,275,000', unit: 'دينار عراقي', usdEquivalent: '2,500 USD', icon: 'bank' },
        ],
        headers: ['ت', t('accounting.entry.description'), 'دينار عراقي (IQD)', 'دولار أمريكي (USD)'],
        rows: [
          ['', 'الإيرادات', '', ''],
          ['1', 'المبيعات / الإيرادات التشغيلية', '1,780,000', '1,359 USD'],
          ['2', 'إيرادات أخرى', '70,000', '53 USD'],
          ['', 'إجمالي الإيرادات', '1,850,000', '1,412 USD'],
          ['', 'المصروفات', '', ''],
          ['3', 'تكلفة المبيعات', '820,000', '626 USD'],
          ['4', 'مصروفات تشغيلية وإدارية', '500,500', '382 USD'],
          ['', 'إجمالي المصروفات', '1,320,500', '1,008 USD'],
          ['', t('reports.netProfit'), '529,500', '404 USD'],
        ],
        rowKinds: ['section', 'normal', 'normal', 'subtotal', 'section', 'normal', 'normal', 'subtotal', 'total'],
        printDate: new Date().toISOString().slice(0, 10),
        pageLabel: 'صفحة 1 من 1',
      },
      effectiveCompanyProfile,
      repCfg,
      { dir, autoPrint: true }
    );
    printHtmlDocument(html, 'width=1160,height=780');
  };

  const activeExtEnabled =
    activeTab === 'invoice' || activeTab === 'purchase_invoice'
      ? Boolean(activeInvCfg.external_template_enabled && activeInvCfg.external_template_html?.trim())
      : activeTab === 'thermal'
      ? Boolean(thermalCfg.external_template_enabled && thermalCfg.external_template_html?.trim())
      : activeTab === 'vouchers'
      ? Boolean(activeVoucherCfg.external_template_enabled && activeVoucherCfg.external_template_html?.trim())
      : Boolean(repCfg.external_template_enabled && repCfg.external_template_html?.trim());
  const activeExtName =
    activeTab === 'invoice' || activeTab === 'purchase_invoice'
      ? activeInvCfg.external_template_name
      : activeTab === 'thermal'
      ? thermalCfg.external_template_name
      : activeTab === 'vouchers'
      ? activeVoucherCfg.external_template_name
      : repCfg.external_template_name;
  const activeVars =
    activeTab === 'invoice' || activeTab === 'purchase_invoice'
      ? INVOICE_TEMPLATE_VARS
      : activeTab === 'thermal'
      ? THERMAL_TEMPLATE_VARS
      : activeTab === 'vouchers'
      ? VOUCHER_TEMPLATE_VARS
      : REPORT_TEMPLATE_VARS;
  const invoiceExternalRendered = Boolean(activeInvCfg.external_template_enabled && activeInvCfg.external_template_html?.trim());
  const reportExternalRendered = Boolean(repCfg.external_template_enabled && repCfg.external_template_html?.trim());
  const voucherExternalRendered = Boolean(
    activeVoucherCfg.external_template_enabled && activeVoucherCfg.external_template_html?.trim()
  );

  const handleTestPrintVoucher = () => {
    const html = renderVoucherDocument(
      selectedVoucher,
      buildSampleVoucherData(selectedVoucher),
      effectiveCompanyProfile,
      activeVoucherCfg,
      { dir, autoPrint: true }
    );
    printHtmlDocument(html, 'width=940,height=640');
  };

  const voucherMetaList: Array<{ key: VoucherDesignKey; label: string; icon: React.ReactNode }> = [
    { key: 'discount_allowance', label: t('printStudio.vouchers.types.discount_allowance'), icon: <Percent size={15} /> },
    { key: 'receipt', label: t('printStudio.vouchers.types.receipt'), icon: <Banknote size={15} /> },
    { key: 'payment', label: t('printStudio.vouchers.types.payment'), icon: <FileText size={15} /> },
    { key: 'currency_exchange', label: t('printStudio.vouchers.types.currency_exchange'), icon: <RefreshCw size={15} /> },
    { key: 'cash_transfer', label: t('printStudio.vouchers.types.cash_transfer'), icon: <ArrowLeftRight size={15} /> },
  ];

  const buildThermalSampleDoc = (autoPrint: boolean) =>
    renderThermalSalesReceiptDocument(
      sampleInvoiceData,
      effectiveCompanyProfile,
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
    printHtmlDocument(buildThermalSampleDoc(true), 'width=420,height=680');
  };

  return (
    <div className="sales-pro-view settings-pro-view" data-testid="print-studio-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#c99a3b' }}>
            <Printer size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('settingsP9.printSettingsTitle')}</h1>
            <p className="card-subtitle">{t('printStudio.subtitle')}</p>
          </div>
        </div>
        <div className="ref-toolbar">
          <button type="button" className="btn-ref-outline" onClick={() => void handleCopyDesign()} data-testid="print-copy-btn">
            <Copy size={14} /> <span>{t('printStudio.copyDesign')}</span>
          </button>
          <button type="button" className="btn-ref-outline" onClick={() => setResetConfirmOpen(true)} data-testid="print-reset-btn">
            <RotateCcw size={14} /> <span>{t('printStudio.resetDefault')}</span>
          </button>
          {canManage && (
            <button type="button" className="btn-ref-teal" disabled={saving} onClick={() => void handleSave()} data-testid="save-print-studio-btn">
              <CheckCircle2 size={15} /> <span>{t('settingsP9.saveChanges')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Four Inner Tabs + External Template Import Trigger */}
      <div
        role="tablist"
        aria-label={t('settingsP9.printSettingsTitle')}
        className="settings-print-tabstrip"
        style={{ position: 'relative', zIndex: 5 }}
        data-testid="print-studio-tablist"
      >
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'invoice'}
            aria-controls="print-panel-invoice"
            className={activeTab === 'invoice' ? 'btn-ref-teal' : 'btn-ref-outline'}
            onClick={() => switchTab('invoice')}
            data-testid="print-tab-invoice"
          >
            <Receipt size={15} />
            <span>{t('printStudio.invoiceTab')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'purchase_invoice'}
            aria-controls="print-panel-purchase-invoice"
            className={activeTab === 'purchase_invoice' ? 'btn-ref-teal' : 'btn-ref-outline'}
            onClick={() => switchTab('purchase_invoice')}
            data-testid="print-tab-purchase-invoice"
          >
            <ShoppingBag size={15} />
            <span>{t('printStudio.purchaseInvoiceTab')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'thermal'}
            aria-controls="print-panel-thermal"
            className={activeTab === 'thermal' ? 'btn-ref-teal' : 'btn-ref-outline'}
            onClick={() => switchTab('thermal')}
            data-testid="print-tab-thermal"
          >
            <Printer size={15} />
            <span>{t('printStudio.thermalTab')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'report'}
            aria-controls="print-panel-report"
            className={activeTab === 'report' ? 'btn-ref-teal' : 'btn-ref-outline'}
            onClick={() => switchTab('report')}
            data-testid="print-tab-report"
          >
            <FileSpreadsheet size={15} />
            <span>{t('printStudio.reportTab')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'vouchers'}
            aria-controls="print-panel-vouchers"
            className={activeTab === 'vouchers' ? 'btn-ref-teal' : 'btn-ref-outline'}
            onClick={() => switchTab('vouchers')}
            data-testid="print-tab-vouchers"
          >
            <FileText size={15} />
            <span>{t('printStudio.vouchersTab')}</span>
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
              : activeTab === 'vouchers'
              ? `import-external-voucher-${selectedVoucher}-btn`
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
                  : activeTab === 'purchase_invoice'
                  ? t('printStudio.purchaseInvoiceTab')
                  : activeTab === 'thermal'
                  ? t('printStudio.thermalTab')
                  : activeTab === 'vouchers'
                  ? `${t('printStudio.vouchersTab')} (${t(`printStudio.vouchers.types.${selectedVoucher}`)})`
                  : t('printStudio.reportTab')}
              </strong>
            </div>
            <button
              type="button"
              className="btn-ref-outline"
              onClick={() =>
                activeTab === 'vouchers'
                  ? downloadSampleVoucherTemplate(selectedVoucher)
                  : downloadSampleTemplate(activeTab === 'purchase_invoice' ? 'invoice' : activeTab)
              }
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
              onClick={() => setResetConfirmOpen(true)}
              data-testid="reset-external-template-btn"
            >
              <RotateCcw size={14} />
              <span>{t('printStudio.resetDefault')}</span>
            </button>
          </div>
        </div>
      )}

      {msg && msg.type === 'error' && (
        <div
          className="alert alert-error"
          style={{ marginBottom: 14 }}
          data-testid="print-studio-alert"
        >
          {msg.text}
        </div>
      )}

      {activeExtEnabled && (
        <div
          className="alert"
          style={{
            marginBottom: 14,
            background: '#fffbeb',
            border: '1px solid #f59e0b',
            color: '#92400e',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
          }}
          data-testid="external-override-notice"
        >
          <span>{t('printStudio.externalOverrideHint')}</span>
          <button
            type="button"
            className="btn-ref-outline"
            onClick={() => {
              if (activeTab === 'invoice') setInvCfg((p) => ({ ...p, external_template_enabled: false }));
              else if (activeTab === 'purchase_invoice') setPurchaseInvCfg((p) => ({ ...p, external_template_enabled: false }));
              else if (activeTab === 'thermal') setThermalCfg((p) => ({ ...p, external_template_enabled: false }));
              else if (activeTab === 'vouchers') updateActiveVoucher({ external_template_enabled: false });
              else setRepCfg((p) => ({ ...p, external_template_enabled: false }));
            }}
            data-testid="switch-to-standard-design-btn"
          >
            {t('printStudio.switchToStandard')}
          </button>
        </div>
      )}

      {/* TAB 1 & 2: SALES & PURCHASE INVOICE PRINT DESIGN (LIVE BOUND) */}
      {(activeTab === 'invoice' || activeTab === 'purchase_invoice') && (
        <div key={`panel-${activeTab}`} id={`print-panel-${activeTab}`} role="tabpanel" data-testid={`print-panel-${activeTab}`} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 18, alignItems: 'start', maxWidth: '100%' }}>
          {/* Controls Panel */}
          <div className="ref-card ref-card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0, maxWidth: '100%' }}>
            <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('settingsP9.printTemplate')}</label>
                <select className="select" value={activeInvCfg.template} onChange={(e) => setActiveInvCfg({ ...activeInvCfg, template: e.target.value as 'A4' | 'THERMAL_80' })} data-testid="inv-template-select">
                  <option value="A4">{t('settingsP9.templateA4')}</option>
                  <option value="THERMAL_80">{t('settingsP9.templateThermal')}</option>
                </select>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('printStudio.invoiceLanguage')}</label>
                <select className="select" value={activeInvCfg.language} onChange={(e) => setActiveInvCfg({ ...activeInvCfg, language: e.target.value as 'ar' | 'en' | 'ckb' })}>
                  <option value="ar">العربية (RTL)</option>
                  <option value="en">English (LTR)</option>
                  <option value="ckb">کوردی (RTL)</option>
                </select>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('printStudio.fontSize')}</label>
                <select className="select" value={activeInvCfg.font_size} onChange={(e) => setActiveInvCfg({ ...activeInvCfg, font_size: e.target.value as 'sm' | 'md' | 'lg' })}>
                  <option value="sm">{t('printStudio.sizeSm')}</option>
                  <option value="md">{t('printStudio.sizeMd')}</option>
                  <option value="lg">{t('printStudio.sizeLg')}</option>
                </select>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('printStudio.marginMm')}</label>
                <input type="number" className="input" dir="ltr" min={5} max={24} value={activeInvCfg.margin_mm} onChange={(e) => setActiveInvCfg({ ...activeInvCfg, margin_mm: Number(e.target.value) || 7 })} data-testid="inv-margin-input" />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('printStudio.paperSize')}</label>
                <select className="select" value={activeInvCfg.paper_size || 'A4'} onChange={(e) => setActiveInvCfg({ ...activeInvCfg, paper_size: e.target.value as PrintPaperSize })} data-testid="inv-paper-size-select">
                  <option value="A4">A4</option>
                  <option value="A5">A5</option>
                  <option value="Letter">Letter</option>
                </select>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('printStudio.fontFamily')}</label>
                <select className="select" value={activeInvCfg.font_family || 'arabic'} onChange={(e) => setActiveInvCfg({ ...activeInvCfg, font_family: e.target.value as PrintFontFamily })} data-testid="inv-font-family-select">
                  <option value="arabic">IBM Plex Arabic</option>
                  <option value="cairo">Cairo</option>
                  <option value="system">System UI</option>
                  <option value="mono">Monospace</option>
                </select>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('printStudio.textAlign')}</label>
                <select className="select" value={activeInvCfg.text_align || 'start'} onChange={(e) => setActiveInvCfg({ ...activeInvCfg, text_align: e.target.value as PrintTextAlign })} data-testid="inv-text-align-select">
                  <option value="start">{t('printStudio.alignStart')}</option>
                  <option value="center">{t('printStudio.alignCenter')}</option>
                  <option value="end">{t('printStudio.alignEnd')}</option>
                </select>
              </div>
            </div>

            {/* Color Presets & Pickers (Primary, Accent, Background) */}
            <div>
              <label className="field-label">{t('printStudio.brandColors')}</label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                {COLOR_PRESETS.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    className="btn-ref-outline"
                    style={{ padding: '4px 9px', fontSize: 11.5 }}
                    onClick={() => setActiveInvCfg({ ...activeInvCfg, primary_color: p.primary, accent_color: p.accent })}
                  >
                    <span style={{ width: 10, height: 10, borderRadius: '50%', background: p.primary, display: 'inline-block' }} />
                    <span style={{ width: 10, height: 10, borderRadius: '50%', background: p.accent, display: 'inline-block' }} />
                    <span>{p.name}</span>
                  </button>
                ))}
                <input type="color" value={activeInvCfg.primary_color} onChange={(e) => setActiveInvCfg({ ...activeInvCfg, primary_color: e.target.value })} title="Primary" />
                <input type="color" value={activeInvCfg.accent_color} onChange={(e) => setActiveInvCfg({ ...activeInvCfg, accent_color: e.target.value })} title="Accent" />
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, color: '#475569' }}>
                  <span>{t('printStudio.bgColor')}</span>
                  <input type="color" value={activeInvCfg.background_color || '#ffffff'} onChange={(e) => setActiveInvCfg({ ...activeInvCfg, background_color: e.target.value })} data-testid="inv-bg-color-input" />
                </label>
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
                    checked={Boolean(activeInvCfg[key])}
                    onChange={(e) => setActiveInvCfg({ ...activeInvCfg, [key]: e.target.checked })}
                  />
                  <span>{lbl}</span>
                </label>
              ))}
            </div>

            {/* Columns Reorder & Width % */}
            <div>
              <label className="field-label">{t('printStudio.columnsOrder')}</label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {activeInvCfg.columns_order.map((col, idx) => (
                  <div key={col} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '5px 10px', borderRadius: 8, background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: 12.5, fontWeight: 700 }}>
                    <span>{idx + 1}. {colLabels[col]}</span>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="number"
                        className="input"
                        dir="ltr"
                        min={5}
                        max={60}
                        placeholder="%"
                        style={{ width: 56, padding: '2px 6px', fontSize: 11.5 }}
                        value={activeInvCfg.column_widths?.[col] ?? ''}
                        onChange={(e) => {
                          const num = Number(e.target.value);
                          setActiveInvCfg({
                            ...activeInvCfg,
                            column_widths: { ...(activeInvCfg.column_widths || {}), [col]: num > 0 ? num : undefined },
                          });
                        }}
                        title={t('printStudio.columnWidthPct')}
                      />
                      <button type="button" className="topbar-mini-btn" disabled={idx === 0} onClick={() => moveColumn(idx, -1)}><ArrowUp size={12} /></button>
                      <button type="button" className="topbar-mini-btn" disabled={idx === activeInvCfg.columns_order.length - 1} onClick={() => moveColumn(idx, 1)}><ArrowDown size={12} /></button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('printStudio.headerNote')}</label>
              <input className="input" value={activeInvCfg.header_note || ''} onChange={(e) => setActiveInvCfg({ ...activeInvCfg, header_note: e.target.value })} data-testid="inv-header-note-input" />
            </div>

            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('settingsP9.footerNote')}</label>
              <textarea className="input" rows={2} value={activeInvCfg.footer_note} onChange={(e) => setActiveInvCfg({ ...activeInvCfg, footer_note: e.target.value })} data-testid="inv-footer-note-input" />
            </div>

            <button type="button" className="btn-ref-outline" onClick={handleTestPrintInvoice} data-testid="test-print-invoice-btn">
              <Printer size={15} /> <span>{t('printStudio.testPrint')}</span>
            </button>
          </div>

          {/* LIVE INVOICE PREVIEW (Sales or Purchase Invoice — Instant Live Binding) */}
          <div className="ref-card ref-card-pad" style={{ background: '#f1f5f9' }} data-testid="invoice-live-preview">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
              <strong style={{ color: '#0b2142', fontSize: 13.5 }}>
                {t('settingsP9.printPreview')} — {isPurchaseInvTab ? t('purchases.print.invoiceTitle') : t('sales.print.invoiceTitle')} ({activeInvCfg.template === 'A4' ? 'A4' : '80mm'})
              </strong>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                {invoiceExternalRendered && <span className="pill-badge pill-gold">{t('printStudio.externalActiveBadge')}</span>}
                <span className="pill-badge pill-teal">{(activeInvCfg.language || 'ar').toUpperCase()}</span>
              </div>
            </div>

            {activeInvCfg.template === 'THERMAL_80' ? (
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <iframe
                  key={`iframe-${activeTab}-thermal`}
                  title="Thermal 80mm Live Preview"
                  sandbox=""
                  srcDoc={renderSalesInvoiceDocument(
                    activeInvSampleData,
                    effectiveCompanyProfile,
                    activeInvCfg,
                    activeInvLabels,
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
              <iframe
                key={`iframe-${activeTab}-a4`}
                title="A4 Invoice Live Preview"
                sandbox=""
                srcDoc={renderSalesInvoiceDocument(
                  activeInvSampleData,
                  effectiveCompanyProfile,
                  activeInvCfg,
                  activeInvLabels,
                  { modeOverride: 'A4', autoPrint: false }
                )}
                style={{
                  width: '100%',
                  minHeight: 580,
                  border: '1px solid #cbd5e1',
                  borderRadius: 10,
                  background: '#ffffff',
                  boxShadow: '0 8px 26px rgba(11, 33, 66, 0.12)',
                }}
                data-testid="invoice-studio-preview-iframe"
              />
            )}
          </div>
        </div>
      )}

      {/* TAB 2: DEDICATED POS THERMAL 80MM DESIGN */}
      {activeTab === 'thermal' && (
        <div key="panel-thermal" role="tabpanel" data-testid="print-panel-thermal" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 18, alignItems: 'start', maxWidth: '100%' }}>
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
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('printStudio.fontFamily')}</label>
                <select
                  className="select"
                  value={thermalCfg.font_family || 'arabic'}
                  onChange={(e) => setThermalCfg({ ...thermalCfg, font_family: e.target.value as PrintFontFamily })}
                  data-testid="thermal-font-family-select"
                >
                  <option value="arabic">IBM Plex Arabic</option>
                  <option value="cairo">Cairo</option>
                  <option value="system">System UI</option>
                  <option value="mono">Monospace</option>
                </select>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('printStudio.textAlign')}</label>
                <select
                  className="select"
                  value={thermalCfg.text_align || 'start'}
                  onChange={(e) => setThermalCfg({ ...thermalCfg, text_align: e.target.value as PrintTextAlign })}
                  data-testid="thermal-text-align-select"
                >
                  <option value="start">{t('printStudio.alignStart')}</option>
                  <option value="center">{t('printStudio.alignCenter')}</option>
                  <option value="end">{t('printStudio.alignEnd')}</option>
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
                    onClick={() => setThermalCfg({ ...thermalCfg, primary_color: p.primary, accent_color: p.accent })}
                  >
                    <span style={{ width: 10, height: 10, borderRadius: '50%', background: p.primary, display: 'inline-block' }} />
                    <span style={{ width: 10, height: 10, borderRadius: '50%', background: p.accent, display: 'inline-block' }} />
                    <span>{p.name}</span>
                  </button>
                ))}
                <input
                  type="color"
                  value={thermalCfg.primary_color}
                  onChange={(e) => setThermalCfg({ ...thermalCfg, primary_color: e.target.value })}
                  title="Primary"
                  data-testid="thermal-primary-color-input"
                />
                <input
                  type="color"
                  value={thermalCfg.accent_color || '#0d9488'}
                  onChange={(e) => setThermalCfg({ ...thermalCfg, accent_color: e.target.value })}
                  title="Accent"
                  data-testid="thermal-accent-color-input"
                />
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, color: '#475569' }}>
                  <span>{t('printStudio.bgColor')}</span>
                  <input
                    type="color"
                    value={thermalCfg.background_color || '#ffffff'}
                    onChange={(e) => setThermalCfg({ ...thermalCfg, background_color: e.target.value })}
                    data-testid="thermal-bg-color-input"
                  />
                </label>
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
              <label className="field-label">{t('printStudio.headerNote')}</label>
              <input
                className="input"
                value={thermalCfg.header_note || ''}
                onChange={(e) => setThermalCfg({ ...thermalCfg, header_note: e.target.value })}
                data-testid="thermal-header-note-input"
              />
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
                key="iframe-thermal-80mm"
                title="Dedicated Thermal 80mm Preview"
                sandbox=""
                srcDoc={safeRenderDoc(() => buildThermalSampleDoc(false))}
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
        <div key="panel-report" role="tabpanel" data-testid="print-panel-report" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 18, alignItems: 'start', maxWidth: '100%' }}>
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
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('printStudio.paperSize')}</label>
                <select className="select" value={repCfg.paper_size || 'A4'} onChange={(e) => setRepCfg({ ...repCfg, paper_size: e.target.value as PrintPaperSize })}>
                  <option value="A4">A4</option>
                  <option value="A5">A5</option>
                  <option value="Letter">Letter</option>
                </select>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('printStudio.fontFamily')}</label>
                <select className="select" value={repCfg.font_family || 'arabic'} onChange={(e) => setRepCfg({ ...repCfg, font_family: e.target.value as PrintFontFamily })}>
                  <option value="arabic">IBM Plex Arabic</option>
                  <option value="cairo">Cairo</option>
                  <option value="system">System UI</option>
                  <option value="mono">Monospace</option>
                </select>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('printStudio.textAlign')}</label>
                <select className="select" value={repCfg.text_align || 'start'} onChange={(e) => setRepCfg({ ...repCfg, text_align: e.target.value as PrintTextAlign })}>
                  <option value="start">{t('printStudio.alignStart')}</option>
                  <option value="center">{t('printStudio.alignCenter')}</option>
                  <option value="end">{t('printStudio.alignEnd')}</option>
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
                    onClick={() => setRepCfg({ ...repCfg, primary_color: p.primary, accent_color: p.accent })}
                  >
                    <span style={{ width: 10, height: 10, borderRadius: '50%', background: p.primary, display: 'inline-block' }} />
                    <span style={{ width: 10, height: 10, borderRadius: '50%', background: p.accent, display: 'inline-block' }} />
                    <span>{p.name}</span>
                  </button>
                ))}
                <input type="color" value={repCfg.primary_color} onChange={(e) => setRepCfg({ ...repCfg, primary_color: e.target.value })} />
                <input type="color" value={repCfg.accent_color} onChange={(e) => setRepCfg({ ...repCfg, accent_color: e.target.value })} />
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, color: '#475569' }}>
                  <span>{t('printStudio.bgColor')}</span>
                  <input type="color" value={repCfg.background_color || '#ffffff'} onChange={(e) => setRepCfg({ ...repCfg, background_color: e.target.value })} />
                </label>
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
              <input className="input" value={repCfg.header_note} onChange={(e) => setRepCfg({ ...repCfg, header_note: e.target.value })} data-testid="rep-header-note-input" />
            </div>

            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('settingsP9.footerNote')}</label>
              <input className="input" value={repCfg.footer_note} onChange={(e) => setRepCfg({ ...repCfg, footer_note: e.target.value })} data-testid="rep-footer-note-input" />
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
                <span className="pill-badge pill-teal">A4 أفقي</span>
              </div>
            </div>

            <iframe
              key="iframe-report-a4"
              title="A4 Landscape Report Live Preview"
              sandbox=""
              srcDoc={renderReportDocument(
                  {
                    title: t('reports.pnlTitle'),
                    periodLabel: 'من 01/01/2026 إلى 31/12/2026',
                    exchangeRate: 1310,
                    formCode: 'FR-02',
                    summaryCards: [
                      { label: t('reports.netSales'), value: '1,850,000', unit: 'دينار عراقي', usdEquivalent: '1,412 USD', icon: 'coins' },
                      { label: t('reports.operatingExpenses'), value: '1,320,500', unit: 'دينار عراقي', usdEquivalent: '1,008 USD', icon: 'wallet' },
                      { label: t('reports.netProfit'), value: '529,500', unit: 'دينار عراقي', usdEquivalent: '404 USD', icon: 'trend', highlighted: true },
                      { label: t('reports.bsTotalAssets'), value: '3,275,000', unit: 'دينار عراقي', usdEquivalent: '2,500 USD', icon: 'bank' },
                    ],
                    headers: ['ت', t('accounting.entry.description'), 'دينار عراقي (IQD)', 'دولار أمريكي (USD)'],
                    rows: [
                      ['', 'الإيرادات', '', ''],
                      ['1', 'المبيعات / الإيرادات التشغيلية', '1,780,000', '1,359 USD'],
                      ['2', 'إيرادات أخرى', '70,000', '53 USD'],
                      ['', 'إجمالي الإيرادات', '1,850,000', '1,412 USD'],
                      ['', 'المصروفات', '', ''],
                      ['3', 'تكلفة المبيعات', '820,000', '626 USD'],
                      ['4', 'مصروفات تشغيلية وإدارية', '500,500', '382 USD'],
                      ['', 'إجمالي المصروفات', '1,320,500', '1,008 USD'],
                      ['', t('reports.netProfit'), '529,500', '404 USD'],
                    ],
                    rowKinds: ['section', 'normal', 'normal', 'subtotal', 'section', 'normal', 'normal', 'subtotal', 'total'],
                    printDate: '2026-12-27',
                    pageLabel: 'صفحة 1 من 1',
                  },
                  effectiveCompanyProfile,
                  repCfg,
                  { dir, autoPrint: false }
                )}
                style={{
                  width: '100%',
                  minHeight: 500,
                  border: '1px solid #cbd5e1',
                  borderRadius: 10,
                  background: '#ffffff',
                  boxShadow: '0 8px 26px rgba(11, 33, 66, 0.12)',
                }}
                data-testid="report-studio-preview-iframe"
              />
          </div>
        </div>
      )}
      {/* TAB 4: DEDICATED VOUCHER DESIGNS (5 A5 LANDSCAPE VOUCHERS) */}
      {activeTab === 'vouchers' && (
        <div key="panel-vouchers" id="print-panel-vouchers" role="tabpanel" data-testid="print-panel-vouchers" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* 5-Voucher Selector Strip */}
          <div className="ref-card ref-card-pad" style={{ padding: '14px 16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
              <strong style={{ color: '#0b2142', fontSize: 14 }}>{t('printStudio.vouchers.selectVoucherPrompt')}</strong>
              <span className="pill-badge pill-gold" style={{ fontSize: 11.5 }}>{t('printStudio.a5LandscapePdf')}</span>
            </div>
            <div className="voucher-type-selector" role="listbox" aria-label={t('printStudio.vouchersTab')} data-testid="voucher-type-selector">
              {voucherMetaList.map((item) => {
                const isSelected = selectedVoucher === item.key;
                const hasCustom = Boolean(
                  vouchersCfg[item.key]?.external_template_enabled &&
                    vouchersCfg[item.key]?.external_template_html?.trim()
                );
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`voucher-type-pill ${isSelected ? 'active' : ''}`}
                    onClick={() => {
                      setSelectedVoucher(item.key);
                      setExtWarnings([]);
                    }}
                    data-testid={`voucher-design-pick-${item.key}`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                    {hasCustom && <span className="pill-badge pill-gold" style={{ fontSize: 10, padding: '1px 6px' }}>HTML</span>}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2-Column Studio Grid: Selected Voucher Customization + Live A5 Landscape Preview */}
          <div className="voucher-studio-grid">
            {/* Controls Card */}
            <div className="ref-card ref-card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0, maxWidth: '100%' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', borderBottom: '1px solid #eef2f6', paddingBottom: 10 }}>
                <strong style={{ color: '#0b2142', fontSize: 14.5 }}>
                  {t(`printStudio.vouchers.types.${selectedVoucher}`)}
                </strong>
                <button
                  type="button"
                  className="btn-ref-outline"
                  style={{ borderColor: '#c99a3b', color: '#0b2142', fontSize: 12, padding: '5px 10px' }}
                  onClick={() => setShowImportPanel((v) => !v)}
                  data-testid="voucher-inline-import-btn"
                >
                  <FileUp size={13} />
                  <span>{t('printStudio.vouchers.importBtn')}</span>
                </button>
              </div>

              <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: 10 }}>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('printStudio.vouchers.presetLabel')}</label>
                  <select
                    className="select"
                    value={activeVoucherCfg.preset}
                    onChange={(e) => updateActiveVoucher({ preset: e.target.value as VoucherDesignPreset })}
                    data-testid="voucher-preset-select"
                  >
                    <option value="classic_gold">{t('printStudio.vouchers.presets.classic_gold')}</option>
                    <option value="minimal_gold">{t('printStudio.vouchers.presets.minimal_gold')}</option>
                    <option value="bordered_gold">{t('printStudio.vouchers.presets.bordered_gold')}</option>
                  </select>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('printStudio.fontSize')}</label>
                  <select
                    className="select"
                    value={activeVoucherCfg.font_size}
                    onChange={(e) => updateActiveVoucher({ font_size: e.target.value as 'sm' | 'md' | 'lg' })}
                    data-testid="voucher-font-size-select"
                  >
                    <option value="sm">{t('printStudio.sizeSm')}</option>
                    <option value="md">{t('printStudio.sizeMd')}</option>
                    <option value="lg">{t('printStudio.sizeLg')}</option>
                  </select>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('printStudio.fontFamily')}</label>
                  <select
                    className="select"
                    value={activeVoucherCfg.font_family}
                    onChange={(e) => updateActiveVoucher({ font_family: e.target.value as PrintFontFamily })}
                    data-testid="voucher-font-family-select"
                  >
                    <option value="arabic">IBM Plex Arabic</option>
                    <option value="cairo">Cairo</option>
                    <option value="system">System UI</option>
                  </select>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('printStudio.marginMm')}</label>
                  <input
                    type="number"
                    className="input"
                    dir="ltr"
                    min={4}
                    max={18}
                    value={activeVoucherCfg.margin_mm}
                    onChange={(e) => updateActiveVoucher({ margin_mm: Number(e.target.value) || 8 })}
                    data-testid="voucher-margin-input"
                  />
                </div>
              </div>

              {/* Colors */}
              <div>
                <label className="field-label">{t('printStudio.vouchers.colorsLabel')}</label>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  {VOUCHER_GOLD_PRESETS.map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      className="btn-ref-outline"
                      style={{ padding: '4px 9px', fontSize: 11.5 }}
                      onClick={() => updateActiveVoucher({ accent_color: p.accent, text_color: p.text, background_color: p.bg })}
                    >
                      <span style={{ width: 10, height: 10, borderRadius: '50%', background: p.accent, display: 'inline-block' }} />
                      <span>{p.name}</span>
                    </button>
                  ))}
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, color: '#475569' }}>
                    <span>{t('printStudio.vouchers.lineColor')}</span>
                    <input
                      type="color"
                      value={activeVoucherCfg.accent_color}
                      onChange={(e) => updateActiveVoucher({ accent_color: e.target.value })}
                      data-testid="voucher-accent-color-input"
                    />
                  </label>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, color: '#475569' }}>
                    <span>{t('printStudio.vouchers.textColor')}</span>
                    <input
                      type="color"
                      value={activeVoucherCfg.text_color}
                      onChange={(e) => updateActiveVoucher({ text_color: e.target.value })}
                      data-testid="voucher-text-color-input"
                    />
                  </label>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, color: '#475569' }}>
                    <span>{t('printStudio.bgColor')}</span>
                    <input
                      type="color"
                      value={activeVoucherCfg.background_color}
                      onChange={(e) => updateActiveVoucher({ background_color: e.target.value })}
                      data-testid="voucher-bg-color-input"
                    />
                  </label>
                </div>
              </div>

              {/* Show Logo Toggle */}
              <div>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontWeight: 700, fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(activeVoucherCfg.show_logo)}
                    onChange={(e) => updateActiveVoucher({ show_logo: e.target.checked })}
                    data-testid="voucher-show-logo-toggle"
                  />
                  <span>{t('printStudio.showLogo')}</span>
                </label>
              </div>

              {/* Three Signatures Customization */}
              <div>
                <label className="field-label">{t('printStudio.vouchers.signaturesLabel')}</label>
                <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8 }}>
                  <input
                    className="input"
                    value={activeVoucherCfg.sig_1}
                    onChange={(e) => updateActiveVoucher({ sig_1: e.target.value })}
                    placeholder={t('printStudio.vouchers.sig1Placeholder')}
                    data-testid="voucher-sig1-input"
                  />
                  <input
                    className="input"
                    value={activeVoucherCfg.sig_2}
                    onChange={(e) => updateActiveVoucher({ sig_2: e.target.value })}
                    placeholder={t('printStudio.vouchers.sig2Placeholder')}
                    data-testid="voucher-sig2-input"
                  />
                  <input
                    className="input"
                    value={activeVoucherCfg.sig_3}
                    onChange={(e) => updateActiveVoucher({ sig_3: e.target.value })}
                    placeholder={t('printStudio.vouchers.sig3Placeholder')}
                    data-testid="voucher-sig3-input"
                  />
                </div>
              </div>

              {/* Footer Note */}
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('settingsP9.footerNote')}</label>
                <input
                  className="input"
                  value={activeVoucherCfg.footer_note}
                  onChange={(e) => updateActiveVoucher({ footer_note: e.target.value })}
                  data-testid="voucher-footer-note-input"
                />
              </div>

              {/* Real Print / PDF & Reset Actions */}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn-ref-outline"
                  style={{ flex: 1 }}
                  onClick={handleTestPrintVoucher}
                  data-testid="test-print-voucher-btn"
                >
                  <Printer size={15} />
                  <span>{t('printStudio.testPrint')}</span>
                </button>
                <button
                  type="button"
                  className="btn-ref-outline"
                  onClick={() => setResetConfirmOpen(true)}
                  data-testid="voucher-reset-default-btn"
                >
                  <RotateCcw size={14} />
                  <span>{t('printStudio.resetDefault')}</span>
                </button>
              </div>
            </div>

            {/* Live A5 Landscape Preview Card */}
            <div className="ref-card ref-card-pad" style={{ background: '#f1f5f9', minWidth: 0, maxWidth: '100%' }} data-testid="voucher-live-preview">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
                <strong style={{ color: '#0b2142', fontSize: 13.5 }}>
                  {t('settingsP9.printPreview')} — {t(`printStudio.vouchers.types.${selectedVoucher}`)}
                </strong>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  {voucherExternalRendered && (
                    <span className="pill-badge pill-gold">{t('printStudio.externalActiveBadge')}</span>
                  )}
                  <span className="pill-badge pill-teal">A5 Landscape</span>
                </div>
              </div>

              <iframe
                key={`iframe-voucher-${selectedVoucher}`}
                title={`Voucher Preview ${selectedVoucher}`}
                sandbox=""
                srcDoc={safeRenderDoc(() =>
                  renderVoucherDocument(
                    selectedVoucher,
                    buildSampleVoucherData(selectedVoucher),
                    effectiveCompanyProfile,
                    activeVoucherCfg,
                    { dir, autoPrint: false }
                  )
                )}
                style={{
                  width: '100%',
                  minHeight: 495,
                  border: '1px solid #cbd5e1',
                  borderRadius: 10,
                  background: '#ffffff',
                  boxShadow: '0 8px 26px rgba(11, 33, 66, 0.12)',
                }}
                data-testid="voucher-studio-preview-iframe"
              />
            </div>
          </div>

          {/* Documented Template Variables Reference (all 27 variables directly accessible inside the tab) */}
          <div className="ref-card ref-card-pad" data-testid="voucher-variables-reference">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Code2 size={16} color="#c99a3b" />
                <strong style={{ color: '#0b2142', fontSize: 13.5 }}>{t('printStudio.vouchers.documentedVarsTitle')}</strong>
              </div>
              <button
                type="button"
                className="btn-ref-outline"
                style={{ fontSize: 12, padding: '5px 10px' }}
                onClick={() => downloadSampleVoucherTemplate(selectedVoucher)}
                data-testid="voucher-download-sample-btn"
              >
                <Download size={13} />
                <span>{t('printStudio.downloadSample')}</span>
              </button>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {VOUCHER_TEMPLATE_VARS.map((v) => (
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
                    border: '1px solid #e2e8f0',
                    background: '#ffffff',
                    fontSize: 11.5,
                    cursor: 'pointer',
                    color: '#0b2142',
                  }}
                >
                  <code dir="ltr" style={{ fontWeight: 800, color: '#a16207' }}>{v.token}</code>
                  <span style={{ color: '#475569' }}>{language === 'en' ? v.en : language === 'ckb' ? v.ckb : v.ar}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {resetConfirmOpen && (
        <ConfirmActionDialog
          config={{
            title: t('printStudio.resetDefault'),
            targetName:
              activeTab === 'invoice'
                ? t('printStudio.invoiceTab')
                : activeTab === 'purchase_invoice'
                ? t('printStudio.purchaseInvoiceTab')
                : activeTab === 'thermal'
                ? t('printStudio.thermalTab')
                : activeTab === 'vouchers'
                ? `${t('printStudio.vouchersTab')} — ${t(`printStudio.vouchers.types.${selectedVoucher}`)}`
                : t('printStudio.reportTab'),
            impact: t('printStudio.resetConfirmImpact'),
            confirmLabel: t('printStudio.resetDefault'),
            tone: 'warning',
            onConfirm: handleResetDefaultConfirmed,
          }}
          onClose={() => setResetConfirmOpen(false)}
        />
      )}
    </div>
  );
};
