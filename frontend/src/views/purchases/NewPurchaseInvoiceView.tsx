import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Minus, PackagePlus, Plus, Receipt, Save, ShoppingBag, Trash2, UserPlus } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { PurchaseCatalogResponse, PurchaseInvoiceDetail } from '../../api/types';
import { SearchCombobox } from '../../components/SearchCombobox';
import { ProductThumbnail } from '../../components/ProductThumbnail';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { formatDecimalString } from '../accounting/formatters';
import { QuickAddCustomerModal, QuickAddExpenseModal, QuickAddProductModal } from '../sales/SalesInvoiceQuickModals';

interface NewPurchaseInvoiceViewProps {
  onCreated: (invoice: PurchaseInvoiceDetail) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

interface DraftPurchaseLine {
  key: string;
  product_id: string;
  quantity: string;
  unit_cost: string;
  line_discount: string;
}

function makeEmptyLine(idx: number): DraftPurchaseLine {
  return {
    key: `pl-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    product_id: '',
    quantity: '1',
    unit_cost: '',
    line_discount: '0',
  };
}

function parseNum(v: string): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export const NewPurchaseInvoiceView: React.FC<NewPurchaseInvoiceViewProps> = ({
  onCreated,
  onDirtyChange,
}) => {
  const { t } = useI18n();
  const { session, hasPermission } = useAuth();
  const canAddSupplier = hasPermission('contacts.manage');
  const canAddProduct = hasPermission('inventory.manage');
  const canAddExpense = hasPermission('treasury.manage') || hasPermission('treasury.receipt');
  const [quickModal, setQuickModal] = useState<'supplier' | 'product' | 'expense' | null>(null);
  const [quickToast, setQuickToast] = useState<string | null>(null);
  const [recordedExpenses, setRecordedExpenses] = useState<Array<{ voucher_number: string; amount: string; currency: string; description: string }>>([]);
  const onDirtyRef = useRef(onDirtyChange);
  onDirtyRef.current = onDirtyChange;

  const [catalog, setCatalog] = useState<PurchaseCatalogResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [supplierName, setSupplierName] = useState('');
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState('');
  const [currency, setCurrency] = useState<'IQD' | 'USD'>('IQD');
  const [exchangeRate, setExchangeRate] = useState('1310');
  const [discountAmount, setDiscountAmount] = useState('0');
  const [paidAmount, setPaidAmount] = useState('0');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftPurchaseLine[]>(() => [makeEmptyLine(0)]);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<PurchaseCatalogResponse>('/api/v1/purchases/catalog/');
      setCatalog(res);
      setExchangeRate(String(Number(res.latest_usd_rate) || 1310));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog, session?.active_branch?.id]);

  // Dirty tracking
  useEffect(() => {
    const hasContent = Boolean(
      supplierName.trim() ||
        supplierInvoiceNumber.trim() ||
        notes.trim() ||
        lines.some((l) => Boolean(l.product_id))
    );
    onDirtyRef.current?.(hasContent);
  }, [supplierName, supplierInvoiceNumber, notes, lines]);

  const suppliers = useMemo(() => catalog?.suppliers ?? [], [catalog]);
  const products = useMemo(() => catalog?.products ?? [], [catalog]);

  const productsById = useMemo(() => {
    const m: Record<string, PurchaseCatalogResponse['products'][number]> = {};
    for (const p of catalog?.products ?? []) m[p.id] = p;
    return m;
  }, [catalog]);

  const updateLine = (key: string, patch: Partial<DraftPurchaseLine>) => {
    setLines((prev) => {
      const updated = prev.map((l) => (l.key === key ? { ...l, ...patch } : l));
      // Permanent Rule: automatically append a blank trailing row when the last row has a product
      const last = updated[updated.length - 1];
      if (last && last.product_id) {
        return [...updated, makeEmptyLine(updated.length)];
      }
      return updated;
    });
  };

  const handleSelectProduct = (key: string, productId: string) => {
    const prod = productsById[productId];
    if (!prod) {
      updateLine(key, { product_id: '', unit_cost: '' });
      return;
    }
    const rate = parseNum(exchangeRate) || 1310;
    const baseIqd = parseNum(prod.last_purchase_cost_iqd);
    const suggested =
      currency === 'USD'
        ? baseIqd > 0
          ? (baseIqd / rate).toFixed(2)
          : ''
        : baseIqd > 0
        ? String(baseIqd)
        : '';
    updateLine(key, { product_id: productId, unit_cost: suggested, quantity: '1' });
  };

  const removeLine = (key: string) => {
    setLines((prev) => {
      const next = prev.filter((l) => l.key !== key);
      if (next.length === 0 || next[next.length - 1].product_id) {
        return [...next, makeEmptyLine(next.length)];
      }
      return next;
    });
  };

  const stepQty = (line: DraftPurchaseLine, delta: number) => {
    const cur = parseNum(line.quantity);
    const next = Math.max(1, cur + delta);
    updateLine(line.key, { quantity: String(next) });
  };

  const filledLines = useMemo(() => lines.filter((l) => Boolean(l.product_id)), [lines]);

  const totals = useMemo(() => {
    let subtotal = 0;
    for (const l of filledLines) {
      const gross = parseNum(l.quantity) * parseNum(l.unit_cost);
      const disc = parseNum(l.line_discount);
      subtotal += Math.max(0, gross - disc);
    }
    const invDisc = parseNum(discountAmount);
    const total = Math.max(0, subtotal - invDisc);
    const paid = parseNum(paidAmount);
    const remaining = Math.max(0, total - paid);
    return { subtotal, invDisc, total, paid, remaining };
  }, [filledLines, discountAmount, paidAmount]);

  const handleSubmit = async (autoPost: boolean) => {
    setError(null);
    if (!supplierName.trim()) {
      setError(t('purchases.invoices.supplier'));
      return;
    }
    if (filledLines.length === 0) {
      setError(t('common.noData'));
      return;
    }
    setSubmitting(true);
    try {
      const created = await apiRequest<PurchaseInvoiceDetail>('/api/v1/purchases/invoices/', {
        method: 'POST',
        body: JSON.stringify({
          invoice_date: invoiceDate,
          supplier_name: supplierName.trim(),
          supplier_invoice_number: supplierInvoiceNumber.trim(),
          currency,
          exchange_rate: currency === 'USD' ? exchangeRate : '1',
          discount_amount: discountAmount || '0',
          paid_amount: paidAmount || '0',
          auto_post: autoPost,
          notes: notes.trim(),
          lines: filledLines.map((l) => ({
            product_id: l.product_id,
            quantity: l.quantity,
            unit_cost: l.unit_cost,
            line_discount: l.line_discount || '0',
          })),
        }),
      });
      onDirtyRef.current?.(false);
      onCreated(created);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSubmitting(false);
    }
  };

  const supplierCreditError = useMemo(() => {
    const clean = supplierName.trim().toLowerCase();
    if (!clean || totals.remaining <= 0) return null;
    const sc = (catalog?.supplier_contacts ?? []).find((c) => c.name.trim().toLowerCase() === clean);
    if (!sc) return null;
    if (!sc.is_active) return t('contacts.guards.supplierInactive');
    if (sc.credit_limit_iqd !== null) {
      const rateNum = currency === 'USD' ? parseNum(exchangeRate) || 1310 : 1;
      const newCreditIqd = totals.remaining * rateNum;
      const curBal = Number(sc.balance_iqd) || 0;
      const limit = Number(sc.credit_limit_iqd);
      if (curBal + newCreditIqd > limit) {
        return t('contacts.guards.supplierCreditExceeded', {
          limit: formatDecimalString(sc.credit_limit_iqd, true),
          current: formatDecimalString(sc.balance_iqd, true),
        });
      }
    }
    return null;
  }, [catalog, supplierName, totals.remaining, currency, exchangeRate, t]);

  if (loading) return <div className="ref-card ref-card-pad">{t('common.loading')}</div>;

  return (
    <div className="sales-pro-view" data-testid="new-purchase-invoice-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#d97706' }}>
            <ShoppingBag size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('purchases.invoices.newInvoice')}</h1>
            <p className="card-subtitle">
              {catalog?.branch.name} — {catalog?.warehouse.name}
            </p>
          </div>
        </div>
        <div className="ref-toolbar">
          {canAddSupplier && (
            <button
              type="button"
              className="adv-search-btn"
              onClick={() => setQuickModal('supplier')}
              data-testid="quick-add-supplier-btn"
            >
              <UserPlus size={15} />
              <span>{t('salesQuick.addSupplierBtn')}</span>
            </button>
          )}
          {canAddProduct && (
            <button
              type="button"
              className="adv-search-btn"
              onClick={() => setQuickModal('product')}
              data-testid="purchase-quick-add-product-btn"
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
              data-testid="purchase-quick-add-expense-btn"
            >
              <Receipt size={15} />
              <span>{t('salesQuick.addExpenseBtn')}</span>
            </button>
          )}
          <button
            type="button"
            className="btn-ref-outline"
            disabled={submitting || filledLines.length === 0}
            onClick={() => void handleSubmit(false)}
          >
            <Save size={15} />
            <span>{t('purchases.invoices.saveDraft')}</span>
          </button>
          <button
            type="button"
            className="btn-ref-teal"
            disabled={submitting || Boolean(supplierCreditError) || filledLines.length === 0}
            onClick={() => void handleSubmit(true)}
            data-testid="post-purchase-invoice-btn"
          >
            <CheckCircle2 size={15} />
            <span>{t('purchases.invoices.saveAndPost')}</span>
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
      {supplierCreditError && (
        <div className="alert alert-error" style={{ marginBottom: 14 }} data-testid="purchase-credit-guard-error">
          {supplierCreditError}
        </div>
      )}

      {/* Header Fields Card */}
      <div className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
        <div className="form-grid" style={{ gridTemplateColumns: '2fr 1.2fr 1fr 1fr 1fr' }}>
          <div className="field">
            <label>{t('purchases.invoices.supplier')} *</label>
            <SearchCombobox<string>
              items={suppliers}
              selectedText={supplierName}
              onSelect={(val) => setSupplierName(val)}
              onFreeTextChange={(txt) => setSupplierName(txt)}
              onClear={() => setSupplierName('')}
              filterFn={(item, q) => item.toLowerCase().includes(q)}
              getKey={(item) => item}
              renderOption={(item) => <div className="scb-opt-title">{item}</div>}
              placeholder={t('purchases.search.supplierPlaceholder')}
              emptyText={t('sales.search.noResults')}
              testId="purchase-supplier-search"
            />
          </div>
          <div className="field">
            <label>{t('purchases.invoices.supplierInvoiceNumber')}</label>
            <input
              className="input"
              value={supplierInvoiceNumber}
              onChange={(e) => setSupplierInvoiceNumber(e.target.value)}
              placeholder="SUP-..."
              dir="ltr"
            />
          </div>
          <div className="field">
            <label>{t('purchases.invoices.date')}</label>
            <input
              type="date"
              className="input"
              value={invoiceDate}
              onChange={(e) => setInvoiceDate(e.target.value)}
            />
          </div>
          <div className="field">
            <label>{t('accounting.entry.currency')}</label>
            <select
              className="select"
              value={currency}
              onChange={(e) => setCurrency(e.target.value as 'IQD' | 'USD')}
            >
              <option value="IQD">{t('purchases.common.iqd')}</option>
              <option value="USD">{t('purchases.common.usd')}</option>
            </select>
          </div>
          {currency === 'USD' ? (
            <div className="field">
              <label>{t('accounting.entry.exchangeRate')}</label>
              <input
                className="input"
                dir="ltr"
                value={exchangeRate}
                onChange={(e) => setExchangeRate(e.target.value)}
              />
            </div>
          ) : (
            <div className="field">
              <label>{t('accounting.entry.description')}</label>
              <input
                className="input"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          )}
        </div>
      </div>

      {/* Lines Table Card (Auto-appending trailing blank row, NO Add Line button) */}
      <div className="ref-card" style={{ marginBottom: 18 }}>
        <div className="table-wrap" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th style={{ width: 42 }}>#</th>
                <th style={{ minWidth: 260 }}>{t('inventory.name')}</th>
                <th style={{ width: 155 }}>{t('sales.invoices.qty')}</th>
                <th style={{ width: 145 }}>{t('purchases.invoices.unitCost')}</th>
                <th style={{ width: 120 }}>{t('purchases.invoices.lineDiscount')}</th>
                <th style={{ width: 140 }}>{t('purchases.invoices.lineTotal')}</th>
                <th style={{ width: 52 }} />
              </tr>
            </thead>
            <tbody>
              {lines.map((ln, idx) => {
                const lTotal = Math.max(
                  0,
                  parseNum(ln.quantity) * parseNum(ln.unit_cost) - parseNum(ln.line_discount)
                );
                const isTrailingBlank = !ln.product_id && idx === lines.length - 1;
                return (
                  <tr key={ln.key} data-testid={`purchase-line-row-${idx}`}>
                    <td>{idx + 1}</td>
                    <td>
                      <SearchCombobox<PurchaseCatalogResponse['products'][number]>
                        items={products}
                        selectedText={ln.product_id && productsById[ln.product_id] ? `${productsById[ln.product_id].name} (${productsById[ln.product_id].code})` : ''}
                        onSelect={(p) => handleSelectProduct(ln.key, p.id)}
                        onClear={() => handleSelectProduct(ln.key, '')}
                        filterFn={(p, q) =>
                          p.name.toLowerCase().includes(q) ||
                          p.code.toLowerCase().includes(q) ||
                          (p.barcode ?? '').toLowerCase().includes(q)
                        }
                        getKey={(p) => p.id}
                        renderOption={(p) => (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <ProductThumbnail src={p.image_url} name={p.name} size="xs" />
                            <div className="scb-opt" style={{ flex: 1, minWidth: 0 }}>
                              <div className="scb-opt-top">
                                <span className="scb-opt-title">{p.name}</span>
                                <span className="scb-opt-code" dir="ltr">{p.code}</span>
                              </div>
                              <div className="scb-opt-meta">
                                <span>{t('inventory.totalQty')}: <strong dir="ltr">{formatDecimalString(p.available_quantity, true)}</strong></span>
                                <span dir="ltr">{t('purchases.invoices.lastCost')}: {formatDecimalString(p.last_purchase_cost_iqd, true)} {t('purchases.common.iqd')}</span>
                              </div>
                            </div>
                          </div>
                        )}
                        placeholder={t('purchases.search.productPlaceholder')}
                        emptyText={t('sales.search.noResults')}
                        testId={`purchase-line-product-${idx}`}
                      />
                    </td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <button
                          type="button"
                          className="btn-ref-outline"
                          style={{ padding: '4px 6px', minWidth: 28 }}
                          onClick={() => stepQty(ln, -1)}
                          disabled={!ln.product_id}
                        >
                          <Minus size={12} />
                        </button>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          className="input"
                          dir="ltr"
                          style={{ textAlign: 'center', padding: '6px 6px' }}
                          value={ln.quantity}
                          disabled={!ln.product_id}
                          onChange={(e) => updateLine(ln.key, { quantity: e.target.value })}
                          data-testid={`purchase-line-qty-${idx}`}
                        />
                        <button
                          type="button"
                          className="btn-ref-outline"
                          style={{ padding: '4px 6px', minWidth: 28 }}
                          onClick={() => stepQty(ln, 1)}
                          disabled={!ln.product_id}
                        >
                          <Plus size={12} />
                        </button>
                      </div>
                    </td>
                    <td>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        className="input"
                        dir="ltr"
                        value={ln.unit_cost}
                        disabled={!ln.product_id}
                        onChange={(e) => updateLine(ln.key, { unit_cost: e.target.value })}
                        data-testid={`purchase-line-cost-${idx}`}
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        className="input"
                        dir="ltr"
                        value={ln.line_discount}
                        disabled={!ln.product_id}
                        onChange={(e) => updateLine(ln.key, { line_discount: e.target.value })}
                      />
                    </td>
                    <td dir="ltr" className="num-cell" style={{ fontWeight: 700, color: '#0b2142' }}>
                      {ln.product_id ? formatDecimalString(lTotal.toFixed(2), true) : '—'}
                    </td>
                    <td>
                      {!isTrailingBlank && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ color: '#dc2626' }}
                          onClick={() => removeLine(ln.key)}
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
      </div>

      {/* Totals & Payment Card */}
      <div className="ref-card ref-card-pad">
        <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr 1fr 1fr 1fr', alignItems: 'end' }}>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>{t('purchases.invoices.subtotal')}</label>
            <div className="input" dir="ltr" style={{ background: '#f8fafc', fontWeight: 700 }}>
              {formatDecimalString(totals.subtotal.toFixed(2), true)} {currency}
            </div>
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>{t('purchases.invoices.discount')}</label>
            <input
              type="number"
              step="any"
              min="0"
              className="input"
              dir="ltr"
              value={discountAmount}
              onChange={(e) => setDiscountAmount(e.target.value)}
            />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>{t('purchases.invoices.total')}</label>
            <div className="input" dir="ltr" style={{ background: '#0b2142', color: '#ffffff', fontWeight: 700 }}>
              {formatDecimalString(totals.total.toFixed(2), true)} {currency}
            </div>
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>{t('purchases.invoices.paid')}</label>
            <input
              type="number"
              step="any"
              min="0"
              className="input"
              dir="ltr"
              value={paidAmount}
              onChange={(e) => setPaidAmount(e.target.value)}
              data-testid="purchase-paid-amount"
            />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>{t('purchases.invoices.remaining')}</label>
            <div
              className="input"
              dir="ltr"
              style={{
                background: totals.remaining > 0 ? '#fef2f2' : '#ecfdf5',
                color: totals.remaining > 0 ? '#dc2626' : '#059669',
                fontWeight: 700,
              }}
            >
              {formatDecimalString(totals.remaining.toFixed(2), true)} {currency}
            </div>
          </div>
        </div>
      </div>

      {quickModal === 'supplier' && (
        <QuickAddCustomerModal
          contactType="SUPPLIER"
          onClose={() => setQuickModal(null)}
          onCreated={(createdName) => {
            setQuickModal(null);
            setSupplierName(createdName);
            setQuickToast(t('salesQuick.supplierCreatedToast', { name: createdName }));
            void loadCatalog();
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
            void loadCatalog();
          }}
        />
      )}

      {quickModal === 'expense' && (
        <QuickAddExpenseModal
          defaultDate={invoiceDate}
          customerName={supplierName.trim()}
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
