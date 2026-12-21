import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Minus, Package, Plus, Printer, Search, ShoppingCart, Trash2 } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { SalesCatalogResponse, SalesInvoiceItem, SellableProductItem } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import {
  decimalToScaledBigInt,
  formatDecimalString,
  scaledBigIntToString,
} from '../accounting/formatters';
import { PrintInvoiceModal } from './PrintInvoiceModal';

interface CartItem {
  product: SellableProductItem;
  qty: number;
}

export const PosCashierView: React.FC = () => {
  const { t } = useI18n();
  const { session, hasPermission } = useAuth();
  const canPos = hasPermission('sales.pos');

  const [catalog, setCatalog] = useState<SalesCatalogResponse | null>(null);
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [discount, setDiscount] = useState('0');
  const [received, setReceived] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [completedInvoice, setCompletedInvoice] = useState<SalesInvoiceItem | null>(null);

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

  const addToCart = (prod: SellableProductItem) => {
    const avail = Math.floor(Number(prod.available_quantity));
    if (avail <= 0) return;
    setCart((prev) => {
      const existing = prev.find((c) => c.product.id === prod.id);
      if (existing) {
        if (existing.qty + 1 > avail) return prev;
        return prev.map((c) => (c.product.id === prod.id ? { ...c, qty: c.qty + 1 } : c));
      }
      return [...prev, { product: prod, qty: 1 }];
    });
  };

  const { totalStr, changeStr } = useMemo(() => {
    let sub = 0n;
    for (const c of cart) {
      sub += decimalToScaledBigInt(c.product.retail_price_iqd) * BigInt(c.qty);
    }
    const disc = decimalToScaledBigInt(discount);
    const tot = sub > disc ? sub - disc : 0n;
    const rec = decimalToScaledBigInt(received);
    const chg = rec > tot ? rec - tot : 0n;
    return { totalStr: scaledBigIntToString(tot), changeStr: scaledBigIntToString(chg) };
  }, [cart, discount, received]);

  const handleCheckout = async () => {
    if (cart.length === 0 || !catalog) return;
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
            quantity: String(c.qty),
            unit_price: c.product.retail_price_iqd,
            line_discount: '0',
          })),
        },
      });
      setCart([]);
      setDiscount('0');
      setReceived('');
      setCompletedInvoice(inv);
      await loadCatalog();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  if (!canPos) {
    return <div className="ref-card ref-card-pad alert alert-error">{t('common.accessDenied')}</div>;
  }

  return (
    <div data-testid="pos-cashier-view">
      <div className="ref-page-header">
        <div>
          <h1 className="ref-page-title">{t('sales.pos.title')}</h1>
          <p className="card-subtitle" style={{ marginTop: 4 }}>
            {catalog ? `${catalog.branch.name} — ${catalog.warehouse.name}` : ''}
          </p>
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}

      <div className="pos-layout">
        {/* Product Grid */}
        <div className="ref-card ref-card-pad">
          <div className="topbar-search" style={{ width: '100%', marginBottom: 14 }}>
            <Search size={16} className="topbar-search-icon" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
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
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="kpi-icon-box kpi-icon-green" style={{ width: 34, height: 34, borderRadius: 9 }}>
                      <Package size={16} />
                    </span>
                    <span className={`pill-badge ${availNum > 0 ? 'pill-green' : 'pill-red'}`} style={{ fontSize: 11 }}>
                      {formatDecimalString(p.available_quantity, true)}
                    </span>
                  </div>
                  <div style={{ fontWeight: 700, color: '#0b2142', fontSize: 14 }}>{p.name}</div>
                  <div style={{ fontSize: 11.5, color: '#64748b' }} dir="ltr">{p.code}</div>
                  <div style={{ fontWeight: 800, color: '#0d9488', fontSize: 15, marginTop: 4 }} dir="ltr">
                    {formatDecimalString(p.retail_price_iqd, true)} {t('common.iqdShort')}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Cart Panel */}
        <div className="ref-card">
          <div
            style={{
              backgroundColor: '#0b2142',
              color: '#ffffff',
              padding: '14px 18px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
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
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, color: '#0b2142', fontSize: 13.5 }}>{c.product.name}</div>
                      <div style={{ fontSize: 12, color: '#0d9488' }} dir="ltr">
                        {formatDecimalString(c.product.retail_price_iqd, true)} × {c.qty}
                      </div>
                    </div>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() =>
                          setCart((prev) =>
                            prev
                              .map((it) => (it.product.id === c.product.id ? { ...it, qty: it.qty - 1 } : it))
                              .filter((it) => it.qty > 0)
                          )
                        }
                      >
                        <Minus size={14} />
                      </button>
                      <strong dir="ltr">{c.qty}</strong>
                      <button type="button" className="icon-btn" onClick={() => addToCart(c.product)}>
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
                <input className="input" dir="ltr" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} />
              </div>
              <div className="field">
                <label className="field-label">{t('sales.pos.received')}</label>
                <input className="input" dir="ltr" inputMode="decimal" value={received} onChange={(e) => setReceived(e.target.value)} />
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
              disabled={busy || cart.length === 0}
              onClick={() => void handleCheckout()}
              data-testid="pos-checkout-btn"
            >
              <Printer size={17} />
              <span>{t('sales.pos.completeSale')}</span>
            </button>
          </div>
        </div>
      </div>

      {completedInvoice && (
        <PrintInvoiceModal invoice={completedInvoice} mode="THERMAL" onClose={() => setCompletedInvoice(null)} />
      )}
    </div>
  );
};
