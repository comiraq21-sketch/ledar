import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Banknote, Calendar, FileText, MapPin, Pencil, Phone, Power, ShieldCheck, Wallet } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { ContactItem, DebtRowItem, DebtsOverviewResponse } from '../../api/types';
import { ConfirmActionDialog, type ConfirmActionConfig } from '../../components/ConfirmActionDialog';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { formatDecimalString } from '../accounting/formatters';

interface ContactCardViewProps {
  contactId: string;
  onBack: () => void;
  onOpenStatement: (contactId: string, contactName: string) => void;
  onOpenDocument?: (linkType: 'invoice' | 'pinvoice' | 'entry', docId: string, docNumber: string) => void;
}

export const ContactCardView: React.FC<ContactCardViewProps> = ({
  contactId,
  onBack,
  onOpenStatement,
  onOpenDocument,
}) => {
  const { t } = useI18n();
  const { hasPermission } = useAuth();
  const canManage = hasPermission('contacts.manage');
  const canOpening = hasPermission('contacts.opening_balance');

  const [contact, setContact] = useState<ContactItem | null>(null);
  const [debtInfo, setDebtInfo] = useState<DebtRowItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmCfg, setConfirmCfg] = useState<ConfirmActionConfig | null>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [creditLimit, setCreditLimit] = useState('');
  const [notes, setNotes] = useState('');

  const [openingOpen, setOpeningOpen] = useState(false);
  const [openingAmount, setOpeningAmount] = useState('');
  const [openingDate, setOpeningDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [saving, setSaving] = useState(false);

  const loadCard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [c, debts] = await Promise.all([
        apiRequest<ContactItem>(`/api/v1/contacts/${contactId}/`),
        apiRequest<DebtsOverviewResponse>('/api/v1/contacts/debts/'),
      ]);
      setContact(c);
      setDebtInfo(debts.debts.find((d) => d.contact_id === c.id) ?? null);
      setName(c.name);
      setPhone(c.phone);
      setAddress(c.address);
      setCreditLimit(c.credit_limit_iqd ?? '');
      setNotes(c.notes);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [contactId, t]);

  useEffect(() => {
    void loadCard();
  }, [loadCard]);

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contact) return;
    setSaving(true);
    setError(null);
    try {
      await apiRequest(`/api/v1/contacts/${contact.id}/`, {
        method: 'PATCH',
        body: {
          name: name.trim(),
          phone: phone.trim(),
          address: address.trim(),
          credit_limit_iqd: creditLimit.trim() || null,
          notes: notes.trim(),
        },
      });
      setEditOpen(false);
      await loadCard();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const handlePostOpening = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contact) return;
    setSaving(true);
    setError(null);
    try {
      await apiRequest(`/api/v1/contacts/${contact.id}/opening-balance/`, {
        method: 'POST',
        body: { amount: openingAmount.trim(), currency: 'IQD', entry_date: openingDate },
      });
      setOpeningOpen(false);
      setOpeningAmount('');
      await loadCard();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="ref-card ref-card-pad">{t('common.loading')}</div>;
  if (!contact) return <div className="ref-card ref-card-pad alert alert-error">{error ?? t('common.error')}</div>;

  return (
    <div data-testid="contact-card-view">
      <div className="ref-page-header">
        <div>
          <div className="ref-page-title-row">
            <h1 className="ref-page-title">{contact.name}</h1>
            <span className="pill-doc" dir="ltr">{contact.code}</span>
            <span className={`pill-badge ${contact.contact_type === 'CUSTOMER' ? 'pill-blue' : 'pill-amber'}`}>
              {contact.contact_type === 'CUSTOMER' ? t('contacts.debts.customer') : t('contacts.debts.supplier')}
            </span>
            <span className={`pill-badge ${contact.is_active ? 'pill-green' : 'pill-red'}`}>
              {contact.is_active ? t('settings.branchesSection.active') : t('settings.branchesSection.inactive')}
            </span>
          </div>
        </div>

        <div className="ref-toolbar">
          <button type="button" className="btn-ref-outline" onClick={onBack}>
            <ArrowLeft size={15} />
            <span>{t('common.back')}</span>
          </button>
          <button
            type="button"
            className="btn-ref-teal"
            onClick={() => onOpenStatement(contact.id, contact.name)}
            data-testid="card-open-statement-btn"
          >
            <FileText size={15} />
            <span>{t('contacts.viewStatement')}</span>
          </button>
          {canManage && (
            <button type="button" className="btn-ref-outline" onClick={() => setEditOpen(true)}>
              <Pencil size={15} />
              <span>{t('tableActions.edit')}</span>
            </button>
          )}
          {canOpening && !contact.has_opening_balance && (
            <button type="button" className="btn-ref-outline" onClick={() => setOpeningOpen(true)}>
              <Banknote size={15} />
              <span>{t('contacts.openingBalance')}</span>
            </button>
          )}
          {canManage && (
            <button
              type="button"
              className="btn-ref-outline"
              style={{ color: '#d97706', borderColor: '#fde68a' }}
              onClick={() =>
                setConfirmCfg({
                  title: t('tableActions.confirmToggleTitle'),
                  targetName: `${contact.code} — ${contact.name}`,
                  impact: t('tableActions.impactToggleProduct'),
                  confirmLabel: contact.is_active ? t('tableActions.deactivate') : t('tableActions.activate'),
                  tone: 'warning',
                  showReason: true,
                  onConfirm: async (reason) => {
                    await apiRequest(`/api/v1/contacts/${contact.id}/`, {
                      method: 'PATCH',
                      body: { is_active: !contact.is_active, reason },
                    });
                    await loadCard();
                  },
                })
              }
            >
              <Power size={15} />
              <span>{contact.is_active ? t('tableActions.deactivate') : t('tableActions.activate')}</span>
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}

      {/* KPI Strip: Balance, Credit Limit, Remaining Credit, Oldest Invoice */}
      <div className="kpi-grid-4">
        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('contacts.balanceIqd')}</div>
            <div className="kpi-value" dir="ltr" data-testid="card-balance-iqd">
              {formatDecimalString(contact.balance_iqd, true)} {t('common.iqdShort')}
            </div>
            {Number(contact.balance_usd) > 0 && (
              <div className="kpi-sub-pill" dir="ltr">${formatDecimalString(contact.balance_usd, true)} USD</div>
            )}
          </div>
          <span className="kpi-icon-box kpi-icon-navy"><Wallet size={20} /></span>
        </div>

        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('contacts.creditLimit')}</div>
            <div className="kpi-value" dir="ltr" data-testid="card-credit-limit">
              {contact.credit_limit_iqd ? `${formatDecimalString(contact.credit_limit_iqd, true)} ${t('common.iqdShort')}` : t('contacts.unlimited')}
            </div>
          </div>
          <span className="kpi-icon-box kpi-icon-blue"><ShieldCheck size={20} /></span>
        </div>

        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('contacts.remainingCredit')}</div>
            <div className="kpi-value" dir="ltr" style={{ color: '#059669' }} data-testid="card-remaining-credit">
              {contact.remaining_credit_iqd !== null && contact.remaining_credit_iqd !== undefined
                ? `${formatDecimalString(contact.remaining_credit_iqd, true)} ${t('common.iqdShort')}`
                : t('contacts.unlimited')}
            </div>
          </div>
          <span className="kpi-icon-box kpi-icon-green"><Banknote size={20} /></span>
        </div>

        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('contacts.debts.oldestDoc')}</div>
            <div className="kpi-value" style={{ fontSize: 16 }}>
              {debtInfo?.oldest_doc_number ? (
                <button
                  type="button"
                  className="pill-doc"
                  style={{ border: 'none', cursor: 'pointer' }}
                  dir="ltr"
                  onClick={() =>
                    debtInfo.oldest_doc_id &&
                    onOpenDocument?.(debtInfo.link_type, debtInfo.oldest_doc_id, debtInfo.oldest_doc_number!)
                  }
                >
                  {debtInfo.oldest_doc_number}
                </button>
              ) : (
                '—'
              )}
            </div>
            {debtInfo && (
              <div className="kpi-sub-pill" dir="ltr">
                {t('contacts.debts.dueDate')}: {debtInfo.due_date}
              </div>
            )}
          </div>
          <span className="kpi-icon-box kpi-icon-amber"><Calendar size={20} /></span>
        </div>
      </div>

      {/* Contact Details Card */}
      <div className="ref-card">
        <div className="meta-strip">
          <div>
            <div className="meta-item-label"><Phone size={13} color="#0d9488" /> {t('contacts.phone')}</div>
            <div className="meta-item-value" dir="ltr">{contact.phone || '—'}</div>
          </div>
          <div>
            <div className="meta-item-label"><MapPin size={13} color="#0d9488" /> {t('contacts.address')}</div>
            <div className="meta-item-value">{contact.address || '—'}</div>
          </div>
          <div>
            <div className="meta-item-label">{t('contacts.notes')}</div>
            <div className="meta-item-value">{contact.notes || '—'}</div>
          </div>
        </div>
      </div>

      {/* Edit Modal */}
      {editOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-card" style={{ maxWidth: 480 }}>
            <h2 className="card-title" style={{ marginBottom: 14 }}>{t('contacts.editContact')}</h2>
            <form onSubmit={handleSaveEdit} className="auth-form">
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
                  <input className="input" dir="ltr" inputMode="decimal" value={creditLimit} onChange={(e) => setCreditLimit(e.target.value)} />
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
                <button type="button" className="btn btn-secondary" onClick={() => setEditOpen(false)}>{t('common.cancel')}</button>
                <button type="submit" className="btn-ref-teal" disabled={saving}>{t('common.save')}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Opening Balance Modal */}
      {openingOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-card" style={{ maxWidth: 440 }}>
            <h2 className="card-title" style={{ marginBottom: 8 }}>{t('contacts.openingBalance')}</h2>
            <p className="card-subtitle" style={{ marginBottom: 14 }}>{t('contacts.openingBalanceHint')}</p>
            <form onSubmit={handlePostOpening} className="auth-form">
              <div className="field">
                <label className="field-label">{t('contacts.openingAmount')} *</label>
                <input className="input" dir="ltr" inputMode="decimal" value={openingAmount} onChange={(e) => setOpeningAmount(e.target.value)} required />
              </div>
              <div className="field">
                <label className="field-label">{t('accounting.entry.date')}</label>
                <input type="date" className="input" dir="ltr" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} />
              </div>
              <div className="modal-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setOpeningOpen(false)}>{t('common.cancel')}</button>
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
