import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, PackagePlus, Printer, Receipt, Save, Trash2, UserPlus } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { SalesCatalogResponse, SalesInvoiceItem, SellableProductItem } from '../../api/types';
import { SearchCombobox } from '../../components/SearchCombobox';
import { ProductThumbnail } from '../../components/ProductThumbnail';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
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
  QuickAddExpenseModal,
  QuickAddProductModal,
} from './SalesInvoiceQuickModals';

interface DraftLine {
  key: string;
  product_id: string;
  quantity: string;
  unit_price: string;
  line_discount: string;
}

interface NewSalesInvoiceViewProps {
  onCreated: (invoice: SalesInvoiceItem) => void;
  onDirtyChange: (dirty: boolean) => void;
}

function makeEmptyLine(): DraftLine {
  return {
    key: `${Date.now()}-${Math.random()}`,
    product_id: '',
    quantity: '1',
    unit_price: '0',
    line_discount: '0',
  };
}

export const NewSalesInvoiceView: React.FC<NewSalesInvoiceViewProps> = ({
  onCreated,
  onDirtyChange,
}) => {
  const { t } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('sales.manage');
  const canAddCustomer = hasPermission('contacts.manage');
  const canAddProduct = hasPermission('inventory.manage');
  const canAddExpense = hasPermission('treasury.manage') || hasPermission('treasury.receipt');

  const [quickModal, setQuickModal] = useState<'customer' | 'product' | 'expense' | null>(null);
  const [recordedExpenses, setRecordedExpenses] = useState<Array<{ voucher_number: string; amount: string; currency: string; description: string }>>([]);
  const [quickToast, setQuickToast] = useState<string | null>(null);

  const [catalog, setCatalog] = useState<SalesCatalogResponse | null>(null);
  const [knownCustomers, setKnownCustomers] = useState<string[]>([]);
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [customerName, setCustomerName] = useState('');
  const [currency, setCurrency] = useState<'IQD' | 'USD'>('IQD');
  const [exchangeRate, setExchangeRate] = useState('1');
  const [priceTier, setPriceTier] = useState<'RETAIL' | 'WHOLESALE'>('RETAIL');
  const [paymentMode, setPaymentMode] = useState<'CASH' | 'CREDIT' | 'PARTIAL'>('CASH');
  const [discountAmount, setDiscountAmount] = useState('0');
  const [paidInput, setPaidInput] = useState('0');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>(() => [makeEmptyLine()]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadRefs = useCallback(async () => {
    try {
      const [catRes, invRes] = await Promise.all([
        apiRequest<SalesCatalogResponse>('/api/v1/sales/catalog/'),
        apiRequest<SalesInvoiceItem[]>('/api/v1/sales/invoices/'),
      ]);
      setCatalog(catRes);
      const uniqueCustomers = Array.from(
        new Set([
          ...(catRes.customers ?? []).map((c) => c.name),
          ...invRes.map((i) => i.customer_name),
        ].filter((n) => n && n.trim() !== ''))
      );
      setKnownCustomers(uniqueCustomers);
    } catch {
      setCatalog(null);
    }
  }, []);

  useEffect(() => {
    void loadRefs();
  }, [loadRefs, session?.active_company?.id, session?.active_branch?.id]);

  // Filled lines (trailing empty row is excluded from totals & submission)
  const filledLines = useMemo(() => lines.filter((l) => l.product_id !== ''), [lines]);
  const isDirty = useMemo(
    () => customerName.trim() !== '' || filledLines.length > 0,
    [customerName, filledLines.length]
  );

  const onDirtyRef = useRef(onDirtyChange);
  onDirtyRef.current = onDirtyChange;
  useEffect(() => {
    onDirtyRef.current(isDirty);
    return () => onDirtyRef.current(false);
  }, [isDirty]);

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

  const selectProduct = (key: string, prod: SellableProductItem) => {
    let suggested = '0';
    if (currency === 'USD') {
      suggested = (priceTier === 'WHOLESALE' ? prod.wholesale_price_usd : prod.retail_price_usd) ?? '0';
    } else {
      suggested = priceTier === 'WHOLESALE' ? prod.wholesale_price_iqd : prod.retail_price_iqd;
    }
    setLines((prev) => {
      const updated = prev.map((l) =>
        l.key === key ? { ...l, product_id: prod.id, unit_price: suggested } : l
      );
      return ensureTrailingEmpty(updated);
    });
  };

  const clearProduct = (key: string) => {
    setLines((prev) =>
      prev.map((l) => (l.key === key ? { ...l, product_id: '', unit_price: '0', line_discount: '0' } : l))
    );
  };

  const removeLine = (key: string) => {
    setLines((prev) => ensureTrailingEmpty(prev.filter((l) => l.key !== key)));
  };

  const { subtotalStr, totalStr, paidStr, remainingStr, hasOverStock } = useMemo(() => {
    let subScaled = 0n;
    let over = false;
    for (const l of filledLines) {
      const p = products.find((item) => item.id === l.product_id);
      const qScaled = decimalToScaledBigInt(l.quantity);
      const prScaled = decimalToScaledBigInt(l.unit_price);
      const dScaled = decimalToScaledBigInt(l.line_discount);
      const lineTotal = (qScaled * prScaled) / 100n - dScaled;
      if (lineTotal > 0n) subScaled += lineTotal;
      if (p && qScaled > decimalToScaledBigInt(p.available_quantity)) {
        over = true;
      }
    }
    const discScaled = decimalToScaledBigInt(discountAmount);
    const totScaled = subScaled > discScaled ? subScaled - discScaled : 0n;
    const pScaled =
      paymentMode === 'CASH'
        ? totScaled
        : paymentMode === 'CREDIT'
        ? 0n
        : decimalToScaledBigInt(paidInput);
    const remScaled = totScaled > pScaled ? totScaled - pScaled : 0n;
    return {
      subtotalStr: scaledBigIntToString(subScaled),
      totalStr: scaledBigIntToString(totScaled),
      paidStr: scaledBigIntToString(pScaled),
      remainingStr: scaledBigIntToString(remScaled),
      hasOverStock: over,
    };
  }, [filledLines, products, discountAmount, paymentMode, paidInput]);

  const handleSubmit = async (autoPost: boolean) => {
    if (filledLines.length === 0) return;
    setError(null);
    setSubmitting(true);
    try {
      const created = await apiRequest<SalesInvoiceItem>('/api/v1/sales/invoices/', {
        method: 'POST',
        body: {
          invoice_date: invoiceDate,
          branch_id: catalog?.branch.id,
          warehouse_id: catalog?.warehouse.id,
          customer_name: customerName.trim(),
          currency,
          exchange_rate: currency === 'IQD' ? '1' : exchangeRate.trim(),
          price_tier: priceTier,
          discount_amount: discountAmount.trim() || '0',
          paid_amount: paidStr,
          is_pos: false,
          auto_post: autoPost,
          notes: notes.trim(),
          lines: filledLines.map((l) => ({
            product_id: l.product_id,
            quantity: l.quantity.trim() || '0',
            unit_price: l.unit_price.trim() || '0',
            line_discount: l.line_discount.trim() || '0',
          })),
        },
      });
      onDirtyRef.current(false);
      onCreated(created);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSubmitting(false);
    }
  };

  const selectedCustomerObj = useMemo(() => {
    const clean = customerName.trim().toLowerCase();
    if (!clean) return null;
    return (catalog?.customers ?? []).find((c) => c.name.trim().toLowerCase() === clean) ?? null;
  }, [catalog, customerName]);

  const creditGuardError = useMemo(() => {
    if (!selectedCustomerObj) return null;
    const remNum = Number(remainingStr);
    if (!Number.isFinite(remNum) || remNum <= 0) return null;
    if (!selectedCustomerObj.is_active) {
      return t('contacts.guards.customerInactive');
    }
    if (selectedCustomerObj.credit_limit_iqd !== null) {
      const rateNum = currency === 'USD' ? Number(exchangeRate) || 1310 : 1;
      const newCreditIqd = remNum * rateNum;
      const curBal = Number(selectedCustomerObj.balance_iqd) || 0;
      const limit = Number(selectedCustomerObj.credit_limit_iqd);
      if (curBal + newCreditIqd > limit) {
        return t('contacts.guards.creditLimitExceeded', {
          limit: formatDecimalString(selectedCustomerObj.credit_limit_iqd, true),
          current: formatDecimalString(selectedCustomerObj.balance_iqd, true),
        });
      }
    }
    return null;
  }, [selectedCustomerObj, remainingStr, currency, exchangeRate, t]);

  const handlePrintDraftA4 = () => {
    const win = window.open('', '_blank', 'width=960,height=760');
    if (!win) return;
    const companyName = session?.active_company?.name ?? t('brand.name');
    const company = getStoredCompanyProfile(companyName);
    const invCfg = getStoredPrintSettings().invoice;
    const html = renderSalesInvoiceDocument(
      {
        invoice_number: t('salesQuick.draftInvoiceNumber'),
        invoice_date: invoiceDate,
        status_label: t('sales.invoices.statuses.DRAFT'),
        customer_name: customerName.trim() || t('sales.invoices.walkIn'),
        branch_name: catalog?.branch.name || session?.active_branch?.name || '',
        currency,
        subtotal: subtotalStr,
        discount: discountAmount || '0',
        total: totalStr,
        paid: paidStr,
        remaining: remainingStr,
        notes: notes.trim(),
        lines: filledLines.map((l) => {
          const p = getProd(l.product_id);
          const qS = decimalToScaledBigInt(l.quantity);
          const pS = decimalToScaledBigInt(l.unit_price);
          const dS = decimalToScaledBigInt(l.line_discount);
          return {
            code: p?.code || '',
            barcode: p?.barcode || null,
            name: p?.name || '',
            qty: l.quantity,
            price: l.unit_price,
            discount: l.line_discount,
            total: scaledBigIntToString((qS * pS) / 100n - dS),
          };
        }),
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
    win.document.open();
    win.document.write(html);
    win.document.close();
  };

  if (!canManage) {
    return <div className="ref-card ref-card-pad alert alert-error">{t('common.accessDenied')}</div>;
  }

  return (
    <div className="sales-pro-view" data-testid="new-sales-invoice-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#0d9488' }}>
            <CheckCircle2 size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('sales.invoices.newInvoice')}</h1>
            <p className="card-subtitle">
              {catalog ? `${catalog.branch.name} — ${catalog.warehouse.name}` : ''}
            </p>
          </div>
        </div>

        <div className="ref-toolbar">
          {canAddCustomer && (
            <button
              type="button"
              className="adv-search-btn"
              onClick={() => setQuickModal('customer')}
              data-testid="quick-add-customer-btn"
            >
              <UserPlus size={15} />
              <span>{t('salesQuick.addCustomerBtn')}</span>
            </button>
          )}
          {canAddProduct && (
            <button
              type="button"
              className="adv-search-btn"
              onClick={() => setQuickModal('product')}
              data-testid="quick-add-product-btn"
            >
              <PackagePlus size={15} />
              <span>{t('salesQuick.addProductBtn')}</span>
            </button>
          )}
          {canAddExpense && (
            <button
              type="button"
              className="adv-search-btn"
              onClick={() => setQuickModal('expense')}
              data-testid="quick-add-expense-btn"
            >
              <Receipt size={15} />
              <span>{t('salesQuick.addExpenseBtn')}</span>
            </button>
          )}
          <button
            type="button"
            className="adv-search-btn"
            disabled={filledLines.length === 0}
            onClick={handlePrintDraftA4}
            data-testid="new-invoice-print-btn"
          >
            <Printer size={15} />
            <span>{t('salesQuick.printBtn')}</span>
          </button>
          <button
            type="button"
            className="btn-ref-outline"
            disabled={submitting || filledLines.length === 0}
            onClick={() => void handleSubmit(false)}
          >
            <Save size={15} />
            <span>{t('sales.invoices.saveDraft')}</span>
          </button>
          <button
            type="button"
            className="btn-ref-teal"
            disabled={submitting || hasOverStock || Boolean(creditGuardError) || filledLines.length === 0}
            onClick={() => void handleSubmit(true)}
            data-testid="post-invoice-btn"
          >
            <CheckCircle2 size={15} />
            <span>{t('sales.invoices.postInvoice')}</span>
          </button>
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}
      {quickToast && <div className="alert alert-success" style={{ marginBottom: 14 }}>{quickToast}</div>}
      {recordedExpenses.length > 0 && (
        <div className="alert alert-gold" style={{ marginBottom: 14, fontSize: 13 }}>
          <strong>{t('salesQuick.recordedExpenses')}:</strong>{' '}
          {recordedExpenses.map((ex) => `${ex.voucher_number} (${formatDecimalString(ex.amount, true)} ${ex.currency})`).join(' · ')}
        </div>
      )}
      {hasOverStock && (
        <div className="alert alert-error" style={{ marginBottom: 14 }} data-testid="sale-overstock-error">
          {t('sales.invoices.exceedsStock')}
        </div>
      )}
      {creditGuardError && (
        <div className="alert alert-error" style={{ marginBottom: 14 }} data-testid="sale-credit-guard-error">
          {creditGuardError}
        </div>
      )}

      <div className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
        <div className="form-grid">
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
              testId="invoice-customer-search"
            />
          </div>
          <div className="field">
            <label className="field-label">{t('sales.invoices.date')}</label>
            <input type="date" className="input" dir="ltr" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
          </div>
          <div className="field">
            <label className="field-label">{t('sales.invoices.priceTier')}</label>
            <select className="select" value={priceTier} onChange={(e) => setPriceTier(e.target.value as 'RETAIL' | 'WHOLESALE')}>
              <option value="RETAIL">{t('sales.invoices.tiers.RETAIL')}</option>
              <option value="WHOLESALE">{t('sales.invoices.tiers.WHOLESALE')}</option>
            </select>
          </div>
          <div className="field">
            <label className="field-label">{t('accounting.entry.currency')}</label>
            <select
              className="select"
              value={currency}
              onChange={(e) => {
                const next = e.target.value as 'IQD' | 'USD';
                setCurrency(next);
                setExchangeRate(next === 'IQD' ? '1' : catalog?.latest_usd_rate ?? '1310');
              }}
            >
              <option value="IQD">IQD</option>
              <option value="USD">USD</option>
            </select>
          </div>
          <div className="field">
            <label className="field-label">{t('sales.invoices.paymentMode')}</label>
            <select
              className="select"
              value={paymentMode}
              onChange={(e) => setPaymentMode(e.target.value as 'CASH' | 'CREDIT' | 'PARTIAL')}
            >
              <option value="CASH">{t('sales.invoices.modes.CASH')}</option>
              <option value="CREDIT">{t('sales.invoices.modes.CREDIT')}</option>
              <option value="PARTIAL">{t('sales.invoices.modes.PARTIAL')}</option>
            </select>
          </div>
        </div>
      </div>

      {/* Lines Table with Instant-Search Product Combobox & Automatic Empty Row */}
      <div className="ref-card" style={{ marginBottom: 18 }}>
        <div className="table-wrap" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th style={{ minWidth: 260 }}>{t('inventory.name')}</th>
                <th>{t('sales.invoices.available')}</th>
                <th style={{ width: 100 }}>{t('sales.invoices.qty')}</th>
                <th style={{ width: 130 }}>{t('sales.invoices.unitPrice')}</th>
                <th style={{ width: 115 }}>{t('sales.invoices.lineDiscount')}</th>
                <th>{t('sales.invoices.lineTotal')}</th>
                <th style={{ width: 48 }} />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, idx) => {
                const p = getProd(l.product_id);
                const qScaled = decimalToScaledBigInt(l.quantity);
                const prScaled = decimalToScaledBigInt(l.unit_price);
                const dScaled = decimalToScaledBigInt(l.line_discount);
                const ltStr = l.product_id
                  ? scaledBigIntToString((qScaled * prScaled) / 100n - dScaled)
                  : '0';
                const isLastEmpty = idx === lines.length - 1 && !l.product_id;

                return (
                  <tr key={l.key} data-testid={`inv-line-row-${idx}`}>
                    <td>
                      <SearchCombobox
                        items={products}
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
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div className="combo-row-main">
                                <span>{prod.name}</span>
                                <span dir="ltr" style={{ color: '#0d9488' }}>
                                  {formatDecimalString(
                                    priceTier === 'WHOLESALE' ? prod.wholesale_price_iqd : prod.retail_price_iqd,
                                    true
                                  )}{' '}
                                  {t('common.iqdShort')}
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
                        testId={`inv-line-product-${idx}`}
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
                            ensureTrailingEmpty(
                              prev.map((it) => (it.key === l.key ? { ...it, quantity: e.target.value } : it))
                            )
                          )
                        }
                        data-testid={`inv-line-qty-${idx}`}
                      />
                    </td>
                    <td>
                      <input
                        className="input"
                        dir="ltr"
                        inputMode="decimal"
                        disabled={!l.product_id}
                        value={l.product_id ? l.unit_price : ''}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((it) => (it.key === l.key ? { ...it, unit_price: e.target.value } : it))
                          )
                        }
                      />
                    </td>
                    <td>
                      <input
                        className="input"
                        dir="ltr"
                        inputMode="decimal"
                        disabled={!l.product_id}
                        value={l.product_id ? l.line_discount : ''}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((it) => (it.key === l.key ? { ...it, line_discount: e.target.value } : it))
                          )
                        }
                      />
                    </td>
                    <td dir="ltr" className="num-cell">
                      {l.product_id ? formatDecimalString(ltStr, true) : '—'}
                    </td>
                    <td>
                      {!isLastEmpty && (
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => removeLine(l.key)}
                          aria-label={t('accounting.entry.removeLine')}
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
      </div>

      {/* Totals & Payment Summary */}
      <div className="ref-card ref-card-pad">
        <div className="form-grid">
          <div className="field">
            <label className="field-label">{t('sales.invoices.discount')}</label>
            <input
              className="input"
              dir="ltr"
              inputMode="decimal"
              value={discountAmount}
              onChange={(e) => setDiscountAmount(e.target.value)}
            />
          </div>
          {paymentMode === 'PARTIAL' && (
            <div className="field">
              <label className="field-label">{t('sales.invoices.paid')}</label>
              <input
                className="input input-debit"
                dir="ltr"
                inputMode="decimal"
                value={paidInput}
                onChange={(e) => setPaidInput(e.target.value)}
              />
            </div>
          )}
          <div className="field">
            <label className="field-label">{t('inventory.transfer.notes')}</label>
            <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>

        <div className="kpi-grid-4" style={{ marginTop: 16, marginBottom: 0 }}>
          <div className="kpi-card">
            <div>
              <div className="kpi-label">{t('sales.invoices.subtotal')}</div>
              <div className="kpi-value" dir="ltr">{formatDecimalString(subtotalStr, true)} {currency}</div>
            </div>
          </div>
          <div className="kpi-card">
            <div>
              <div className="kpi-label">{t('sales.invoices.total')}</div>
              <div className="kpi-value" dir="ltr">{formatDecimalString(totalStr, true)} {currency}</div>
            </div>
          </div>
          <div className="kpi-card">
            <div>
              <div className="kpi-label">{t('sales.invoices.paid')}</div>
              <div className="kpi-value" style={{ color: '#059669' }} dir="ltr">{formatDecimalString(paidStr, true)} {currency}</div>
            </div>
          </div>
          <div className="kpi-card">
            <div>
              <div className="kpi-label">{t('sales.invoices.remaining')}</div>
              <div className="kpi-value" style={{ color: '#dc2626' }} dir="ltr">{formatDecimalString(remainingStr, true)} {currency}</div>
            </div>
          </div>
        </div>
      </div>

      {quickModal === 'customer' && (
        <QuickAddCustomerModal
          onClose={() => setQuickModal(null)}
          onCreated={(createdName) => {
            setQuickModal(null);
            setCustomerName(createdName);
            setQuickToast(t('salesQuick.customerCreatedToast', { name: createdName }));
            void loadRefs();
          }}
        />
      )}

      {quickModal === 'product' && (
        <QuickAddProductModal
          warehouseId={catalog?.warehouse.id}
          onClose={() => setQuickModal(null)}
          onCreated={() => {
            setQuickModal(null);
            setQuickToast(t('salesQuick.productCreatedToast'));
            void loadRefs();
          }}
        />
      )}

      {quickModal === 'expense' && (
        <QuickAddExpenseModal
          defaultDate={invoiceDate}
          customerName={customerName.trim()}
          onClose={() => setQuickModal(null)}
          onCreated={(voucher) => {
            setQuickModal(null);
            setRecordedExpenses((prev) => [...prev, voucher]);
            setQuickToast(t('salesQuick.expenseCreatedToast', { number: voucher.voucher_number }));
          }}
        />
      )}
    </div>
  );
};
