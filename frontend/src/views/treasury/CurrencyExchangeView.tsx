import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, BookOpen, Coins, MessageCircle, Plus, Printer, X } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { CashBankAccountItem } from '../../api/types';
import { DateField } from '../../components/DateField';
import { ListPagination, useListPagination } from '../../components/ListPagination';
import { MoneyInput } from '../../components/MoneyInput';
import { PrintDocumentModal } from '../../components/PrintDocumentModal';
import { RowActions } from '../../components/RowActions';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { useAuth } from '../../context/AuthContext';
import { emitToast } from '../../context/ToastContext';
import { useI18n } from '../../i18n/I18nContext';
import { exportTableToExcel, printTableReport } from '../../utils/tableExport';
import { buildVoucherPrintDocs } from '../../utils/voucherPrintRenderer';
import { formatDecimalString } from '../accounting/formatters';

import { currencySymbol } from '../../utils/currency';
interface FxVoucherItem {
  id: string;
  voucher_number: string;
  voucher_date: string;
  source_currency: string;
  destination_currency: string;
  amount: string;
  destination_amount: string;
  exchange_rate: string;
  amount_iqd: string;
  cash_account_name: string;
  destination_cash_account_name?: string;
  exchange_bureau?: string;
  description?: string;
  status: string;
  journal_entry_id?: string | null;
  journal_entry_number?: string | null;
}

interface CurrencyExchangeViewProps {
  onOpenJournalEntry?: (entryId: string, label?: string) => void;
}

export const CurrencyExchangeView: React.FC<CurrencyExchangeViewProps> = ({ onOpenJournalEntry }) => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('treasury.manage');

  const [accounts, setAccounts] = useState<CashBankAccountItem[]>([]);
  const [vouchers, setVouchers] = useState<FxVoucherItem[]>([]);
  const pagination = useListPagination(vouchers, 25);
  const [totalIqd, setTotalIqd] = useState('0.00');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [voucherDate, setVoucherDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [srcCurr, setSrcCurr] = useState<'USD' | 'IQD'>('USD');
  const [srcAccId, setSrcAccId] = useState('');
  const [dstAccId, setDstAccId] = useState('');
  const [srcAmount, setSrcAmount] = useState('');
  const [fxRate, setFxRate] = useState('1310');
  const [dstAmount, setDstAmount] = useState('');
  const [bureau, setBureau] = useState('');
  const [desc, setDesc] = useState('');
  const [saving, setSaving] = useState(false);
  const [printModal, setPrintModal] = useState<{ title: string; preview: string; print: string } | null>(null);

  const dstCurr = srcCurr === 'USD' ? 'IQD' : 'USD';
  const srcAccounts = useMemo(() => accounts.filter((a) => a.currency === srcCurr), [accounts, srcCurr]);
  const dstAccounts = useMemo(() => accounts.filter((a) => a.currency === dstCurr), [accounts, dstCurr]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [accRes, fxRes] = await Promise.all([
        apiRequest<{ accounts: CashBankAccountItem[] }>('/api/v1/treasury/accounts/'),
        apiRequest<{ vouchers: FxVoucherItem[]; total_iqd: string }>('/api/v1/treasury/fx-exchange/'),
      ]);
      setAccounts(accRes.accounts ?? []);
      setVouchers(fxRes.vouchers ?? []);
      setTotalIqd(fxRes.total_iqd ?? '0.00');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadData();
  }, [loadData, session?.active_company?.id]);

  useEffect(() => {
    if (srcAccounts.length > 0 && !srcAccounts.some((a) => a.id === srcAccId)) {
      setSrcAccId(srcAccounts[0].id);
    }
  }, [srcAccounts, srcAccId]);

  useEffect(() => {
    if (dstAccounts.length > 0 && !dstAccounts.some((a) => a.id === dstAccId)) {
      setDstAccId(dstAccounts[0].id);
    }
  }, [dstAccounts, dstAccId]);

  useEffect(() => {
    const a = Number(String(srcAmount).replace(/,/g, ''));
    const r = Number(String(fxRate).replace(/,/g, ''));
    if (a > 0 && r > 0) {
      const calc = srcCurr === 'USD' ? a * r : a / r;
      setDstAmount(calc.toFixed(2));
    } else {
      setDstAmount('');
    }
  }, [srcAmount, fxRate, srcCurr]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiRequest('/api/v1/treasury/fx-exchange/', {
        method: 'POST',
        body: {
          voucher_date: voucherDate,
          source_cash_account_id: srcAccId,
          destination_cash_account_id: dstAccId,
          source_amount: srcAmount,
          exchange_rate: fxRate,
          destination_amount: dstAmount,
          exchange_bureau: bureau,
          description: desc,
        },
      });
      setModalOpen(false);
      setSrcAmount('');
      setBureau('');
      setDesc('');
      await loadData();
      emitToast({ kind: 'success', title: t('fx.savedTitle'), message: '' });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const openPrintFx = (v: FxVoucherItem) => {
    const docs = buildVoucherPrintDocs(
      'currency_exchange',
      {
        voucher_number: v.voucher_number,
        voucher_date: v.voucher_date,
        party_name: v.exchange_bureau || t('fx.title'),
        from_cashbox: v.cash_account_name,
        to_cashbox: v.destination_cash_account_name || '',
        from_currency: v.source_currency,
        to_currency: v.destination_currency,
        description: v.description || '',
        amount: v.amount,
        currency: v.source_currency,
        exchange_rate: v.exchange_rate,
        received_amount: v.destination_amount,
        exchange_party: v.exchange_bureau || '',
      },
      session?.active_company?.name ?? t('brand.name'),
      dir
    );
    setPrintModal({ title: `${t('fx.title')} — ${v.voucher_number}`, preview: docs.preview, print: docs.print });
  };

  const shareWhatsapp = (v: FxVoucherItem) => {
    const msg = `سند تصريف عملة ${v.voucher_number}\nالتاريخ: ${v.voucher_date}\nالمصروف: ${formatDecimalString(v.amount, true)} ${currencySymbol(v.source_currency)}\nسعر الصرف: ${formatDecimalString(v.exchange_rate, true)}\nالمستلم: ${formatDecimalString(v.destination_amount, true)} ${currencySymbol(v.destination_currency)}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
  };

  const handleExport = (out: 'excel' | 'print') => {
    const headers = [t('treasury.voucherNumber'), t('accounting.entry.date'), t('fx.fromAccount'), t('fx.toAccount'), t('fx.rate'), t('fx.receivedAmount')];
    const rows = vouchers.map((v) => [
      v.voucher_number,
      v.voucher_date,
      `${v.cash_account_name} (${formatDecimalString(v.amount, true)} ${currencySymbol(v.source_currency)})`,
      v.destination_cash_account_name || '—',
      formatDecimalString(v.exchange_rate, true),
      `${formatDecimalString(v.destination_amount, true)} ${currencySymbol(v.destination_currency)}`,
    ]);
    if (out === 'excel') exportTableToExcel('ledar-fx-vouchers.xlsx', headers, rows);
    else printTableReport(t('fx.title'), session?.active_company?.name ?? t('brand.name'), headers, rows, dir);
  };

  return (
    <div className="sales-pro-view" data-testid="currency-exchange-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#c99a3b' }}>
            <Coins size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('fx.title')}</h1>
            <p className="card-subtitle">{t('fx.subtitle')}</p>
          </div>
        </div>
        <div className="ref-toolbar">
          <TableToolbarActions onExportExcel={() => handleExport('excel')} onPrintPdf={() => handleExport('print')} testIdPrefix="fx" />
          {canManage && (
            <button type="button" className="btn-ref-teal" onClick={() => setModalOpen(true)} data-testid="fx-new-btn">
              <Plus size={15} /> {t('fx.newBtn')}
            </button>
          )}
        </div>
      </div>

      <div className="sales-pro-kpi-strip">
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}><ArrowLeftRight size={18} /></span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('fx.countLabel')}</span>
            <span className="sales-pro-kpi-value" dir="ltr">{vouchers.length}</span>
          </div>
        </div>
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#059669' }}><Coins size={18} /></span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('fx.totalVolumeIqd')}</span>
            <span className="sales-pro-kpi-value" dir="ltr">{formatDecimalString(totalIqd, true)} {t('common.iqdShort')}</span>
          </div>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="settings-pro-section-card">
        {loading ? (
          <div className="settings-pro-section-body"><p className="card-subtitle">{t('common.loading')}</p></div>
        ) : vouchers.length === 0 ? (
          <div className="settings-pro-section-body" style={{ textAlign: 'center', padding: 36 }}>
            <Coins size={32} color="#c99a3b" style={{ marginBottom: 8 }} />
            <div style={{ fontWeight: 700, color: '#0b2142' }}>{t('fx.empty')}</div>
          </div>
        ) : (
          <>
            <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
              <table className="navy-table">
                <thead>
                  <tr>
                    <th>{t('treasury.voucherNumber')}</th>
                    <th>{t('accounting.entry.date')}</th>
                    <th>{t('fx.fromAccount')}</th>
                    <th>{t('fx.toAccount')}</th>
                    <th>{t('fx.rate')}</th>
                    <th>{t('fx.receivedAmount')}</th>
                    <th>{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.pageItems.map((v) => (
                    <tr key={v.id}>
                      <td><span className="pill-doc" dir="ltr">{v.voucher_number}</span></td>
                      <td dir="ltr">{v.voucher_date}</td>
                      <td>
                        <strong>{v.cash_account_name}</strong>
                        <div dir="ltr" style={{ fontSize: 12, color: '#dc2626', fontWeight: 700 }}>-{formatDecimalString(v.amount, true)} {currencySymbol(v.source_currency)}</div>
                      </td>
                      <td>{v.destination_cash_account_name || '—'}</td>
                      <td dir="ltr" className="num-cell">{formatDecimalString(v.exchange_rate, true)}</td>
                      <td dir="ltr" className="num-cell" style={{ color: '#059669', fontWeight: 800 }}>+{formatDecimalString(v.destination_amount, true)} {currencySymbol(v.destination_currency)}</td>
                      <td>
                        <RowActions
                          actions={[
                            { key: 'print', label: t('common.print'), icon: <Printer size={14} />, tone: 'navy', onClick: () => openPrintFx(v) },
                            { key: 'wa', label: t('fx.whatsapp'), icon: <MessageCircle size={14} />, tone: 'green', onClick: () => shareWhatsapp(v) },
                            {
                              key: 'je',
                              label: t('fx.viewEntry'),
                              icon: <BookOpen size={14} />,
                              tone: 'teal',
                              hidden: !v.journal_entry_id,
                              onClick: () => v.journal_entry_id && onOpenJournalEntry?.(v.journal_entry_id, v.journal_entry_number || ''),
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mobile-cards-list">
              {pagination.pageItems.map((v) => (
                <div key={`m-${v.id}`} className="mobile-data-card">
                  <div className="mobile-card-top">
                    <span className="pill-doc" dir="ltr">{v.voucher_number}</span>
                    <RowActions
                      actions={[
                        { key: 'print', label: t('common.print'), icon: <Printer size={14} />, tone: 'navy', onClick: () => openPrintFx(v) },
                        { key: 'wa', label: t('fx.whatsapp'), icon: <MessageCircle size={14} />, tone: 'green', onClick: () => shareWhatsapp(v) },
                      ]}
                    />
                  </div>
                  <div className="mobile-card-grid">
                    <div><span>{t('fx.fromAccount')}</span><strong dir="ltr" style={{ color: '#dc2626' }}>-{formatDecimalString(v.amount, true)} {currencySymbol(v.source_currency)}</strong></div>
                    <div><span>{t('fx.receivedAmount')}</span><strong dir="ltr" style={{ color: '#059669' }}>+{formatDecimalString(v.destination_amount, true)} {currencySymbol(v.destination_currency)}</strong></div>
                    <div><span>{t('fx.rate')}</span><strong dir="ltr">{formatDecimalString(v.exchange_rate, true)}</strong></div>
                    <div><span>{t('accounting.entry.date')}</span><strong dir="ltr">{v.voucher_date}</strong></div>
                  </div>
                </div>
              ))}
            </div>
            <ListPagination
              page={pagination.page}
              pageSize={pagination.pageSize}
              totalItems={pagination.totalItems}
              totalPages={pagination.totalPages}
              startIndex={pagination.startIndex}
              endIndex={pagination.endIndex}
              onPageChange={pagination.setPage}
              onPageSizeChange={pagination.setPageSize}
              testId="currency-exchange-pagination"
            />
          </>
        )}
      </div>

      {modalOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={() => setModalOpen(false)}>
          <div className="modal-card" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
            <div className="ledar-modal-header">
              <h2 className="card-title" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Coins size={18} color="#c99a3b" /> {t('fx.newBtn')}
              </h2>
              <button type="button" className="ledar-modal-close-btn" onClick={() => setModalOpen(false)} aria-label={t('common.close')}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="modal-scroll-body" style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 6 }}>
              <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 }}>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('accounting.entry.date')}</label>
                  <DateField value={voucherDate} onChange={setVoucherDate} />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('fx.direction')}</label>
                  <select className="select" value={srcCurr} onChange={(e) => setSrcCurr(e.target.value as 'USD' | 'IQD')}>
                    <option value="USD">$ ← {t('common.iqdShort')} ({t('fx.sellUsd')})</option>
                    <option value="IQD">{t('common.iqdShort')} ← $ ({t('fx.buyUsd')})</option>
                  </select>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('fx.fromAccount')} ({srcCurr}) *</label>
                  <select className="select" value={srcAccId} onChange={(e) => setSrcAccId(e.target.value)} required>
                    {srcAccounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({formatDecimalString(a.balance ?? '0', true)})</option>)}
                  </select>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('fx.toAccount')} ({dstCurr}) *</label>
                  <select className="select" value={dstAccId} onChange={(e) => setDstAccId(e.target.value)} required>
                    {dstAccounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({formatDecimalString(a.balance ?? '0', true)})</option>)}
                  </select>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('fx.sourceAmount')} ({srcCurr}) *</label>
                  <MoneyInput className="input" currency={srcCurr} value={srcAmount} onValueChange={setSrcAmount} required />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('fx.rate')} *</label>
                  <MoneyInput className="input" currency="IQD" value={fxRate} onValueChange={setFxRate} required />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('fx.receivedAmount')} ({dstCurr}) *</label>
                  <MoneyInput className="input" currency={dstCurr} value={dstAmount} onValueChange={setDstAmount} required />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('fx.bureau')}</label>
                  <input className="input" value={bureau} onChange={(e) => setBureau(e.target.value)} placeholder={t('fx.bureauPlaceholder')} />
                </div>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('treasury.description')}</label>
                <input className="input" value={desc} onChange={(e) => setDesc(e.target.value)} />
              </div>
              <div className="modal-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>{t('common.cancel')}</button>
                <button type="submit" className="btn-ref-teal" disabled={saving || !srcAccId || !dstAccId || !srcAmount}>
                  <Coins size={15} /> {saving ? t('common.loading') : t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {printModal && (
        <PrintDocumentModal
          title={printModal.title}
          previewHtml={printModal.preview}
          printHtml={printModal.print}
          onClose={() => setPrintModal(null)}
        />
      )}
    </div>
  );
};
