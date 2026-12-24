import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight, Plus, Trash2 } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { ProductItem, ProductsListResponse, WarehouseStatsItem } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { decimalToScaledBigInt, formatDecimalString } from '../accounting/formatters';

interface TransferLine {
  key: string;
  product_id: string;
  quantity: string;
}

export const TransferStockView: React.FC = () => {
  const { t } = useI18n();
  const { hasPermission } = useAuth();
  const canManage = hasPermission('inventory.manage');

  const [warehouses, setWarehouses] = useState<WarehouseStatsItem[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);

  const [sourceWhId, setSourceWhId] = useState('');
  const [destWhId, setDestWhId] = useState('');
  const [docDate, setDocDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<TransferLine[]>([{ key: '1', product_id: '', quantity: '' }]);

  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [whs, prodRes] = await Promise.all([
        apiRequest<WarehouseStatsItem[]>('/api/v1/inventory/warehouses/?branch_id=ALL'),
        apiRequest<ProductsListResponse>('/api/v1/inventory/products/?branch_id=ALL'),
      ]);
      setWarehouses(whs);
      setProducts(prodRes.products);
      if (whs.length >= 2 && !sourceWhId) {
        setSourceWhId(whs[0].id);
        setDestWhId(whs[1].id);
      }
    } catch {
      // ignore
    }
  }, [sourceWhId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const getAvailable = (productId: string): string => {
    const p = products.find((item) => item.id === productId);
    if (!p) return '0';
    const ws = p.warehouse_stocks.find((w) => w.warehouse_id === sourceWhId);
    return ws?.quantity ?? '0';
  };

  const hasOverQty = lines.some((l) => {
    if (!l.product_id || !l.quantity.trim()) return false;
    return decimalToScaledBigInt(l.quantity) > decimalToScaledBigInt(getAvailable(l.product_id));
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setSubmitting(true);
    try {
      await apiRequest('/api/v1/inventory/transfers/', {
        method: 'POST',
        body: {
          source_warehouse_id: sourceWhId,
          destination_warehouse_id: destWhId,
          doc_date: docDate,
          notes: notes.trim(),
          lines: lines.map((l) => ({ product_id: l.product_id, quantity: l.quantity.trim() })),
        },
      });
      setMsg({ type: 'success', text: t('inventory.transfer.success') });
      setNotes('');
      setLines([{ key: String(Date.now()), product_id: '', quantity: '' }]);
      await loadData();
    } catch (err) {
      setMsg({ type: 'error', text: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setSubmitting(false);
    }
  };

  if (!canManage) {
    return <div className="ref-card ref-card-pad alert alert-error">{t('common.accessDenied')}</div>;
  }

  return (
    <div className="sales-pro-view" data-testid="inventory-transfer-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#7c3aed' }}>
            <ArrowLeftRight size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('inventory.transfer.title')}</h1>
            <p className="card-subtitle">{t('inventory.transfer.subtitle')}</p>
          </div>
        </div>
      </div>

      {msg && (
        <div className={`alert ${msg.type === 'success' ? 'alert-success' : 'alert-error'}`} style={{ marginBottom: 14 }}>
          {msg.text}
        </div>
      )}

      {hasOverQty && (
        <div className="alert alert-error" style={{ marginBottom: 14 }} data-testid="transfer-exceed-error">
          {t('inventory.transfer.exceedsAvailable')}
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <div className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
          <div className="form-grid">
            <div className="field">
              <label className="field-label">{t('inventory.transfer.sourceWarehouse')}</label>
              <select className="select" value={sourceWhId} onChange={(e) => setSourceWhId(e.target.value)} required>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="field-label">{t('inventory.transfer.destWarehouse')}</label>
              <select className="select" value={destWhId} onChange={(e) => setDestWhId(e.target.value)} required>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="field-label">{t('inventory.transfer.date')}</label>
              <input type="date" className="input" dir="ltr" value={docDate} onChange={(e) => setDocDate(e.target.value)} required />
            </div>

            <div className="field">
              <label className="field-label">{t('inventory.transfer.notes')}</label>
              <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>
        </div>

        <div className="ref-card">
          <div className="table-wrap" style={{ marginTop: 0 }}>
            <table className="navy-table">
              <thead>
                <tr>
                  <th>{t('inventory.transfer.product')}</th>
                  <th>{t('inventory.transfer.available')}</th>
                  <th>{t('inventory.transfer.quantity')}</th>
                  <th style={{ width: 52 }} />
                </tr>
              </thead>
              <tbody>
                {lines.map((line, idx) => {
                  const avail = getAvailable(line.product_id);
                  const isOver =
                    Boolean(line.product_id && line.quantity.trim()) &&
                    decimalToScaledBigInt(line.quantity) > decimalToScaledBigInt(avail);
                  return (
                    <tr key={line.key}>
                      <td>
                        <select
                          className="select"
                          value={line.product_id}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((item) => (item.key === line.key ? { ...item, product_id: e.target.value } : item))
                            )
                          }
                          required
                          data-testid={`transfer-product-${idx}`}
                        >
                          <option value="">—</option>
                          {products.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.code} — {p.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td dir="ltr" className="num-cell" data-testid={`transfer-avail-${idx}`}>
                        {line.product_id ? formatDecimalString(avail, true) : '—'}
                      </td>
                      <td>
                        <input
                          type="text"
                          inputMode="decimal"
                          className={`input ${isOver ? 'input-credit' : ''}`}
                          dir="ltr"
                          value={line.quantity}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((item) => (item.key === line.key ? { ...item, quantity: e.target.value } : item))
                            )
                          }
                          required
                          data-testid={`transfer-qty-${idx}`}
                        />
                      </td>
                      <td>
                        {lines.length > 1 && (
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() => setLines((prev) => prev.filter((item) => item.key !== line.key))}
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

          <div
            style={{
              padding: '14px 18px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
              borderTop: '1px solid #eef2f6',
            }}
          >
            <button
              type="button"
              className="btn-ref-outline"
              onClick={() => setLines((prev) => [...prev, { key: String(Date.now()), product_id: '', quantity: '' }])}
            >
              <Plus size={15} />
              <span>{t('accounting.entry.addLine')}</span>
            </button>

            <button
              type="submit"
              className="btn-ref-teal"
              disabled={submitting || hasOverQty || !sourceWhId || !destWhId || sourceWhId === destWhId}
              data-testid="transfer-submit-btn"
            >
              <ArrowLeftRight size={16} />
              <span>{t('inventory.transfer.submit')}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
