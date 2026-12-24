import React, { useEffect, useState } from 'react';
import {
  Barcode,
  Boxes,
  CheckCircle2,
  DollarSign,
  Package,
  PackagePlus,
  Receipt,
  Ruler,
  Tag,
  UserPlus,
  X,
} from 'lucide-react';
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
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal-card"
        style={{
          maxWidth: 680,
          width: '95vw',
          padding: 0,
          overflow: 'hidden',
          borderRadius: 18,
          border: '1px solid rgba(11, 33, 66, 0.14)',
          boxShadow: '0 24px 64px rgba(11, 33, 66, 0.28)',
        }}
        data-testid="quick-add-product-modal"
      >
        {/* Executive Navy-Gold Header */}
        <div
          style={{
            background: 'linear-gradient(135deg, #0b2142 0%, #14366b 65%, #0f4c5c 100%)',
            borderBottom: '3px solid #c99a3b',
            padding: '18px 22px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 42,
                height: 42,
                borderRadius: 12,
                background: 'rgba(201, 154, 59, 0.18)',
                border: '1px solid rgba(201, 154, 59, 0.45)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#f5d07a',
                flexShrink: 0,
              }}
            >
              <PackagePlus size={22} />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: '#ffffff' }}>
                {t('salesQuick.addProductTitle')}
              </h3>
              <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'rgba(226, 232, 240, 0.85)' }}>
                {t('salesQuick.addProductSubtitle')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            style={{
              width: 34,
              height: 34,
              borderRadius: 10,
              border: '1px solid rgba(255,255,255,0.2)',
              background: 'rgba(255,255,255,0.1)',
              color: '#ffffff',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <X size={17} />
          </button>
        </div>

        {/* Body */}
        <form
          onSubmit={handleSubmit}
          style={{
            padding: '20px 22px',
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
            maxHeight: '78vh',
            overflowY: 'auto',
            background: '#f8fafc',
          }}
        >
          {error && <div className="alert alert-error" style={{ margin: 0 }}>{error}</div>}

          {/* Section 1: Basic Info */}
          <div
            style={{
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: 14,
              padding: '14px 16px',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                fontSize: 13,
                fontWeight: 800,
                color: '#0b2142',
                marginBottom: 12,
                paddingBottom: 8,
                borderBottom: '1px solid #f1f5f9',
              }}
            >
              <Package size={15} color="#0d9488" />
              <span>{t('salesQuick.sectionBasic')}</span>
            </div>
            <div className="form-grid" style={{ gap: 12 }}>
              <div className="field" style={{ gridColumn: '1 / -1' }}>
                <label className="field-label">{t('salesQuick.productName')} *</label>
                <input
                  className="input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t('salesQuick.productNamePlaceholder')}
                  required
                  autoFocus
                />
              </div>
              <div className="field">
                <label className="field-label">{t('salesQuick.productCode')} *</label>
                <input className="input" dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} required />
              </div>
              <div className="field">
                <label className="field-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Barcode size={13} color="#64748b" />
                  <span>{t('salesQuick.barcode')}</span>
                </label>
                <input className="input" dir="ltr" value={barcode} onChange={(e) => setBarcode(e.target.value)} placeholder="628100..." />
              </div>
              <div className="field">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 4 }}>
                  <label className="field-label" style={{ margin: 0 }}>{t('salesQuick.unit')} *</label>
                  <button
                    type="button"
                    onClick={() => setLookupModal('unit')}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      background: '#eff6ff',
                      color: '#1d4ed8',
                      border: '1px solid #bfdbfe',
                      borderRadius: 7,
                      padding: '2px 8px',
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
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
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      background: '#f0fdfa',
                      color: '#0f766e',
                      border: '1px solid #99f6e4',
                      borderRadius: 7,
                      padding: '2px 8px',
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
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
            </div>
          </div>

          {/* Section 2: Pricing */}
          <div
            style={{
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: 14,
              padding: '14px 16px',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                fontSize: 13,
                fontWeight: 800,
                color: '#0b2142',
                marginBottom: 12,
                paddingBottom: 8,
                borderBottom: '1px solid #f1f5f9',
              }}
            >
              <DollarSign size={15} color="#c99a3b" />
              <span>{t('salesQuick.sectionPricing')}</span>
            </div>
            <div className="form-grid" style={{ gap: 12 }}>
              <div className="field">
                <label className="field-label">{t('salesQuick.retailPriceIqd')} *</label>
                <input
                  type="number"
                  step="0.01"
                  className="input"
                  dir="ltr"
                  value={retailPrice}
                  onChange={(e) => setRetailPrice(e.target.value)}
                  placeholder="0"
                  required
                />
              </div>
              <div className="field">
                <label className="field-label">{t('salesQuick.wholesalePriceIqd')}</label>
                <input
                  type="number"
                  step="0.01"
                  className="input"
                  dir="ltr"
                  value={wholesalePrice}
                  onChange={(e) => setWholesalePrice(e.target.value)}
                  placeholder="0"
                />
              </div>
            </div>
          </div>

          {/* Section 3: Quick Opening Stock */}
          <div
            style={{
              background: 'linear-gradient(180deg, #f0fdfa 0%, #ffffff 100%)',
              border: '1px solid #99f6e4',
              borderRadius: 14,
              padding: '14px 16px',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                fontSize: 13,
                fontWeight: 800,
                color: '#0f766e',
                marginBottom: 12,
                paddingBottom: 8,
                borderBottom: '1px solid rgba(15, 118, 110, 0.14)',
              }}
            >
              <Boxes size={15} color="#0d9488" />
              <span>{t('salesQuick.sectionOpeningStock')}</span>
            </div>
            <div className="form-grid" style={{ gap: 12 }}>
              <div className="field">
                <label className="field-label">{t('salesQuick.openingQty')}</label>
                <input
                  type="number"
                  step="0.001"
                  className="input"
                  dir="ltr"
                  value={openingQty}
                  onChange={(e) => setOpeningQty(e.target.value)}
                  placeholder="0"
                />
              </div>
              <div className="field">
                <label className="field-label">{t('salesQuick.openingCostIqd')}</label>
                <input
                  type="number"
                  step="0.01"
                  className="input"
                  dir="ltr"
                  value={openingCost}
                  onChange={(e) => setOpeningCost(e.target.value)}
                  placeholder="0"
                />
              </div>
            </div>
          </div>

          {/* Footer Actions */}
          <div
            style={{
              display: 'flex',
              gap: 10,
              justifyContent: 'flex-end',
              paddingTop: 10,
              borderTop: '1px solid #e2e8f0',
            }}
          >
            <button type="button" className="btn btn-secondary" onClick={onClose} style={{ minWidth: 100 }}>
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              className="btn-ref-teal"
              disabled={saving}
              style={{ minWidth: 165, justifyContent: 'center', padding: '10px 18px', fontSize: 13.5 }}
            >
              <CheckCircle2 size={16} />
              <span>{saving ? t('common.loading') : t('salesQuick.saveProduct')}</span>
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
