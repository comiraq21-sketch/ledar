import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight, Plus, Printer, Trash2 } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { ProductItem, ProductsListResponse, WarehouseStatsItem } from '../../api/types';
import { DateField } from '../../components/DateField';
import { PrintDocumentModal } from '../../components/PrintDocumentModal';
import { SearchCombobox } from '../../components/SearchCombobox';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { buildFormattedReportHtml, exportTableToExcel } from '../../utils/tableExport';
import { decimalToScaledBigInt, formatDecimalString } from '../accounting/formatters';

interface TransferLine {
  key: string;
  product_id: string;
  quantity: string;
}

interface TransferDocHistoryItem {
  id: string;
  document_number: string;
  doc_date: string;
  status: string;
  warehouse_name: string;
  destination_warehouse_name: string | null;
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
  }>;
}

export const TransferStockView: React.FC = () => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('inventory.manage');

  const [warehouses, setWarehouses] = useState<WarehouseStatsItem[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [history, setHistory] = useState<TransferDocHistoryItem[]>([]);

  const [sourceWhId, setSourceWhId] = useState('');
  const [destWhId, setDestWhId] = useState('');
  const [docDate, setDocDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<TransferLine[]>([{ key: '1', product_id: '', quantity: '' }]);

  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [printModal, setPrintModal] = useState<{ title: string; html: string } | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [whs, prodRes, histRes] = await Promise.all([
        apiRequest<WarehouseStatsItem[]>('/api/v1/inventory/warehouses/?branch_id=ALL'),
        apiRequest<ProductsListResponse>('/api/v1/inventory/products/?branch_id=ALL'),
        apiRequest<TransferDocHistoryItem[]>('/api/v1/inventory/transfers/').catch(() => []),
      ]);
      setWarehouses(whs);
      setProducts(prodRes.products);
      setHistory(Array.isArray(histRes) ? histRes : []);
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
  }, [loadData, session?.active_company?.id, session?.active_branch?.id, session?.branch_view_mode]);

  const getAvailable = (productId: string): string => {
    const p = products.find((item) => item.id === productId);
    if (!p) return '0';
    const ws = p.warehouse_stocks.find((w) => w.warehouse_id === sourceWhId);
    return ws?.quantity ?? '0';
  };

  const filledLines = lines.filter((l) => l.product_id && l.quantity.trim());

  const hasOverQty = filledLines.some(
    (l) => decimalToScaledBigInt(l.quantity) > decimalToScaledBigInt(getAvailable(l.product_id))
  );

  const handleSelectProduct = (lineKey: string, prod: ProductItem) => {
    setLines((prev) => {
      const updated = prev.map((item) =>
        item.key === lineKey ? { ...item, product_id: prod.id, quantity: item.quantity || '1' } : item
      );
      const isLast = updated[updated.length - 1]?.key === lineKey;
      if (isLast) {
        updated.push({ key: String(Date.now() + Math.random()), product_id: '', quantity: '' });
      }
      return updated;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (filledLines.length === 0) return;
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
          lines: filledLines.map((l) => ({ product_id: l.product_id, quantity: l.quantity.trim() })),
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

  const printSingleTransfer = (doc: TransferDocHistoryItem) => {
    const headers = [
      t('inventory.code'),
      t('inventory.name'),
      t('inventory.transfer.quantity'),
      t('inventory.avgCost'),
      t('reports.totalValue'),
    ];
    const rows = doc.lines.map((ln) => [
      ln.product_code,
      ln.product_name,
      formatDecimalString(ln.quantity, true),
      `${ln.unit_cost_iqd} IQD`,
      `${ln.total_cost_iqd} IQD`,
    ]);
    const html = buildFormattedReportHtml(
      `${t('inventory.transfer.title')} — ${doc.document_number}`,
      session?.active_company?.name ?? t('brand.name'),
      headers,
      rows,
      dir,
      {
        subtitle: `${doc.doc_date} • ${doc.warehouse_name} → ${doc.destination_warehouse_name || '—'}${doc.notes ? ` • ${doc.notes}` : ''}`,
        statusBadge: t('sales.invoices.statuses.POSTED'),
        summaryCards: [
          { label: t('inventory.transfer.sourceWarehouse'), value: doc.warehouse_name, tone: 'navy' },
          { label: t('inventory.transfer.destWarehouse'), value: doc.destination_warehouse_name || '—', tone: 'blue' },
          { label: t('reports.totalValue'), value: `${formatDecimalString(doc.total_value_iqd, true)} ${t('common.iqdShort')}`, tone: 'green' },
        ],
      }
    );
    setPrintModal({ title: `${t('inventory.transfer.title')} ${doc.document_number}`, html });
  };

  const printAllHistory = () => {
    const headers = [
      t('inventory.movements.document'),
      t('inventory.transfer.date'),
      t('inventory.transfer.sourceWarehouse'),
      t('inventory.transfer.destWarehouse'),
      t('reports.totalValue'),
      t('inventory.movements.journalEntry'),
    ];
    const rows = history.map((d) => [
      d.document_number,
      d.doc_date,
      d.warehouse_name,
      d.destination_warehouse_name || '—',
      `${d.total_value_iqd} IQD`,
      d.journal_entry_number || '—',
    ]);
    const html = buildFormattedReportHtml(
      t('inventory.transfer.historyTitle'),
      session?.active_company?.name ?? t('brand.name'),
      headers,
      rows,
      dir,
      {
        summaryCards: [
          { label: t('inventory.transfer.historyTitle'), value: String(history.length), tone: 'navy' },
        ],
      }
    );
    setPrintModal({ title: t('inventory.transfer.historyTitle'), html });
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
        <div className="ref-toolbar">
          <TableToolbarActions
            onExportExcel={() =>
              exportTableToExcel(
                'ledar-stock-transfers.csv',
                [t('inventory.movements.document'), t('inventory.transfer.date'), t('inventory.transfer.sourceWarehouse'), t('inventory.transfer.destWarehouse'), t('reports.totalValue'), t('inventory.movements.journalEntry')],
                history.map((d) => [d.document_number, d.doc_date, d.warehouse_name, d.destination_warehouse_name || '—', d.total_value_iqd, d.journal_entry_number || '—'])
              )
            }
            onPrintPdf={printAllHistory}
            testIdPrefix="stock-transfers"
          />
        </div>
      </div>

      {msg && msg.type === 'error' && (
        <div className="alert alert-error" style={{ marginBottom: 14 }}>
          {msg.text}
        </div>
      )}

      {hasOverQty && (
        <div className="alert alert-error" style={{ marginBottom: 14 }} data-testid="transfer-exceed-error">
          {t('inventory.transfer.exceedsAvailable')}
        </div>
      )}

      <form onSubmit={handleSubmit} style={{ marginBottom: 20 }}>
        <div className="ref-card ref-card-pad" style={{ marginBottom: 14 }}>
          <div className="form-grid">
            <div className="field">
              <label className="field-label">{t('inventory.transfer.sourceWarehouse')}</label>
              <select className="select" value={sourceWhId} onChange={(e) => setSourceWhId(e.target.value)} required>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="field-label">{t('inventory.transfer.destWarehouse')}</label>
              <select className="select" value={destWhId} onChange={(e) => setDestWhId(e.target.value)} required>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="field-label">{t('inventory.transfer.date')}</label>
              <DateField value={docDate} onChange={setDocDate} testId="transfer-date" />
            </div>

            <div className="field">
              <label className="field-label">{t('inventory.transfer.notes')}</label>
              <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>
        </div>

        <div className="ref-card">
          <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
            <table className="navy-table">
              <thead>
                <tr>
                  <th style={{ minWidth: 260 }}>{t('inventory.transfer.product')}</th>
                  <th>{t('inventory.transfer.available')}</th>
                  <th style={{ width: 140 }}>{t('inventory.transfer.quantity')}</th>
                  <th style={{ width: 52 }} />
                </tr>
              </thead>
              <tbody>
                {lines.map((line, idx) => {
                  const selectedProd = products.find((p) => p.id === line.product_id) ?? null;
                  const avail = getAvailable(line.product_id);
                  const isOver =
                    Boolean(line.product_id && line.quantity.trim()) &&
                    decimalToScaledBigInt(line.quantity) > decimalToScaledBigInt(avail);
                  return (
                    <tr key={line.key}>
                      <td>
                        <SearchCombobox
                          items={products}
                        minChars={2}
                          selectedText={selectedProd ? `${selectedProd.code} — ${selectedProd.name}` : ''}
                          onSelect={(p) => handleSelectProduct(line.key, p)}
                          onClear={() =>
                            setLines((prev) =>
                              prev.map((item) => (item.key === line.key ? { ...item, product_id: '', quantity: '' } : item))
                            )
                          }
                          filterFn={(p, q) =>
                            p.name.toLowerCase().includes(q) ||
                            p.code.toLowerCase().includes(q) ||
                            (p.barcode || '').toLowerCase().includes(q)
                          }
                          getKey={(p) => p.id}
                          renderOption={(p) => (
                            <div className="combo-row-main">
                              <span>{p.name}</span>
                              <span className="combo-row-sub" dir="ltr">{p.code}</span>
                            </div>
                          )}
                          placeholder={t('sales.search.productPlaceholder')}
                          emptyText={t('sales.search.noResults')}
                          testId={`transfer-product-${idx}`}
                        />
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
                          data-testid={`transfer-qty-${idx}`}
                        />
                      </td>
                      <td>
                        {lines.length > 1 && line.product_id && (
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

          <div className="mobile-cards-list">
            {lines.map((line, idx) => {
              const selectedProd = products.find((p) => p.id === line.product_id) ?? null;
              const avail = getAvailable(line.product_id);
              return (
                <div key={line.key} className="mobile-data-card">
                  <div className="field" style={{ marginBottom: 8 }}>
                    <label className="field-label">{t('inventory.transfer.product')}</label>
                    <SearchCombobox
                      items={products}
                  minChars={2}
                      selectedText={selectedProd ? `${selectedProd.code} — ${selectedProd.name}` : ''}
                      onSelect={(p) => handleSelectProduct(line.key, p)}
                      onClear={() =>
                        setLines((prev) =>
                          prev.map((item) => (item.key === line.key ? { ...item, product_id: '', quantity: '' } : item))
                        )
                      }
                      filterFn={(p, q) =>
                        p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q)
                      }
                      getKey={(p) => p.id}
                      renderOption={(p) => <div className="combo-row-main">{p.name} ({p.code})</div>}
                      placeholder={t('sales.search.productPlaceholder')}
                      emptyText={t('sales.search.noResults')}
                      testId={`transfer-product-mob-${idx}`}
                    />
                  </div>
                  <div className="form-grid">
                    <div className="field">
                      <label className="field-label">{t('inventory.transfer.available')}</label>
                      <div dir="ltr" style={{ fontWeight: 700, padding: '8px 0' }}>
                        {line.product_id ? formatDecimalString(avail, true) : '—'}
                      </div>
                    </div>
                    <div className="field">
                      <label className="field-label">{t('inventory.transfer.quantity')}</label>
                      <input
                        type="text"
                        inputMode="decimal"
                        className="input"
                        dir="ltr"
                        value={line.quantity}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((item) => (item.key === line.key ? { ...item, quantity: e.target.value } : item))
                          )
                        }
                      />
                    </div>
                  </div>
                </div>
              );
            })}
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
              disabled={submitting || hasOverQty || filledLines.length === 0 || !sourceWhId || !destWhId || sourceWhId === destWhId}
              data-testid="transfer-submit-btn"
            >
              <ArrowLeftRight size={16} />
              <span>{t('inventory.transfer.submit')}</span>
            </button>
          </div>
        </div>
      </form>

      {/* Posted Transfers History */}
      <div className="ref-card" data-testid="transfers-history-card">
        <div
          className="ref-card-pad"
          style={{
            borderBottom: '1px solid #eef2f6',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <h2 className="card-title" style={{ margin: 0, fontSize: 16 }}>
            {t('inventory.transfer.historyTitle')}
          </h2>
          <span className="pill-badge pill-blue" dir="ltr">{history.length}</span>
        </div>

        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('inventory.movements.document')}</th>
                <th>{t('inventory.transfer.date')}</th>
                <th>{t('inventory.transfer.sourceWarehouse')}</th>
                <th>{t('inventory.transfer.destWarehouse')}</th>
                <th>{t('reports.totalValue')}</th>
                <th>{t('inventory.movements.journalEntry')}</th>
                <th className="col-actions">{t('tableActions.column')}</th>
              </tr>
            </thead>
            <tbody>
              {history.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: 20, color: '#64748b' }}>
                    {t('common.noData')}
                  </td>
                </tr>
              ) : (
                history.map((doc) => (
                  <tr key={doc.id}>
                    <td><span className="pill-doc" dir="ltr">{doc.document_number}</span></td>
                    <td dir="ltr">{doc.doc_date}</td>
                    <td>{doc.warehouse_name}</td>
                    <td>{doc.destination_warehouse_name || '—'}</td>
                    <td dir="ltr" className="num-cell" style={{ fontWeight: 700 }}>
                      {formatDecimalString(doc.total_value_iqd, true)} {t('common.iqdShort')}
                    </td>
                    <td>
                      {doc.journal_entry_number ? (
                        <span className="pill-badge pill-green" dir="ltr">{doc.journal_entry_number}</span>
                      ) : '—'}
                    </td>
                    <td className="col-actions">
                      <button
                        type="button"
                        className="btn-ref-outline"
                        style={{ padding: '5px 10px', fontSize: 12 }}
                        onClick={() => printSingleTransfer(doc)}
                        data-testid={`print-transfer-${doc.document_number}`}
                      >
                        <Printer size={14} />
                        <span>{t('common.print')}</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="mobile-cards-list">
          {history.length === 0 ? (
            <div className="mobile-empty">{t('common.noData')}</div>
          ) : (
            history.map((doc) => (
              <div key={doc.id} className="mobile-data-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span className="pill-doc" dir="ltr">{doc.document_number}</span>
                  <span dir="ltr" style={{ fontSize: 12, color: '#64748b' }}>{doc.doc_date}</span>
                </div>
                <div className="mobile-card-grid">
                  <div><span>{t('inventory.transfer.sourceWarehouse')}</span><strong>{doc.warehouse_name}</strong></div>
                  <div><span>{t('inventory.transfer.destWarehouse')}</span><strong>{doc.destination_warehouse_name || '—'}</strong></div>
                  <div><span>{t('reports.totalValue')}</span><strong dir="ltr">{formatDecimalString(doc.total_value_iqd, true)} {t('common.iqdShort')}</strong></div>
                </div>
                <div style={{ marginTop: 10 }}>
                  <button type="button" className="btn-ref-outline" style={{ width: '100%', justifyContent: 'center' }} onClick={() => printSingleTransfer(doc)}>
                    <Printer size={14} />
                    <span>{t('common.print')}</span>
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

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
