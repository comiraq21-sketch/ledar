import React, { useEffect, useState } from 'react';
import {
  Receipt,
  UserPlus,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import { DateField } from '../../components/DateField';
import { MoneyInput } from '../../components/MoneyInput';
import { useI18n } from '../../i18n/I18nContext';
import { ProductFormModal } from '../inventory/ProductFormModal';

import { currencySymbol } from '../../utils/currency';
interface QuickCustomerModalProps {
  contactType?: 'CUSTOMER' | 'SUPPLIER';
  onClose: () => void;
  onCreated: (contactName: string) => void;
}

export const QuickAddCustomerModal: React.FC<QuickCustomerModalProps> = ({
  contactType = 'CUSTOMER',
  onClose,
  onCreated,
}) => {
  const { t } = useI18n();
  const isSupplier = contactType === 'SUPPLIER';
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [creditLimit, setCreditLimit] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const created = await apiRequest<{ name: string }>('/api/v1/contacts/', {
        method: 'POST',
        body: {
          contact_type: contactType,
          name: name.trim(),
          phone: phone.trim(),
          address: address.trim(),
          credit_limit_iqd: creditLimit.trim() || null,
          notes: notes.trim(),
        },
      });
      onCreated(created.name);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card" style={{ maxWidth: 520 }} data-testid={isSupplier ? 'quick-add-supplier-modal' : 'quick-add-customer-modal'}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
            <UserPlus size={18} color={isSupplier ? '#d97706' : '#0d9488'} />{' '}
            {isSupplier ? t('salesQuick.addSupplierTitle') : t('salesQuick.addCustomerTitle')}
          </h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t('common.close')}>
            <X size={16} />
          </button>
        </div>
        {error && <div className="alert alert-error" style={{ marginBottom: 12 }}>{error}</div>}
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="form-grid">
            <div className="field" style={{ gridColumn: '1 / -1' }}>
              <label className="field-label">{t('contactsImport.col.name')} *</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
            </div>
            <div className="field">
              <label className="field-label">{t('contactsImport.col.phone')}</label>
              <input className="input" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
            <div className="field">
              <label className="field-label">{t('salesQuick.creditLimitIqd')}</label>
              <MoneyInput className="input" currency="IQD" value={creditLimit} onValueChange={setCreditLimit} />
            </div>
            <div className="field" style={{ gridColumn: '1 / -1' }}>
              <label className="field-label">{t('salesQuick.address')}</label>
              <input className="input" value={address} onChange={(e) => setAddress(e.target.value)} />
            </div>
            <div className="field" style={{ gridColumn: '1 / -1' }}>
              <label className="field-label">{t('vouchers.notes')}</label>
              <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 6 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? t('common.loading') : isSupplier ? t('salesQuick.saveSupplier') : t('salesQuick.saveCustomer')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface QuickProductModalProps {
  warehouseId?: string;
  onClose: () => void;
  onCreated: (productId: string) => void;
}

export const QuickAddProductModal: React.FC<QuickProductModalProps> = ({ warehouseId, onClose, onCreated }) => (
  <ProductFormModal warehouseId={warehouseId} onClose={onClose} onSaved={onCreated} />
);

interface QuickExpenseModalProps {
  defaultDate: string;
  customerName: string;
  onClose: () => void;
  onCreated: (voucher: { voucher_number: string; amount: string; currency: string; description: string }) => void;
}

export const QuickAddExpenseModal: React.FC<QuickExpenseModalProps> = ({
  defaultDate,
  customerName,
  onClose,
  onCreated,
}) => {
  const { t } = useI18n();
  const [cashAccounts, setCashAccounts] = useState<Array<{ id: string; name: string; currency: string }>>([]);
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([]);

  const [cashAccountId, setCashAccountId] = useState('');
  const [expenseCategoryId, setExpenseCategoryId] = useState('');
  const [amount, setAmount] = useState('');
  const [voucherDate, setVoucherDate] = useState(defaultDate);
  const [description, setDescription] = useState(
    customerName ? `مصاريف إضافية لفاتورة العميل ${customerName}` : 'مصاريف إضافية مع فاتورة مبيعات'
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      apiRequest<Array<{ id: string; name: string; currency: string }> | { accounts?: Array<{ id: string; name: string; currency: string }> }>('/api/v1/treasury/accounts/'),
      apiRequest<Array<{ id: string; name: string }>>('/api/v1/treasury/expense-categories/'),
    ])
      .then(([accResp, catList]) => {
        const accs = Array.isArray(accResp) ? accResp : (accResp?.accounts ?? []);
        setCashAccounts(accs);
        setCategories(catList);
        if (accs.length > 0) setCashAccountId(accs[0].id);
        if (catList.length > 0) setExpenseCategoryId(catList[0].id);
      })
      .catch(() => {
        // ignore
      });
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const created = await apiRequest<{ voucher_number: string; amount: string; currency: string; description: string }>(
        '/api/v1/treasury/vouchers/',
        {
          method: 'POST',
          body: {
            voucher_type: 'EXPENSE',
            voucher_date: voucherDate,
            cash_account_id: cashAccountId,
            expense_category_id: expenseCategoryId || null,
            amount: amount.trim(),
            description: description.trim(),
          },
        }
      );
      onCreated(created);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card" style={{ maxWidth: 540 }} data-testid="quick-add-expense-modal">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
            <Receipt size={18} color="#d97706" /> {t('salesQuick.addExpenseTitle')}
          </h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t('common.close')}>
            <X size={16} />
          </button>
        </div>
        {error && <div className="alert alert-error" style={{ marginBottom: 12 }}>{error}</div>}
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="form-grid">
            <div className="field">
              <label className="field-label">{t('salesQuick.cashAccount')} *</label>
              <select className="select" value={cashAccountId} onChange={(e) => setCashAccountId(e.target.value)} required>
                {cashAccounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name} ({currencySymbol(a.currency)})</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label">{t('salesQuick.expenseCategory')}</label>
              <select className="select" value={expenseCategoryId} onChange={(e) => setExpenseCategoryId(e.target.value)}>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label">{t('vouchers.amount')} *</label>
              <MoneyInput className="input" currency="IQD" value={amount} onValueChange={setAmount} required autoFocus />
            </div>
            <div className="field">
              <label className="field-label">{t('accounting.entry.date')}</label>
              <DateField value={voucherDate} onChange={setVoucherDate} testId="quick-expense-date" />
            </div>
            <div className="field" style={{ gridColumn: '1 / -1' }}>
              <label className="field-label">{t('salesQuick.expenseDesc')} *</label>
              <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} required />
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 6 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? t('common.loading') : t('salesQuick.saveExpense')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
