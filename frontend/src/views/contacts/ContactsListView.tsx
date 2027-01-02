import React, { useCallback, useEffect, useState } from 'react';
import {
  Banknote,
  BookOpen,
  Coins,
  Eye,
  FileText,
  Pencil,
  Plus,
  Power,
  Search,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { ContactItem } from '../../api/types';
import { ConfirmActionDialog, type ConfirmActionConfig } from '../../components/ConfirmActionDialog';
import { DateField } from '../../components/DateField';
import { ListPagination, useListPagination } from '../../components/ListPagination';
import { MoneyInput } from '../../components/MoneyInput';
import { RowActions } from '../../components/RowActions';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { exportTableToExcel, printTableReport } from '../../utils/tableExport';
import { formatDecimalString } from '../accounting/formatters';

interface ContactsListViewProps {
  contactType: 'CUSTOMER' | 'SUPPLIER';
  onOpenCard: (contactId: string, contactName: string) => void;
  onOpenStatement: (contactId: string, contactName: string) => void;
  onOpenJournalEntry?: (entryId: string, label?: string) => void;
}

interface ContactsListResponse {
  summary: {
    count: number;
    total_balance_iqd: string;
    total_balance_usd: string;
  };
  contacts: ContactItem[];
}

export const ContactsListView: React.FC<ContactsListViewProps> = ({
  contactType,
  onOpenCard,
  onOpenStatement,
  onOpenJournalEntry,
}) => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('contacts.manage');
  const canOpening = hasPermission('contacts.opening_balance');

  const isCustomer = contactType === 'CUSTOMER';
  const [data, setData] = useState<ContactsListResponse | null>(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmCfg, setConfirmCfg] = useState<ConfirmActionConfig | null>(null);

  // Add / Edit Contact Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ContactItem | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [creditLimit, setCreditLimit] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Opening Balance Modal
  const [openingTarget, setOpeningTarget] = useState<ContactItem | null>(null);
  const [openingAmount, setOpeningAmount] = useState('');
  const [openingCurrency, setOpeningCurrency] = useState<'IQD' | 'USD'>('IQD');
  const [openingDate, setOpeningDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [openingNotes, setOpeningNotes] = useState('');
  const [openingError, setOpeningError] = useState<string | null>(null);

  const loadContacts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ contact_type: contactType });
      if (search.trim()) qs.set('search', search.trim());
      setData(await apiRequest<ContactsListResponse>(`/api/v1/contacts/?${qs.toString()}`));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [contactType, search, t]);

  useEffect(() => {
    void loadContacts();
  }, [loadContacts, session?.active_company?.id, session?.active_branch?.id]);

  const openAdd = () => {
    setEditing(null);
    setName('');
    setPhone('');
    setAddress('');
    setCreditLimit('');
    setNotes('');
    setModalError(null);
    setModalOpen(true);
  };

  const openEdit = (c: ContactItem) => {
    setEditing(c);
    setName(c.name);
    setPhone(c.phone);
    setAddress(c.address);
    setCreditLimit(c.credit_limit_iqd ?? '');
    setNotes(c.notes);
    setModalError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setModalError(null);
    try {
      const payload = {
        contact_type: contactType,
        name: name.trim(),
        phone: phone.trim(),
        address: address.trim(),
        credit_limit_iqd: creditLimit.trim() || null,
        notes: notes.trim(),
      };
      if (editing) {
        await apiRequest(`/api/v1/contacts/${editing.id}/`, { method: 'PATCH', body: payload });
      } else {
        await apiRequest('/api/v1/contacts/', { method: 'POST', body: payload });
      }
      setModalOpen(false);
      await loadContacts();
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const handlePostOpening = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!openingTarget) return;
    setSaving(true);
    setOpeningError(null);
    try {
      await apiRequest(`/api/v1/contacts/${openingTarget.id}/opening-balance/`, {
        method: 'POST',
        body: {
          amount: openingAmount.trim(),
          currency: openingCurrency,
          entry_date: openingDate,
          notes: openingNotes.trim(),
        },
      });
      setOpeningTarget(null);
      setOpeningAmount('');
      setOpeningNotes('');
      await loadContacts();
    } catch (err) {
      setOpeningError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const contacts = data?.contacts ?? [];
  const pagination = useListPagination(contacts, 25);
  const title = isCustomer ? t('contacts.customersTitle') : t('contacts.suppliersTitle');

  const handleExport = (mode: 'excel' | 'print') => {
    const headers = [
      t('contacts.code'),
      t('contacts.name'),
      t('contacts.phone'),
      ...(isCustomer ? [t('contacts.creditLimit')] : []),
      t('contacts.balanceIqd'),
      t('contacts.status'),
    ];
    const rows = contacts.map((c) => [
      c.code,
      c.name,
      c.phone,
      ...(isCustomer ? [c.credit_limit_iqd ?? t('contacts.unlimited')] : []),
      c.balance_iqd,
      c.is_active ? t('settings.branchesSection.active') : t('settings.branchesSection.inactive'),
    ]);
    if (mode === 'excel') exportTableToExcel(`ledar-${contactType.toLowerCase()}s.csv`, headers, rows);
    else printTableReport(title, session?.active_company?.name ?? t('brand.name'), headers, rows, dir);
  };

  return (
    <div data-testid={isCustomer ? 'contacts-customers-view' : 'contacts-suppliers-view'}>
      <div className="ref-page-header">
        <div>
          <h1 className="ref-page-title">{title}</h1>
          <p className="card-subtitle" style={{ marginTop: 4 }}>{session?.active_company?.name}</p>
        </div>
        <div className="ref-toolbar">
          <div className="topbar-search">
            <Search size={15} className="topbar-search-icon" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('contacts.searchPlaceholder')}
              style={{ width: 210, backgroundColor: '#ffffff' }}
              data-testid="contacts-search-input"
            />
          </div>
          <TableToolbarActions
            onExportExcel={() => handleExport('excel')}
            onPrintPdf={() => handleExport('print')}
            testIdPrefix={isCustomer ? 'customers' : 'suppliers'}
          />
          {canManage && (
            <button
              type="button"
              className="btn-ref-teal"
              onClick={openAdd}
              data-testid="add-contact-btn"
            >
              <Plus size={16} />
              <span>{isCustomer ? t('contacts.addCustomer') : t('contacts.addSupplier')}</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="kpi-grid-4">
        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('contacts.kpiCount')}</div>
            <div className="kpi-value" dir="ltr">{data?.summary.count ?? 0}</div>
          </div>
          <span className="kpi-icon-box kpi-icon-navy"><Users size={20} /></span>
        </div>
        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('contacts.kpiTotalIqd')}</div>
            <div className="kpi-value" dir="ltr" data-testid="contacts-total-iqd">
              {formatDecimalString(data?.summary.total_balance_iqd ?? '0', true)} {t('common.iqdShort')}
            </div>
          </div>
          <span className={`kpi-icon-box ${isCustomer ? 'kpi-icon-green' : 'kpi-icon-amber'}`}>
            <Wallet size={20} />
          </span>
        </div>
        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('contacts.kpiTotalUsd')}</div>
            <div className="kpi-value" dir="ltr">
              ${formatDecimalString(data?.summary.total_balance_usd ?? '0', true)}
            </div>
          </div>
          <span className="kpi-icon-box kpi-icon-blue"><Coins size={20} /></span>
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}

      {/* Contacts Table */}
      <div className="ref-card">
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th className="col-hide-sm">{t('contacts.code')}</th>
                <th>{t('contacts.name')}</th>
                <th className="col-hide-sm">{t('contacts.phone')}</th>
                <th className="col-hide-md">{t('contacts.address')}</th>
                <th className="col-hide-sm">{t('contacts.creditLimit')}</th>
                <th>{t('contacts.balanceIqd')}</th>
                <th className="col-hide-sm">{t('contacts.status')}</th>
                <th className="col-actions">{t('tableActions.column')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 24 }}>{t('common.loading')}</td></tr>
              ) : contacts.length === 0 ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>{t('common.noData')}</td></tr>
              ) : (
                contacts.map((c) => (
                  <tr
                    key={c.id}
                    className="clickable-row"
                    onClick={() => onOpenCard(c.id, c.name)}
                    data-testid={`contact-row-${c.code}`}
                  >
                    <td dir="ltr" className="num-cell col-hide-sm">
                      <span className="pill-doc">{c.code}</span>
                    </td>
                    <td>
                      <div style={{ fontWeight: 700, color: '#0b2142' }}>{c.name}</div>
                      {c.phone && <div className="col-hide-md" style={{ fontSize: 11.5, color: '#64748b' }} dir="ltr">{c.phone}</div>}
                    </td>
                    <td dir="ltr" className="col-hide-sm">{c.phone || '—'}</td>
                    <td className="col-hide-md">{c.address || '—'}</td>
                    <td dir="ltr" className="num-cell col-hide-sm">
                      {c.credit_limit_iqd ? formatDecimalString(c.credit_limit_iqd, true) : t('contacts.unlimited')}
                    </td>
                    <td
                      dir="ltr"
                      className="num-cell"
                      style={{
                        fontWeight: 800,
                        color:
                          Number(c.balance_iqd) < 0
                            ? '#2563eb'
                            : Number(c.balance_iqd) > 0
                            ? isCustomer
                              ? '#0d9488'
                              : '#dc2626'
                            : '#0b2142',
                      }}
                      data-testid={`contact-balance-${c.code}`}
                    >
                      {formatDecimalString(String(Math.abs(Number(c.balance_iqd))), true)} {t('common.iqdShort')}
                      {Number(c.balance_iqd) < 0 && (
                        <div style={{ fontSize: 11, fontWeight: 700, color: '#2563eb' }}>
                          {isCustomer ? t('contacts.advanceCreditCustomer') : t('contacts.advanceCreditSupplier')}
                        </div>
                      )}
                      {Number(c.balance_usd) !== 0 && (
                        <div style={{ fontSize: 11.5, color: '#2563eb' }}>
                          ${formatDecimalString(String(Math.abs(Number(c.balance_usd))), true)}
                        </div>
                      )}
                    </td>
                    <td className="col-hide-sm">
                      <span className={`pill-badge ${c.is_active ? 'pill-green' : 'pill-red'}`}>
                        {c.is_active ? t('settings.branchesSection.active') : t('settings.branchesSection.inactive')}
                      </span>
                    </td>
                    <td className="col-actions">
                      <RowActions
                        rowTestId={c.code}
                        actions={[
                          {
                            key: 'card',
                            label: t('contacts.viewCard'),
                            icon: <Eye size={14} />,
                            tone: 'navy',
                            onClick: () => onOpenCard(c.id, c.name),
                          },
                          {
                            key: 'statement',
                            label: t('contacts.viewStatement'),
                            icon: <FileText size={14} />,
                            tone: 'teal',
                            onClick: () => onOpenStatement(c.id, c.name),
                          },
                          {
                            key: 'edit',
                            label: t('tableActions.edit'),
                            icon: <Pencil size={14} />,
                            tone: 'blue',
                            hidden: !canManage,
                            onClick: () => openEdit(c),
                          },
                          {
                            key: 'opening',
                            label: t('contacts.openingBalance'),
                            icon: <Banknote size={14} />,
                            tone: 'teal',
                            hidden: !canOpening || c.has_opening_balance,
                            onClick: () => {
                              setOpeningTarget(c);
                              setOpeningAmount('');
                              setOpeningError(null);
                            },
                          },
                          {
                            key: 'openingJe',
                            label: t('tableActions.openJournal'),
                            icon: <BookOpen size={14} />,
                            tone: 'green',
                            hidden: !c.opening_journal_entry_id,
                            onClick: () =>
                              c.opening_journal_entry_id &&
                              onOpenJournalEntry?.(c.opening_journal_entry_id, c.opening_journal_entry_number ?? undefined),
                          },
                          {
                            key: 'toggle',
                            label: c.is_active ? t('tableActions.deactivate') : t('tableActions.activate'),
                            icon: <Power size={14} />,
                            tone: 'amber',
                            hidden: !canManage,
                            onClick: () =>
                              setConfirmCfg({
                                title: t('tableActions.confirmToggleTitle'),
                                targetName: `${c.code} — ${c.name}`,
                                impact: t('tableActions.impactToggleProduct'),
                                confirmLabel: c.is_active ? t('tableActions.deactivate') : t('tableActions.activate'),
                                tone: 'warning',
                                showReason: true,
                                onConfirm: async (reason) => {
                                  await apiRequest(`/api/v1/contacts/${c.id}/`, {
                                    method: 'PATCH',
                                    body: { is_active: !c.is_active, reason },
                                  });
                                  await loadContacts();
                                },
                              }),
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
          ) : contacts.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 20, color: '#64748b' }}>{t('common.noData')}</div>
          ) : (
            pagination.pageItems.map((c) => (
              <div key={`mob-${c.id}`} className="mobile-data-card" onClick={() => onOpenCard(c.id, c.name)}>
                <div className="mobile-card-top">
                  <span className="pill-doc" dir="ltr">{c.code}</span>
                  <span className={`pill-badge ${c.is_active ? 'pill-green' : 'pill-red'}`}>
                    {c.is_active ? t('settings.branchesSection.active') : t('settings.branchesSection.inactive')}
                  </span>
                </div>
                <div className="mobile-card-title">{c.name}</div>
                <div className="mobile-card-grid">
                  <div><span>{t('contacts.phone')}</span><strong dir="ltr">{c.phone || '—'}</strong></div>
                  <div>
                    <span>{t('contacts.balanceIqd')}</span>
                    <strong dir="ltr" style={{ color: Number(c.balance_iqd) > 0 ? (isCustomer ? '#0d9488' : '#dc2626') : '#0b2142' }}>
                      {formatDecimalString(String(Math.abs(Number(c.balance_iqd))), true)} {t('common.iqdShort')}
                    </strong>
                  </div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }} onClick={(e) => e.stopPropagation()}>
                  <RowActions
                    rowTestId={`mob-${c.code}`}
                    actions={[
                      { key: 'card', label: t('contacts.viewCard'), icon: <Eye size={14} />, tone: 'navy', onClick: () => onOpenCard(c.id, c.name) },
                      { key: 'statement', label: t('contacts.viewStatement'), icon: <FileText size={14} />, tone: 'teal', onClick: () => onOpenStatement(c.id, c.name) },
                      { key: 'edit', label: t('tableActions.edit'), icon: <Pencil size={14} />, tone: 'blue', hidden: !canManage, onClick: () => openEdit(c) },
                      { key: 'opening', label: t('contacts.openingBalance'), icon: <Banknote size={14} />, tone: 'teal', hidden: !canOpening || c.has_opening_balance, onClick: () => { setOpeningTarget(c); setOpeningAmount(''); setOpeningError(null); } },
                    ]}
                  />
                </div>
              </div>
            ))
          )}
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
          testId={`contacts-${contactType.toLowerCase()}-pagination`}
        />
      </div>

      {/* Add/Edit Modal */}
      {modalOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" data-testid="contact-modal" onClick={() => setModalOpen(false)}>
          <div className="modal-card" style={{ maxWidth: 500 }} onClick={(e) => e.stopPropagation()}>
            <div className="ledar-modal-header">
              <h2 className="card-title" style={{ margin: 0 }}>
                {editing ? t('contacts.editContact') : isCustomer ? t('contacts.addCustomer') : t('contacts.addSupplier')}
              </h2>
              <button
                type="button"
                className="topbar-mini-btn"
                onClick={() => setModalOpen(false)}
                aria-label={t('common.cancel')}
                data-testid="contact-modal-close"
              >
                <X size={16} />
              </button>
            </div>
            {modalError && <div className="alert alert-error" style={{ marginBottom: 12 }}>{modalError}</div>}
            <form onSubmit={handleSave} className="auth-form">
              <div className="field">
                <label className="field-label">{t('contacts.name')} *</label>
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
              </div>
              <div className="form-grid">
                <div className="field">
                  <label className="field-label">{t('contacts.phone')}</label>
                  <input className="input" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} />
                </div>
                <div className="field">
                  <label className="field-label">{t('contacts.creditLimit')}</label>
                  <MoneyInput className="input" currency="IQD" value={creditLimit} onValueChange={setCreditLimit} />
                </div>
              </div>
              <div className="field">
                <label className="field-label">{t('contacts.address')}</label>
                <input className="input" value={address} onChange={(e) => setAddress(e.target.value)} />
              </div>
              <div className="field">
                <label className="field-label">{t('contacts.notes')}</label>
                <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
              </div>
              <div className="modal-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>{t('common.cancel')}</button>
                <button type="submit" className="btn-ref-teal" disabled={saving}>{t('common.save')}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Opening Balance Modal */}
      {openingTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" data-testid="opening-balance-modal" onClick={() => setOpeningTarget(null)}>
          <div className="modal-card" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div className="ledar-modal-header">
              <h2 className="card-title" style={{ margin: 0 }}>
                {t('contacts.openingBalance')} — {openingTarget.name}
              </h2>
              <button
                type="button"
                className="topbar-mini-btn"
                onClick={() => setOpeningTarget(null)}
                aria-label={t('common.cancel')}
                data-testid="opening-modal-close"
              >
                <X size={16} />
              </button>
            </div>
            <p className="card-subtitle" style={{ marginBottom: 14 }}>{t('contacts.openingBalanceHint')}</p>
            {openingError && <div className="alert alert-error" style={{ marginBottom: 12 }}>{openingError}</div>}
            <form onSubmit={handlePostOpening} className="auth-form">
              <div className="form-grid">
                <div className="field">
                  <label className="field-label">{t('contacts.openingAmount')} *</label>
                  <MoneyInput className="input" currency={openingCurrency} value={openingAmount} onValueChange={setOpeningAmount} required />
                </div>
                <div className="field">
                  <label className="field-label">{t('accounting.entry.currency')}</label>
                  <select className="select" value={openingCurrency} onChange={(e) => setOpeningCurrency(e.target.value as 'IQD' | 'USD')}>
                    <option value="IQD">{t('common.iqdShort')}</option>
                    <option value="USD">$</option>
                  </select>
                </div>
              </div>
              <div className="field">
                <label className="field-label">{t('accounting.entry.date')}</label>
                <DateField value={openingDate} onChange={setOpeningDate} testId="opening-date-input" />
              </div>
              <div className="field">
                <label className="field-label">{t('contacts.notes')}</label>
                <input className="input" value={openingNotes} onChange={(e) => setOpeningNotes(e.target.value)} />
              </div>
              <div className="modal-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setOpeningTarget(null)}>{t('common.cancel')}</button>
                <button type="submit" className="btn-ref-teal" disabled={saving}>{t('common.save')}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmActionDialog config={confirmCfg} onClose={() => setConfirmCfg(null)} />
    </div>
  );
};
