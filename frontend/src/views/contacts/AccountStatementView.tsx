import React, { useCallback, useEffect, useState } from 'react';
import { ExternalLink, MessageCircle, Printer, X } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { ContactItem, ContactStatementLine, ContactStatementResponse, SalesReturnItem } from '../../api/types';
import { DateField } from '../../components/DateField';
import { ListPagination, useListPagination } from '../../components/ListPagination';
import { PrintDocumentModal } from '../../components/PrintDocumentModal';
import { RowActions } from '../../components/RowActions';
import { SearchCombobox } from '../../components/SearchCombobox';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { buildVoucherPrintDocs, type VoucherDesignKey } from '../../utils/voucherPrintRenderer';
import { exportTableToExcel, printTableReport } from '../../utils/tableExport';
import { formatDecimalString } from '../accounting/formatters';

interface AccountStatementViewProps {
  initialContactId?: string;
  onOpenDocument?: (linkType: 'invoice' | 'pinvoice' | 'entry', docId: string, docNumber: string) => void;
}

export const AccountStatementView: React.FC<AccountStatementViewProps> = ({
  initialContactId,
  onOpenDocument,
}) => {
  const { t, dir } = useI18n();
  const { session } = useAuth();

  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [selectedId, setSelectedId] = useState(initialContactId ?? '');
  const [dateFrom, setDateFrom] = useState('');
  const [detailReturn, setDetailReturn] = useState<SalesReturnItem | null>(null);
  const [detailStatementDoc, setDetailStatementDoc] = useState<ContactStatementLine | null>(null);
  const [dateTo, setDateTo] = useState('');
  const [statement, setStatement] = useState<ContactStatementResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voucherPrintModal, setVoucherPrintModal] = useState<{ title: string; preview: string; print: string } | null>(null);

  useEffect(() => {
    apiRequest<{ contacts: ContactItem[] }>('/api/v1/contacts/')
      .then((res) => {
        setContacts(res.contacts);
        if (!selectedId && res.contacts.length > 0) {
          setSelectedId(initialContactId || res.contacts[0].id);
        }
      })
      .catch(() => setContacts([]));
  }, [initialContactId, selectedId]);

  const loadStatement = useCallback(async () => {
    if (!selectedId) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (dateFrom) qs.set('date_from', dateFrom);
      if (dateTo) qs.set('date_to', dateTo);
      const qstr = qs.toString();
      setStatement(
        await apiRequest<ContactStatementResponse>(
          `/api/v1/contacts/${selectedId}/statement/${qstr ? `?${qstr}` : ''}`
        )
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [selectedId, dateFrom, dateTo, t]);

  useEffect(() => {
    void loadStatement();
  }, [loadStatement, session?.active_branch?.id]);

  const selectedObj = contacts.find((c) => c.id === selectedId) ?? null;
  const pagination = useListPagination(statement?.lines ?? [], 25);

  const handleExport = (mode: 'excel' | 'print') => {
    if (!statement) return;
    const headers = [
      t('contacts.statement.date'),
      t('contacts.statement.docNumber'),
      t('contacts.statement.type'),
      t('contacts.statement.description'),
      t('contacts.statement.debit'),
      t('contacts.statement.credit'),
      t('contacts.statement.runningBalance'),
    ];
    const fmtAmt = (val: string | number | undefined) => {
      const n = Number(val ?? 0);
      return n === 0 ? '—' : `${formatDecimalString(String(val), true)} ${t('common.iqdShort')}`;
    };
    const rows = [
      [
        dateFrom || '—',
        '—',
        t('contacts.openingBalance'),
        t('contacts.openingBalance'),
        '—',
        '—',
        `${formatDecimalString(statement.opening_balance_iqd ?? '0', true)} ${t('common.iqdShort')}`,
      ],
      ...statement.lines.map((l) => [
        l.date,
        l.doc_number,
        t(`contacts.statement.types.${l.doc_type}`) || l.doc_type,
        l.description,
        fmtAmt(l.debit_iqd),
        fmtAmt(l.credit_iqd),
        `${formatDecimalString(l.running_balance_iqd, true)} ${t('common.iqdShort')}`,
      ]),
      [
        dateTo || new Date().toISOString().slice(0, 10),
        '—',
        t('contacts.statement.closingBalance'),
        t('contacts.statement.closingBalance'),
        fmtAmt(statement.total_debit_iqd),
        fmtAmt(statement.total_credit_iqd),
        `${formatDecimalString(statement.closing_balance_iqd, true)} ${t('common.iqdShort')}`,
      ],
    ];
    if (mode === 'excel') {
      exportTableToExcel(`statement-${statement.contact.code}.csv`, headers, rows);
    } else {
      const periodText = dateFrom || dateTo ? `${dateFrom || '—'} → ${dateTo || '—'}` : undefined;
      printTableReport(
        `${t('contacts.statement.title')} — ${statement.contact.name} (${statement.contact.code})`,
        session?.active_company?.name ?? t('brand.name'),
        headers,
        rows,
        dir,
        {
          subtitle: periodText,
          summaryCards: [
            { label: t('contacts.openingBalance'), value: `${formatDecimalString(statement.opening_balance_iqd ?? '0', true)} ${t('common.iqdShort')}`, tone: 'navy' },
            { label: t('contacts.statement.debit'), value: `${formatDecimalString(statement.total_debit_iqd, true)} ${t('common.iqdShort')}`, tone: 'blue' },
            { label: t('contacts.statement.credit'), value: `${formatDecimalString(statement.total_credit_iqd, true)} ${t('common.iqdShort')}`, tone: 'green' },
            { label: t('contacts.statement.closingBalance'), value: `${formatDecimalString(statement.closing_balance_iqd, true)} ${t('common.iqdShort')}`, tone: Number(statement.closing_balance_iqd) > 0 ? 'red' : 'green' },
          ],
        }
      );
    }
  };

  const shareWhatsApp = () => {
    if (!statement) return;
    const msg = t('contacts.statement.whatsappText', {
      name: statement.contact.name,
      company: session?.active_company?.name ?? t('brand.name'),
      balance: formatDecimalString(statement.closing_balance_iqd, true),
    });
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
  };

  const openLineDoc = async (l: ContactStatementLine) => {
    if (l.link_type === 'return') {
      try {
        const list = await apiRequest<SalesReturnItem[]>('/api/v1/sales/returns/');
        const found = list.find((r) => r.id === l.doc_id || r.return_number === l.doc_number);
        if (found) {
          setDetailReturn(found);
          return;
        }
      } catch {
        // fallback below
      }
      setDetailStatementDoc(l);
      return;
    }
    if (l.link_type === 'receipt' || l.link_type === 'voucher') {
      setDetailStatementDoc(l);
      return;
    }
    onOpenDocument?.(l.link_type, l.doc_id, l.doc_number);
  };

  const detectStatementVoucherKey = (l: ContactStatementLine): VoucherDesignKey | null => {
    const up = (l.doc_number || '').toUpperCase();
    const dt = (l.doc_type || '').toUpperCase();
    if (up.startsWith('SA-') || up.startsWith('SC-') || up.startsWith('PA-') || up.startsWith('PC-') || dt.includes('ALLOWANCE') || dt.includes('CHARGE') || dt.includes('DISCOUNT')) {
      return 'discount_allowance';
    }
    if (up.startsWith('RV-') || up.startsWith('RCV-') || dt.includes('RECEIPT')) return 'receipt';
    if (up.startsWith('PV-') || up.startsWith('PAY-') || up.startsWith('EXP-') || dt.includes('PAYMENT')) return 'payment';
    if (up.startsWith('TR-') || dt.includes('TRANSFER')) return 'cash_transfer';
    if (up.startsWith('EX-') || dt.includes('EXCHANGE')) return 'currency_exchange';
    return null;
  };

  const openLineVoucherPrint = (l: ContactStatementLine) => {
    if (!statement) return;
    const vKey = detectStatementVoucherKey(l);
    if (!vKey) {
      handleExport('print');
      return;
    }
    const amt = Number(l.debit_iqd) > 0 ? l.debit_iqd : l.credit_iqd;
    const docs = buildVoucherPrintDocs(
      vKey,
      {
        voucher_number: l.doc_number,
        voucher_date: l.date,
        branch_name: session?.active_branch?.name || '',
        voucher_type: t(`contacts.statement.types.${l.doc_type}`) || t(`printStudio.vouchers.types.${vKey}`),
        party_name: statement.contact.name,
        cashbox_name: vKey === 'receipt' || vKey === 'payment' ? t('treasury.defaultCashboxLabel') : '',
        payment_method: vKey === 'receipt' || vKey === 'payment' ? t('printStudio.payCash') : '',
        amount: amt,
        currency: 'IQD',
        description: l.description || '',
      },
      session?.active_company?.name ?? t('brand.name'),
      dir
    );
    setVoucherPrintModal({
      title: `${t(`printStudio.vouchers.types.${vKey}`)} — ${l.doc_number}`,
      preview: docs.preview,
      print: docs.print,
    });
  };

  return (
    <div data-testid="contact-statement-view">
      <div className="ref-page-header">
        <div>
          <h1 className="ref-page-title">{t('contacts.statement.title')}</h1>
          {statement && (
            <p className="card-subtitle" style={{ marginTop: 4 }} data-testid="statement-header-meta">
              <strong>{statement.contact.name}</strong> ({statement.contact.code})
              {statement.contact.phone ? ` • ${statement.contact.phone}` : ''}
              {' • '}
              {t('contacts.creditLimit')}:{' '}
              <strong dir="ltr">
                {statement.contact.credit_limit_iqd
                  ? `${formatDecimalString(statement.contact.credit_limit_iqd, true)} ${t('common.iqdShort')}`
                  : t('contacts.unlimited')}
              </strong>
              {statement.contact.remaining_credit_iqd !== null && statement.contact.remaining_credit_iqd !== undefined && (
                <>
                  {' • '}
                  {t('contacts.remainingCredit')}:{' '}
                  <strong dir="ltr" style={{ color: '#059669' }}>
                    {formatDecimalString(statement.contact.remaining_credit_iqd, true)} {t('common.iqdShort')}
                  </strong>
                </>
              )}
            </p>
          )}
        </div>
        <div className="ref-toolbar">
          {statement && (
            <>
              <TableToolbarActions
                onExportExcel={() => handleExport('excel')}
                onPrintPdf={() => handleExport('print')}
                testIdPrefix="statement"
              />
              <button
                type="button"
                className="btn-ref-outline"
                style={{ color: '#059669', borderColor: '#10b981' }}
                onClick={shareWhatsApp}
                data-testid="statement-whatsapp-btn"
              >
                <MessageCircle size={15} />
                <span>{t('tableActions.whatsapp')}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Contact Search & Date Filters */}
      <div className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
        <div className="form-grid" style={{ gridTemplateColumns: '2fr 1fr 1fr', alignItems: 'end' }}>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>{t('contacts.name')}</label>
            <SearchCombobox<ContactItem>
              items={contacts}
              selectedText={selectedObj ? `${selectedObj.code} — ${selectedObj.name}` : ''}
              onSelect={(c) => setSelectedId(c.id)}
              onClear={() => setSelectedId('')}
              filterFn={(c, q) =>
                c.name.toLowerCase().includes(q) ||
                c.code.toLowerCase().includes(q) ||
                c.phone.toLowerCase().includes(q)
              }
              getKey={(c) => c.id}
              renderOption={(c) => (
                <div className="scb-opt">
                  <div className="scb-opt-top">
                    <span className="scb-opt-title">{c.name}</span>
                    <span className="scb-opt-code" dir="ltr">{c.code}</span>
                  </div>
                  <div className="scb-opt-meta">
                    <span>{c.contact_type === 'CUSTOMER' ? t('contacts.debts.customer') : t('contacts.debts.supplier')}</span>
                    <span dir="ltr" style={{ fontWeight: 700, color: '#0d9488' }}>
                      {formatDecimalString(c.balance_iqd, true)} {t('common.iqdShort')}
                    </span>
                  </div>
                </div>
              )}
              placeholder={t('contacts.statement.selectContact')}
              emptyText={t('sales.search.noResults')}
              testId="statement-contact-search"
            />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>{t('purchases.common.dateFrom')}</label>
            <DateField value={dateFrom} onChange={setDateFrom} placeholder={t('purchases.common.dateFrom')} testId="statement-date-from" />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>{t('purchases.common.dateTo')}</label>
            <DateField value={dateTo} onChange={setDateTo} placeholder={t('purchases.common.dateTo')} testId="statement-date-to" />
          </div>
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}

      {/* Summary KPI Cards */}
      {statement && (
        <div className="kpi-grid-4">
          <div className="kpi-card">
            <div>
              <div className="kpi-label">{t('contacts.statement.opening')}</div>
              <div className="kpi-value" dir="ltr">
                {formatDecimalString(statement.opening_balance_iqd, true)} {t('common.iqdShort')}
              </div>
            </div>
          </div>
          <div className="kpi-card">
            <div>
              <div className="kpi-label">{t('contacts.statement.totalDebit')}</div>
              <div className="kpi-value" dir="ltr" style={{ color: '#059669' }}>
                {formatDecimalString(statement.total_debit_iqd, true)} {t('common.iqdShort')}
              </div>
            </div>
          </div>
          <div className="kpi-card">
            <div>
              <div className="kpi-label">{t('contacts.statement.totalCredit')}</div>
              <div className="kpi-value" dir="ltr" style={{ color: '#d97706' }}>
                {formatDecimalString(statement.total_credit_iqd, true)} {t('common.iqdShort')}
              </div>
            </div>
          </div>
          <div className="kpi-card">
            <div>
              <div className="kpi-label">{t('contacts.statement.closing')}</div>
              <div className="kpi-value" dir="ltr" style={{ color: '#0b2142' }} data-testid="statement-closing-balance">
                {formatDecimalString(statement.closing_balance_iqd, true)} {t('common.iqdShort')}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Statement Ledger Table */}
      <div className="ref-card">
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th className="col-hide-sm">{t('contacts.statement.date')}</th>
                <th>{t('contacts.statement.docNumber')}</th>
                <th className="col-hide-sm">{t('contacts.statement.type')}</th>
                <th className="col-hide-md">{t('contacts.statement.description')}</th>
                <th>{t('contacts.statement.debit')}</th>
                <th>{t('contacts.statement.credit')}</th>
                <th>{t('contacts.statement.runningBalance')}</th>
                <th className="col-actions">{t('tableActions.column')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 24 }}>{t('common.loading')}</td></tr>
              ) : !statement || statement.lines.length === 0 ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>{t('common.noData')}</td></tr>
              ) : (
                pagination.pagedItems.map((l, idx) => (
                  <tr
                    key={`${l.doc_number}-${idx}`}
                    className="clickable-row"
                    onClick={() => openLineDoc(l)}
                    data-testid={`statement-line-${idx}`}
                  >
                    <td dir="ltr" className="col-hide-sm">{l.date}</td>
                    <td><span className="pill-doc" dir="ltr">{l.doc_number}</span></td>
                    <td className="col-hide-sm">
                      <span className="pill-badge pill-blue">
                        {t(`contacts.statement.types.${l.doc_type}`) || l.doc_type}
                      </span>
                    </td>
                    <td className="col-hide-md">{l.description}</td>
                    <td dir="ltr" className="num-cell" style={{ color: '#059669' }}>
                      {Number(l.debit_iqd) > 0 ? formatDecimalString(l.debit_iqd, true) : '—'}
                    </td>
                    <td dir="ltr" className="num-cell" style={{ color: '#d97706' }}>
                      {Number(l.credit_iqd) > 0 ? formatDecimalString(l.credit_iqd, true) : '—'}
                    </td>
                    <td dir="ltr" className="num-cell" style={{ fontWeight: 800, color: '#0b2142' }}>
                      {formatDecimalString(l.running_balance_iqd, true)}
                    </td>
                    <td className="col-actions">
                      <RowActions
                        rowTestId={`stmt-${idx}`}
                        actions={[
                          {
                            key: 'open',
                            label: t('contacts.statement.openDoc'),
                            icon: <ExternalLink size={14} />,
                            tone: 'navy',
                            onClick: () => openLineDoc(l),
                          },
                          {
                            key: 'print-voucher',
                            label: t('printStudio.vouchers.printVoucherBtn'),
                            icon: <Printer size={14} />,
                            tone: 'teal',
                            hidden: !detectStatementVoucherKey(l),
                            onClick: () => openLineVoucherPrint(l),
                          },
                          {
                            key: 'print',
                            label: t('tableActions.printPdf'),
                            icon: <Printer size={14} />,
                            tone: 'blue',
                            onClick: () => handleExport('print'),
                          },
                        ]}
                      />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="mobile-cards-list">
          {loading ? (
            <div style={{ textAlign: 'center', padding: 20, color: '#64748b' }}>{t('common.loading')}</div>
          ) : !statement || statement.lines.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 20, color: '#64748b' }}>{t('common.noData')}</div>
          ) : (
            pagination.pagedItems.map((l, idx) => (
              <div
                key={`mob-${l.doc_number}-${idx}`}
                className="mobile-data-card"
                onClick={() => openLineDoc(l)}
              >
                <div className="mobile-card-top">
                  <span className="pill-doc" dir="ltr">{l.doc_number}</span>
                  <span dir="ltr" style={{ fontSize: 12, color: '#64748b' }}>{l.date}</span>
                </div>
                <div className="mobile-card-title">{l.description || t(`contacts.statement.types.${l.doc_type}`)}</div>
                <div className="mobile-card-grid">
                  <div>
                    <span>{t('contacts.statement.debit')}</span>
                    <strong dir="ltr" style={{ color: '#059669' }}>
                      {Number(l.debit_iqd) > 0 ? formatDecimalString(l.debit_iqd, true) : '—'}
                    </strong>
                  </div>
                  <div>
                    <span>{t('contacts.statement.credit')}</span>
                    <strong dir="ltr" style={{ color: '#d97706' }}>
                      {Number(l.credit_iqd) > 0 ? formatDecimalString(l.credit_iqd, true) : '—'}
                    </strong>
                  </div>
                  <div>
                    <span>{t('contacts.statement.runningBalance')}</span>
                    <strong dir="ltr" style={{ color: '#0b2142' }}>
                      {formatDecimalString(l.running_balance_iqd, true)}
                    </strong>
                  </div>
                  <div>
                    <span>{t('contacts.statement.type')}</span>
                    <span className="pill-badge pill-blue">{t(`contacts.statement.types.${l.doc_type}`) || l.doc_type}</span>
                  </div>
                </div>
                {detectStatementVoucherKey(l) && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                    <button
                      type="button"
                      className="btn-ref-outline"
                      style={{ padding: '6px 12px', fontSize: 12.5 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        openLineVoucherPrint(l);
                      }}
                    >
                      <Printer size={14} />
                      <span>{t('printStudio.vouchers.printVoucherBtn')}</span>
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
        <ListPagination {...pagination.paginationProps} testIdPrefix="contact-statement" />
      </div>

      {detailReturn && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={() => setDetailReturn(null)}>
          <div className="modal-card" style={{ maxWidth: 580 }} onClick={(e) => e.stopPropagation()} data-testid="statement-return-detail-modal">
            <div className="ledar-modal-header">
              <h2 className="card-title" style={{ margin: 0 }}>
                {t('sales.returns.title')} — <span dir="ltr">{detailReturn.return_number}</span>
              </h2>
              <button type="button" className="ledar-modal-close-btn" onClick={() => setDetailReturn(null)} aria-label={t('common.close')}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-scroll-body" style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 6 }}>
              <div className="mobile-card-grid" style={{ background: '#f8fafc', padding: 12, borderRadius: 10, border: '1px solid #e2e8f0' }}>
                <div><span>{t('sales.returns.number')}</span><strong dir="ltr">{detailReturn.return_number}</strong></div>
                <div><span>{t('sales.invoices.date')}</span><strong dir="ltr">{detailReturn.return_date}</strong></div>
                <div><span>{t('sales.invoices.customer')}</span><strong>{detailReturn.customer_name}</strong></div>
                <div><span>{t('sales.returns.settlement')}</span><strong>{t(`sales.returns.settlements.${detailReturn.settlement_type}`)}</strong></div>
                <div><span>{t('sales.invoices.total')}</span><strong dir="ltr" style={{ color: '#dc2626' }}>{formatDecimalString(detailReturn.total_amount, true)} {t('common.iqdShort')}</strong></div>
                <div>
                  <span>{t('sales.returns.invoice')}</span>
                  <button
                    type="button"
                    className="pill-doc"
                    style={{ border: 'none', cursor: 'pointer' }}
                    dir="ltr"
                    onClick={() => {
                      const invId = detailReturn.invoice_id;
                      const invNum = detailReturn.invoice_number;
                      setDetailReturn(null);
                      onOpenDocument?.('invoice', invId, invNum);
                    }}
                  >
                    {detailReturn.invoice_number}
                  </button>
                </div>
              </div>
              {detailReturn.lines && detailReturn.lines.length > 0 && (
                <div className="table-wrap" style={{ marginTop: 0 }}>
                  <table className="navy-table">
                    <thead>
                      <tr>
                        <th>{t('inventory.name')}</th>
                        <th>{t('sales.invoices.unit')}</th>
                        <th>{t('sales.invoices.qty')}</th>
                        <th>{t('sales.invoices.unitPrice')}</th>
                        <th>{t('sales.invoices.lineTotal')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detailReturn.lines.map((ln) => (
                        <tr key={ln.id}>
                          <td style={{ fontWeight: 700 }}>{ln.product_name}</td>
                          <td style={{ fontWeight: 600, color: '#0f766e' }}>
                            {(ln as typeof ln & { uom_name?: string }).uom_name || '—'}
                          </td>
                          <td dir="ltr" className="num-cell">{formatDecimalString(ln.quantity, true)}</td>
                          <td dir="ltr" className="num-cell">{formatDecimalString(ln.unit_price, true)}</td>
                          <td dir="ltr" className="num-cell" style={{ fontWeight: 700 }}>{formatDecimalString(ln.line_total, true)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="modal-actions">
                <button type="button" className="btn-ref-teal" onClick={() => setDetailReturn(null)}>
                  {t('common.close')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {detailStatementDoc && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={() => setDetailStatementDoc(null)}>
          <div className="modal-card" style={{ maxWidth: 500 }} onClick={(e) => e.stopPropagation()} data-testid="statement-doc-detail-modal">
            <div className="ledar-modal-header">
              <h2 className="card-title" style={{ margin: 0 }}>
                {t(`contacts.statement.types.${detailStatementDoc.doc_type}`) || detailStatementDoc.doc_type} — <span dir="ltr">{detailStatementDoc.doc_number}</span>
              </h2>
              <button type="button" className="ledar-modal-close-btn" onClick={() => setDetailStatementDoc(null)} aria-label={t('common.close')}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-scroll-body" style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 6 }}>
              <div className="mobile-card-grid" style={{ background: '#f8fafc', padding: 12, borderRadius: 10, border: '1px solid #e2e8f0' }}>
                <div><span>{t('sales.receipts.number')}</span><strong dir="ltr">{detailStatementDoc.doc_number}</strong></div>
                <div><span>{t('sales.invoices.date')}</span><strong dir="ltr">{detailStatementDoc.date}</strong></div>
                <div><span>{t('sales.invoices.customer')}</span><strong>{statement?.contact.name}</strong></div>
                <div>
                  <span>{t('sales.receipts.amount')}</span>
                  <strong dir="ltr" style={{ color: '#059669' }}>
                    {formatDecimalString(Number(detailStatementDoc.credit_iqd) > 0 ? detailStatementDoc.credit_iqd : detailStatementDoc.debit_iqd, true)}{' '}
                    {t('common.iqdShort')}
                  </strong>
                </div>
              </div>
              {detailStatementDoc.description && (
                <div style={{ fontSize: 13, color: '#334155', background: '#f8fafc', padding: 10, borderRadius: 8 }}>
                  <strong>{t('inventory.transfer.notes')}:</strong> {detailStatementDoc.description}
                </div>
              )}
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn-ref-outline"
                  onClick={() => {
                    const target = detailStatementDoc;
                    setDetailStatementDoc(null);
                    openLineVoucherPrint(target);
                  }}
                >
                  <Printer size={14} /> {t('common.print')}
                </button>
                <button type="button" className="btn-ref-teal" onClick={() => setDetailStatementDoc(null)}>
                  {t('common.close')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {voucherPrintModal && (
        <PrintDocumentModal
          title={voucherPrintModal.title}
          previewHtml={voucherPrintModal.preview}
          printHtml={voucherPrintModal.print}
          mode="A5_LANDSCAPE"
          onClose={() => setVoucherPrintModal(null)}
        />
      )}
    </div>
  );
};
