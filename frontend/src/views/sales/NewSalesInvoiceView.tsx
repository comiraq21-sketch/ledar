import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Barcode,
  CheckCircle2,
  Copy,
  FileCheck2,
  FileText,
  MapPin,
  MessageCircle,
  Minus,
  PackagePlus,
  Paperclip,
  Plus,
  Printer,
  Receipt,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type {
  QuotationItem,
  SalesCatalogResponse,
  SalesInvoiceItem,
  SellableProductItem,
} from '../../api/types';
import { DateField } from '../../components/DateField';
import { MoneyInput } from '../../components/MoneyInput';
import { SearchCombobox } from '../../components/SearchCombobox';
import { ProductThumbnail } from '../../components/ProductThumbnail';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { printHtmlDocument } from '../../utils/printPageShell';
import {
  getStoredCompanyProfile,
  getStoredPrintSettings,
  renderSalesInvoiceDocument,
} from '../../utils/printRenderer';
import {
  decimalToScaledBigInt,
  formatDecimalString,
  scaledBigIntToString,
} from '../accounting/formatters';
import {
  QuickAddCustomerModal,
  QuickAddProductModal,
} from './SalesInvoiceQuickModals';

import { currencySymbol } from '../../utils/currency';
interface DraftLine {
  key: string;
  product_id: string;
  packing_id?: string;
  quantity: string;
  unit_price: string;
  line_discount: string;
  discount_mode: 'AMOUNT' | 'PERCENT';
}

interface ExtraChargeRow {
  key: string;
  description: string;
  amount: string;
  account_id: string;
}

interface AttachmentRow {
  name: string;
  type: string;
  size: number;
  data_url: string;
}

interface LastPriceInfo {
  unit_price: string;
  currency: string;
  invoice_number: string;
  invoice_date: string;
}

interface NewSalesInvoiceViewProps {
  onCreated: (invoice: SalesInvoiceItem) => void;
  onCancel?: () => void;
  onDirtyChange: (dirty: boolean) => void;
}

function makeEmptyLine(): DraftLine {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    product_id: '',
    packing_id: '',
    quantity: '1',
    unit_price: '0',
    line_discount: '0',
    discount_mode: 'AMOUNT',
  };
}

function makeEmptyCharge(defaultAccountId = ''): ExtraChargeRow {
  return {
    key: `chg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    description: '',
    amount: '',
    account_id: defaultAccountId,
  };
}

function computeLineDiscountAmount(line: DraftLine): bigint {
  const qScaled = decimalToScaledBigInt(line.quantity);
  const prScaled = decimalToScaledBigInt(line.unit_price);
  const gross = (qScaled * prScaled) / 100n;
  if (gross <= 0n) return 0n;
  if (line.discount_mode === 'PERCENT') {
    const pctScaled = decimalToScaledBigInt(line.line_discount); // 100 = 1%
    const amt = (gross * pctScaled) / 10000n;
    return amt > gross ? gross : amt;
  }
  const fixed = decimalToScaledBigInt(line.line_discount);
  return fixed > gross ? gross : fixed;
}

export const NewSalesInvoiceView: React.FC<NewSalesInvoiceViewProps> = ({
  onCreated,
  onCancel,
  onDirtyChange,
}) => {
  const { t } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('sales.manage');
  const canEditPrice = hasPermission('sales.edit') || hasPermission('sales.manage');
  const canAddCustomer = hasPermission('contacts.manage');
  const canAddProduct = hasPermission('inventory.manage');
  const isSingleBranch = session?.branch_scope === 'SINGLE_BRANCH';
  const availableBranches = session?.available_branches ?? [];

  const [quickModal, setQuickModal] = useState<'customer' | 'product' | null>(null);
  const [pickerModal, setPickerModal] = useState<'quotation' | 'copy_invoice' | null>(null);
  const [quotations, setQuotations] = useState<QuotationItem[]>([]);
  const [prevInvoices, setPrevInvoices] = useState<SalesInvoiceItem[]>([]);
  const [pickerSearch, setPickerSearch] = useState('');
  const [quickToast, setQuickToast] = useState<string | null>(null);
  const [conversionWarnings, setConversionWarnings] = useState<string[]>([]);

  const [catalog, setCatalog] = useState<SalesCatalogResponse | null>(null);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(() => session?.active_branch?.id ?? '');
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>('');
  const [lastPrices, setLastPrices] = useState<Record<string, LastPriceInfo>>({});

  // Core Invoice State
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return d.toISOString().slice(0, 10);
  });
  const [customerName, setCustomerName] = useState('');
  const [currency, setCurrency] = useState<'IQD' | 'USD'>('IQD');
  const [exchangeRate, setExchangeRate] = useState('1');
  const [priceTier, setPriceTier] = useState<'RETAIL' | 'WHOLESALE'>('RETAIL');
  const [paymentMode, setPaymentMode] = useState<'CASH' | 'CREDIT' | 'PARTIAL'>('CASH');
  const [cashAccountId, setCashAccountId] = useState('');
  const [discountInput, setDiscountInput] = useState('0');
  const [discountMode, setDiscountMode] = useState<'AMOUNT' | 'PERCENT'>('AMOUNT');
  const [paidInput, setPaidInput] = useState('0');
  const [notes, setNotes] = useState('');
  const [internalNotes, setInternalNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>(() => [makeEmptyLine()]);
  const [barcodeInput, setBarcodeInput] = useState('');

  // Extra Charges (ONLY via full-width '+ مصاريف إضافية' button below Totals & Payment)
  const [extraChargesOpen, setExtraChargesOpen] = useState(false);
  const [extraCharges, setExtraCharges] = useState<ExtraChargeRow[]>([]);

  // Delivery (Address & Phone ONLY — NO delivery status, NO separate delivery fee)
  const [deliveryMode, setDeliveryMode] = useState<'PICKUP' | 'DELIVERY'>('PICKUP');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryPhone, setDeliveryPhone] = useState('');
  const [saveDeliveryToCustomer, setSaveDeliveryToCustomer] = useState(false);

  // Sales Rep & Commission
  const [salesRepName, setSalesRepName] = useState('');
  const [commissionType, setCommissionType] = useState<'PERCENT' | 'AMOUNT'>('PERCENT');
  const [commissionValue, setCommissionValue] = useState('0');

  // Quotation link & Attachments & Overrides
  const [linkedQuotation, setLinkedQuotation] = useState<{ id: string; number: string } | null>(null);
  const [attachments, setAttachments] = useState<AttachmentRow[]>([]);
  const [overrideCreditLimit, setOverrideCreditLimit] = useState(false);
  const [approveDiscountChecked, setApproveDiscountChecked] = useState(false);

  // Submission & Auto-save state
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedInvoice, setSavedInvoice] = useState<SalesInvoiceItem | null>(null);
  const [editingInvoiceId, setEditingInvoiceId] = useState<string | null>(null);

  // Hydrate when opened via "Edit" action from Sales Invoices list
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('ledar_edit_sales_invoice');
      if (!raw) return;
      sessionStorage.removeItem('ledar_edit_sales_invoice');
      const detail = JSON.parse(raw) as SalesInvoiceItem;
      if (!detail || !detail.id) return;
      setEditingInvoiceId(detail.id);
      setCustomerName(detail.customer_name || '');
      setInvoiceDate(detail.invoice_date || new Date().toISOString().slice(0, 10));
      setCurrency((detail.currency as 'IQD' | 'USD') || 'IQD');
      setExchangeRate(detail.currency === 'USD' ? detail.exchange_rate || '1310' : '1');
      setPriceTier(detail.price_tier || 'RETAIL');
      setPaymentMode(detail.payment_mode || 'CASH');
      setDiscountMode('AMOUNT');
      setDiscountInput(detail.discount_amount || '0');
      setPaidInput(detail.paid_amount || '0');
      setNotes(detail.notes || '');
      if (Array.isArray(detail.lines) && detail.lines.length > 0) {
        const mapped = detail.lines.map((dl, idx) => ({
          key: `edit-s-${Date.now()}-${idx}`,
          product_id: dl.product_id,
          packing_id: '',
          quantity: dl.quantity || '1',
          unit_price: dl.unit_price || '0',
          line_discount: dl.line_discount || '0',
          discount_mode: 'AMOUNT' as const,
        }));
        setLines([...mapped, makeEmptyLine()]);
      }
    } catch {
      // ignore
    }
  }, []);
  const [lastAutosavedAt, setLastAutosavedAt] = useState<string | null>(null);
  const [pendingDraft, setPendingDraft] = useState<{ savedAt: string; data: Record<string, unknown> } | null>(null);
  const referenceKeyRef = useRef<string>(`INV-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const submitLockRef = useRef(false);

  const autosaveKey = useMemo(
    () => `ledar_nsi_draft_${session?.active_company?.id ?? 'default'}`,
    [session?.active_company?.id]
  );

  const loadCatalog = useCallback(
    async (branchOverride?: string, warehouseOverride?: string) => {
      try {
        const qs = new URLSearchParams();
        if (branchOverride) qs.set('branch_id', branchOverride);
        if (warehouseOverride) qs.set('warehouse_id', warehouseOverride);
        const catRes = await apiRequest<SalesCatalogResponse>(
          `/api/v1/sales/catalog/${qs.toString() ? `?${qs.toString()}` : ''}`
        );
        setCatalog(catRes);
        if (!branchOverride && !selectedBranchId) setSelectedBranchId(catRes.branch.id);
        setSelectedWarehouseId(catRes.warehouse.id);
        if (currency === 'USD' && (!exchangeRate || exchangeRate === '1')) {
          setExchangeRate(catRes.latest_usd_rate || '1310');
        }
        return catRes;
      } catch {
        setCatalog(null);
        return null;
      }
    },
    [selectedBranchId, currency, exchangeRate]
  );

  useEffect(() => {
    void loadCatalog(selectedBranchId || undefined, selectedWarehouseId || undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.active_company?.id, session?.active_branch?.id]);

  // Auto-select matching cash/bank account when currency or catalog changes
  const filteredCashAccounts = useMemo(() => {
    const all = catalog?.cash_accounts ?? [];
    const byCurr = all.filter((ca) => ca.currency === currency);
    return byCurr.length > 0 ? byCurr : all;
  }, [catalog?.cash_accounts, currency]);

  useEffect(() => {
    if (filteredCashAccounts.length === 0) return;
    const stillValid = filteredCashAccounts.some((a) => a.id === cashAccountId);
    if (!stillValid) {
      const def =
        filteredCashAccounts.find((a) => a.is_default && a.branch_id === (selectedBranchId || catalog?.branch.id)) ??
        filteredCashAccounts[0];
      if (def) setCashAccountId(def.id);
    }
  }, [filteredCashAccounts, cashAccountId, selectedBranchId, catalog?.branch.id]);

  const applyDraft = useCallback((parsed: Record<string, unknown>) => {
    setCustomerName(String(parsed.customerName || ''));
    setInvoiceDate(String(parsed.invoiceDate || new Date().toISOString().slice(0, 10)));
    if (parsed.dueDate) setDueDate(String(parsed.dueDate));
    if (parsed.currency === 'USD' || parsed.currency === 'IQD') setCurrency(parsed.currency);
    if (parsed.exchangeRate) setExchangeRate(String(parsed.exchangeRate));
    if (parsed.priceTier === 'WHOLESALE' || parsed.priceTier === 'RETAIL') setPriceTier(parsed.priceTier);
    if (parsed.paymentMode === 'CASH' || parsed.paymentMode === 'CREDIT' || parsed.paymentMode === 'PARTIAL') {
      setPaymentMode(parsed.paymentMode);
    }
    if (parsed.discountInput !== undefined) setDiscountInput(String(parsed.discountInput));
    if (parsed.discountMode === 'AMOUNT' || parsed.discountMode === 'PERCENT') setDiscountMode(parsed.discountMode);
    if (parsed.paidInput !== undefined) setPaidInput(String(parsed.paidInput));
    if (parsed.notes !== undefined) setNotes(String(parsed.notes));
    if (parsed.internalNotes !== undefined) setInternalNotes(String(parsed.internalNotes));
    if (Array.isArray(parsed.extraCharges)) {
      setExtraCharges(parsed.extraCharges as ExtraChargeRow[]);
      if (parsed.extraCharges.length > 0) setExtraChargesOpen(true);
    }
    if (Array.isArray(parsed.lines) && parsed.lines.length > 0) {
      setLines(parsed.lines as DraftLine[]);
    }
    if (parsed.savedAt) setLastAutosavedAt(String(parsed.savedAt));
    setPendingDraft(null);
  }, []);

  // Check for saved draft on mount: NEVER auto-restore silently; only restore if user clicked Resume Draft
  useEffect(() => {
    try {
      const raw = localStorage.getItem(autosaveKey);
      if (!raw) {
        setPendingDraft(null);
        return;
      }
      const parsed = JSON.parse(raw);
      const hasContent =
        parsed &&
        ((Array.isArray(parsed.lines) && parsed.lines.some((l: DraftLine) => l.product_id)) ||
          Boolean(parsed.customerName && String(parsed.customerName).trim()));
      if (!hasContent) {
        setPendingDraft(null);
        return;
      }
      const shouldResume = sessionStorage.getItem('ledar_resume_sales_draft') === '1';
      if (shouldResume) {
        sessionStorage.removeItem('ledar_resume_sales_draft');
        applyDraft(parsed);
      } else {
        setPendingDraft({ savedAt: String(parsed.savedAt || ''), data: parsed });
      }
    } catch {
      setPendingDraft(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autosaveKey]);

  // Listen for explicit "Blank Invoice" event from sidebar/list when tab is already open
  useEffect(() => {
    const handler = () => {
      try {
        const raw = localStorage.getItem(autosaveKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          const hasContent =
            parsed &&
            ((Array.isArray(parsed.lines) && parsed.lines.some((l: DraftLine) => l.product_id)) ||
              Boolean(parsed.customerName && String(parsed.customerName).trim()));
          setPendingDraft(hasContent ? { savedAt: String(parsed.savedAt || ''), data: parsed } : null);
        }
      } catch {
        // ignore
      }
      setSavedInvoice(null);
      setCustomerName('');
      setLines([makeEmptyLine()]);
      setDiscountInput('0');
      setPaidInput('0');
      setNotes('');
      setInternalNotes('');
      setExtraCharges([]);
      setExtraChargesOpen(false);
      setLinkedQuotation(null);
      setError(null);
      setLastAutosavedAt(null);
      referenceKeyRef.current = `INV-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    };
    window.addEventListener('ledar:blank-sales-invoice', handler);
    return () => window.removeEventListener('ledar:blank-sales-invoice', handler);
  }, [autosaveKey]);

  // Fetch customer's last sale prices + auto-fill delivery address/phone from customer profile
  const selectedCustomerObj = useMemo(() => {
    const clean = customerName.trim().toLowerCase();
    if (!clean) return null;
    return (catalog?.customers ?? []).find((c) => c.name.trim().toLowerCase() === clean) ?? null;
  }, [catalog?.customers, customerName]);

  useEffect(() => {
    const clean = customerName.trim();
    if (!clean) {
      setLastPrices({});
      return;
    }
    let active = true;
    apiRequest<Record<string, LastPriceInfo>>(
      `/api/v1/sales/customer-last-prices/?customer_name=${encodeURIComponent(clean)}`
    )
      .then((res) => {
        if (active) setLastPrices(res || {});
      })
      .catch(() => {
        if (active) setLastPrices({});
      });
    return () => {
      active = false;
    };
  }, [customerName]);

  const handleSelectCustomer = (cust: { name: string; phone?: string; address?: string }) => {
    setCustomerName(cust.name);
    if (cust.address) setDeliveryAddress(cust.address);
    if (cust.phone) setDeliveryPhone(cust.phone);
  };

  // Filled lines (trailing empty row excluded)
  const filledLines = useMemo(() => lines.filter((l) => l.product_id !== ''), [lines]);
  const isDirty = useMemo(
    () => !savedInvoice && (customerName.trim() !== '' || filledLines.length > 0 || extraCharges.some((c) => c.amount)),
    [savedInvoice, customerName, filledLines.length, extraCharges]
  );

  const onDirtyRef = useRef(onDirtyChange);
  onDirtyRef.current = onDirtyChange;
  useEffect(() => {
    onDirtyRef.current(isDirty);
    return () => onDirtyRef.current(false);
  }, [isDirty]);

  // Auto-save draft every 3 seconds when dirty
  useEffect(() => {
    if (!isDirty) return;
    const timer = window.setTimeout(() => {
      try {
        const nowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        localStorage.setItem(
          autosaveKey,
          JSON.stringify({
            customerName,
            invoiceDate,
            dueDate,
            currency,
            exchangeRate,
            priceTier,
            paymentMode,
            discountInput,
            discountMode,
            paidInput,
            notes,
            internalNotes,
            extraCharges,
            lines,
            savedAt: nowStr,
          })
        );
        setLastAutosavedAt(nowStr);
      } catch {
        // ignore storage quota
      }
    }, 2200);
    return () => window.clearTimeout(timer);
  }, [
    isDirty,
    autosaveKey,
    customerName,
    invoiceDate,
    dueDate,
    currency,
    exchangeRate,
    priceTier,
    paymentMode,
    discountInput,
    discountMode,
    paidInput,
    notes,
    internalNotes,
    extraCharges,
    lines,
  ]);

  const products = catalog?.products ?? [];
  const getProd = (pid: string) => products.find((p) => p.id === pid);

  const ensureTrailingEmpty = (nextLines: DraftLine[]): DraftLine[] => {
    if (nextLines.length === 0) return [makeEmptyLine()];
    const last = nextLines[nextLines.length - 1];
    if (last.product_id !== '') {
      return [...nextLines, makeEmptyLine()];
    }
    return nextLines;
  };

  const getSuggestedPrice = useCallback(
    (prod: SellableProductItem): string => {
      const lp = lastPrices[prod.id];
      if (lp && lp.currency === currency) {
        return lp.unit_price;
      }
      if (currency === 'USD') {
        return (priceTier === 'WHOLESALE' ? prod.wholesale_price_usd : prod.retail_price_usd) ?? '0';
      }
      return priceTier === 'WHOLESALE' ? prod.wholesale_price_iqd : prod.retail_price_iqd;
    },
    [lastPrices, currency, priceTier]
  );

  const getSuggestedPriceForPacking = useCallback(
    (prod: SellableProductItem, packingId?: string): string => {
      if (packingId) {
        const pk = (prod.packings ?? []).find((x) => x.id === packingId);
        if (pk) {
          const factor = Number(pk.conversion_factor || 1) || 1;
          const baseIqd = Number(priceTier === 'WHOLESALE' ? prod.wholesale_price_iqd : prod.retail_price_iqd) || 0;
          const secIqd = Number(pk.retail_price_iqd) > 0 ? Number(pk.retail_price_iqd) : Math.round(baseIqd * factor * 100) / 100;
          if (currency === 'USD') {
            const rate = Number(exchangeRate) || Number(catalog?.latest_usd_rate) || 1310;
            return (secIqd / rate).toFixed(2);
          }
          return String(secIqd);
        }
      }
      return getSuggestedPrice(prod);
    },
    [getSuggestedPrice, priceTier, currency, exchangeRate, catalog?.latest_usd_rate]
  );

  const selectProduct = (key: string, prod: SellableProductItem) => {
    const suggested = getSuggestedPriceForPacking(prod, '');
    setLines((prev) => {
      const updated = prev.map((l) =>
        l.key === key ? { ...l, product_id: prod.id, packing_id: '', unit_price: suggested } : l
      );
      return ensureTrailingEmpty(updated);
    });
  };

  const changeLinePacking = (key: string, prod: SellableProductItem, nextPackingId: string) => {
    const suggested = getSuggestedPriceForPacking(prod, nextPackingId);
    setLines((prev) =>
      prev.map((l) => (l.key === key ? { ...l, packing_id: nextPackingId, unit_price: suggested } : l))
    );
  };

  const clearProduct = (key: string) => {
    setLines((prev) =>
      prev.map((l) => (l.key === key ? { ...l, product_id: '', packing_id: '', unit_price: '0', line_discount: '0' } : l))
    );
  };

  const removeLine = (key: string) => {
    setLines((prev) => ensureTrailingEmpty(prev.filter((l) => l.key !== key)));
  };

  const stepQty = (key: string, delta: number) => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l;
        const cur = Number(l.quantity || 0);
        const next = Math.max(1, (Number.isFinite(cur) ? cur : 0) + delta);
        return { ...l, quantity: String(next) };
      })
    );
  };

  // Barcode scan handler: adds product or increments qty if already in lines
  const handleBarcodeScan = (e: React.FormEvent) => {
    e.preventDefault();
    const q = barcodeInput.trim().toLowerCase();
    if (!q) return;
    const matched = products.find(
      (p) => (p.barcode && p.barcode.toLowerCase() === q) || p.code.toLowerCase() === q
    );
    if (!matched) {
      setError(t('salesDetail.barcodeNotFound', { code: barcodeInput.trim() }));
      return;
    }
    setError(null);
    setLines((prev) => {
      const existsIdx = prev.findIndex((l) => l.product_id === matched.id);
      if (existsIdx >= 0) {
        return prev.map((l, i) =>
          i === existsIdx ? { ...l, quantity: String((Number(l.quantity) || 0) + 1) } : l
        );
      }
      const emptyIdx = prev.findIndex((l) => !l.product_id);
      const suggested = getSuggestedPriceForPacking(matched, '');
      if (emptyIdx >= 0) {
        const updated = prev.map((l, i) =>
          i === emptyIdx ? { ...l, product_id: matched.id, packing_id: '', quantity: '1', unit_price: suggested } : l
        );
        return ensureTrailingEmpty(updated);
      }
      return ensureTrailingEmpty([
        ...prev,
        { ...makeEmptyLine(), product_id: matched.id, packing_id: '', quantity: '1', unit_price: suggested },
      ]);
    });
    setBarcodeInput('');
  };

  // Live financial calculations (100% scaled BigInt, zero float drift)
  const calc = useMemo(() => {
    let grossScaled = 0n;
    let lineDiscScaled = 0n;
    let subScaled = 0n;
    let overStock = false;

    for (const l of filledLines) {
      const p = products.find((item) => item.id === l.product_id);
      const qScaled = decimalToScaledBigInt(l.quantity);
      const prScaled = decimalToScaledBigInt(l.unit_price);
      const g = (qScaled * prScaled) / 100n;
      const d = computeLineDiscountAmount(l);
      const lt = g > d ? g - d : 0n;
      grossScaled += g;
      lineDiscScaled += d;
      subScaled += lt;
      if (p) {
        const pk = l.packing_id ? (p.packings ?? []).find((x) => x.id === l.packing_id) : undefined;
        const factorScaled = pk ? decimalToScaledBigInt(pk.conversion_factor || '1') : 100n;
        const effectiveBaseQtyScaled = (qScaled * factorScaled) / 100n;
        if (effectiveBaseQtyScaled > decimalToScaledBigInt(p.available_quantity)) {
          overStock = true;
        }
      }
    }

    let invDiscScaled = 0n;
    if (discountMode === 'PERCENT') {
      const pctScaled = decimalToScaledBigInt(discountInput);
      invDiscScaled = (subScaled * pctScaled) / 10000n;
    } else {
      invDiscScaled = decimalToScaledBigInt(discountInput);
    }
    if (invDiscScaled > subScaled) invDiscScaled = subScaled;

    let extraScaled = 0n;
    for (const ch of extraCharges) {
      if (ch.amount.trim()) {
        const a = decimalToScaledBigInt(ch.amount);
        if (a > 0n) extraScaled += a;
      }
    }

    const netSalesScaled = subScaled - invDiscScaled;
    const totScaled = netSalesScaled + extraScaled;
    const pScaled =
      paymentMode === 'CASH'
        ? totScaled
        : paymentMode === 'CREDIT'
        ? 0n
        : decimalToScaledBigInt(paidInput);
    const remScaled = totScaled > pScaled ? totScaled - pScaled : 0n;

    const totalAllDiscScaled = lineDiscScaled + invDiscScaled;
    const totalDiscPct =
      grossScaled > 0n ? Number((totalAllDiscScaled * 10000n) / grossScaled) / 100 : 0;

    let commScaled = 0n;
    if (salesRepName.trim() && commissionValue.trim()) {
      const cv = decimalToScaledBigInt(commissionValue);
      if (cv > 0n) {
        commScaled = commissionType === 'AMOUNT' ? cv : (netSalesScaled * cv) / 10000n;
      }
    }

    return {
      grossStr: scaledBigIntToString(grossScaled),
      lineDiscStr: scaledBigIntToString(lineDiscScaled),
      subtotalStr: scaledBigIntToString(subScaled),
      invDiscStr: scaledBigIntToString(invDiscScaled),
      extraChargesStr: scaledBigIntToString(extraScaled),
      totalStr: scaledBigIntToString(totScaled),
      paidStr: scaledBigIntToString(pScaled),
      remainingStr: scaledBigIntToString(remScaled),
      commissionStr: scaledBigIntToString(commScaled),
      totalDiscPct,
      hasOverStock: overStock,
    };
  }, [
    filledLines,
    products,
    discountInput,
    discountMode,
    extraCharges,
    paymentMode,
    paidInput,
    salesRepName,
    commissionType,
    commissionValue,
  ]);

  // Credit Limit Utilization & Guard
  const creditInfo = useMemo(() => {
    if (!selectedCustomerObj || selectedCustomerObj.credit_limit_iqd === null) {
      return { hasLimit: false, pct: 0, exceeded: false, inactive: Boolean(selectedCustomerObj && !selectedCustomerObj.is_active) };
    }
    const limit = Number(selectedCustomerObj.credit_limit_iqd) || 0;
    const curBal = Number(selectedCustomerObj.balance_iqd) || 0;
    const rateNum = currency === 'USD' ? Number(exchangeRate) || 1310 : 1;
    const newCredit = (Number(calc.remainingStr) || 0) * rateNum;
    const projected = curBal + newCredit;
    const pct = limit > 0 ? Math.min(100, Math.round((projected / limit) * 100)) : 100;
    const exceeded = newCredit > 0 && projected > limit;
    return { hasLimit: true, limit, curBal, projected, pct, exceeded, inactive: !selectedCustomerObj.is_active };
  }, [selectedCustomerObj, currency, exchangeRate, calc.remainingStr]);

  const maxDiscPct = catalog?.max_discount_percent ?? 10;
  const discountNeedsApproval = calc.totalDiscPct > 10.001;
  const discountBlockedForPost =
    discountNeedsApproval && !(catalog?.can_approve_discount && approveDiscountChecked) && maxDiscPct <= 10;

  const creditBlockedForPost =
    (creditInfo.inactive && Number(calc.remainingStr) > 0) ||
    (creditInfo.exceeded && !(catalog?.can_override_credit_limit && overrideCreditLimit));

  const dueDateRequiredMissing = (paymentMode === 'CREDIT' || paymentMode === 'PARTIAL') && !dueDate;

  // Print helper (uses active LEDAR print template!)
  const printInvoiceDoc = useCallback(
    (invObj: SalesInvoiceItem | null) => {
      const companyName = session?.active_company?.name ?? t('brand.name');
      const company = getStoredCompanyProfile(companyName);
      const invCfg = getStoredPrintSettings().invoice;
      const isPosted = invObj?.status === 'POSTED';
      const activeCurrCode = invObj?.currency || currency;

      const docLines = invObj
        ? invObj.lines.map((l) => ({
            code: l.product_code,
            name: l.product_name,
            qty: formatDecimalString(l.quantity, true),
            unit: l.uom_name || '',
            price: l.unit_price || '0',
            discount: l.line_discount || '0',
            total: l.line_total || '0',
          }))
        : filledLines.map((l) => {
            const p = getProd(l.product_id);
            const pk = p && l.packing_id ? (p.packings ?? []).find((x) => x.id === l.packing_id) : undefined;
            const uomLabel = pk ? pk.label : p?.unit_name || '';
            const qS = decimalToScaledBigInt(l.quantity);
            const pS = decimalToScaledBigInt(l.unit_price);
            const dS = computeLineDiscountAmount(l);
            return {
              code: p?.code || '',
              barcode: p?.barcode || null,
              name: p?.name || '',
              qty: formatDecimalString(l.quantity, true),
              unit: uomLabel,
              price: l.unit_price,
              discount: scaledBigIntToString(dS),
              total: scaledBigIntToString((qS * pS) / 100n - dS),
            };
          });

      const fallbackPrevBal = Number(selectedCustomerObj?.balance_iqd || 0);
      const fallbackRemNum = Number(String(invObj?.remaining_amount || calc.remainingStr || '0').replace(/,/g, '')) || 0;
      const prevBalVal =
        invObj?.customer_previous_balance !== undefined && invObj?.customer_previous_balance !== null
          ? formatDecimalString(invObj.customer_previous_balance, true)
          : formatDecimalString(String(fallbackPrevBal), true);
      const currBalVal =
        invObj?.customer_current_balance !== undefined && invObj?.customer_current_balance !== null
          ? formatDecimalString(invObj.customer_current_balance, true)
          : formatDecimalString(String(fallbackPrevBal + fallbackRemNum), true);

      const html = renderSalesInvoiceDocument(
        {
          document_kind: 'SALES',
          invoice_number: invObj?.invoice_number || catalog?.next_invoice_number || t('salesQuick.draftInvoiceNumber'),
          invoice_date: invObj?.invoice_date || invoiceDate,
          cashier_name: invObj?.created_by_name || session?.user?.full_name || '',
          sales_rep_name: invObj?.sales_rep_name ?? salesRepName.trim(),
          status_label: isPosted ? t('sales.invoices.statuses.POSTED') : t('sales.invoices.statuses.DRAFT'),
          customer_name: invObj?.customer_name || customerName.trim() || t('sales.invoices.walkIn'),
          party_phone: invObj?.customer_phone || invObj?.delivery_phone || deliveryPhone.trim() || selectedCustomerObj?.phone || '',
          party_address: invObj?.customer_address || invObj?.delivery_address || deliveryAddress.trim() || selectedCustomerObj?.address || '',
          branch_name: invObj?.branch_name || catalog?.branch.name || session?.active_branch?.name || '',
          warehouse_name: invObj?.warehouse_name || catalog?.warehouse?.name || '',
          payment_mode: invObj?.payment_mode || paymentMode,
          payment_method: t(`sales.invoices.modes.${invObj?.payment_mode || paymentMode}`),
          currency: activeCurrCode === 'USD' ? '$' : t('common.iqdShort'),
          currency_code: activeCurrCode,
          subtotal: invObj?.subtotal || calc.subtotalStr,
          discount: invObj?.discount_amount || calc.invDiscStr,
          extra_charges: invObj?.extra_charges_total || calc.extraChargesStr,
          extra_charges_label: t('salesDetail.extraCharges'),
          total: invObj?.total_amount || calc.totalStr,
          paid: invObj?.paid_amount || calc.paidStr,
          remaining: invObj?.remaining_amount || calc.remainingStr,
          previous_balance: prevBalVal,
          current_balance: currBalVal,
          notes: invObj?.notes ?? notes.trim(),
          lines: docLines,
        },
        { ...company, name: companyName },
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
            code: t('reports.col.code'),
            product: t('reports.col.productName'),
            qty: t('reports.col.qtyTotal'),
            price: t('printStudio.unitPrice'),
            total: t('reports.col.total'),
          },
        },
        { autoPrint: true }
      );
      printHtmlDocument(html, 'width=960,height=760');
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session, t, filledLines, catalog, invoiceDate, customerName, paymentMode, currency, calc, notes]
  );

  // Main Save / Post / Save & Print handler with double-click protection
  const handleSubmit = useCallback(
    async (autoPost: boolean, printAfter = false) => {
      if (submitLockRef.current || filledLines.length === 0) return;
      if (autoPost && dueDateRequiredMissing) {
        setError(t('salesDetail.dueDateRequired'));
        return;
      }
      if (autoPost && calc.hasOverStock) {
        setError(t('sales.invoices.exceedsStock'));
        return;
      }
      if (autoPost && creditBlockedForPost) {
        setError(t('salesDetail.creditBlocked'));
        return;
      }
      if (autoPost && discountBlockedForPost) {
        setError(t('salesDetail.discountApprovalRequired'));
        return;
      }

      submitLockRef.current = true;
      setSubmitting(true);
      setError(null);

      try {
        const cleanCharges = extraCharges
          .filter((c) => c.amount.trim() && Number(c.amount) > 0)
          .map((c) => ({
            description: c.description.trim() || t('salesDetail.extraCharges'),
            amount: c.amount.trim(),
            account_id: c.account_id || null,
          }));

        if (editingInvoiceId) {
          await apiRequest(`/api/v1/sales/invoices/${editingInvoiceId}/`, {
            method: 'DELETE',
            body: { reason: 'تعديل الفاتورة (عكس القيد القديم وإصدار قيد جديد)' },
          });
          setEditingInvoiceId(null);
        }

        const created = await apiRequest<SalesInvoiceItem>('/api/v1/sales/invoices/', {
          method: 'POST',
          body: {
            invoice_date: invoiceDate,
            due_date: paymentMode === 'CASH' ? null : dueDate || null,
            branch_id: selectedBranchId || catalog?.branch.id,
            warehouse_id: selectedWarehouseId || catalog?.warehouse.id,
            customer_name: customerName.trim(),
            currency,
            exchange_rate: currency === 'IQD' ? '1' : exchangeRate.trim() || '1310',
            price_tier: priceTier,
            payment_mode: paymentMode,
            cash_account_id: paymentMode === 'CREDIT' ? null : cashAccountId || null,
            discount_amount: calc.invDiscStr,
            extra_charges: cleanCharges,
            paid_amount: calc.paidStr,
            is_pos: false,
            auto_post: autoPost,
            quotation_id: linkedQuotation?.id || null,
            notes: notes.trim(),
            internal_notes: internalNotes.trim(),
            sales_rep_name: salesRepName.trim(),
            commission_type: commissionType,
            commission_value: commissionValue.trim() || '0',
            delivery_mode: deliveryMode,
            delivery_address: deliveryMode === 'DELIVERY' ? deliveryAddress.trim() : '',
            delivery_phone: deliveryMode === 'DELIVERY' ? deliveryPhone.trim() : '',
            save_delivery_to_customer: deliveryMode === 'DELIVERY' && saveDeliveryToCustomer,
            override_credit_limit: overrideCreditLimit,
            approve_discount: approveDiscountChecked,
            attachments,
            reference_key: referenceKeyRef.current,
            lines: filledLines.map((l) => ({
              product_id: l.product_id,
              packing_id: l.packing_id || null,
              quantity: l.quantity.trim() || '0',
              unit_price: l.unit_price.trim() || '0',
              line_discount: scaledBigIntToString(computeLineDiscountAmount(l)),
            })),
          },
        });

        try {
          localStorage.removeItem(autosaveKey);
        } catch {
          // ignore
        }
        onDirtyRef.current(false);
        setSavedInvoice(created);
        setQuickToast(
          autoPost
            ? t('salesDetail.postedSuccess', { num: created.invoice_number })
            : t('salesDetail.draftSavedSuccess', { num: created.invoice_number })
        );
        if (printAfter) {
          printInvoiceDoc(created);
        }
      } catch (err) {
        setError(err instanceof ApiError ? err.message : t('common.error'));
      } finally {
        setSubmitting(false);
        submitLockRef.current = false;
      }
    },
    [
      filledLines,
      dueDateRequiredMissing,
      calc,
      creditBlockedForPost,
      discountBlockedForPost,
      extraCharges,
      invoiceDate,
      paymentMode,
      dueDate,
      selectedBranchId,
      catalog,
      selectedWarehouseId,
      customerName,
      currency,
      exchangeRate,
      priceTier,
      cashAccountId,
      linkedQuotation,
      notes,
      internalNotes,
      salesRepName,
      commissionType,
      commissionValue,
      deliveryMode,
      deliveryAddress,
      deliveryPhone,
      saveDeliveryToCustomer,
      overrideCreditLimit,
      approveDiscountChecked,
      attachments,
      autosaveKey,
      t,
      printInvoiceDoc,
    ]
  );

  // Keyboard shortcuts: Ctrl+S (Post), Ctrl+P (Save & Print), Ctrl+D (Save Draft)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || savedInvoice) return;
      const k = e.key.toLowerCase();
      if (k === 's') {
        e.preventDefault();
        void handleSubmit(true, false);
      } else if (k === 'p') {
        e.preventDefault();
        void handleSubmit(true, true);
      } else if (k === 'd') {
        e.preventDefault();
        void handleSubmit(false, false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSubmit, savedInvoice]);

  // Open Quotation / Copy Invoice picker modal
  const openPicker = async (mode: 'quotation' | 'copy_invoice') => {
    setPickerSearch('');
    setPickerModal(mode);
    try {
      if (mode === 'quotation') {
        const res = await apiRequest<QuotationItem[]>('/api/v1/sales/quotations/');
        setQuotations(res.filter((q) => q.status === 'OPEN'));
      } else {
        const res = await apiRequest<SalesInvoiceItem[]>('/api/v1/sales/invoices/');
        setPrevInvoices(res.filter((i) => i.status !== 'CANCELLED').slice(0, 60));
      }
    } catch {
      // ignore
    }
  };

  // Apply chosen Quotation into form (editable before saving; checks price & stock drift!)
  const applyQuotation = (q: QuotationItem) => {
    const warnings: string[] = [];
    setCustomerName(q.customer_name);
    setCurrency(q.currency);
    setExchangeRate(q.currency === 'USD' ? q.exchange_rate : '1');
    setPriceTier(q.price_tier);
    setDiscountMode('AMOUNT');
    setDiscountInput(q.discount_amount || '0');
    setNotes(q.notes || `محوّلة من عرض السعر ${q.quotation_number}`);
    setLinkedQuotation({ id: q.id, number: q.quotation_number });

    const newLines: DraftLine[] = q.lines.map((ql) => {
      const prod = products.find((p) => p.id === ql.product_id);
      if (prod) {
        const currentPrice =
          q.currency === 'USD'
            ? (q.price_tier === 'WHOLESALE' ? prod.wholesale_price_usd : prod.retail_price_usd) || '0'
            : q.price_tier === 'WHOLESALE'
            ? prod.wholesale_price_iqd
            : prod.retail_price_iqd;
        if (Number(currentPrice) !== Number(ql.unit_price)) {
          warnings.push(
            t('salesDetail.quotationPriceChanged', {
              product: prod.name,
              oldPrice: formatDecimalString(ql.unit_price, true),
              newPrice: formatDecimalString(currentPrice, true),
            })
          );
        }
        if (Number(ql.quantity) > Number(prod.available_quantity)) {
          warnings.push(
            t('salesDetail.quotationStockShort', {
              product: prod.name,
              qty: formatDecimalString(ql.quantity, true),
              avail: formatDecimalString(prod.available_quantity, true),
            })
          );
        }
      }
      return {
        key: `${Date.now()}-${ql.id}`,
        product_id: ql.product_id,
        quantity: ql.quantity,
        unit_price: ql.unit_price,
        line_discount: ql.line_discount || '0',
        discount_mode: 'AMOUNT',
      };
    });
    setLines(ensureTrailingEmpty(newLines));
    setConversionWarnings(warnings);
    setPickerModal(null);
    setQuickToast(t('salesDetail.quotationLoadedToast', { num: q.quotation_number }));
  };

  // Copy previous invoice into form
  const applyCopiedInvoice = async (inv: SalesInvoiceItem) => {
    try {
      const detail = await apiRequest<SalesInvoiceItem>(`/api/v1/sales/invoices/${inv.id}/`);
      setCustomerName(detail.customer_name);
      setCurrency(detail.currency);
      setExchangeRate(detail.currency === 'USD' ? detail.exchange_rate : '1');
      setPriceTier(detail.price_tier);
      setDiscountMode('AMOUNT');
      setDiscountInput(detail.discount_amount || '0');
      setNotes(detail.notes || '');
      setLinkedQuotation(null);
      const copiedLines: DraftLine[] = detail.lines.map((dl) => ({
        key: `${Date.now()}-${dl.id}`,
        product_id: dl.product_id,
        quantity: dl.quantity,
        unit_price: dl.unit_price || '0',
        line_discount: dl.line_discount || '0',
        discount_mode: 'AMOUNT',
      }));
      setLines(ensureTrailingEmpty(copiedLines));
      setConversionWarnings([]);
      setPickerModal(null);
      setQuickToast(t('salesDetail.invoiceCopiedToast', { num: detail.invoice_number }));
    } catch {
      // ignore
    }
  };

  // Attachments upload (client-side base64 capped at 250KB per file)
  const handleFileAttach = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    for (const file of files.slice(0, 5 - attachments.length)) {
      if (file.size > 260 * 1024) {
        setError(t('salesDetail.attachmentTooLarge'));
        continue;
      }
      const reader = new FileReader();
      reader.onload = () => {
        setAttachments((prev) => [
          ...prev.slice(0, 4),
          {
            name: file.name,
            type: file.type,
            size: file.size,
            data_url: typeof reader.result === 'string' ? reader.result : '',
          },
        ]);
      };
      reader.readAsDataURL(file);
    }
    e.target.value = '';
  };

  const handleWhatsAppShare = (inv: SalesInvoiceItem) => {
    const phone = (deliveryPhone || selectedCustomerObj?.phone || '').replace(/[^\d]/g, '');
    const companyName = session?.active_company?.name ?? 'LEDAR';
    const msg = [
      `*${companyName}*`,
      `${t('sales.print.invoiceTitle')}: ${inv.invoice_number}`,
      `${t('sales.invoices.date')}: ${inv.invoice_date}`,
      `${t('sales.invoices.customer')}: ${inv.customer_name}`,
      `${t('sales.invoices.total')}: ${formatDecimalString(inv.total_amount, true)} ${currencySymbol(inv.currency)}`,
      `${t('sales.invoices.paid')}: ${formatDecimalString(inv.paid_amount, true)} ${currencySymbol(inv.currency)}`,
      `${t('sales.invoices.remaining')}: ${formatDecimalString(inv.remaining_amount, true)} ${currencySymbol(inv.currency)}`,
    ].join('\n');
    const url = phone
      ? `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const resetForNewInvoice = () => {
    setSavedInvoice(null);
    setCustomerName('');
    setLines([makeEmptyLine()]);
    setDiscountInput('0');
    setDiscountMode('AMOUNT');
    setPaidInput('0');
    setPaymentMode('CASH');
    setNotes('');
    setInternalNotes('');
    setExtraCharges([]);
    setExtraChargesOpen(false);
    setLinkedQuotation(null);
    setConversionWarnings([]);
    setAttachments([]);
    setError(null);
    setQuickToast(null);
    referenceKeyRef.current = `INV-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    void loadCatalog(selectedBranchId || undefined, selectedWarehouseId || undefined);
  };

  if (!canManage) {
    return <div className="ref-card ref-card-pad alert alert-error">{t('common.accessDenied')}</div>;
  }

  const displayInvoiceNum = savedInvoice?.invoice_number || catalog?.next_invoice_number || 'SI0001';
  const statusIsPosted = savedInvoice?.status === 'POSTED';

  return (
    <div className="nsi-page" data-testid="new-sales-invoice-view">
      {/* 1) Top Header Bar */}
      <div className="nsi-header-bar">
        <div className="nsi-header-start">
          <span className="nsi-header-icon">
            <FileCheck2 size={22} />
          </span>
          <div>
            <div className="nsi-header-title-row">
              <h1 className="nsi-header-title">{t('sales.invoices.newInvoice')}</h1>
              <span className="nsi-inv-num-badge" dir="ltr" data-testid="nsi-next-number">
                {displayInvoiceNum}
              </span>
              <span
                className={`nsi-status-badge ${statusIsPosted ? 'posted' : 'draft'}`}
                data-testid="nsi-status-badge"
              >
                {statusIsPosted ? <CheckCircle2 size={13} /> : <FileText size={13} />}
                <span>{statusIsPosted ? t('sales.invoices.statuses.POSTED') : t('sales.invoices.statuses.DRAFT')}</span>
              </span>
              {linkedQuotation && (
                <span className="nsi-inv-num-badge" style={{ background: 'rgba(13,148,136,0.28)', borderColor: '#5eead4', color: '#ccfbf1' }}>
                  {t('salesDetail.fromQuotation')}: {linkedQuotation.number}
                  <button
                    type="button"
                    onClick={() => setLinkedQuotation(null)}
                    style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', marginInlineStart: 4, padding: 0 }}
                  >
                    <X size={12} />
                  </button>
                </span>
              )}
            </div>
            {lastAutosavedAt && !savedInvoice && (
              <div style={{ fontSize: 12, color: '#cbd5e1', marginTop: 4 }} data-testid="nsi-autosave-indicator">
                {t('salesDetail.autosavedAt', { time: lastAutosavedAt })}
              </div>
            )}
          </div>
        </div>

        <div className="nsi-header-actions">
          {pendingDraft && !savedInvoice && (
            <button
              type="button"
              className="nsi-ghost-btn"
              style={{ background: 'rgba(245, 158, 11, 0.22)', borderColor: '#f59e0b', color: '#fef3c7' }}
              onClick={() => applyDraft(pendingDraft.data)}
              data-testid="nsi-resume-draft-btn"
            >
              <FileCheck2 size={15} />
              <span>{t('salesDetail.resumeDraftBtn', { time: pendingDraft.savedAt || '' })}</span>
            </button>
          )}
          <button
            type="button"
            className="nsi-ghost-btn"
            onClick={() => {
              setSavedInvoice(null);
              setCustomerName('');
              setLines([makeEmptyLine()]);
              setDiscountInput('0');
              setPaidInput('0');
              setNotes('');
              setInternalNotes('');
              setExtraCharges([]);
              setExtraChargesOpen(false);
              setLinkedQuotation(null);
              setError(null);
              setLastAutosavedAt(null);
              referenceKeyRef.current = `INV-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            }}
            data-testid="nsi-new-blank-btn"
          >
            <Plus size={15} />
            <span>{t('salesDetail.newBlankInvoice')}</span>
          </button>
          <button
            type="button"
            className="nsi-ghost-btn"
            onClick={() => void openPicker('quotation')}
            data-testid="nsi-convert-quotation-btn"
          >
            <FileText size={15} />
            <span>{t('salesDetail.convertQuotationBtn')}</span>
          </button>
          <button
            type="button"
            className="nsi-ghost-btn"
            onClick={() => void openPicker('copy_invoice')}
            data-testid="nsi-copy-invoice-btn"
          >
            <Copy size={15} />
            <span>{t('salesDetail.copyInvoiceBtn')}</span>
          </button>
        </div>
      </div>

      {/* Alerts & Post-Save Action Banner */}
      {error && <div className="alert alert-error" data-testid="nsi-error-alert">{error}</div>}
      {void quickToast}

      {savedInvoice && (
        <div
          className="nsi-card"
          style={{ borderColor: '#10b981', background: '#f0fdf4' }}
          data-testid="nsi-post-save-banner"
        >
          <div className="nsi-card-body" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <CheckCircle2 size={22} color="#059669" />
              <div>
                <strong style={{ color: '#065f46', fontSize: 15 }}>
                  {savedInvoice.invoice_number} — {formatDecimalString(savedInvoice.total_amount, true)} {currencySymbol(savedInvoice.currency)}
                </strong>
                <div style={{ fontSize: 12.5, color: '#047857' }}>
                  {savedInvoice.journal_entry_number ? `${t('accounting.entry.title')}: ${savedInvoice.journal_entry_number}` : t('sales.invoices.statuses.DRAFT')}
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn-ref-teal" onClick={() => printInvoiceDoc(savedInvoice)}>
                <Printer size={15} />
                <span>{t('salesQuick.printBtn')}</span>
              </button>
              <button
                type="button"
                className="btn-ref-outline"
                style={{ borderColor: '#16a34a', color: '#15803d' }}
                onClick={() => handleWhatsAppShare(savedInvoice)}
                data-testid="nsi-whatsapp-btn"
              >
                <MessageCircle size={15} />
                <span>{t('salesDetail.whatsappShare')}</span>
              </button>
              <button type="button" className="btn-ref-outline" onClick={() => onCreated(savedInvoice)}>
                <FileText size={15} />
                <span>{t('salesDetail.openInvoiceDetail')}</span>
              </button>
              <button type="button" className="btn btn-secondary" onClick={resetForNewInvoice}>
                <Plus size={15} />
                <span>{t('salesDetail.createAnother')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {conversionWarnings.length > 0 && (
        <div className="alert alert-gold" data-testid="nsi-quotation-warnings">
          <div style={{ fontWeight: 800, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
            <AlertTriangle size={15} />
            <span>{t('salesDetail.quotationWarningsTitle')}</span>
          </div>
          <ul style={{ margin: 0, paddingInlineStart: 20, fontSize: 13 }}>
            {conversionWarnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {calc.hasOverStock && (
        <div className="alert alert-error" data-testid="sale-overstock-error">
          <AlertTriangle size={15} style={{ verticalAlign: 'middle', marginInlineEnd: 6 }} />
          {t('sales.invoices.exceedsStock')}
        </div>
      )}

      {/* 2) Invoice Info Card */}
      <div className="nsi-card">
        <div className="nsi-card-header">
          <h2 className="nsi-card-title">
            <UserCheck size={16} color="#0d9488" />
            <span>{t('salesDetail.invoiceInfoTitle')}</span>
          </h2>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="pill-badge pill-blue">
              {t('sales.invoices.priceTier')}: {t(`sales.invoices.tiers.${priceTier}`)}
            </span>
            {currency === 'USD' && (
              <span className="pill-badge pill-amber" dir="ltr">
                1 $ = {formatDecimalString(exchangeRate, true)} {t('common.iqdShort')}
              </span>
            )}
          </div>
        </div>

        <div className="nsi-card-body">
          <div className="nsi-info-grid">
            {/* Customer Instant Search (Name or Phone) + Quick Add Customer */}
            <div className="nsi-field nsi-span-2">
              <div className="nsi-label-row">
                <label className="nsi-label">{t('sales.invoices.customer')}</label>
                {canAddCustomer && (
                  <button
                    type="button"
                    className="nsi-inline-btn"
                    onClick={() => setQuickModal('customer')}
                    data-testid="quick-add-customer-btn"
                  >
                    <UserPlus size={12} />
                    <span>{t('salesQuick.addCustomerBtn')}</span>
                  </button>
                )}
              </div>
              <SearchCombobox
                items={catalog?.customers ?? []}
                selectedText={customerName}
                onSelect={(cust) => handleSelectCustomer(cust)}
                onFreeTextChange={(txt) => setCustomerName(txt)}
                onClear={() => setCustomerName('')}
                filterFn={(cust, q) =>
                  cust.name.toLowerCase().includes(q) ||
                  (cust.phone || '').toLowerCase().includes(q) ||
                  (cust.code || '').toLowerCase().includes(q)
                }
                getKey={(cust) => cust.id}
                renderOption={(cust) => (
                  <div>
                    <div className="combo-row-main">
                      <span>{cust.name}</span>
                      <span dir="ltr" style={{ fontSize: 12, color: Number(cust.balance_iqd) > 0 ? '#dc2626' : '#059669' }}>
                        {formatDecimalString(cust.balance_iqd, true)} {t('common.iqdShort')}
                      </span>
                    </div>
                    <div className="combo-row-sub">
                      <span dir="ltr">{cust.code}</span>
                      {cust.phone && <span dir="ltr">{cust.phone}</span>}
                    </div>
                  </div>
                )}
                placeholder={t('salesDetail.customerSearchPlaceholder')}
                emptyText={t('sales.search.noResults')}
                disabled={Boolean(savedInvoice)}
                testId="invoice-customer-search"
              />

              {/* Customer Current Balance & Credit Limit Utilization Bar */}
              {selectedCustomerObj && (
                <div className="nsi-customer-meta" data-testid="nsi-customer-credit-box">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12.5 }}>
                    <span>
                      {t('salesDetail.currentBalance')}:{' '}
                      <strong dir="ltr" style={{ color: Number(selectedCustomerObj.balance_iqd) > 0 ? '#dc2626' : '#059669' }}>
                        {formatDecimalString(selectedCustomerObj.balance_iqd, true)} {t('common.iqdShort')}
                      </strong>
                    </span>
                    {creditInfo.hasLimit && (
                      <span>
                        {t('salesDetail.creditLimit')}:{' '}
                        <strong dir="ltr">{formatDecimalString(String(creditInfo.limit), true)} {t('common.iqdShort')}</strong>{' '}
                        (<span dir="ltr">{creditInfo.pct}%</span>)
                      </span>
                    )}
                  </div>
                  {creditInfo.hasLimit && (
                    <div className="nsi-credit-bar-track">
                      <div
                        className="nsi-credit-bar-fill"
                        style={{
                          width: `${creditInfo.pct}%`,
                          backgroundColor: creditInfo.exceeded ? '#dc2626' : creditInfo.pct >= 80 ? '#d97706' : '#0d9488',
                        }}
                      />
                    </div>
                  )}
                  {creditInfo.exceeded && (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', color: '#dc2626', fontSize: 12, fontWeight: 700 }} data-testid="sale-credit-guard-error">
                      <span>
                        <ShieldAlert size={13} style={{ verticalAlign: 'middle', marginInlineEnd: 4 }} />
                        {t('salesDetail.creditLimitWarning')}
                      </span>
                      {catalog?.can_override_credit_limit && (
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer', color: '#0b2142' }}>
                          <input
                            type="checkbox"
                            checked={overrideCreditLimit}
                            onChange={(e) => setOverrideCreditLimit(e.target.checked)}
                          />
                          <span>{t('salesDetail.overrideCreditLimit')}</span>
                        </label>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Branch */}
            <div className="nsi-field">
              <label className="nsi-label">{t('sales.invoices.branch')}</label>
              <select
                className="select"
                value={selectedBranchId || catalog?.branch.id || ''}
                disabled={isSingleBranch || Boolean(savedInvoice)}
                onChange={(e) => {
                  const nextB = e.target.value;
                  setSelectedBranchId(nextB);
                  void loadCatalog(nextB, undefined);
                }}
                data-testid="nsi-branch-select"
              >
                {availableBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Warehouse */}
            <div className="nsi-field">
              <label className="nsi-label">{t('inventory.movements.warehouse')}</label>
              <select
                className="select"
                value={selectedWarehouseId || catalog?.warehouse.id || ''}
                disabled={Boolean(savedInvoice)}
                onChange={(e) => {
                  const nextW = e.target.value;
                  setSelectedWarehouseId(nextW);
                  void loadCatalog(selectedBranchId || catalog?.branch.id, nextW);
                }}
                data-testid="nsi-warehouse-select"
              >
                {(catalog?.warehouses ?? (catalog?.warehouse ? [catalog.warehouse] : [])).map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Invoice Date */}
            <div className="nsi-field">
              <label className="nsi-label">{t('sales.invoices.date')}</label>
              <DateField
                value={invoiceDate}
                disabled={Boolean(savedInvoice)}
                onChange={setInvoiceDate}
                testId="nsi-invoice-date"
              />
            </div>

            {/* Due Date (for Credit / Partial ONLY — disabled on full Cash) */}
            <div className="nsi-field">
              <label className="nsi-label">
                {t('salesDetail.dueDateLabel')}
                {(paymentMode === 'CREDIT' || paymentMode === 'PARTIAL') && (
                  <span style={{ color: '#dc2626', marginInlineStart: 4 }}>*</span>
                )}
              </label>
              <DateField
                value={paymentMode === 'CASH' ? '' : dueDate}
                disabled={paymentMode === 'CASH' || Boolean(savedInvoice)}
                onChange={setDueDate}
                testId="nsi-due-date"
              />
            </div>

            {/* Price Tier */}
            <div className="nsi-field">
              <label className="nsi-label">{t('sales.invoices.priceTier')}</label>
              <select
                className="select"
                value={priceTier}
                disabled={Boolean(savedInvoice)}
                onChange={(e) => setPriceTier(e.target.value as 'RETAIL' | 'WHOLESALE')}
                data-testid="nsi-price-tier"
              >
                <option value="RETAIL">{t('sales.invoices.tiers.RETAIL')}</option>
                <option value="WHOLESALE">{t('sales.invoices.tiers.WHOLESALE')}</option>
              </select>
            </div>

            {/* Currency & Locked Exchange Rate */}
            <div className="nsi-field">
              <label className="nsi-label">{t('accounting.entry.currency')}</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <select
                  className="select"
                  value={currency}
                  disabled={Boolean(savedInvoice)}
                  onChange={(e) => {
                    const next = e.target.value as 'IQD' | 'USD';
                    setCurrency(next);
                    setExchangeRate(next === 'IQD' ? '1' : catalog?.latest_usd_rate ?? '1310');
                  }}
                  style={{ width: currency === 'USD' ? '45%' : '100%' }}
                  data-testid="nsi-currency-select"
                >
                  <option value="IQD">{t('common.iqdShort')}</option>
                  <option value="USD">$</option>
                </select>
                {currency === 'USD' && (
                  <MoneyInput
                    className="input"
                    currency="IQD"
                    value={exchangeRate}
                    disabled={Boolean(savedInvoice)}
                    onValueChange={setExchangeRate}
                    title={`${t('salesDetail.exchangeRateLocked')} (${catalog?.latest_usd_rate_date ?? ''})`}
                    style={{ width: '55%' }}
                    data-testid="nsi-exchange-rate"
                  />
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 3) Invoice Lines Card */}
      <div className="nsi-card">
        <div className="nsi-card-header">
          <h2 className="nsi-card-title">
            <Receipt size={16} color="#0b2142" />
            <span>{t('salesDetail.linesTitle')} ({filledLines.length})</span>
          </h2>
          <div className="nsi-lines-toolbar">
            <form onSubmit={handleBarcodeScan} className="nsi-barcode-box">
              <Barcode size={16} color="#0b2142" />
              <input
                type="text"
                value={barcodeInput}
                disabled={Boolean(savedInvoice)}
                onChange={(e) => setBarcodeInput(e.target.value)}
                placeholder={t('salesDetail.barcodePlaceholder')}
                dir="ltr"
                data-testid="nsi-barcode-input"
              />
            </form>
            {canAddProduct && (
              <button
                type="button"
                className="btn-ref-teal"
                disabled={Boolean(savedInvoice)}
                onClick={() => setQuickModal('product')}
                data-testid="nsi-add-line-btn"
              >
                <PackagePlus size={16} />
                <span>{t('salesDetail.addProductLineBtn')}</span>
              </button>
            )}
          </div>
        </div>

        {/* Desktop Table */}
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th style={{ minWidth: 250 }}>{t('inventory.name')}</th>
                <th style={{ textAlign: 'center', width: 130 }}>{t('sales.invoices.unit')}</th>
                <th style={{ textAlign: 'center', width: 95 }}>{t('sales.invoices.available')}</th>
                <th style={{ textAlign: 'center', width: 132 }}>{t('sales.invoices.qty')}</th>
                <th style={{ textAlign: 'center', width: 140 }}>{t('sales.invoices.unitPrice')}</th>
                <th style={{ textAlign: 'center', width: 145 }}>{t('sales.invoices.lineDiscount')}</th>
                <th style={{ textAlign: 'center', width: 130 }}>{t('sales.invoices.lineTotal')}</th>
                <th style={{ width: 48 }} />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, idx) => {
                const p = getProd(l.product_id);
                const qScaled = decimalToScaledBigInt(l.quantity);
                const prScaled = decimalToScaledBigInt(l.unit_price);
                const dScaled = computeLineDiscountAmount(l);
                const ltStr = l.product_id
                  ? scaledBigIntToString((qScaled * prScaled) / 100n - dScaled)
                  : '0';
                const activePk = p && l.packing_id ? (p.packings ?? []).find((x) => x.id === l.packing_id) : undefined;
                const effQtyScaled = activePk
                  ? (qScaled * decimalToScaledBigInt(activePk.conversion_factor || '1')) / 100n
                  : qScaled;
                const isOver = Boolean(p && effQtyScaled > decimalToScaledBigInt(p.available_quantity));
                const isLastEmpty = idx === lines.length - 1 && !l.product_id;
                const lp = l.product_id ? lastPrices[l.product_id] : undefined;

                return (
                  <tr key={l.key} data-testid={`inv-line-row-${idx}`}>
                    <td>
                      <SearchCombobox
                        items={products}
                        minChars={2}
                        inputId={`nsi-line-input-${l.key}`}
                        selectedText={p ? `${p.code} — ${p.name}` : ''}
                        onSelect={(prod) => selectProduct(l.key, prod)}
                        onClear={() => clearProduct(l.key)}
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
                        disabled={Boolean(savedInvoice)}
                        testId={`inv-line-product-${idx}`}
                      />
                      {lp && (
                        <div style={{ fontSize: 11.5, color: '#0f766e', marginTop: 4 }}>
                          {t('salesDetail.lastCustomerPrice')}:{' '}
                          <strong dir="ltr">{formatDecimalString(lp.unit_price, true)} {currencySymbol(lp.currency)}</strong> ({lp.invoice_number})
                        </div>
                      )}
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      {p ? (
                        (p.packings ?? []).length > 0 ? (
                          <select
                            className="select"
                            disabled={Boolean(savedInvoice)}
                            value={l.packing_id || ''}
                            onChange={(e) => changeLinePacking(l.key, p, e.target.value)}
                            style={{ minWidth: 118, padding: '6px 8px', fontSize: 12.5 }}
                            data-testid={`inv-line-uom-${idx}`}
                          >
                            <option value="">{p.unit_name}</option>
                            {(p.packings ?? []).map((pk) => (
                              <option key={pk.id} value={pk.id}>
                                {pk.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span style={{ fontWeight: 600, color: '#475569', fontSize: 12.5 }}>{p.unit_name}</span>
                        )
                      ) : (
                        '—'
                      )}
                    </td>
                    <td
                      dir="ltr"
                      style={{
                        textAlign: 'center',
                        fontWeight: 700,
                        color: isOver ? '#dc2626' : '#0f766e',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {p ? formatDecimalString(p.available_quantity, true) : '—'}
                    </td>
                    <td>
                      <div className="nsi-qty-stepper">
                        <button
                          type="button"
                          disabled={!l.product_id || Boolean(savedInvoice)}
                          onClick={() => stepQty(l.key, -1)}
                          aria-label="-"
                        >
                          <Minus size={13} />
                        </button>
                        <input
                          className="input"
                          dir="ltr"
                          inputMode="decimal"
                          disabled={!l.product_id || Boolean(savedInvoice)}
                          value={l.product_id ? l.quantity : ''}
                          onChange={(e) =>
                            setLines((prev) =>
                              ensureTrailingEmpty(
                                prev.map((it) => (it.key === l.key ? { ...it, quantity: e.target.value } : it))
                              )
                            )
                          }
                          style={{ color: isOver ? '#dc2626' : undefined }}
                          data-testid={`inv-line-qty-${idx}`}
                        />
                        <button
                          type="button"
                          disabled={!l.product_id || Boolean(savedInvoice)}
                          onClick={() => stepQty(l.key, 1)}
                          aria-label="+"
                        >
                          <Plus size={13} />
                        </button>
                      </div>
                    </td>
                    <td>
                      <MoneyInput
                        className="input"
                        currency={currency}
                        disabled={!l.product_id || !canEditPrice || Boolean(savedInvoice)}
                        value={l.product_id ? l.unit_price : ''}
                        onValueChange={(raw) =>
                          setLines((prev) =>
                            prev.map((it) => (it.key === l.key ? { ...it, unit_price: raw } : it))
                          )
                        }
                        data-testid={`inv-line-price-${idx}`}
                      />
                    </td>
                    <td>
                      <div className="nsi-disc-group">
                        {l.discount_mode === 'AMOUNT' ? (
                          <MoneyInput
                            className="input"
                            currency={currency}
                            disabled={!l.product_id || Boolean(savedInvoice)}
                            value={l.product_id ? l.line_discount : ''}
                            onValueChange={(raw) =>
                              setLines((prev) =>
                                prev.map((it) => (it.key === l.key ? { ...it, line_discount: raw } : it))
                              )
                            }
                            data-testid={`inv-line-disc-${idx}`}
                          />
                        ) : (
                          <input
                            className="input"
                            dir="ltr"
                            inputMode="decimal"
                            disabled={!l.product_id || Boolean(savedInvoice)}
                            value={l.product_id ? l.line_discount : ''}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((it) => (it.key === l.key ? { ...it, line_discount: e.target.value } : it))
                              )
                            }
                            data-testid={`inv-line-disc-${idx}`}
                          />
                        )}
                        <button
                          type="button"
                          className={`nsi-disc-toggle ${l.discount_mode === 'PERCENT' ? 'active-pct' : ''}`}
                          disabled={!l.product_id || Boolean(savedInvoice)}
                          onClick={() =>
                            setLines((prev) =>
                              prev.map((it) =>
                                it.key === l.key
                                  ? { ...it, discount_mode: it.discount_mode === 'AMOUNT' ? 'PERCENT' : 'AMOUNT' }
                                  : it
                              )
                            )
                          }
                        >
                          {l.discount_mode === 'PERCENT' ? '%' : currencySymbol(currency)}
                        </button>
                      </div>
                    </td>
                    <td dir="ltr" style={{ textAlign: 'center', fontWeight: 800, color: '#0b2142', whiteSpace: 'nowrap' }}>
                      {l.product_id ? formatDecimalString(ltStr, true) : '—'}
                    </td>
                    <td>
                      {!isLastEmpty && !savedInvoice && (
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => removeLine(l.key)}
                          aria-label={t('common.delete')}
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

        {/* Dedicated Mobile Touch Cards for Lines (Zero Horizontal Scroll) */}
        <div className="mobile-cards-list" style={{ padding: 12 }} data-testid="mobile-invoice-lines">
          {lines.map((l, idx) => {
            const p = getProd(l.product_id);
            const qScaled = decimalToScaledBigInt(l.quantity);
            const prScaled = decimalToScaledBigInt(l.unit_price);
            const dScaled = computeLineDiscountAmount(l);
            const ltStr = l.product_id ? scaledBigIntToString((qScaled * prScaled) / 100n - dScaled) : '0';
            const isOver = Boolean(p && qScaled > decimalToScaledBigInt(p.available_quantity));
            const isLastEmpty = idx === lines.length - 1 && !l.product_id;

            return (
              <div key={l.key} className="mobile-data-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ fontWeight: 800, color: '#0b2142', fontSize: 13 }}>#{idx + 1}</span>
                  {p && (
                    <span className={`pill-badge ${isOver ? 'pill-red' : 'pill-green'}`} dir="ltr">
                      {t('sales.invoices.available')}: {formatDecimalString(p.available_quantity, true)}
                    </span>
                  )}
                  {!isLastEmpty && !savedInvoice && (
                    <button type="button" className="icon-btn" onClick={() => removeLine(l.key)}>
                      <Trash2 size={16} color="#dc2626" />
                    </button>
                  )}
                </div>

                <SearchCombobox
                  items={products}
                  minChars={2}
                  selectedText={p ? `${p.code} — ${p.name}` : ''}
                  onSelect={(prod) => selectProduct(l.key, prod)}
                  onClear={() => clearProduct(l.key)}
                  filterFn={(prod, q) =>
                    prod.name.toLowerCase().includes(q) ||
                    prod.code.toLowerCase().includes(q) ||
                    Boolean(prod.barcode && prod.barcode.toLowerCase().includes(q))
                  }
                  getKey={(prod) => prod.id}
                  renderOption={(prod) => (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <ProductThumbnail src={prod.image_url} name={prod.name} size="xs" />
                      <div style={{ fontWeight: 700, color: '#0b2142', fontSize: 13.5 }}>{prod.name}</div>
                    </div>
                  )}
                  placeholder={t('sales.search.productPlaceholder')}
                  emptyText={t('sales.search.noResults')}
                  disabled={Boolean(savedInvoice)}
                />

                {l.product_id && p && (p.packings ?? []).length > 0 && (
                  <div className="nsi-field">
                    <label className="nsi-label">{t('sales.invoices.unit')}</label>
                    <select
                      className="select"
                      disabled={Boolean(savedInvoice)}
                      value={l.packing_id || ''}
                      onChange={(e) => changeLinePacking(l.key, p, e.target.value)}
                    >
                      <option value="">{p.unit_name}</option>
                      {(p.packings ?? []).map((pk) => (
                        <option key={pk.id} value={pk.id}>
                          {pk.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {l.product_id && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <div className="nsi-field">
                      <label className="nsi-label">{t('sales.invoices.qty')}</label>
                      <div className="nsi-qty-stepper">
                        <button type="button" onClick={() => stepQty(l.key, -1)}><Minus size={14} /></button>
                        <input
                          className="input"
                          dir="ltr"
                          inputMode="decimal"
                          value={l.quantity}
                          onChange={(e) =>
                            setLines((prev) =>
                              ensureTrailingEmpty(prev.map((it) => (it.key === l.key ? { ...it, quantity: e.target.value } : it)))
                            )
                          }
                        />
                        <button type="button" onClick={() => stepQty(l.key, 1)}><Plus size={14} /></button>
                      </div>
                    </div>
                    <div className="nsi-field">
                      <label className="nsi-label">{t('sales.invoices.unitPrice')}</label>
                      <MoneyInput
                        className="input"
                        currency={currency}
                        disabled={!canEditPrice}
                        value={l.unit_price}
                        onValueChange={(raw) =>
                          setLines((prev) => prev.map((it) => (it.key === l.key ? { ...it, unit_price: raw } : it)))
                        }
                      />
                    </div>
                    <div className="nsi-field">
                      <label className="nsi-label">{t('sales.invoices.lineDiscount')}</label>
                      <div className="nsi-disc-group">
                        {l.discount_mode === 'AMOUNT' ? (
                          <MoneyInput
                            className="input"
                            currency={currency}
                            value={l.line_discount}
                            onValueChange={(raw) =>
                              setLines((prev) => prev.map((it) => (it.key === l.key ? { ...it, line_discount: raw } : it)))
                            }
                          />
                        ) : (
                          <input
                            className="input"
                            dir="ltr"
                            inputMode="decimal"
                            value={l.line_discount}
                            onChange={(e) =>
                              setLines((prev) => prev.map((it) => (it.key === l.key ? { ...it, line_discount: e.target.value } : it)))
                            }
                          />
                        )}
                        <button
                          type="button"
                          className={`nsi-disc-toggle ${l.discount_mode === 'PERCENT' ? 'active-pct' : ''}`}
                          onClick={() =>
                            setLines((prev) =>
                              prev.map((it) =>
                                it.key === l.key ? { ...it, discount_mode: it.discount_mode === 'AMOUNT' ? 'PERCENT' : 'AMOUNT' } : it
                              )
                            )
                          }
                        >
                          {l.discount_mode === 'PERCENT' ? '%' : currencySymbol(currency)}
                        </button>
                      </div>
                    </div>
                    <div className="nsi-field" style={{ justifyContent: 'flex-end' }}>
                      <label className="nsi-label">{t('sales.invoices.lineTotal')}</label>
                      <div dir="ltr" style={{ fontWeight: 800, fontSize: 15, color: '#0b2142', padding: '7px 0' }}>
                        {formatDecimalString(ltStr, true)} {currencySymbol(currency)}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 4 & 5) Totals Card + Payment Card Side by Side */}
      <div className="nsi-bottom-grid">
        {/* 4) Totals Card */}
        <div className="nsi-card" data-testid="nsi-totals-card">
          <div className="nsi-card-header">
            <h2 className="nsi-card-title">{t('salesDetail.totalsTitle')}</h2>
            {discountNeedsApproval && (
              <span
                className={`pill-badge ${discountBlockedForPost ? 'pill-amber' : 'pill-green'}`}
                data-testid="nsi-discount-approval-badge"
              >
                {discountBlockedForPost ? <ShieldAlert size={13} /> : <ShieldCheck size={13} />}
                <span>
                  {discountBlockedForPost
                    ? t('salesDetail.discountNeedsApproval')
                    : t('salesDetail.discountApproved')}
                </span>
              </span>
            )}
          </div>
          <div className="nsi-card-body">
            <div className="nsi-summary-row">
              <span>{t('sales.invoices.subtotal')}</span>
              <strong dir="ltr">{formatDecimalString(calc.grossStr, true)} {currencySymbol(currency)}</strong>
            </div>
            <div className="nsi-summary-row">
              <span>{t('salesDetail.lineDiscountsTotal')}</span>
              <strong dir="ltr" style={{ color: '#d97706' }}>-{formatDecimalString(calc.lineDiscStr, true)} {currencySymbol(currency)}</strong>
            </div>
            <div className="nsi-summary-row" data-testid="nsi-summary-extra-charges">
              <span>{t('salesDetail.extraCharges')}</span>
              <strong dir="ltr" style={{ color: '#0f766e' }}>+{formatDecimalString(calc.extraChargesStr, true)} {currencySymbol(currency)}</strong>
            </div>
            <div className="nsi-summary-row" style={{ alignItems: 'center' }}>
              <span>{t('salesDetail.invoiceExtraDiscount')}</span>
              <div className="nsi-disc-group" style={{ width: 170 }}>
                {discountMode === 'AMOUNT' ? (
                  <MoneyInput
                    className="input"
                    currency={currency}
                    disabled={Boolean(savedInvoice)}
                    value={discountInput}
                    onValueChange={setDiscountInput}
                    data-testid="nsi-invoice-discount"
                  />
                ) : (
                  <input
                    className="input"
                    dir="ltr"
                    inputMode="decimal"
                    disabled={Boolean(savedInvoice)}
                    value={discountInput}
                    onChange={(e) => setDiscountInput(e.target.value)}
                    data-testid="nsi-invoice-discount"
                  />
                )}
                <button
                  type="button"
                  className={`nsi-disc-toggle ${discountMode === 'PERCENT' ? 'active-pct' : ''}`}
                  disabled={Boolean(savedInvoice)}
                  onClick={() => setDiscountMode((m) => (m === 'AMOUNT' ? 'PERCENT' : 'AMOUNT'))}
                >
                  {discountMode === 'PERCENT' ? '%' : currencySymbol(currency)}
                </button>
              </div>
            </div>

            {discountNeedsApproval && catalog?.can_approve_discount && !savedInvoice && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, fontSize: 12.5, fontWeight: 700, color: '#92400e', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={approveDiscountChecked}
                  onChange={(e) => setApproveDiscountChecked(e.target.checked)}
                />
                <span>{t('salesDetail.approveHighDiscountCheckbox', { pct: calc.totalDiscPct.toFixed(1) })}</span>
              </label>
            )}

            <div className="nsi-summary-grand" data-testid="nsi-grand-total">
              <span style={{ fontSize: 15, fontWeight: 800 }}>{t('sales.invoices.total')}</span>
              <span dir="ltr" style={{ fontSize: 22, fontWeight: 900, color: '#fde68a' }}>
                {formatDecimalString(calc.totalStr, true)} {currencySymbol(currency)}
              </span>
            </div>
          </div>
        </div>

        {/* 5) Payment Card — Two Strictly Separate Fields: Payment Method & Cash/Bank */}
        <div className="nsi-card" data-testid="nsi-payment-card">
          <div className="nsi-card-header">
            <h2 className="nsi-card-title">{t('salesDetail.paymentCardTitle')}</h2>
          </div>
          <div className="nsi-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div className="nsi-field">
                <label className="nsi-label">{t('sales.invoices.paymentMode')}</label>
                <select
                  className="select"
                  value={paymentMode}
                  disabled={Boolean(savedInvoice)}
                  onChange={(e) => setPaymentMode(e.target.value as 'CASH' | 'CREDIT' | 'PARTIAL')}
                  data-testid="nsi-payment-mode"
                >
                  <option value="CASH">{t('sales.invoices.modes.CASH')}</option>
                  <option value="CREDIT">{t('sales.invoices.modes.CREDIT')}</option>
                  <option value="PARTIAL">{t('sales.invoices.modes.PARTIAL')}</option>
                </select>
              </div>

              <div className="nsi-field">
                <label className="nsi-label">{t('salesDetail.cashOrBankLabel')}</label>
                <select
                  className="select"
                  value={cashAccountId}
                  disabled={paymentMode === 'CREDIT' || Boolean(savedInvoice)}
                  onChange={(e) => setCashAccountId(e.target.value)}
                  data-testid="nsi-cash-account"
                >
                  {filteredCashAccounts.map((ca) => (
                    <option key={ca.id} value={ca.id}>
                      {ca.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div className="nsi-field">
                <label className="nsi-label">{t('salesDetail.paidNowLabel')}</label>
                <MoneyInput
                  className="input"
                  currency={currency}
                  disabled={paymentMode !== 'PARTIAL' || Boolean(savedInvoice)}
                  value={paymentMode === 'PARTIAL' ? paidInput : calc.paidStr}
                  onValueChange={setPaidInput}
                  data-testid="nsi-paid-now"
                />
              </div>
              <div className="nsi-field">
                <label className="nsi-label">{t('sales.invoices.remaining')}</label>
                <div
                  dir="ltr"
                  style={{
                    height: 38,
                    display: 'flex',
                    alignItems: 'center',
                    paddingInline: 12,
                    borderRadius: 9,
                    background: Number(calc.remainingStr) > 0 ? '#fef2f2' : '#f0fdf4',
                    border: `1px solid ${Number(calc.remainingStr) > 0 ? '#fecaca' : '#bbf7d0'}`,
                    color: Number(calc.remainingStr) > 0 ? '#dc2626' : '#059669',
                    fontWeight: 800,
                    fontSize: 15,
                  }}
                  data-testid="nsi-remaining-amount"
                >
                  {formatDecimalString(calc.remainingStr, true)} {currencySymbol(currency)}
                </div>
              </div>
            </div>

            <div className="nsi-field">
              <label className="nsi-label">{t('salesDetail.printableNoteLabel')}</label>
              <input
                className="input"
                value={notes}
                disabled={Boolean(savedInvoice)}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t('salesDetail.printableNotePlaceholder')}
                data-testid="nsi-printable-notes"
              />
            </div>

            <div className="nsi-field">
              <label className="nsi-label">{t('salesDetail.internalNoteLabel')}</label>
              <input
                className="input"
                value={internalNotes}
                disabled={Boolean(savedInvoice)}
                onChange={(e) => setInternalNotes(e.target.value)}
                placeholder={t('salesDetail.internalNotePlaceholder')}
                data-testid="nsi-internal-notes"
              />
            </div>
          </div>
        </div>
      </div>

      {/* 6) Full-Width '+ مصاريف إضافية' Button directly below Totals & Payment Cards */}
      <div className="nsi-extra-charges-bar" data-testid="nsi-extra-charges-section">
        <button
          type="button"
          className="nsi-extra-charges-trigger"
          disabled={Boolean(savedInvoice)}
          onClick={() => {
            setExtraChargesOpen(true);
            if (extraCharges.length === 0) {
              const defAcc =
                catalog?.charge_accounts?.find((a) => a.code === '5103')?.id ??
                catalog?.charge_accounts?.find((a) => a.account_type === 'EXPENSE' || a.code.startsWith('5'))?.id ??
                catalog?.charge_accounts?.find((a) => a.account_type === 'REVENUE' || a.code.startsWith('4'))?.id ??
                catalog?.charge_accounts?.[0]?.id ??
                '';
              setExtraCharges([makeEmptyCharge(defAcc)]);
            }
          }}
          data-testid="nsi-extra-charges-btn"
        >
          <Plus size={18} />
          <span>{t('salesDetail.extraChargesBtn')}</span>
          {Number(calc.extraChargesStr) > 0 && (
            <span className="pill-badge pill-green" dir="ltr">
              +{formatDecimalString(calc.extraChargesStr, true)} {currencySymbol(currency)}
            </span>
          )}
        </button>

        {extraChargesOpen && (
          <div className="nsi-card" style={{ marginTop: 10 }}>
            <div className="nsi-card-header">
              <h3 className="nsi-card-title">{t('salesDetail.extraChargesPanelTitle')}</h3>
              <button
                type="button"
                className="btn-ref-outline"
                disabled={Boolean(savedInvoice)}
                onClick={() => {
                  const defAcc =
                    catalog?.charge_accounts?.find((a) => a.code.startsWith('4') || a.code.startsWith('5'))?.id ??
                    catalog?.charge_accounts?.[0]?.id ??
                    '';
                  setExtraCharges((prev) => [...prev, makeEmptyCharge(defAcc)]);
                }}
                data-testid="nsi-add-charge-row-btn"
              >
                <Plus size={14} />
                <span>{t('salesDetail.addChargeRow')}</span>
              </button>
            </div>
            <div className="nsi-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {extraCharges.map((ch, i) => (
                <div
                  key={ch.key}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '2fr 1fr 1.5fr auto',
                    gap: 10,
                    alignItems: 'end',
                  }}
                  data-testid={`nsi-charge-row-${i}`}
                >
                  <div className="nsi-field">
                    <label className="nsi-label">{t('salesDetail.chargeDescription')}</label>
                    <input
                      className="input"
                      value={ch.description}
                      disabled={Boolean(savedInvoice)}
                      onChange={(e) =>
                        setExtraCharges((prev) =>
                          prev.map((it) => (it.key === ch.key ? { ...it, description: e.target.value } : it))
                        )
                      }
                      placeholder={t('salesDetail.chargeDescPlaceholder')}
                    />
                  </div>
                  <div className="nsi-field">
                    <label className="nsi-label">{t('treasury.amount')} ({currencySymbol(currency)})</label>
                    <MoneyInput
                      className="input"
                      currency={currency}
                      value={ch.amount}
                      disabled={Boolean(savedInvoice)}
                      onValueChange={(raw) =>
                        setExtraCharges((prev) =>
                          prev.map((it) => (it.key === ch.key ? { ...it, amount: raw } : it))
                        )
                      }
                      placeholder="0"
                    />
                  </div>
                  <div className="nsi-field">
                    <label className="nsi-label">{t('salesDetail.chargeAccount')}</label>
                    <select
                      className="select"
                      value={ch.account_id}
                      disabled={Boolean(savedInvoice)}
                      onChange={(e) =>
                        setExtraCharges((prev) =>
                          prev.map((it) => (it.key === ch.key ? { ...it, account_id: e.target.value } : it))
                        )
                      }
                    >
                      {(catalog?.charge_accounts ?? []).map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.code} — {acc.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  {!savedInvoice && (
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ height: 38 }}
                      onClick={() => {
                        setExtraCharges((prev) => {
                          const next = prev.filter((it) => it.key !== ch.key);
                          if (next.length === 0) setExtraChargesOpen(false);
                          return next;
                        });
                      }}
                    >
                      <Trash2 size={15} color="#dc2626" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Auxiliary Cards: Delivery (Address & Phone ONLY) + Sales Rep & Attachments */}
      <div className="nsi-aux-grid">
        {/* Delivery Card (NO delivery status, NO delivery fee!) */}
        <div className="nsi-card" data-testid="nsi-delivery-card">
          <div className="nsi-card-header">
            <h3 className="nsi-card-title">
              <MapPin size={15} color="#0d9488" />
              <span>{t('salesDetail.deliveryCardTitle')}</span>
            </h3>
            <div style={{ display: 'inline-flex', gap: 6 }}>
              <button
                type="button"
                className={deliveryMode === 'PICKUP' ? 'btn-ref-teal' : 'btn-ref-outline'}
                style={{ padding: '5px 10px', fontSize: 12 }}
                disabled={Boolean(savedInvoice)}
                onClick={() => setDeliveryMode('PICKUP')}
              >
                {t('salesDetail.storePickup')}
              </button>
              <button
                type="button"
                className={deliveryMode === 'DELIVERY' ? 'btn-ref-teal' : 'btn-ref-outline'}
                style={{ padding: '5px 10px', fontSize: 12 }}
                disabled={Boolean(savedInvoice)}
                onClick={() => setDeliveryMode('DELIVERY')}
              >
                {t('salesDetail.customerDelivery')}
              </button>
            </div>
          </div>
          <div className="nsi-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="nsi-field">
              <label className="nsi-label">{t('salesDetail.deliveryAddressLabel')}</label>
              <input
                className="input"
                value={deliveryAddress}
                disabled={deliveryMode === 'PICKUP' || Boolean(savedInvoice)}
                onChange={(e) => setDeliveryAddress(e.target.value)}
                placeholder={t('salesDetail.deliveryAddressPlaceholder')}
              />
            </div>
            <div className="nsi-field">
              <label className="nsi-label">{t('salesDetail.deliveryPhoneLabel')}</label>
              <input
                className="input"
                dir="ltr"
                value={deliveryPhone}
                disabled={deliveryMode === 'PICKUP' || Boolean(savedInvoice)}
                onChange={(e) => setDeliveryPhone(e.target.value)}
                placeholder="07xxxxxxxxx"
              />
            </div>
            {deliveryMode === 'DELIVERY' && selectedCustomerObj && !savedInvoice && (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, cursor: 'pointer', color: '#334155' }}>
                <input
                  type="checkbox"
                  checked={saveDeliveryToCustomer}
                  onChange={(e) => setSaveDeliveryToCustomer(e.target.checked)}
                />
                <span>{t('salesDetail.saveDeliveryToProfile')}</span>
              </label>
            )}
          </div>
        </div>

        {/* Sales Rep & Commission + Attachments */}
        <div className="nsi-card" data-testid="nsi-rep-attachments-card">
          <div className="nsi-card-header">
            <h3 className="nsi-card-title">
              <Paperclip size={15} color="#0b2142" />
              <span>{t('salesDetail.repAndAttachmentsTitle')}</span>
            </h3>
          </div>
          <div className="nsi-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: 10 }}>
              <div className="nsi-field">
                <label className="nsi-label">{t('salesDetail.salesRepLabel')}</label>
                <select
                  className="select"
                  value={salesRepName}
                  disabled={Boolean(savedInvoice)}
                  onChange={(e) => setSalesRepName(e.target.value)}
                >
                  <option value="">—</option>
                  {(catalog?.sales_reps ?? []).map((rep) => (
                    <option key={rep.id} value={rep.name}>
                      {rep.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="nsi-field">
                <label className="nsi-label">{t('salesDetail.commissionLabel')}</label>
                <div className="nsi-disc-group">
                  <input
                    className="input"
                    dir="ltr"
                    inputMode="decimal"
                    disabled={!salesRepName || Boolean(savedInvoice)}
                    value={commissionValue}
                    onChange={(e) => setCommissionValue(e.target.value)}
                  />
                  <button
                    type="button"
                    className={`nsi-disc-toggle ${commissionType === 'PERCENT' ? 'active-pct' : ''}`}
                    disabled={!salesRepName || Boolean(savedInvoice)}
                    onClick={() => setCommissionType((c) => (c === 'PERCENT' ? 'AMOUNT' : 'PERCENT'))}
                  >
                    {commissionType === 'PERCENT' ? '%' : currency}
                  </button>
                </div>
              </div>
            </div>
            {salesRepName && Number(calc.commissionStr) > 0 && (
              <div style={{ fontSize: 12.5, color: '#0f766e', fontWeight: 700 }}>
                {t('salesDetail.computedCommission')}:{' '}
                <span dir="ltr">{formatDecimalString(calc.commissionStr, true)} {currencySymbol(currency)}</span>
              </div>
            )}

            <div className="nsi-field">
              <div className="nsi-label-row">
                <label className="nsi-label">{t('salesDetail.attachmentsLabel')}</label>
                {!savedInvoice && attachments.length < 5 && (
                  <label className="nsi-inline-btn" style={{ cursor: 'pointer' }}>
                    <Paperclip size={12} />
                    <span>{t('salesDetail.attachFileBtn')}</span>
                    <input type="file" accept="image/*,.pdf" multiple style={{ display: 'none' }} onChange={handleFileAttach} />
                  </label>
                )}
              </div>
              {attachments.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {attachments.map((att, idx) => (
                    <span key={idx} className="pill-badge pill-slate" style={{ gap: 6 }}>
                      <span>{att.name}</span>
                      {!savedInvoice && (
                        <button
                          type="button"
                          onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, color: '#dc2626' }}
                        >
                          <X size={12} />
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 7) Sticky Bottom Action Bar */}
      {!savedInvoice && (
        <div className="nsi-sticky-bar" data-testid="nsi-sticky-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13, color: '#475569', fontWeight: 700 }}>
              {t('sales.invoices.total')}:{' '}
              <strong dir="ltr" style={{ fontSize: 16, color: '#0b2142' }}>
                {formatDecimalString(calc.totalStr, true)} {currencySymbol(currency)}
              </strong>
            </span>
            <span style={{ fontSize: 12, color: '#64748b' }}>
              Ctrl+S • Ctrl+P • Ctrl+D
            </span>
          </div>

          <div className="nsi-sticky-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                try {
                  localStorage.removeItem(autosaveKey);
                  sessionStorage.removeItem('ledar_resume_sales_draft');
                } catch {
                  // ignore
                }
                setPendingDraft(null);
                setLastAutosavedAt(null);
                onDirtyRef.current(false);
                if (onCancel) onCancel();
                else resetForNewInvoice();
              }}
              data-testid="nsi-cancel-btn"
            >
              <span>{t('common.cancel')}</span>
            </button>
            <button
              type="button"
              className="btn-ref-outline"
              disabled={submitting || filledLines.length === 0}
              onClick={() => void handleSubmit(false, false)}
              data-testid="nsi-save-draft-btn"
            >
              <Save size={15} />
              <span>{t('sales.invoices.saveDraft')}</span>
            </button>
            <button
              type="button"
              className="btn-ref-outline"
              style={{ borderColor: '#0b2142', color: '#0b2142' }}
              disabled={submitting || calc.hasOverStock || creditBlockedForPost || discountBlockedForPost || dueDateRequiredMissing || filledLines.length === 0}
              onClick={() => void handleSubmit(true, true)}
              data-testid="nsi-save-print-btn"
            >
              <Printer size={15} />
              <span>{t('salesDetail.saveAndPrintBtn')}</span>
            </button>
            <button
              type="button"
              className="btn-ref-teal"
              disabled={submitting || calc.hasOverStock || creditBlockedForPost || discountBlockedForPost || dueDateRequiredMissing || filledLines.length === 0}
              onClick={() => void handleSubmit(true, false)}
              data-testid="post-invoice-btn"
            >
              <CheckCircle2 size={16} />
              <span>{t('salesDetail.saveAndPostBtn')}</span>
            </button>
          </div>
        </div>
      )}

      {/* Quick Add Customer / Product Modals */}
      {quickModal === 'customer' && (
        <QuickAddCustomerModal
          onClose={() => setQuickModal(null)}
          onCreated={async (newName) => {
            setQuickModal(null);
            setCustomerName(newName);
            setQuickToast(t('salesQuick.customerCreatedToast'));
            await loadCatalog(selectedBranchId || undefined, selectedWarehouseId || undefined);
          }}
        />
      )}

      {quickModal === 'product' && (
        <QuickAddProductModal
          warehouseId={selectedWarehouseId || catalog?.warehouse.id}
          onClose={() => setQuickModal(null)}
          onCreated={async () => {
            setQuickModal(null);
            setQuickToast(t('salesQuick.productCreatedToast'));
            await loadCatalog(selectedBranchId || undefined, selectedWarehouseId || undefined);
          }}
        />
      )}

      {/* Quotation Conversion / Copy Previous Invoice Instant-Search Modal */}
      {pickerModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPickerModal(null);
          }}
          data-testid={`nsi-picker-modal-${pickerModal}`}
        >
          <div className="modal-card" style={{ maxWidth: 620, width: '94vw', maxHeight: '84vh', display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 className="card-title" style={{ margin: 0 }}>
                {pickerModal === 'quotation' ? t('salesDetail.convertQuotationBtn') : t('salesDetail.copyInvoiceBtn')}
              </h3>
              <button type="button" className="icon-btn" onClick={() => setPickerModal(null)}>
                <X size={16} />
              </button>
            </div>
            <input
              type="text"
              className="input"
              autoFocus
              value={pickerSearch}
              onChange={(e) => setPickerSearch(e.target.value)}
              placeholder={t('salesDetail.pickerSearchPlaceholder')}
              data-testid="nsi-picker-search"
            />
            <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {pickerModal === 'quotation' ? (
                quotations
                  .filter((q) => {
                    const s = pickerSearch.trim().toLowerCase();
                    if (!s) return true;
                    return q.quotation_number.toLowerCase().includes(s) || q.customer_name.toLowerCase().includes(s);
                  })
                  .map((q) => (
                    <button
                      key={q.id}
                      type="button"
                      className="ref-card ref-card-pad"
                      style={{ textAlign: 'start', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}
                      onClick={() => applyQuotation(q)}
                      data-testid={`nsi-pick-quotation-${q.quotation_number}`}
                    >
                      <div>
                        <strong dir="ltr" style={{ color: '#0b2142' }}>{q.quotation_number}</strong>
                        <div style={{ fontSize: 13, color: '#334155', marginTop: 2 }}>{q.customer_name}</div>
                        <div style={{ fontSize: 11.5, color: '#64748b' }}>{q.quotation_date} • {q.lines.length} {t('salesDetail.itemsCount')}</div>
                      </div>
                      <strong dir="ltr" style={{ color: '#0d9488' }}>
                        {formatDecimalString(q.total_amount, true)} {currencySymbol(q.currency)}
                      </strong>
                    </button>
                  ))
              ) : (
                prevInvoices
                  .filter((inv) => {
                    const s = pickerSearch.trim().toLowerCase();
                    if (!s) return true;
                    return inv.invoice_number.toLowerCase().includes(s) || inv.customer_name.toLowerCase().includes(s);
                  })
                  .map((inv) => (
                    <button
                      key={inv.id}
                      type="button"
                      className="ref-card ref-card-pad"
                      style={{ textAlign: 'start', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}
                      onClick={() => void applyCopiedInvoice(inv)}
                    >
                      <div>
                        <strong dir="ltr" style={{ color: '#0b2142' }}>{inv.invoice_number}</strong>
                        <div style={{ fontSize: 13, color: '#334155', marginTop: 2 }}>{inv.customer_name}</div>
                        <div style={{ fontSize: 11.5, color: '#64748b' }}>{inv.invoice_date}</div>
                      </div>
                      <strong dir="ltr" style={{ color: '#0b2142' }}>
                        {formatDecimalString(inv.total_amount, true)} {currencySymbol(inv.currency)}
                      </strong>
                    </button>
                  ))
              )}
              {pickerModal === 'quotation' && quotations.length === 0 && (
                <div style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>{t('salesDetail.noOpenQuotations')}</div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
