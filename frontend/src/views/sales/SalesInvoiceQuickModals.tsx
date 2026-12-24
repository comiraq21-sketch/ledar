import React, { useEffect, useState } from 'react';
import { PackagePlus, Receipt, Ruler, Tag, UserPlus, X } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { CategoryItem, UnitOfMeasureItem } from '../../api/types';
import { useI18n } from '../../i18n/I18nContext';
import { InventoryLookupManagerModal } from '../inventory/InventoryLookupManagerModal';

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
              <input type="number" className="input" dir="ltr" value={creditLimit} onChange={(e) => setCreditLimit(e.target.value)} />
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

export const QuickAddProductModal: React.FC<QuickProductModalProps> = ({ warehouseId, onClose, onCreated }) => {
  const { t } = useI18n();
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [units, setUnits] = useState<UnitOfMeasureItem[]>([]);
  const [lookupModal, setLookupModal] = useState<'category' | 'unit' | null>(null);

  const [code, setCode] = useState(() => `PRD-${Date.now().toString().slice(-5)}`);
  const [name, setName] = useState('');
  const [barcode, setBarcode] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [unitId, setUnitId] = useState('');
  const [retailPrice, setRetailPrice] = useState('0');
  const [wholesalePrice, setWholesalePrice] = useState('0');
  const [openingQty, setOpeningQty] = useState('0');
  const [openingCost, setOpeningCost] = useState('0');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      apiRequest<CategoryItem[]>('/api/v1/inventory/categories/'),
      apiRequest<UnitOfMeasureItem[]>('/api/v1/inventory/units/'),
    ])
      .then(([cats, uoms]) => {
        setCategories(cats);
        setUnits(uoms);
        if (uoms.length > 0) setUnitId(uoms[0].id);
        if (cats.length > 0) setCategoryId(cats[0].id);
      })
      .catch(() => {
        // ignore
      });
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unitId) {
      setError(t('salesQuick.unitRequired'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const created = await apiRequest<{ id: string; code: string; name: string }>('/api/v1/inventory/products/', {
        method: 'POST',
        body: {
          code: code.trim(),
          name: name.trim(),
          barcode: barcode.trim() || null,
          category_id: categoryId || null,
          base_unit_id: unitId,
          retail_price_iqd: retailPrice.trim() || '0',
          wholesale_price_iqd: wholesalePrice.trim() || retailPrice.trim() || '0',
          reorder_level: '0',
        },
      });
      // Optional immediate opening stock into active warehouse so product can be sold right away
      const qtyNum = Number(openingQty || 0);
      if (warehouseId && qtyNum > 0) {
        await apiRequest('/api/v1/inventory/opening/', {
          method: 'POST',
          body: {
            warehouse_id: warehouseId,
            doc_date: new Date().toISOString().slice(0, 10),
            notes: `رصيد افتتاحي سريع — ${created.name}`,
            lines: [
              {
                product_id: created.id,
                quantity: openingQty.trim(),
                unit_cost_iqd: openingCost.trim() || '0',
              },
            ],
          },
        });
      }
      onCreated(created.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card" style={{ maxWidth: 600 }} data-testid="quick-add-product-modal">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
            <PackagePlus size={18} color="#2563eb" /> {t('salesQuick.addProductTitle')}
          </h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t('common.close')}>
            <X size={16} />
          </button>
        </div>
        {error && <div className="alert alert-error" style={{ marginBottom: 12 }}>{error}</div>}
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="form-grid">
            <div className="field">
              <label className="field-label">{t('salesQuick.productCode')} *</label>
              <input className="input" dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} required />
            </div>
            <div className="field">
              <label className="field-label">{t('salesQuick.productName')} *</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
            </div>
            <div className="field">
              <label className="field-label">{t('salesQuick.barcode')}</label>
              <input className="input" dir="ltr" value={barcode} onChange={(e) => setBarcode(e.target.value)} />
            </div>
            <div className="field">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 4 }}>
                <label className="field-label" style={{ margin: 0 }}>{t('salesQuick.unit')} *</label>
                <button
                  type="button"
                  onClick={() => setLookupModal('unit')}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe', borderRadius: 7, padding: '2px 8px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                >
                  <Ruler size={11} />
                  <span>{t('inventory.lookup.manageBtn')}</span>
                </button>
              </div>
              <select className="select" value={unitId} onChange={(e) => setUnitId(e.target.value)} required>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 4 }}>
                <label className="field-label" style={{ margin: 0 }}>{t('salesQuick.category')}</label>
                <button
                  type="button"
                  onClick={() => setLookupModal('category')}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: '#f0fdfa', color: '#0f766e', border: '1px solid #99f6e4', borderRadius: 7, padding: '2px 8px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                >
                  <Tag size={11} />
                  <span>{t('inventory.lookup.manageBtn')}</span>
                </button>
              </div>
              <select className="select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">—</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label">{t('salesQuick.retailPriceIqd')} *</label>
              <input type="number" step="0.01" className="input" dir="ltr" value={retailPrice} onChange={(e) => setRetailPrice(e.target.value)} required />
            </div>
            <div className="field">
              <label className="field-label">{t('salesQuick.wholesalePriceIqd')}</label>
              <input type="number" step="0.01" className="input" dir="ltr" value={wholesalePrice} onChange={(e) => setWholesalePrice(e.target.value)} />
            </div>
            <div className="field">
              <label className="field-label">{t('salesQuick.openingQty')}</label>
              <input type="number" step="0.001" className="input" dir="ltr" value={openingQty} onChange={(e) => setOpeningQty(e.target.value)} />
            </div>
            <div className="field">
              <label className="field-label">{t('salesQuick.openingCostIqd')}</label>
              <input type="number" step="0.01" className="input" dir="ltr" value={openingCost} onChange={(e) => setOpeningCost(e.target.value)} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 6 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? t('common.loading') : t('salesQuick.saveProduct')}
            </button>
          </div>
        </form>
      </div>
      {lookupModal === 'category' && (
        <InventoryLookupManagerModal
          mode="category"
          items={categories}
          selectedId={categoryId}
          onClose={() => setLookupModal(null)}
          onUpdated={(fresh, nextSelected) => {
            setCategories(fresh as CategoryItem[]);
            if (nextSelected !== undefined) setCategoryId(nextSelected);
          }}
        />
      )}
      {lookupModal === 'unit' && (
        <InventoryLookupManagerModal
          mode="unit"
          items={units}
          selectedId={unitId}
          onClose={() => setLookupModal(null)}
          onUpdated={(fresh, nextSelected) => {
            const nextUnits = fresh as UnitOfMeasureItem[];
            setUnits(nextUnits);
            if (nextSelected !== undefined) setUnitId(nextSelected || nextUnits[0]?.id || '');
          }}
        />
      )}
    </div>
  );
};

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
                  <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>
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
              <input type="number" step="0.01" className="input" dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} required autoFocus />
            </div>
            <div className="field">
              <label className="field-label">{t('accounting.entry.date')}</label>
              <input type="date" className="input" dir="ltr" value={voucherDate} onChange={(e) => setVoucherDate(e.target.value)} required />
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
