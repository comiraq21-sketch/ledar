import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Plus, Save, Trash2 } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { SalesCatalogResponse, SalesInvoiceItem } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import {
  decimalToScaledBigInt,
  formatDecimalString,
  scaledBigIntToString,
} from '../accounting/formatters';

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

export const NewSalesInvoiceView: React.FC<NewSalesInvoiceViewProps> = ({
  onCreated,
  onDirtyChange,
}) => {
  const { t } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('sales.manage');

  const [catalog, setCatalog] = useState<SalesCatalogResponse | null>(null);
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [customerName, setCustomerName] = useState('');
  const [currency, setCurrency] = useState<'IQD' | 'USD'>('IQD');
  const [exchangeRate, setExchangeRate] = useState('1');
  const [priceTier, setPriceTier] = useState<'RETAIL' | 'WHOLESALE'>('RETAIL');
  const [paymentMode, setPaymentMode] = useState<'CASH' | 'CREDIT' | 'PARTIAL'>('CASH');
  const [discountAmount, setDiscountAmount] = useState('0');
  const [paidInput, setPaidInput] = useState('0');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([
    { key: '1', product_id: '', quantity: '1', unit_price: '0', line_discount: '0' },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadCatalog = useCallback(async () => {
    try {
      const res = await apiRequest<SalesCatalogResponse>('/api/v1/sales/catalog/');
      setCatalog(res);
    } catch {
      setCatalog(null);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog, session?.active_company?.id, session?.active_branch?.id]);

  const isDirty = useMemo(
    () => customerName.trim() !== '' || lines.some((l) => l.product_id !== ''),
    [customerName, lines]
  );

  const onDirtyRef = useRef(onDirtyChange);
  onDirtyRef.current = onDirtyChange;
  useEffect(() => {
    onDirtyRef.current(isDirty);
    return () => onDirtyRef.current(false);
  }, [isDirty]);

  const products = catalog?.products ?? [];
  const getProd = (pid: string) => products.find((p) => p.id === pid);

  const { subtotalStr, totalStr, paidStr, remainingStr, hasOverStock } = useMemo(() => {
    let subScaled = 0n;
    let over = false;
    for (const l of lines) {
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
  }, [lines, products, discountAmount, paymentMode, paidInput]);

  const selectProduct = (key: string, productId: string) => {
    const p = getProd(productId);
    let suggested = '0';
    if (p) {
      if (currency === 'USD') {
        suggested = (priceTier === 'WHOLESALE' ? p.wholesale_price_usd : p.retail_price_usd) ?? '0';
      } else {
        suggested = priceTier === 'WHOLESALE' ? p.wholesale_price_iqd : p.retail_price_iqd;
      }
    }
    setLines((prev) =>
      prev.map((l) => (l.key === key ? { ...l, product_id: productId, unit_price: suggested } : l))
    );
  };

  const handleSubmit = async (autoPost: boolean) => {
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
          lines: lines.map((l) => ({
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

  if (!canManage) {
    return <div className="ref-card ref-card-pad alert alert-error">{t('common.accessDenied')}</div>;
  }

  return (
    <div data-testid="new-sales-invoice-view">
      <div className="ref-page-header">
        <div>
          <h1 className="ref-page-title">{t('sales.invoices.newInvoice')}</h1>
          <p className="card-subtitle" style={{ marginTop: 4 }}>
            {catalog ? `${catalog.branch.name} — ${catalog.warehouse.name}` : ''}
          </p>
        </div>

        <div className="ref-toolbar">
          <button
            type="button"
            className="btn-ref-outline"
            disabled={submitting || lines.some((l) => !l.product_id)}
            onClick={() => void handleSubmit(false)}
          >
            <Save size={15} />
            <span>{t('sales.invoices.saveDraft')}</span>
          </button>
          <button
            type="button"
            className="btn-ref-teal"
            disabled={submitting || hasOverStock || lines.some((l) => !l.product_id)}
            onClick={() => void handleSubmit(true)}
            data-testid="post-invoice-btn"
          >
            <CheckCircle2 size={15} />
            <span>{t('sales.invoices.postInvoice')}</span>
          </button>
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}
      {hasOverStock && (
        <div className="alert alert-error" style={{ marginBottom: 14 }} data-testid="sale-overstock-error">
          {t('sales.invoices.exceedsStock')}
        </div>
      )}

      <div className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
        <div className="form-grid">
          <div className="field">
            <label className="field-label">{t('sales.invoices.customer')}</label>
            <input
              className="input"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder={t('sales.invoices.customerPlaceholder')}
              data-testid="invoice-customer-input"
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

      {/* Lines Table */}
      <div className="ref-card" style={{ marginBottom: 18 }}>
        <div className="table-wrap" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th style={{ minWidth: 210 }}>{t('inventory.name')}</th>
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
                const ltStr = scaledBigIntToString((qScaled * prScaled) / 100n - dScaled);
                return (
                  <tr key={l.key}>
                    <td>
                      <select
                        className="select"
                        value={l.product_id}
                        onChange={(e) => selectProduct(l.key, e.target.value)}
                        data-testid={`inv-line-product-${idx}`}
                      >
                        <option value="">—</option>
                        {products.map((prod) => (
                          <option key={prod.id} value={prod.id}>
                            {prod.code} — {prod.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td dir="ltr" className="num-cell">
                      {p ? formatDecimalString(p.available_quantity, true) : '—'}
                    </td>
                    <td>
                      <input
                        className="input"
                        dir="ltr"
                        inputMode="decimal"
                        value={l.quantity}
                        onChange={(e) =>
                          setLines((prev) => prev.map((it) => (it.key === l.key ? { ...it, quantity: e.target.value } : it)))
                        }
                        data-testid={`inv-line-qty-${idx}`}
                      />
                    </td>
                    <td>
                      <input
                        className="input"
                        dir="ltr"
                        inputMode="decimal"
                        value={l.unit_price}
                        onChange={(e) =>
                          setLines((prev) => prev.map((it) => (it.key === l.key ? { ...it, unit_price: e.target.value } : it)))
                        }
                      />
                    </td>
                    <td>
                      <input
                        className="input"
                        dir="ltr"
                        inputMode="decimal"
                        value={l.line_discount}
                        onChange={(e) =>
                          setLines((prev) => prev.map((it) => (it.key === l.key ? { ...it, line_discount: e.target.value } : it)))
                        }
                      />
                    </td>
                    <td dir="ltr" className="num-cell">
                      {formatDecimalString(ltStr, true)}
                    </td>
                    <td>
                      {lines.length > 1 && (
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => setLines((prev) => prev.filter((it) => it.key !== l.key))}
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

        <div style={{ padding: '12px 16px', borderTop: '1px solid #eef2f6' }}>
          <button
            type="button"
            className="btn-ref-outline"
            onClick={() =>
              setLines((prev) => [
                ...prev,
                { key: String(Date.now()), product_id: '', quantity: '1', unit_price: '0', line_discount: '0' },
              ])
            }
          >
            <Plus size={15} />
            <span>{t('accounting.entry.addLine')}</span>
          </button>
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
    </div>
  );
};
