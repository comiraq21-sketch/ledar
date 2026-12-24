import React, { useCallback, useEffect, useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { ProductItem, ProductsListResponse, WarehouseStatsItem } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import {
  decimalToScaledBigInt,
  formatDecimalString,
  scaledBigIntToString,
} from '../accounting/formatters';

export const StocktakeView: React.FC = () => {
  const { t } = useI18n();
  const { hasPermission } = useAuth();
  const canApprove = hasPermission('inventory.approve_adjustment');

  const [warehouses, setWarehouses] = useState<WarehouseStatsItem[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [warehouseId, setWarehouseId] = useState('');
  const [docDate, setDocDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [actualMap, setActualMap] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [whs, prodRes] = await Promise.all([
        apiRequest<WarehouseStatsItem[]>('/api/v1/inventory/warehouses/'),
        apiRequest<ProductsListResponse>('/api/v1/inventory/products/'),
      ]);
      setWarehouses(whs);
      setProducts(prodRes.products);
      const targetWh = warehouseId || whs[0]?.id || '';
      if (!warehouseId && targetWh) {
        setWarehouseId(targetWh);
      }
      const nextActual: Record<string, string> = {};
      for (const p of prodRes.products) {
        const ws = p.warehouse_stocks.find((w) => w.warehouse_id === targetWh);
        nextActual[p.id] = ws ? formatDecimalString(ws.quantity, true).replace(/,/g, '') : '0';
      }
      setActualMap(nextActual);
    } catch {
      // ignore
    }
  }, [warehouseId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleWarehouseChange = (nextWhId: string) => {
    setWarehouseId(nextWhId);
    const nextActual: Record<string, string> = {};
    for (const p of products) {
      const ws = p.warehouse_stocks.find((w) => w.warehouse_id === nextWhId);
      nextActual[p.id] = ws ? formatDecimalString(ws.quantity, true).replace(/,/g, '') : '0';
    }
    setActualMap(nextActual);
  };

  const handleApprove = async () => {
    setMsg(null);
    setSubmitting(true);
    try {
      await apiRequest('/api/v1/inventory/adjustments/', {
        method: 'POST',
        body: {
          warehouse_id: warehouseId,
          doc_date: docDate,
          lines: products.map((p) => ({
            product_id: p.id,
            actual_quantity: (actualMap[p.id] ?? '0').trim() || '0',
          })),
        },
      });
      setMsg({ type: 'success', text: t('inventory.stocktake.success') });
      await loadData();
    } catch (err) {
      setMsg({ type: 'error', text: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="sales-pro-view" data-testid="inventory-stocktake-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#0284c7' }}>
            <ClipboardCheck size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('inventory.stocktake.title')}</h1>
            <p className="card-subtitle">{t('inventory.stocktake.subtitle')}</p>
          </div>
        </div>

        <div className="ref-toolbar">
          {canApprove && (
            <button
              type="button"
              className="btn-ref-teal"
              disabled={submitting || !warehouseId}
              onClick={() => void handleApprove()}
              data-testid="stocktake-approve-btn"
            >
              <ClipboardCheck size={16} />
              <span>{t('inventory.stocktake.approve')}</span>
            </button>
          )}
        </div>
      </div>

      {msg && (
        <div className={`alert ${msg.type === 'success' ? 'alert-success' : 'alert-error'}`} style={{ marginBottom: 14 }}>
          {msg.text}
        </div>
      )}

      <div className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
        <div className="form-grid">
          <div className="field">
            <label className="field-label">{t('inventory.stocktake.warehouse')}</label>
            <select
              className="select"
              value={warehouseId}
              onChange={(e) => handleWarehouseChange(e.target.value)}
            >
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="field-label">{t('inventory.stocktake.date')}</label>
            <input type="date" className="input" dir="ltr" value={docDate} onChange={(e) => setDocDate(e.target.value)} />
          </div>
        </div>
      </div>

      <div className="ref-card">
        <div className="table-wrap" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('inventory.code')}</th>
                <th>{t('inventory.name')}</th>
                <th>{t('inventory.stocktake.bookQty')}</th>
                <th>{t('inventory.stocktake.actualQty')}</th>
                <th>{t('inventory.stocktake.difference')}</th>
                <th>{t('inventory.avgCost')}</th>
                <th>{t('inventory.stocktake.diffValue')}</th>
              </tr>
            </thead>
            <tbody>
              {products.map((p) => {
                const ws = p.warehouse_stocks.find((w) => w.warehouse_id === warehouseId);
                const bookStr = ws?.quantity ?? '0.000';
                const actualStr = actualMap[p.id] ?? '0';
                const diffScaled = decimalToScaledBigInt(actualStr) - decimalToScaledBigInt(bookStr);
                const diffStr = scaledBigIntToString(diffScaled);
                const costScaled = decimalToScaledBigInt(p.average_cost_iqd);
                const valScaled = (diffScaled * costScaled) / 100n;
                const valStr = scaledBigIntToString(valScaled);

                return (
                  <tr key={p.id}>
                    <td dir="ltr" className="num-cell">
                      <span className="pill-doc">{p.code}</span>
                    </td>
                    <td style={{ fontWeight: 700, color: '#0b2142' }}>{p.name}</td>
                    <td dir="ltr" className="num-cell">
                      {formatDecimalString(bookStr, true)}
                    </td>
                    <td style={{ width: 130 }}>
                      <input
                        type="text"
                        inputMode="decimal"
                        className="input"
                        dir="ltr"
                        disabled={!canApprove}
                        value={actualStr}
                        onChange={(e) => setActualMap((prev) => ({ ...prev, [p.id]: e.target.value }))}
                      />
                    </td>
                    <td dir="ltr" className="num-cell">
                      <span
                        className={`pill-badge ${
                          diffScaled === 0n ? 'pill-slate' : diffScaled > 0n ? 'pill-green' : 'pill-red'
                        }`}
                      >
                        {formatDecimalString(diffStr, true)}
                      </span>
                    </td>
                    <td dir="ltr" className="num-cell">
                      {formatDecimalString(p.average_cost_iqd, true)}
                    </td>
                    <td dir="ltr" className="num-cell">
                      {formatDecimalString(valStr, true)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
