import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ClipboardCheck, Printer } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { ProductItem, ProductsListResponse, WarehouseStatsItem } from '../../api/types';
import { DateField } from '../../components/DateField';
import { PrintDocumentModal } from '../../components/PrintDocumentModal';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { buildFormattedReportHtml, exportTableToExcel } from '../../utils/tableExport';
import {
  decimalToScaledBigInt,
  formatDecimalString,
  scaledBigIntToString,
} from '../accounting/formatters';

interface StocktakeHistoryDoc {
  id: string;
  document_number: string;
  doc_date: string;
  warehouse_name: string;
  notes: string;
  journal_entry_number: string | null;
  total_value_iqd: string;
  lines: Array<{
    id: string;
    product_code: string;
    product_name: string;
    quantity: string;
    unit_cost_iqd: string;
    total_cost_iqd: string;
    direction: string;
  }>;
}

export const StocktakeView: React.FC = () => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canApprove = hasPermission('inventory.approve_adjustment');

  const [warehouses, setWarehouses] = useState<WarehouseStatsItem[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [history, setHistory] = useState<StocktakeHistoryDoc[]>([]);
  const [warehouseId, setWarehouseId] = useState('');
  const [docDate, setDocDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [actualMap, setActualMap] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [printModal, setPrintModal] = useState<{ title: string; html: string } | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [whs, prodRes, histRes] = await Promise.all([
        apiRequest<WarehouseStatsItem[]>('/api/v1/inventory/warehouses/'),
        apiRequest<ProductsListResponse>('/api/v1/inventory/products/'),
        apiRequest<StocktakeHistoryDoc[]>('/api/v1/inventory/adjustments/').catch(() => []),
      ]);
      setWarehouses(whs);
      setProducts(prodRes.products);
      setHistory(Array.isArray(histRes) ? histRes : []);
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
  }, [loadData, session?.active_company?.id, session?.active_branch?.id, session?.branch_view_mode]);

  const handleWarehouseChange = (nextWhId: string) => {
    setWarehouseId(nextWhId);
    const nextActual: Record<string, string> = {};
    for (const p of products) {
      const ws = p.warehouse_stocks.find((w) => w.warehouse_id === nextWhId);
      nextActual[p.id] = ws ? formatDecimalString(ws.quantity, true).replace(/,/g, '') : '0';
    }
    setActualMap(nextActual);
  };

  const summary = useMemo(() => {
    let diffCount = 0;
    let netVal = 0n;
    for (const p of products) {
      const ws = p.warehouse_stocks.find((w) => w.warehouse_id === warehouseId);
      const bookStr = ws?.quantity ?? '0';
      const actualStr = actualMap[p.id] ?? '0';
      const diffScaled = decimalToScaledBigInt(actualStr) - decimalToScaledBigInt(bookStr);
      if (diffScaled !== 0n) {
        diffCount += 1;
        netVal += (diffScaled * decimalToScaledBigInt(p.average_cost_iqd)) / 100n;
      }
    }
    return { diffCount, netValStr: scaledBigIntToString(netVal) };
  }, [products, warehouseId, actualMap]);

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

  const activeWhName = warehouses.find((w) => w.id === warehouseId)?.name || '—';

  const handlePrintSheet = () => {
    const headers = [
      t('inventory.code'),
      t('inventory.name'),
      t('inventory.stocktake.bookQty'),
      t('inventory.stocktake.actualQty'),
      t('inventory.stocktake.difference'),
      t('inventory.avgCost'),
      t('inventory.stocktake.diffValue'),
    ];
    const rows = products.map((p) => {
      const ws = p.warehouse_stocks.find((w) => w.warehouse_id === warehouseId);
      const bookStr = ws?.quantity ?? '0';
      const actualStr = actualMap[p.id] ?? '0';
      const diffScaled = decimalToScaledBigInt(actualStr) - decimalToScaledBigInt(bookStr);
      const valScaled = (diffScaled * decimalToScaledBigInt(p.average_cost_iqd)) / 100n;
      return [
        p.code,
        p.name,
        formatDecimalString(bookStr, true),
        formatDecimalString(actualStr, true),
        diffScaled === 0n ? '—' : formatDecimalString(scaledBigIntToString(diffScaled), true),
        `${p.average_cost_iqd} IQD`,
        valScaled === 0n ? '—' : `${scaledBigIntToString(valScaled)} IQD`,
      ];
    });
    const html = buildFormattedReportHtml(
      `${t('inventory.stocktake.title')} — ${activeWhName}`,
      session?.active_company?.name ?? t('brand.name'),
      headers,
      rows,
      dir,
      {
        subtitle: `${t('inventory.stocktake.date')}: ${docDate}`,
        summaryCards: [
          { label: t('inventory.totalProducts'), value: String(products.length), tone: 'navy' },
          { label: t('inventory.stocktake.difference'), value: String(summary.diffCount), tone: summary.diffCount > 0 ? 'amber' : 'green' },
          { label: t('inventory.stocktake.diffValue'), value: `${formatDecimalString(summary.netValStr, true)} ${t('common.iqdShort')}`, tone: Number(summary.netValStr) < 0 ? 'red' : 'green' },
        ],
      }
    );
    setPrintModal({ title: `${t('inventory.stocktake.title')} — ${activeWhName}`, html });
  };

  const printAdjustmentDoc = (doc: StocktakeHistoryDoc) => {
    const headers = [
      t('inventory.code'),
      t('inventory.name'),
      t('inventory.stocktake.difference'),
      t('inventory.avgCost'),
      t('inventory.stocktake.diffValue'),
    ];
    const rows = doc.lines.map((ln) => [
      ln.product_code,
      ln.product_name,
      formatDecimalString(ln.quantity, true),
      `${ln.unit_cost_iqd} IQD`,
      `${ln.direction === 'OUT' ? '-' : '+'}${ln.total_cost_iqd} IQD`,
    ]);
    const html = buildFormattedReportHtml(
      `${t('inventory.stocktake.title')} — ${doc.document_number}`,
      session?.active_company?.name ?? t('brand.name'),
      headers,
      rows,
      dir,
      {
        subtitle: `${doc.doc_date} • ${doc.warehouse_name}${doc.journal_entry_number ? ` • ${doc.journal_entry_number}` : ''}`,
        statusBadge: t('sales.invoices.statuses.POSTED'),
        summaryCards: [
          { label: t('inventory.stocktake.warehouse'), value: doc.warehouse_name, tone: 'navy' },
          { label: t('inventory.stocktake.diffValue'), value: `${formatDecimalString(doc.total_value_iqd, true)} ${t('common.iqdShort')}`, tone: Number(doc.total_value_iqd) < 0 ? 'red' : 'green' },
        ],
      }
    );
    setPrintModal({ title: `${t('inventory.stocktake.title')} ${doc.document_number}`, html });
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
          <TableToolbarActions
            onExportExcel={() =>
              exportTableToExcel(
                'ledar-stocktake.csv',
                [t('inventory.code'), t('inventory.name'), t('inventory.stocktake.bookQty'), t('inventory.stocktake.actualQty'), t('inventory.avgCost')],
                products.map((p) => {
                  const ws = p.warehouse_stocks.find((w) => w.warehouse_id === warehouseId);
                  return [p.code, p.name, ws?.quantity ?? '0', actualMap[p.id] ?? '0', p.average_cost_iqd];
                })
              )
            }
            onPrintPdf={handlePrintSheet}
            testIdPrefix="stocktake"
          />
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
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="field-label">{t('inventory.stocktake.date')}</label>
            <DateField value={docDate} onChange={setDocDate} testId="stocktake-date" />
          </div>
        </div>
      </div>

      <div className="ref-card" style={{ marginBottom: 20 }}>
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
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
                    <td dir="ltr" className="num-cell"><span className="pill-doc">{p.code}</span></td>
                    <td style={{ fontWeight: 700, color: '#0b2142' }}>{p.name}</td>
                    <td dir="ltr" className="num-cell">{formatDecimalString(bookStr, true)}</td>
                    <td style={{ width: 145 }}>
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
                      <span className={`pill-badge ${diffScaled === 0n ? 'pill-slate' : diffScaled > 0n ? 'pill-green' : 'pill-red'}`}>
                        {formatDecimalString(diffStr, true)}
                      </span>
                    </td>
                    <td dir="ltr" className="num-cell">{formatDecimalString(p.average_cost_iqd, true)}</td>
                    <td dir="ltr" className="num-cell">{formatDecimalString(valStr, true)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Dedicated Mobile Cards with wide clear quantity inputs (never cramped!) */}
        <div className="mobile-cards-list">
          {products.map((p) => {
            const ws = p.warehouse_stocks.find((w) => w.warehouse_id === warehouseId);
            const bookStr = ws?.quantity ?? '0.000';
            const actualStr = actualMap[p.id] ?? '0';
            const diffScaled = decimalToScaledBigInt(actualStr) - decimalToScaledBigInt(bookStr);
            const diffStr = scaledBigIntToString(diffScaled);
            const valScaled = (diffScaled * decimalToScaledBigInt(p.average_cost_iqd)) / 100n;
            const valStr = scaledBigIntToString(valScaled);
            return (
              <div key={p.id} className="mobile-data-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <strong style={{ color: '#0b2142', fontSize: 14 }}>{p.name}</strong>
                  <span className="pill-doc" dir="ltr">{p.code}</span>
                </div>
                <div className="mobile-card-grid" style={{ marginBottom: 10 }}>
                  <div><span>{t('inventory.stocktake.bookQty')}</span><strong dir="ltr">{formatDecimalString(bookStr, true)}</strong></div>
                  <div><span>{t('inventory.stocktake.difference')}</span><strong dir="ltr" style={{ color: diffScaled < 0n ? '#dc2626' : diffScaled > 0n ? '#059669' : '#475569' }}>{formatDecimalString(diffStr, true)}</strong></div>
                  <div><span>{t('inventory.avgCost')}</span><strong dir="ltr">{formatDecimalString(p.average_cost_iqd, true)} {t('common.iqdShort')}</strong></div>
                  <div><span>{t('inventory.stocktake.diffValue')}</span><strong dir="ltr">{formatDecimalString(valStr, true)} {t('common.iqdShort')}</strong></div>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('inventory.stocktake.actualQty')}</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    className="input"
                    dir="ltr"
                    style={{ fontSize: 16, fontWeight: 700, minHeight: 44 }}
                    disabled={!canApprove}
                    value={actualStr}
                    onChange={(e) => setActualMap((prev) => ({ ...prev, [p.id]: e.target.value }))}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Posted Stocktake Adjustments History */}
      {history.length > 0 && (
        <div className="ref-card" data-testid="stocktake-history-card">
          <div className="ref-card-pad" style={{ borderBottom: '1px solid #eef2f6', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 className="card-title" style={{ margin: 0, fontSize: 16 }}>{t('inventory.stocktake.historyTitle')}</h2>
            <span className="pill-badge pill-blue" dir="ltr">{history.length}</span>
          </div>
          <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
            <table className="navy-table">
              <thead>
                <tr>
                  <th>{t('inventory.movements.document')}</th>
                  <th>{t('inventory.stocktake.date')}</th>
                  <th>{t('inventory.stocktake.warehouse')}</th>
                  <th>{t('inventory.stocktake.diffValue')}</th>
                  <th>{t('inventory.movements.journalEntry')}</th>
                  <th className="col-actions">{t('tableActions.column')}</th>
                </tr>
              </thead>
              <tbody>
                {history.map((doc) => (
                  <tr key={doc.id}>
                    <td><span className="pill-doc" dir="ltr">{doc.document_number}</span></td>
                    <td dir="ltr">{doc.doc_date}</td>
                    <td>{doc.warehouse_name}</td>
                    <td dir="ltr" className="num-cell" style={{ fontWeight: 700, color: Number(doc.total_value_iqd) < 0 ? '#dc2626' : '#059669' }}>
                      {formatDecimalString(doc.total_value_iqd, true)} {t('common.iqdShort')}
                    </td>
                    <td>{doc.journal_entry_number ? <span className="pill-badge pill-green" dir="ltr">{doc.journal_entry_number}</span> : '—'}</td>
                    <td className="col-actions">
                      <button type="button" className="btn-ref-outline" style={{ padding: '5px 10px', fontSize: 12 }} onClick={() => printAdjustmentDoc(doc)}>
                        <Printer size={14} />
                        <span>{t('common.print')}</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mobile-cards-list">
            {history.map((doc) => (
              <div key={doc.id} className="mobile-data-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span className="pill-doc" dir="ltr">{doc.document_number}</span>
                  <span dir="ltr" style={{ fontSize: 12, color: '#64748b' }}>{doc.doc_date}</span>
                </div>
                <div className="mobile-card-grid">
                  <div><span>{t('inventory.stocktake.warehouse')}</span><strong>{doc.warehouse_name}</strong></div>
                  <div><span>{t('inventory.stocktake.diffValue')}</span><strong dir="ltr">{formatDecimalString(doc.total_value_iqd, true)} {t('common.iqdShort')}</strong></div>
                </div>
                <button type="button" className="btn-ref-outline" style={{ width: '100%', justifyContent: 'center', marginTop: 10 }} onClick={() => printAdjustmentDoc(doc)}>
                  <Printer size={14} />
                  <span>{t('common.print')}</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {printModal && (
        <PrintDocumentModal
          title={printModal.title}
          previewHtml={printModal.html}
          mode="A4"
          onClose={() => setPrintModal(null)}
        />
      )}
    </div>
  );
};
