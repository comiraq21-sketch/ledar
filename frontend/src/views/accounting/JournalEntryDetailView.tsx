import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Coins,
  FileText,
  Info,
  Lock,
  MapPin,
  Printer,
  RotateCcw,
  Trash2,
  User,
  Wallet,
} from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { JournalEntryItem } from '../../api/types';
import { PrintDocumentModal } from '../../components/PrintDocumentModal';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { buildFormattedReportHtml } from '../../utils/tableExport';
import { formatDecimalString } from './formatters';

import { currencySymbol } from '../../utils/currency';
interface JournalEntryDetailViewProps {
  entryId: string;
  onBack: () => void;
  onOpenEntry: (id: string) => void;
}

export const JournalEntryDetailView: React.FC<JournalEntryDetailViewProps> = ({
  entryId,
  onBack,
  onOpenEntry,
}) => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('accounting.manage');

  const [entry, setEntry] = useState<JournalEntryItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [printHtml, setPrintHtml] = useState<string | null>(null);

  const loadEntry = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<JournalEntryItem>(`/api/v1/accounting/entries/${entryId}/`);
      setEntry(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [entryId, t]);

  useEffect(() => {
    void loadEntry();
  }, [loadEntry]);

  const handlePost = async () => {
    if (!entry) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await apiRequest<JournalEntryItem>(`/api/v1/accounting/entries/${entry.id}/post/`, {
        method: 'POST',
      });
      setEntry(updated);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  const handleReverse = async () => {
    if (!entry) return;
    if (!window.confirm(t('accounting.entry.confirmReverse'))) return;
    setBusy(true);
    setError(null);
    try {
      const rev = await apiRequest<JournalEntryItem>(`/api/v1/accounting/entries/${entry.id}/reverse/`, {
        method: 'POST',
        body: {},
      });
      onOpenEntry(rev.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDraft = async () => {
    if (!entry) return;
    setBusy(true);
    setError(null);
    try {
      await apiRequest(`/api/v1/accounting/entries/${entry.id}/`, { method: 'DELETE' });
      onBack();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <div className="ref-card ref-card-pad">{t('common.loading')}</div>;
  }

  if (!entry) {
    return (
      <div className="ref-card ref-card-pad">
        <div className="alert alert-error">{error ?? t('common.error')}</div>
        <button type="button" className="btn-ref-outline" style={{ marginTop: 12 }} onClick={onBack}>
          <ArrowLeft size={15} />
          <span>{t('common.back')}</span>
        </button>
      </div>
    );
  }

  const isUsd = entry.currency === 'USD';
  const statusPillClass =
    entry.status === 'POSTED'
      ? 'pill-green'
      : entry.status === 'REVERSED'
      ? 'pill-red'
      : 'pill-amber';

  return (
    <div data-testid="journal-entry-detail-view">
      {/* Header Row matching Reference Image 1 */}
      <div className="ref-page-header">
        <div>
          <div className="ref-page-title-row">
            <h1 className="ref-page-title">
              {t('accounting.entry.title')} <span dir="ltr">{entry.entry_number}</span>
            </h1>
            <span className={`pill-badge ${statusPillClass}`} data-testid="entry-status-badge">
              <CheckCircle2 size={14} />
              <span>
                {entry.status === 'POSTED'
                  ? t('accounting.entry.postedBalanced')
                  : t(`accounting.entry.statuses.${entry.status}`)}
              </span>
            </span>
          </div>
          <p className="card-subtitle" style={{ marginTop: 4 }}>
            {t('accounting.entry.viewBreadcrumb')}
          </p>
        </div>

        <div className="ref-toolbar">
          <button type="button" className="btn-ref-outline" onClick={onBack}>
            <ArrowLeft size={15} />
            <span>{t('common.back')}</span>
          </button>

          <button
            type="button"
            className="btn-ref-outline"
            onClick={() => {
              const currSym = isUsd ? '$' : t('common.iqdShort');
              const fmtCell = (val: string | number) => {
                const n = Number(val || 0);
                if (n === 0) return '—';
                return isUsd ? `$${formatDecimalString(String(val), true)}` : `${formatDecimalString(String(val), true)} ${currSym}`;
              };
              const headers = [
                '#',
                t('accounting.daily.colAccount'),
                t('accounting.entry.party'),
                t('accounting.daily.colDescription'),
                t('accounting.daily.colDebit'),
                t('accounting.daily.colCredit'),
              ];
              const rows = entry.lines.map((ln, idx) => [
                String(idx + 1),
                `${ln.account_code} — ${ln.account_name}`,
                ln.party_name || '—',
                ln.description || '—',
                fmtCell(ln.debit),
                fmtCell(ln.credit),
              ]);
              rows.push([
                '',
                t('reports.col.total'),
                '',
                '',
                fmtCell(entry.total_debit),
                fmtCell(entry.total_credit),
              ]);
              setPrintHtml(
                buildFormattedReportHtml(
                  `${t('accounting.entry.title')} ${entry.entry_number}`,
                  session?.active_company?.name ?? t('brand.name'),
                  headers,
                  rows,
                  dir,
                  {
                    subtitle: `${entry.entry_date} • ${entry.branch_name}${entry.description ? ` • ${entry.description}` : ''}`,
                    statusBadge: t(`accounting.entry.statuses.${entry.status}`),
                    summaryCards: [
                      { label: t('accounting.entry.debit'), value: fmtCell(entry.total_debit), tone: 'green' },
                      { label: t('accounting.entry.credit'), value: fmtCell(entry.total_credit), tone: 'red' },
                      { label: t('accounting.entry.currency'), value: entry.currency, tone: 'navy' },
                    ],
                  }
                )
              );
            }}
            data-testid="journal-entry-print-btn"
          >
            <Printer size={15} />
            <span>{t('common.print')}</span>
          </button>

          {canManage && entry.status === 'DRAFT' && (
            <>
              <button
                type="button"
                className="btn-ref-outline"
                disabled={busy}
                onClick={() => void handleDeleteDraft()}
              >
                <Trash2 size={15} />
                <span>{t('accounting.entry.deleteDraft')}</span>
              </button>
              <button
                type="button"
                className="btn-ref-teal"
                disabled={busy}
                onClick={() => void handlePost()}
              >
                <CheckCircle2 size={15} />
                <span>{t('accounting.entry.postEntry')}</span>
              </button>
            </>
          )}

          {entry.status !== 'DRAFT' && (
            <span
              className="pill-badge pill-slate"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
              data-testid="entry-immutable-lock"
            >
              <Lock size={13} />
              <span>{t('accounting.entry.immutableLocked')}</span>
            </span>
          )}

          {canManage && entry.status === 'POSTED' && (
            <button
              type="button"
              className="btn-ref-outline"
              disabled={busy}
              onClick={() => void handleReverse()}
              data-testid="reverse-entry-btn"
            >
              <RotateCcw size={15} />
              <span>{t('accounting.entry.reverseEntry')}</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="alert alert-error" style={{ marginBottom: 14 }}>
          {error}
        </div>
      )}

      {/* Metadata Card matching Reference Image 1 */}
      <div className="ref-card" style={{ marginBottom: 18 }}>
        <div className="meta-strip">
          <div>
            <div className="meta-item-label">
              <FileText size={13} color="#0f9d8f" />
              <span>{t('accounting.entry.entryType')}</span>
            </div>
            <div className="meta-item-value">{t(`accounting.entry.types.${entry.entry_type}`)}</div>
          </div>

          <div>
            <div className="meta-item-label">
              <span>{t('accounting.entry.source')}</span>
            </div>
            <div className="meta-item-value">
              {entry.reversed_entry_id && entry.reversed_entry_number ? (
                <button
                  type="button"
                  className="pill-doc"
                  style={{ border: 'none', cursor: 'pointer' }}
                  onClick={() => onOpenEntry(entry.reversed_entry_id!)}
                >
                  {t('accounting.entry.reverses')} {entry.reversed_entry_number}
                </button>
              ) : entry.reversal_entry_id && entry.reversal_entry_number ? (
                <button
                  type="button"
                  className="pill-doc"
                  style={{ border: 'none', cursor: 'pointer' }}
                  onClick={() => onOpenEntry(entry.reversal_entry_id!)}
                >
                  {t('accounting.entry.reversedBy')} {entry.reversal_entry_number}
                </button>
              ) : (
                <span>{entry.source_reference || t('accounting.entry.manualSource')}</span>
              )}
            </div>
          </div>

          <div>
            <div className="meta-item-label">
              <MapPin size={13} color="#0f9d8f" />
              <span>{t('accounting.entry.branch')}</span>
            </div>
            <div className="meta-item-value">{entry.branch_name}</div>
          </div>

          <div>
            <div className="meta-item-label">
              <Calendar size={13} color="#0f9d8f" />
              <span>{t('accounting.entry.date')}</span>
            </div>
            <div className="meta-item-value" dir="ltr">
              {entry.entry_date}
            </div>
          </div>

          <div>
            <div className="meta-item-label">
              <Coins size={13} color="#0f9d8f" />
              <span>{t('accounting.entry.currency')}</span>
            </div>
            <div className="meta-item-value">
              <span>{isUsd ? t('common.usdFull') : t('common.iqdFull')}</span>
              <span className="pill-badge pill-slate" style={{ fontSize: 11, padding: '2px 7px' }}>
                {currencySymbol(entry.currency)}
              </span>
            </div>
          </div>

          <div>
            <div className="meta-item-label">
              <span>{t('accounting.entry.exchangeRate')}</span>
            </div>
            <div className="meta-item-value" dir="ltr">
              {isUsd
                ? `1 USD = ${formatDecimalString(entry.exchange_rate, true)} IQD`
                : '1 IQD = 1 IQD'}
            </div>
          </div>
        </div>

        <div style={{ padding: '14px 20px' }}>
          <div className="meta-item-label">{t('accounting.entry.description')}:</div>
          <div style={{ fontWeight: 700, color: '#0b2142', fontSize: 14.5 }}>
            {entry.description || '—'}
          </div>
        </div>
      </div>

      {/* Lines Table with Deep Navy Header matching Reference Image 1 */}
      <div className="ref-card">
        <div className="table-wrap" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('accounting.entry.account')}</th>
                <th>{t('accounting.entry.party')}</th>
                <th>{t('accounting.entry.movementType')}</th>
                <th>{t('accounting.entry.debitIqd')}</th>
                <th>{t('accounting.entry.creditIqd')}</th>
                <th>{t('accounting.entry.debitUsd')}</th>
                <th>{t('accounting.entry.creditUsd')}</th>
                <th>{t('accounting.entry.description')}</th>
              </tr>
            </thead>
            <tbody>
              {entry.lines.map((line) => (
                <tr key={line.id}>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span
                        className="account-icon-chip"
                        style={{
                          backgroundColor:
                            line.account_type === 'ASSET'
                              ? '#e6f7f2'
                              : line.account_type === 'REVENUE'
                              ? '#e8f1fd'
                              : '#fbf5e6',
                          color:
                            line.account_type === 'ASSET'
                              ? '#0f9d8f'
                              : line.account_type === 'REVENUE'
                              ? '#1d4ed8'
                              : '#b48224',
                        }}
                      >
                        <Wallet size={14} />
                      </span>
                      <div>
                        <div style={{ fontWeight: 700, color: '#0b2142' }}>{line.account_name}</div>
                        <div style={{ fontSize: 11.5, color: '#64748b' }} dir="ltr">
                          {line.account_code}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td>{line.party_name || '—'}</td>
                  <td>
                    <span className="pill-badge pill-blue">
                      {t(`accounting.entry.movements.${line.movement_type}`)}
                    </span>
                  </td>
                  <td dir="ltr" className="num-cell">
                    {formatDecimalString(line.debit_iqd)}
                  </td>
                  <td dir="ltr" className="num-cell">
                    {formatDecimalString(line.credit_iqd)}
                  </td>
                  <td dir="ltr" className="num-cell">
                    {isUsd ? formatDecimalString(line.debit) : '—'}
                  </td>
                  <td dir="ltr" className="num-cell">
                    {isUsd ? formatDecimalString(line.credit) : '—'}
                  </td>
                  <td>{line.description || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Green Balance Summary Bar matching Reference Image 1 */}
        <div className="balance-bar balance-bar-ok">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <CheckCircle2 size={18} color="#0f766e" />
            <span>
              {t('accounting.entry.totals')}: {t('accounting.entry.debit')}{' '}
              <span dir="ltr">{formatDecimalString(entry.total_debit_iqd, true)}</span> {t('common.iqd')} ={' '}
              {t('accounting.entry.credit')}{' '}
              <span dir="ltr">{formatDecimalString(entry.total_credit_iqd, true)}</span> {t('common.iqd')}
              {isUsd && (
                <>
                  {' '}
                  (<span dir="ltr">{formatDecimalString(entry.total_debit, true)} USD</span>)
                </>
              )}
            </span>
            <span style={{ color: '#94a3b8' }}>|</span>
            <span>{t('accounting.entry.difference')} 0</span>
          </div>
          <span style={{ color: '#0f766e' }}>{t('accounting.entry.balanced')} ✓</span>
        </div>
      </div>

      {/* Footer Audit Strip matching Reference Image 1 */}
      <div className="audit-footer-strip">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <User size={14} />
          {t('accounting.entry.createdBy')}: <strong>{entry.created_by_name}</strong>
        </span>
        {entry.posted_by_name && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <CheckCircle2 size={14} color="#0f766e" />
            {t('accounting.entry.postedBy')}: <strong>{entry.posted_by_name}</strong>
          </span>
        )}
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Info size={14} color="#0b2142" />
          <span>{t('accounting.entry.immutableNotice')}</span>
        </span>
      </div>

      {printHtml && (
        <PrintDocumentModal
          title={`${t('accounting.entry.title')} ${entry.entry_number}`}
          previewHtml={printHtml}
          mode="A4"
          onClose={() => setPrintHtml(null)}
        />
      )}
    </div>
  );
};
