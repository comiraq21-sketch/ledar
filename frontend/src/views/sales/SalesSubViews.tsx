import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRightLeft, CheckCircle2, Plus } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type {
  CustomerReceiptItem,
  QuotationItem,
  SalesCatalogResponse,
  SalesInvoiceItem,
  SalesReturnItem,
} from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { formatDecimalString } from '../accounting/formatters';

export const SalesReturnsView: React.FC = () => {
  const { t } = useI18n();
  const { hasPermission } = useAuth();
  const canReturn = hasPermission('sales.return_cancel');

  const [returns, setReturns] = useState<SalesReturnItem[]>([]);
  const [invoices, setInvoices] = useState<SalesInvoiceItem[]>([]);
  const [selectedInvId, setSelectedInvId] = useState('');
  const [settlement, setSettlement] = useState<'CASH' | 'AR_CREDIT'>('CASH');
  const [qtyMap, setQtyMap] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [r, i] = await Promise.all([
        apiRequest<SalesReturnItem[]>('/api/v1/sales/returns/'),
        apiRequest<SalesInvoiceItem[]>('/api/v1/sales/invoices/'),
      ]);
      setReturns(r);
      setInvoices(i.filter((inv) => inv.status === 'POSTED' || inv.status === 'PARTIALLY_RETURNED'));
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const selectedInv = invoices.find((i) => i.id === selectedInvId) ?? null;

  const handleCreateReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedInv) return;
    setMsg(null);
    const lines = selectedInv.lines
      .filter((l) => Number(qtyMap[l.id] || '0') > 0)
      .map((l) => ({ invoice_line_id: l.id, quantity: (qtyMap[l.id] || '0').trim() }));
    if (lines.length === 0) return;

    try {
      await apiRequest('/api/v1/sales/returns/', {
        method: 'POST',
        body: {
          invoice_id: selectedInv.id,
          return_date: new Date().toISOString().slice(0, 10),
          settlement_type: settlement,
          lines,
        },
      });
      setMsg({ type: 'success', text: t('sales.returns.success') });
      setSelectedInvId('');
      setQtyMap({});
      await load();
    } catch (err) {
      setMsg({ type: 'error', text: err instanceof ApiError ? err.message : t('common.error') });
    }
  };

  return (
    <div data-testid="sales-returns-view">
      <div className="ref-page-header">
        <h1 className="ref-page-title">{t('sales.returns.title')}</h1>
      </div>

      {msg && (
        <div className={`alert ${msg.type === 'success' ? 'alert-success' : 'alert-error'}`} style={{ marginBottom: 14 }}>
          {msg.text}
        </div>
      )}

      {canReturn && (
        <form onSubmit={handleCreateReturn} className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
          <div className="form-grid">
            <div className="field">
              <label className="field-label">{t('sales.returns.invoice')}</label>
              <select className="select" value={selectedInvId} onChange={(e) => setSelectedInvId(e.target.value)}>
                <option value="">—</option>
                {invoices.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.invoice_number} — {i.customer_name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label">{t('sales.returns.settlement')}</label>
              <select className="select" value={settlement} onChange={(e) => setSettlement(e.target.value as 'CASH' | 'AR_CREDIT')}>
                <option value="CASH">{t('sales.returns.settlements.CASH')}</option>
                <option value="AR_CREDIT">{t('sales.returns.settlements.AR_CREDIT')}</option>
              </select>
            </div>
          </div>

          {selectedInv && (
            <div style={{ marginTop: 14 }}>
              <table className="navy-table">
                <thead>
                  <tr>
                    <th>{t('inventory.name')}</th>
                    <th>{t('sales.invoices.qty')}</th>
                    <th>{t('sales.returns.returnQty')}</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedInv.lines.map((l) => (
                    <tr key={l.id}>
                      <td>{l.product_name}</td>
                      <td dir="ltr" className="num-cell">{formatDecimalString(l.quantity, true)}</td>
                      <td style={{ width: 140 }}>
                        <input
                          className="input"
                          dir="ltr"
                          inputMode="decimal"
                          placeholder="0"
                          value={qtyMap[l.id] ?? ''}
                          onChange={(e) => setQtyMap((prev) => ({ ...prev, [l.id]: e.target.value }))}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{ marginTop: 12 }}>
                <button type="submit" className="btn-ref-teal">
                  <CheckCircle2 size={15} />
                  <span>{t('sales.returns.submit')}</span>
                </button>
              </div>
            </div>
          )}
        </form>
      )}

      <div className="ref-card">
        <div className="table-wrap" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('sales.returns.number')}</th>
                <th>{t('sales.invoices.date')}</th>
                <th>{t('sales.returns.invoice')}</th>
                <th>{t('sales.invoices.customer')}</th>
                <th>{t('sales.returns.settlement')}</th>
                <th>{t('sales.invoices.total')}</th>
                <th>{t('inventory.movements.journalEntry')}</th>
              </tr>
            </thead>
            <tbody>
              {returns.map((r) => (
                <tr key={r.id}>
                  <td><span className="pill-doc" dir="ltr">{r.return_number}</span></td>
                  <td dir="ltr">{r.return_date}</td>
                  <td dir="ltr">{r.invoice_number}</td>
                  <td style={{ fontWeight: 700, color: '#0b2142' }}>{r.customer_name}</td>
                  <td><span className="pill-badge pill-amber">{t(`sales.returns.settlements.${r.settlement_type}`)}</span></td>
                  <td dir="ltr" className="num-cell">{formatDecimalString(r.total_amount, true)}</td>
                  <td>{r.journal_entry_number ? <span className="pill-badge pill-green" dir="ltr">{r.journal_entry_number}</span> : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export const QuotationsView: React.FC<{ onConverted?: (inv: SalesInvoiceItem) => void }> = ({ onConverted }) => {
  const { t } = useI18n();
  const { hasPermission } = useAuth();
  const canManage = hasPermission('sales.manage');

  const [quotations, setQuotations] = useState<QuotationItem[]>([]);
  const [catalog, setCatalog] = useState<SalesCatalogResponse | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [productId, setProductId] = useState('');
  const [qty, setQty] = useState('1');
  const [unitPrice, setUnitPrice] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [qs, cat] = await Promise.all([
        apiRequest<QuotationItem[]>('/api/v1/sales/quotations/'),
        apiRequest<SalesCatalogResponse>('/api/v1/sales/catalog/'),
      ]);
      setQuotations(qs);
      setCatalog(cat);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      await apiRequest('/api/v1/sales/quotations/', {
        method: 'POST',
        body: {
          quotation_date: new Date().toISOString().slice(0, 10),
          customer_name: customerName.trim(),
          currency: 'IQD',
          price_tier: 'RETAIL',
          lines: [{ product_id: productId, quantity: qty, unit_price: unitPrice }],
        },
      });
      setCustomerName('');
      setProductId('');
      setUnitPrice('');
      await load();
    } catch (ex) {
      setErr(ex instanceof ApiError ? ex.message : t('common.error'));
    }
  };

  const handleConvert = async (qid: string) => {
    try {
      const inv = await apiRequest<SalesInvoiceItem>(`/api/v1/sales/quotations/${qid}/convert/`, { method: 'POST' });
      await load();
      onConverted?.(inv);
    } catch (ex) {
      setErr(ex instanceof ApiError ? ex.message : t('common.error'));
    }
  };

  return (
    <div data-testid="sales-quotations-view">
      <div className="ref-page-header">
        <h1 className="ref-page-title">{t('sales.quotations.title')}</h1>
      </div>

      {err && <div className="alert alert-error" style={{ marginBottom: 14 }}>{err}</div>}

      {canManage && (
        <form onSubmit={handleCreate} className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
          <div className="form-grid">
            <div className="field">
              <label className="field-label">{t('sales.invoices.customer')}</label>
              <input className="input" value={customerName} onChange={(e) => setCustomerName(e.target.value)} required />
            </div>
            <div className="field">
              <label className="field-label">{t('inventory.name')}</label>
              <select
                className="select"
                value={productId}
                onChange={(e) => {
                  const pid = e.target.value;
                  setProductId(pid);
                  const found = catalog?.products.find((p) => p.id === pid);
                  if (found) setUnitPrice(found.retail_price_iqd);
                }}
                required
              >
                <option value="">—</option>
                {(catalog?.products ?? []).map((p) => (
                  <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label">{t('sales.invoices.qty')}</label>
              <input className="input" dir="ltr" value={qty} onChange={(e) => setQty(e.target.value)} required />
            </div>
            <div className="field">
              <label className="field-label">{t('sales.invoices.unitPrice')}</label>
              <input className="input" dir="ltr" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} required />
            </div>
            <div>
              <button type="submit" className="btn-ref-teal">
                <Plus size={15} />
                <span>{t('sales.quotations.newQuotation')}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="ref-card">
        <div className="table-wrap" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('sales.quotations.number')}</th>
                <th>{t('sales.invoices.date')}</th>
                <th>{t('sales.invoices.customer')}</th>
                <th>{t('sales.invoices.total')}</th>
                <th>{t('accounting.entry.status')}</th>
                <th>{t('accounting.chart.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {quotations.map((q) => (
                <tr key={q.id}>
                  <td><span className="pill-doc" dir="ltr">{q.quotation_number}</span></td>
                  <td dir="ltr">{q.quotation_date}</td>
                  <td style={{ fontWeight: 700, color: '#0b2142' }}>{q.customer_name}</td>
                  <td dir="ltr" className="num-cell">{formatDecimalString(q.total_amount, true)} {q.currency}</td>
                  <td><span className={`pill-badge ${q.status === 'CONVERTED' ? 'pill-green' : 'pill-blue'}`}>{t(`sales.quotations.statuses.${q.status}`)}</span></td>
                  <td>
                    {canManage && q.status === 'OPEN' ? (
                      <button type="button" className="btn-ref-outline" onClick={() => void handleConvert(q.id)}>
                        <ArrowRightLeft size={14} />
                        <span>{t('sales.quotations.convert')}</span>
                      </button>
                    ) : (
                      <span dir="ltr">{q.converted_invoice_number ?? '—'}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export const CustomerReceiptsView: React.FC = () => {
  const { t } = useI18n();
  const { hasPermission } = useAuth();
  const canReceipt = hasPermission('sales.receipt');

  const [receipts, setReceipts] = useState<CustomerReceiptItem[]>([]);
  const [unpaidInvoices, setUnpaidInvoices] = useState<SalesInvoiceItem[]>([]);
  const [invoiceId, setInvoiceId] = useState('');
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [rcvs, invs] = await Promise.all([
        apiRequest<CustomerReceiptItem[]>('/api/v1/sales/receipts/'),
        apiRequest<SalesInvoiceItem[]>('/api/v1/sales/invoices/'),
      ]);
      setReceipts(rcvs);
      setUnpaidInvoices(
        invs.filter(
          (i) =>
            (i.status === 'POSTED' || i.status === 'PARTIALLY_RETURNED') &&
            Number(i.remaining_amount ?? '0') > 0
        )
      );
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      await apiRequest('/api/v1/sales/receipts/', {
        method: 'POST',
        body: {
          receipt_date: new Date().toISOString().slice(0, 10),
          invoice_id: invoiceId,
          amount: amount.trim(),
          notes: notes.trim(),
        },
      });
      setMsg({ type: 'success', text: t('sales.receipts.success') });
      setInvoiceId('');
      setAmount('');
      setNotes('');
      await load();
    } catch (err) {
      setMsg({ type: 'error', text: err instanceof ApiError ? err.message : t('common.error') });
    }
  };

  return (
    <div data-testid="sales-receipts-view">
      <div className="ref-page-header">
        <h1 className="ref-page-title">{t('sales.receipts.title')}</h1>
      </div>

      {msg && (
        <div className={`alert ${msg.type === 'success' ? 'alert-success' : 'alert-error'}`} style={{ marginBottom: 14 }}>
          {msg.text}
        </div>
      )}

      {canReceipt && (
        <form onSubmit={handleSubmit} className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
          <div className="form-grid">
            <div className="field">
              <label className="field-label">{t('sales.returns.invoice')}</label>
              <select className="select" value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} required>
                <option value="">—</option>
                {unpaidInvoices.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.invoice_number} — {i.customer_name} ({formatDecimalString(i.remaining_amount, true)} {i.currency})
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label">{t('sales.receipts.amount')}</label>
              <input className="input" dir="ltr" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
            </div>
            <div className="field">
              <label className="field-label">{t('inventory.transfer.notes')}</label>
              <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            <div>
              <button type="submit" className="btn-ref-teal">
                <CheckCircle2 size={15} />
                <span>{t('sales.receipts.submit')}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="ref-card">
        <div className="table-wrap" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('sales.receipts.number')}</th>
                <th>{t('sales.invoices.date')}</th>
                <th>{t('sales.returns.invoice')}</th>
                <th>{t('sales.invoices.customer')}</th>
                <th>{t('sales.receipts.amount')}</th>
                <th>{t('inventory.movements.journalEntry')}</th>
              </tr>
            </thead>
            <tbody>
              {receipts.map((r) => (
                <tr key={r.id}>
                  <td><span className="pill-doc" dir="ltr">{r.receipt_number}</span></td>
                  <td dir="ltr">{r.receipt_date}</td>
                  <td dir="ltr">{r.invoice_number ?? '—'}</td>
                  <td style={{ fontWeight: 700, color: '#0b2142' }}>{r.customer_name}</td>
                  <td dir="ltr" className="num-cell" style={{ color: '#059669' }}>
                    {formatDecimalString(r.amount, true)} {r.currency}
                  </td>
                  <td>{r.journal_entry_number ? <span className="pill-badge pill-green" dir="ltr">{r.journal_entry_number}</span> : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
