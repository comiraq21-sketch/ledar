import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  History,
  RotateCcw,
  Upload,
  XCircle,
} from 'lucide-react';
import { ApiError, apiRequest, apiUpload } from '../../api/client';
import { DateField } from '../../components/DateField';
import { RowActions } from '../../components/RowActions';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { formatDecimalString } from '../accounting/formatters';

import { currencySymbol } from '../../utils/currency';
interface ContactsImportViewProps {
  contactType: 'CUSTOMER' | 'SUPPLIER';
  onOpenJournalEntry?: (entryId: string, label?: string) => void;
}

interface PreviewRow {
  row_number: number;
  name: string;
  phone: string;
  address: string;
  opening_balance: string;
  direction: 'DEBIT' | 'CREDIT';
  currency: 'IQD' | 'USD';
  branch_id: string | null;
  branch_name: string;
  notes: string;
  status: 'READY' | 'DUPLICATE' | 'ERROR';
  error_reason: string;
  duplicate_source: 'FILE' | 'SYSTEM' | null;
  existing_contact_id: string | null;
  existing_contact_code: string | null;
  existing_contact_name: string | null;
  duplicate_action: 'SKIP' | 'UPDATE' | null;
}

interface PreviewResponse {
  contact_type: 'CUSTOMER' | 'SUPPLIER';
  opening_date: string;
  filename: string;
  summary: {
    total_rows: number;
    ready_count: number;
    duplicate_count: number;
    error_count: number;
    totals_by_currency: {
      IQD: { debit: string; credit: string; net: string };
      USD: { debit: string; credit: string; net: string };
    };
  };
  rows: PreviewRow[];
}

interface ImportBatchItem {
  id: string;
  batch_number: string;
  contact_type: string;
  opening_date: string;
  filename: string;
  status: 'COMMITTED' | 'ROLLED_BACK';
  total_rows: number;
  created_count: number;
  updated_count: number;
  skipped_count: number;
  error_count: number;
  total_debit_iqd: string;
  total_credit_iqd: string;
  total_debit_usd: string;
  total_credit_usd: string;
  journal_entry_iqd_id: string | null;
  journal_entry_iqd_number: string | null;
  journal_entry_usd_id: string | null;
  journal_entry_usd_number: string | null;
  created_by_name: string | null;
  created_at: string;
  rolled_back_by_name: string | null;
  rolled_back_at: string | null;
  rollback_reason: string;
}

export const ContactsImportView: React.FC<ContactsImportViewProps> = ({
  contactType,
  onOpenJournalEntry,
}) => {
  const { t } = useI18n();
  const { hasPermission } = useAuth();
  const canImport = hasPermission('contacts.import');
  const canRollback = hasPermission('contacts.import_rollback');
  const isCustomer = contactType === 'CUSTOMER';

  const [openingDate, setOpeningDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [batches, setBatches] = useState<ImportBatchItem[]>([]);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [rollbackTarget, setRollbackTarget] = useState<ImportBatchItem | null>(null);
  const [rollbackReason, setRollbackReason] = useState('');
  const [rollingBack, setRollingBack] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadBatches = useCallback(async () => {
    try {
      const list = await apiRequest<ImportBatchItem[]>(
        `/api/v1/contacts/import/batches/?contact_type=${contactType}`
      );
      setBatches(list);
    } catch {
      // ignore if user only has partial access
    }
  }, [contactType]);

  useEffect(() => {
    void loadBatches();
  }, [loadBatches]);

  const handleDownloadTemplate = (fmt: 'xlsx' | 'csv') => {
    window.open(
      `/api/v1/contacts/import/template/?contact_type=${contactType}&file_format=${fmt}`,
      '_blank',
      'noopener,noreferrer'
    );
  };

  const handlePreview = async () => {
    if (!selectedFile) {
      setError(t('contactsImport.selectFileFirst'));
      return;
    }
    setLoadingPreview(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const fd = new FormData();
      fd.append('file', selectedFile);
      fd.append('contact_type', contactType);
      fd.append('opening_date', openingDate);
      const res = await apiUpload<PreviewResponse>('/api/v1/contacts/import/preview/', fd);
      setPreview(res);
      setRows(res.rows);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleDuplicateActionChange = (rowNumber: number, action: 'SKIP' | 'UPDATE') => {
    setRows((prev) =>
      prev.map((r) => (r.row_number === rowNumber ? { ...r, duplicate_action: action } : r))
    );
  };

  const handleCommit = async (allowSkipErrors: boolean) => {
    if (!preview) return;
    setCommitting(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const batch = await apiRequest<ImportBatchItem>('/api/v1/contacts/import/commit/', {
        method: 'POST',
        body: {
          contact_type: contactType,
          opening_date: openingDate,
          filename: preview.filename,
          rows,
          allow_skip_errors: allowSkipErrors,
        },
      });
      setSuccessMsg(
        t('contactsImport.commitSuccess', {
          batch: batch.batch_number,
          created: String(batch.created_count),
          updated: String(batch.updated_count),
          skipped: String(batch.skipped_count + batch.error_count),
        })
      );
      setPreview(null);
      setRows([]);
      setSelectedFile(null);
      await loadBatches();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setCommitting(false);
    }
  };

  const handleConfirmRollback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rollbackTarget) return;
    setRollingBack(true);
    setError(null);
    try {
      await apiRequest(`/api/v1/contacts/import/batches/${rollbackTarget.id}/rollback/`, {
        method: 'POST',
        body: { reason: rollbackReason.trim() || t('contactsImport.defaultRollbackReason') },
      });
      setSuccessMsg(t('contactsImport.rollbackSuccess', { batch: rollbackTarget.batch_number }));
      setRollbackTarget(null);
      setRollbackReason('');
      await loadBatches();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setRollingBack(false);
    }
  };

  const dirLabel = (d: 'DEBIT' | 'CREDIT') =>
    d === 'DEBIT' ? t('contactsImport.dirDebit') : t('contactsImport.dirCredit');

  return (
    <div className="sales-pro-view" data-testid="contacts-import-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#0d9488' }}>
            <FileSpreadsheet size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">
              {isCustomer ? t('contactsImport.customersTitle') : t('contactsImport.suppliersTitle')}
            </h1>
            <p className="card-subtitle" style={{ marginTop: 2, whiteSpace: 'normal', lineHeight: 1.6 }}>
              {t('contactsImport.subtitle')}
            </p>
          </div>
        </div>
        {canImport && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-ref-outline"
              onClick={() => handleDownloadTemplate('xlsx')}
              data-testid="download-template-xlsx"
            >
              <Download size={15} /> {t('contactsImport.downloadXlsx')}
            </button>
            <button
              type="button"
              className="btn-ref-outline"
              onClick={() => handleDownloadTemplate('csv')}
              data-testid="download-template-csv"
            >
              <Download size={15} /> {t('contactsImport.downloadCsv')}
            </button>
          </div>
        )}
      </div>

      <div className="settings-pro-section-card settings-pro-section-body">
        {error && (
          <div className="alert alert-error" style={{ marginBottom: 12 }}>
            {error}
          </div>
        )}
        {void successMsg}

        {!canImport ? (
          <div className="alert alert-gold">{t('common.accessDenied')}</div>
        ) : (
          <div className="form-grid" style={{ alignItems: 'end' }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('contactsImport.openingDate')}</label>
              <DateField value={openingDate} onChange={setOpeningDate} testId="import-opening-date" />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('contactsImport.fileLabel')}</label>
              <input
                ref={fileInputRef}
                type="file"
                hidden
                accept=".xlsx,.csv"
                onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
              />
              <button
                type="button"
                className="btn-ref-outline"
                style={{ width: '100%', justifyContent: 'space-between', minHeight: 40 }}
                onClick={() => fileInputRef.current?.click()}
                data-testid="import-choose-file-btn"
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {selectedFile ? selectedFile.name : t('contactsImport.fileLabel')}
                </span>
                <Upload size={15} color="#0d9488" style={{ flexShrink: 0 }} />
              </button>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn-ref-teal"
                disabled={loadingPreview || !selectedFile}
                onClick={() => void handlePreview()}
                data-testid="preview-import-btn"
              >
                <Upload size={15} /> {loadingPreview ? t('common.loading') : t('contactsImport.previewBtn')}
              </button>
              {preview && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setPreview(null);
                    setRows([]);
                  }}
                >
                  {t('common.cancel')}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Preview Summary & Rows */}
      {preview && (
        <div className="ref-card">
          <div className="kpi-grid" style={{ marginBottom: 16 }}>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#059669' }}><CheckCircle2 size={18} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('contactsImport.readyRows')}</div>
                <div className="kpi-value" dir="ltr">{preview.summary.ready_count} / {preview.summary.total_rows}</div>
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#d97706' }}><AlertTriangle size={18} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('contactsImport.duplicateRows')}</div>
                <div className="kpi-value" dir="ltr">{preview.summary.duplicate_count}</div>
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#dc2626' }}><XCircle size={18} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('contactsImport.errorRows')}</div>
                <div className="kpi-value" dir="ltr">{preview.summary.error_count}</div>
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#2563eb' }}><BookOpen size={18} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('contactsImport.totalsBeforeCommit')} ({t('common.iqdShort')})</div>
                <div className="card-subtitle" dir="ltr" style={{ fontWeight: 700 }}>
                  {t('contactsImport.debit')}: {formatDecimalString(preview.summary.totals_by_currency.IQD.debit, true)} |{' '}
                  {t('contactsImport.credit')}: {formatDecimalString(preview.summary.totals_by_currency.IQD.credit, true)}
                </div>
                {(Number(preview.summary.totals_by_currency.USD.debit) > 0 ||
                  Number(preview.summary.totals_by_currency.USD.credit) > 0) && (
                  <div className="card-subtitle" dir="ltr">
                    USD — {t('contactsImport.debit')}: ${formatDecimalString(preview.summary.totals_by_currency.USD.debit, true)} |{' '}
                    {t('contactsImport.credit')}: ${formatDecimalString(preview.summary.totals_by_currency.USD.credit, true)}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="table-wrap desktop-table-only">
            <table className="navy-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>{t('contactsImport.col.name')}</th>
                  <th>{t('contactsImport.col.phone')}</th>
                  <th>{t('contactsImport.col.balance')}</th>
                  <th>{t('contactsImport.col.direction')}</th>
                  <th>{t('contactsImport.col.currency')}</th>
                  <th>{t('contactsImport.col.status')}</th>
                  <th>{t('contactsImport.col.actionOrReason')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.row_number}>
                    <td dir="ltr">{r.row_number}</td>
                    <td style={{ fontWeight: 700 }}>{r.name || '—'}</td>
                    <td dir="ltr">{r.phone || '—'}</td>
                    <td dir="ltr" className="num-cell">{formatDecimalString(r.opening_balance, true)}</td>
                    <td>{dirLabel(r.direction)}</td>
                    <td dir="ltr">{currencySymbol(r.currency)}</td>
                    <td>
                      <span
                        className={`status-pill ${
                          r.status === 'READY'
                            ? 'status-active'
                            : r.status === 'DUPLICATE'
                            ? 'status-draft'
                            : 'status-inactive'
                        }`}
                      >
                        {t(`contactsImport.status.${r.status}`)}
                      </span>
                    </td>
                    <td>
                      {r.status === 'DUPLICATE' && r.duplicate_source === 'SYSTEM' ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <small style={{ color: '#92400e' }}>{r.error_reason}</small>
                          <select
                            className="select"
                            value={r.duplicate_action || 'SKIP'}
                            onChange={(e) =>
                              handleDuplicateActionChange(r.row_number, e.target.value as 'SKIP' | 'UPDATE')
                            }
                          >
                            <option value="SKIP">{t('contactsImport.dupSkip')}</option>
                            <option value="UPDATE">{t('contactsImport.dupUpdateNoBalance')}</option>
                          </select>
                        </div>
                      ) : (
                        <span style={{ color: r.status === 'ERROR' ? '#dc2626' : '#475569', fontSize: 12 }}>
                          {r.error_reason || '—'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="mobile-cards-list">
            {rows.map((r) => (
              <div key={r.row_number} className="mobile-data-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <strong>#{r.row_number} — {r.name || '—'}</strong>
                  <span className={`status-pill ${r.status === 'READY' ? 'status-active' : r.status === 'DUPLICATE' ? 'status-draft' : 'status-inactive'}`}>
                    {t(`contactsImport.status.${r.status}`)}
                  </span>
                </div>
                <div className="card-subtitle" dir="ltr">
                  {formatDecimalString(r.opening_balance, true)} {currencySymbol(r.currency)} ({dirLabel(r.direction)})
                </div>
                {r.error_reason && <div style={{ color: '#b45309', fontSize: 12, marginTop: 4 }}>{r.error_reason}</div>}
                {r.status === 'DUPLICATE' && r.duplicate_source === 'SYSTEM' && (
                  <select
                    className="select"
                    style={{ marginTop: 8, width: '100%' }}
                    value={r.duplicate_action || 'SKIP'}
                    onChange={(e) =>
                      handleDuplicateActionChange(r.row_number, e.target.value as 'SKIP' | 'UPDATE')
                    }
                  >
                    <option value="SKIP">{t('contactsImport.dupSkip')}</option>
                    <option value="UPDATE">{t('contactsImport.dupUpdateNoBalance')}</option>
                  </select>
                )}
              </div>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 16 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={committing}
              onClick={() => void handleCommit(true)}
              data-testid="commit-valid-import-btn"
            >
              <CheckCircle2 size={15} /> {committing ? t('common.loading') : t('contactsImport.commitValidBtn')}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={committing}
              onClick={() => {
                setPreview(null);
                setRows([]);
              }}
            >
              {t('contactsImport.cancelAllBtn')}
            </button>
          </div>
        </div>
      )}

      {/* Batch History & Rollback */}
      <div className="ref-card">
        <div className="ref-card-header">
          <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <History size={17} /> {t('contactsImport.batchesTitle')}
          </h3>
        </div>
        {batches.length === 0 ? (
          <p className="card-subtitle">{t('contactsImport.noBatches')}</p>
        ) : (
          <>
            <div className="table-wrap desktop-table-only">
              <table className="navy-table">
                <thead>
                  <tr>
                    <th>{t('contactsImport.batchNumber')}</th>
                    <th>{t('contactsImport.openingDate')}</th>
                    <th>{t('contactsImport.importedBy')}</th>
                    <th>{t('contactsImport.rowsSummary')}</th>
                    <th>{t('contactsImport.totals')} ({t('common.iqdShort')})</th>
                    <th>{t('contactsImport.col.status')}</th>
                    <th className="col-actions">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {batches.map((b) => (
                    <tr key={b.id}>
                      <td><span className="pill-doc" dir="ltr">{b.batch_number}</span></td>
                      <td dir="ltr">{b.opening_date}</td>
                      <td>{b.created_by_name || '—'}</td>
                      <td dir="ltr">+{b.created_count} / ~{b.updated_count} / -{b.skipped_count + b.error_count}</td>
                      <td className="num-cell">
                        {t('contactsImport.debit')} {formatDecimalString(b.total_debit_iqd, true)} / {t('contactsImport.credit')} {formatDecimalString(b.total_credit_iqd, true)}
                      </td>
                      <td>
                        <span className={`status-pill ${b.status === 'COMMITTED' ? 'status-active' : 'status-inactive'}`}>
                          {t(`contactsImport.batchStatus.${b.status}`)}
                        </span>
                      </td>
                      <td className="col-actions">
                        <RowActions
                          actions={[
                            {
                              key: 'je-iqd',
                              label: `${t('contactsImport.openEntry')} (${b.journal_entry_iqd_number || ''})`,
                              icon: <BookOpen size={14} />,
                              tone: 'blue',
                              hidden: !b.journal_entry_iqd_id || !onOpenJournalEntry,
                              onClick: () => {
                                if (b.journal_entry_iqd_id) {
                                  onOpenJournalEntry?.(b.journal_entry_iqd_id, b.journal_entry_iqd_number || undefined);
                                }
                              },
                            },
                            {
                              key: 'rollback',
                              label: t('contactsImport.rollbackBtn'),
                              icon: <RotateCcw size={14} />,
                              tone: 'red',
                              hidden: !canRollback || b.status !== 'COMMITTED',
                              onClick: () => {
                                setRollbackTarget(b);
                                setRollbackReason('');
                              },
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
              {batches.map((b) => (
                <div key={b.id} className="mobile-data-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="pill-doc" dir="ltr">{b.batch_number}</span>
                    <span className={`status-pill ${b.status === 'COMMITTED' ? 'status-active' : 'status-inactive'}`}>
                      {t(`contactsImport.batchStatus.${b.status}`)}
                    </span>
                  </div>
                  <div className="card-subtitle" style={{ marginTop: 6 }}>
                    {b.opening_date} · {b.created_by_name || '—'} · +{b.created_count}
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                    {b.journal_entry_iqd_id && onOpenJournalEntry && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ flex: 1 }}
                        onClick={() => onOpenJournalEntry(b.journal_entry_iqd_id!, b.journal_entry_iqd_number || undefined)}
                      >
                        <BookOpen size={14} /> {t('contactsImport.openEntry')}
                      </button>
                    )}
                    {canRollback && b.status === 'COMMITTED' && (
                      <button
                        type="button"
                        className="btn btn-danger"
                        style={{ flex: 1 }}
                        onClick={() => {
                          setRollbackTarget(b);
                          setRollbackReason('');
                        }}
                      >
                        <RotateCcw size={14} /> {t('contactsImport.rollbackBtn')}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Rollback Modal */}
      {rollbackTarget && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: 460 }}>
            <h3 className="card-title">{t('contactsImport.rollbackTitle')} ({rollbackTarget.batch_number})</h3>
            <p className="card-subtitle" style={{ marginBottom: 12 }}>
              {t('contactsImport.rollbackHint')}
            </p>
            <form onSubmit={handleConfirmRollback} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field">
                <label className="field-label">{t('contactsImport.rollbackReason')}</label>
                <input
                  className="input"
                  value={rollbackReason}
                  onChange={(e) => setRollbackReason(e.target.value)}
                  required
                />
              </div>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setRollbackTarget(null)}>
                  {t('common.cancel')}
                </button>
                <button type="submit" className="btn btn-danger" disabled={rollingBack}>
                  {rollingBack ? t('common.loading') : t('contactsImport.confirmRollback')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
