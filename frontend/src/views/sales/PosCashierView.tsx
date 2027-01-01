import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Minus, PackagePlus, Plus, Printer, Receipt, Search, ShoppingCart, Trash2 } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { SalesCatalogResponse, SalesInvoiceItem, SellableProductItem } from '../../api/types';
import { ProductThumbnail } from '../../components/ProductThumbnail';
import { MoneyInput } from '../../components/MoneyInput';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import {
  decimalToScaledBigInt,
  formatDecimalString,
  scaledBigIntToString,
} from '../accounting/formatters';
import { PrintInvoiceModal } from './PrintInvoiceModal';
import { QuickAddExpenseModal, QuickAddProductModal } from './SalesInvoiceQuickModals';

import { currencySymbol } from '../../utils/currency';
interface CartItem {
  product: SellableProductItem;
  packingId: string;
  unitPrice: string;
  qtyInput: string;
}

export const PosCashierView: React.FC = () => {
  const { t } = useI18n();
  const { session, hasPermission } = useAuth();
  const canPos = hasPermission('sales.pos');
  const canAddProduct = hasPermission('inventory.manage');
  const canAddExpense = hasPermission('treasury.manage') || hasPermission('treasury.receipt');

  const [quickModal, setQuickModal] = useState<'product' | 'expense' | null>(null);
  const [quickToast, setQuickToast] = useState<string | null>(null);
  const [recordedExpenses, setRecordedExpenses] = useState<Array<{ voucher_number: string; amount: string; currency: string; description: string }>>([]);

  const [catalog, setCatalog] = useState<SalesCatalogResponse | null>(null);
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [discount, setDiscount] = useState('0');
  const [received, setReceived] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [completedInvoice, setCompletedInvoice] = useState<SalesInvoiceItem | null>(null);
  const [lastCompletedInvoice, setLastCompletedInvoice] = useState<SalesInvoiceItem | null>(null);

  const loadCatalog = useCallback(async () => {
    try {
      const q = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
      setCatalog(await apiRequest<SalesCatalogResponse>(`/api/v1/sales/catalog/${q}`));
    } catch {
      setCatalog(null);
    }
  }, [search]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog, session?.active_company?.id, session?.active_branch?.id]);

  // Preload latest posted POS invoice on mount so independent Thermal Reprint works without making a new sale
  useEffect(() => {
    apiRequest<SalesInvoiceItem[]>('/api/v1/sales/invoices/')
      .then((list) => {
        const latestPos =
          list.find((i) => i.is_pos && i.status !== 'DRAFT' && i.status !== 'CANCELLED') ||
          list.find((i) => i.status !== 'DRAFT' && i.status !== 'CANCELLED') ||
          null;
        if (latestPos) {
          setLastCompletedInvoice((cur) => cur ?? latestPos);
        }
      })
      .catch(() => {
        // ignore
      });
  }, [session?.active_company?.id, session?.active_branch?.id]);

  const getCartFactor = (c: CartItem): bigint => {
    if (!c.packingId) return 100n;
    const pk = (c.product.packings ?? []).find((x) => x.id === c.packingId);
    return pk ? decimalToScaledBigInt(pk.conversion_factor || '1') : 100n;
  };

  const addToCart = (prod: SellableProductItem) => {
    const availScaled = decimalToScaledBigInt(prod.available_quantity);
    if (availScaled <= 0n) return;
    setCart((prev) => {
      const existing = prev.find((c) => c.product.id === prod.id && c.packingId === '');
      if (existing) {
        const current = decimalToScaledBigInt(existing.qtyInput);
        const nextScaled = current + 100n;
        if (nextScaled > availScaled) return prev;
        return prev.map((c) =>
          c.product.id === prod.id && c.packingId === ''
            ? { ...c, qtyInput: formatDecimalString(scaledBigIntToString(nextScaled), true).replace(/,/g, '') }
            : c
        );
      }
      return [...prev, { product: prod, packingId: '', unitPrice: prod.retail_price_iqd, qtyInput: '1' }];
    });
  };

  const changeCartPacking = (productId: string, nextPackingId: string) => {
    setCart((prev) =>
      prev.map((c) => {
        if (c.product.id !== productId) return c;
        const pk = nextPackingId ? (c.product.packings ?? []).find((x) => x.id === nextPackingId) : undefined;
        const nextPrice = pk ? pk.retail_price_iqd : c.product.retail_price_iqd;
        return { ...c, packingId: nextPackingId, unitPrice: nextPrice };
      })
    );
  };

  const stepCartQty = (productId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => {
          if (c.product.id !== productId) return c;
          const cur = decimalToScaledBigInt(c.qtyInput);
          const next = cur + BigInt(delta * 100);
          const effNext = (next * getCartFactor(c)) / 100n;
          const max = decimalToScaledBigInt(c.product.available_quantity);
          if (effNext > max) return c;
          if (next <= 0n) return { ...c, qtyInput: '0' };
          return { ...c, qtyInput: formatDecimalString(scaledBigIntToString(next), true).replace(/,/g, '') };
        })
        .filter((c) => decimalToScaledBigInt(c.qtyInput) > 0n)
    );
  };

  const setCartQtyText = (productId: string, rawText: string) => {
    setCart((prev) => prev.map((c) => (c.product.id === productId ? { ...c, qtyInput: rawText } : c)));
  };

  const { totalStr, changeStr, invalidCartError } = useMemo(() => {
    let sub = 0n;
    let invalidMsg: string | null = null;
    for (const c of cart) {
      const raw = c.qtyInput.trim();
      const maxAvail = decimalToScaledBigInt(c.product.available_quantity);
      const validFormat = /^\d+(\.\d{1,3})?$/.test(raw);
      const qScaled = validFormat ? decimalToScaledBigInt(raw) : 0n;
      const effBase = (qScaled * getCartFactor(c)) / 100n;
      if (!validFormat || qScaled <= 0n || effBase > maxAvail) {
        invalidMsg = t('sales.search.invalidQty', {
          max: formatDecimalString(c.product.available_quantity, true),
        });
      } else {
        sub += (decimalToScaledBigInt(c.unitPrice) * qScaled) / 100n;
      }
    }
    const disc = decimalToScaledBigInt(discount);
    const tot = sub > disc ? sub - disc : 0n;
    const rec = decimalToScaledBigInt(received);
    const chg = rec > tot ? rec - tot : 0n;
    return {
      totalStr: scaledBigIntToString(tot),
      changeStr: scaledBigIntToString(chg),
      invalidCartError: invalidMsg,
    };
  }, [cart, discount, received, t]);

  const handleCheckout = async () => {
    if (cart.length === 0 || !catalog || invalidCartError) return;
    setBusy(true);
    setError(null);
    try {
      const inv = await apiRequest<SalesInvoiceItem>('/api/v1/sales/invoices/', {
        method: 'POST',
        body: {
          invoice_date: new Date().toISOString().slice(0, 10),
          branch_id: catalog.branch.id,
          warehouse_id: catalog.warehouse.id,
          customer_name: 'عميل كاشير',
          currency: 'IQD',
          price_tier: 'RETAIL',
          discount_amount: discount.trim() || '0',
          paid_amount: totalStr,
          is_pos: true,
          auto_post: true,
          lines: cart.map((c) => ({
            product_id: c.product.id,
            packing_id: c.packingId || null,
            quantity: c.qtyInput.trim(),
            unit_price: c.unitPrice,
            line_discount: '0',
          })),
        },
      });
      setCart([]);
      setDiscount('0');
      setReceived('');
      setCompletedInvoice(inv);
      setLastCompletedInvoice(inv);
      await loadCatalog();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!canPos) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F9') {
        e.preventDefault();
        if (cart.length > 0 && !busy && !invalidCartError) {
          void handleCheckout();
        } else if (lastCompletedInvoice) {
          setCompletedInvoice(lastCompletedInvoice);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, canPos, cart.length, invalidCartError, lastCompletedInvoice]);

  if (!canPos) {
    return <div className="ref-card ref-card-pad alert alert-error">{t('common.accessDenied')}</div>;
  }

  return (
    <div className="sales-pro-view" data-testid="pos-cashier-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#0b2142' }}>
            <ShoppingCart size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('sales.pos.title')}</h1>
            <p className="card-subtitle">
              {catalog ? `${catalog.branch.name} — ${catalog.warehouse.name}` : ''}
            </p>
          </div>
        </div>
        <div className="ref-toolbar">
          {canAddProduct && (
            <button
              type="button"
              className="adv-search-btn"
              onClick={() => setQuickModal('product')}
              data-testid="pos-quick-add-product-btn"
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
              data-testid="pos-quick-add-expense-btn"
            >
              <Receipt size={15} />
              <span>{t('salesQuick.addExpenseBtn')}</span>
            </button>
          )}
          <span className="pill-badge pill-gold" dir="ltr">F9</span>
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}
      {void quickToast}
      {recordedExpenses.length > 0 && (
        <div className="alert alert-gold" style={{ marginBottom: 14, fontSize: 13 }}>
          <strong>{t('salesQuick.recordedExpenses')}:</strong>{' '}
          {recordedExpenses.map((ex) => `${ex.voucher_number} (${formatDecimalString(ex.amount, true)} ${currencySymbol(ex.currency)})`).join(' · ')}
        </div>
      )}
      {invalidCartError && (
        <div className="alert alert-error" style={{ marginBottom: 14 }} data-testid="pos-qty-error">
          {invalidCartError}
        </div>
      )}

      <div className="pos-layout">
        {/* Product Grid */}
        <div className="ref-card ref-card-pad">
          <div className="topbar-search" style={{ width: '100%', marginBottom: 14 }}>
            <Search size={16} className="topbar-search-icon" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  const q = search.trim().toLowerCase();
                  if (!q) return;
                  const list = catalog?.products ?? [];
                  const exact =
                    list.find((p) => p.barcode && p.barcode.toLowerCase() === q) ||
                    list.find((p) => p.code.toLowerCase() === q) ||
                    (list.length === 1 ? list[0] : list.find((p) => p.name.toLowerCase() === q));
                  if (exact) {
                    addToCart(exact);
                    setSearch('');
                    setError(null);
                  } else {
                    setError(t('salesDetail.barcodeNotFound', { code: search.trim() }));
                  }
                }
              }}
              placeholder={t('sales.pos.searchPlaceholder')}
              style={{ width: '100%', backgroundColor: '#f8fafc', paddingBlock: 10 }}
              data-testid="pos-search-input"
            />
          </div>

          <div className="pos-products-grid">
            {(catalog?.products ?? []).map((p) => {
              const availNum = Number(p.available_quantity);
              return (
                <button
                  key={p.id}
                  type="button"
                  className="pos-product-card"
                  disabled={availNum <= 0}
                  onClick={() => addToCart(p)}
                  data-testid={`pos-product-${p.code}`}
                >
                  <div style={{ width: '100%', marginBottom: 8 }}>
                    <ProductThumbnail
                      src={p.image_url}
                      name={p.name}
                      size="pos"
                      testId={`pos-thumb-${p.code}`}
                    />
                  </div>
                  <div className="pos-product-title" title={p.name}>{p.name}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Cart Panel with Directly Typeable Quantities */}
        <div className="ref-card">
          <div className="sales-pro-cart-header">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
              <ShoppingCart size={17} />
              {t('sales.pos.cart')}
            </span>
            <span className="pill-badge pill-green">{cart.length}</span>
          </div>

          <div style={{ padding: 16 }}>
            {cart.length === 0 ? (
              <p className="card-subtitle" style={{ textAlign: 'center', padding: '24px 0' }}>
                {t('sales.pos.emptyCart')}
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 16 }}>
                {cart.map((c) => (
                  <div
                    key={c.product.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      paddingBottom: 10,
                      borderBottom: '1px solid #eef2f6',
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 700, color: '#0b2142', fontSize: 13.5 }}>{c.product.name}</div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                        {(c.product.packings ?? []).length > 0 ? (
                          <select
                            className="select"
                            value={c.packingId}
                            onChange={(e) => changeCartPacking(c.product.id, e.target.value)}
                            style={{ padding: '2px 6px', fontSize: 11.5, width: 'auto', minWidth: 90 }}
                            data-testid={`pos-cart-uom-${c.product.code}`}
                          >
                            <option value="">{c.product.unit_name}</option>
                            {(c.product.packings ?? []).map((pk) => (
                              <option key={pk.id} value={pk.id}>
                                {pk.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span style={{ fontSize: 11.5, color: '#64748b' }}>{c.product.unit_name}</span>
                        )}
                        <span style={{ fontSize: 12, color: '#0d9488', fontWeight: 700 }} dir="ltr">
                          {formatDecimalString(c.unitPrice, true)} {t('common.iqdShort')}
                        </span>
                      </div>
                    </div>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <button type="button" className="icon-btn" onClick={() => stepCartQty(c.product.id, -1)}>
                        <Minus size={14} />
                      </button>
                      <input
                        type="text"
                        inputMode="decimal"
                        className="input"
                        dir="ltr"
                        value={c.qtyInput}
                        onChange={(e) => setCartQtyText(c.product.id, e.target.value)}
                        style={{ width: 64, padding: '5px 6px', textAlign: 'center', fontWeight: 700 }}
                        data-testid={`pos-cart-qty-${c.product.code}`}
                      />
                      <button type="button" className="icon-btn" onClick={() => stepCartQty(c.product.id, 1)}>
                        <Plus size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => setCart((prev) => prev.filter((it) => it.product.id !== c.product.id))}
                      >
                        <Trash2 size={14} color="#dc2626" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="form-grid" style={{ marginBottom: 14 }}>
              <div className="field">
                <label className="field-label">{t('sales.invoices.discount')}</label>
                <MoneyInput value={discount} onValueChange={setDiscount} currency="IQD" />
              </div>
              <div className="field">
                <label className="field-label">{t('sales.pos.received')}</label>
                <MoneyInput value={received} onValueChange={setReceived} currency="IQD" />
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 18, fontWeight: 800, color: '#0b2142', marginBottom: 8 }}>
              <span>{t('sales.invoices.total')}</span>
              <span dir="ltr" data-testid="pos-total">{formatDecimalString(totalStr, true)} {t('common.iqdShort')}</span>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, fontWeight: 700, color: '#059669', marginBottom: 16 }}>
              <span>{t('sales.pos.change')}</span>
              <span dir="ltr">{formatDecimalString(changeStr, true)} {t('common.iqdShort')}</span>
            </div>

            <button
              type="button"
              className="btn-login-emerald"
              disabled={busy || cart.length === 0 || Boolean(invalidCartError)}
              onClick={() => void handleCheckout()}
              data-testid="pos-checkout-btn"
            >
              <Printer size={17} />
              <span>{t('sales.pos.completeSale')} (F9)</span>
            </button>
            {lastCompletedInvoice && (
              <button
                type="button"
                className="btn-ref-outline"
                style={{ width: '100%', marginTop: 8, justifyContent: 'center' }}
                onClick={() => setCompletedInvoice(lastCompletedInvoice)}
                data-testid="pos-reprint-thermal-btn"
              >
                <Printer size={15} />
                <span>{t('printStudio.reprintLastThermal')} ({lastCompletedInvoice.invoice_number})</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {completedInvoice && (
        <PrintInvoiceModal invoice={completedInvoice} mode="THERMAL" onClose={() => setCompletedInvoice(null)} />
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
          defaultDate={new Date().toISOString().slice(0, 10)}
          customerName=""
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
