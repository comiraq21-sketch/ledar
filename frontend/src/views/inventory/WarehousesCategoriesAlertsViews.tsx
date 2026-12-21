import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Plus } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { CategoryItem, LowStockAlertItem, WarehouseStatsItem } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { formatDecimalString } from '../accounting/formatters';

export const WarehousesSubView: React.FC = () => {
  const { t } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('inventory.manage');
  const [warehouses, setWarehouses] = useState<WarehouseStatsItem[]>([]);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [branchId, setBranchId] = useState(() => session?.active_branch?.id ?? '');
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setWarehouses(await apiRequest<WarehouseStatsItem[]>('/api/v1/inventory/warehouses/'));
    } catch {
      setWarehouses([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      await apiRequest('/api/v1/inventory/warehouses/', {
        method: 'POST',
        body: { branch_id: branchId || session?.active_branch?.id, code: code.trim(), name: name.trim() },
      });
      setCode('');
      setName('');
      await load();
    } catch (ex) {
      setErr(ex instanceof ApiError ? ex.message : t('common.error'));
    }
  };

  return (
    <div data-testid="inventory-warehouses-view">
      <div className="ref-page-header">
        <h1 className="ref-page-title">{t('inventory.warehouses.title')}</h1>
      </div>

      {err && <div className="alert alert-error" style={{ marginBottom: 14 }}>{err}</div>}

      {canManage && (
        <form onSubmit={handleAdd} className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
          <div className="form-grid">
            <div className="field">
              <label className="field-label">{t('inventory.warehouses.branch')}</label>
              <select className="select" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                {(session?.available_branches ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label">{t('inventory.warehouses.code')}</label>
              <input className="input" dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} required />
            </div>
            <div className="field">
              <label className="field-label">{t('inventory.warehouses.name')}</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div>
              <button type="submit" className="btn-ref-teal">
                <Plus size={15} />
                <span>{t('inventory.warehouses.addWarehouse')}</span>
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
                <th>{t('inventory.warehouses.code')}</th>
                <th>{t('inventory.warehouses.name')}</th>
                <th>{t('inventory.warehouses.branch')}</th>
                <th>{t('inventory.warehouses.productsCount')}</th>
                <th>{t('inventory.warehouses.totalQty')}</th>
                <th>{t('inventory.warehouses.totalValue')}</th>
              </tr>
            </thead>
            <tbody>
              {warehouses.map((w) => (
                <tr key={w.id}>
                  <td><span className="pill-doc" dir="ltr">{w.code}</span></td>
                  <td style={{ fontWeight: 700, color: '#0b2142' }}>{w.name}</td>
                  <td>{w.branch_name}</td>
                  <td dir="ltr" className="num-cell">{w.products_count}</td>
                  <td dir="ltr" className="num-cell">{formatDecimalString(w.total_quantity, true)}</td>
                  <td dir="ltr" className="num-cell">{formatDecimalString(w.total_value_iqd, true)} {t('common.iqdShort')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export const CategoriesSubView: React.FC = () => {
  const { t } = useI18n();
  const { hasPermission } = useAuth();
  const canManage = hasPermission('inventory.manage');
  const [cats, setCats] = useState<CategoryItem[]>([]);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setCats(await apiRequest<CategoryItem[]>('/api/v1/inventory/categories/'));
    } catch {
      setCats([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      await apiRequest('/api/v1/inventory/categories/', {
        method: 'POST',
        body: { code: code.trim(), name: name.trim() },
      });
      setCode('');
      setName('');
      await load();
    } catch (ex) {
      setErr(ex instanceof ApiError ? ex.message : t('common.error'));
    }
  };

  return (
    <div data-testid="inventory-categories-view">
      <div className="ref-page-header">
        <h1 className="ref-page-title">{t('inventory.categories.title')}</h1>
      </div>

      {err && <div className="alert alert-error" style={{ marginBottom: 14 }}>{err}</div>}

      {canManage && (
        <form onSubmit={handleAdd} className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
          <div className="form-grid">
            <div className="field">
              <label className="field-label">{t('inventory.categories.code')}</label>
              <input className="input" dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} required />
            </div>
            <div className="field">
              <label className="field-label">{t('inventory.categories.name')}</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div>
              <button type="submit" className="btn-ref-teal">
                <Plus size={15} />
                <span>{t('inventory.categories.addCategory')}</span>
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
                <th>{t('inventory.categories.code')}</th>
                <th>{t('inventory.categories.name')}</th>
                <th>{t('inventory.status')}</th>
              </tr>
            </thead>
            <tbody>
              {cats.map((c) => (
                <tr key={c.id}>
                  <td><span className="pill-doc" dir="ltr">{c.code}</span></td>
                  <td style={{ fontWeight: 700, color: '#0b2142' }}>{c.name}</td>
                  <td>
                    <span className={`status-pill ${c.is_active ? 'status-active' : 'status-inactive'}`}>
                      {c.is_active ? t('settings.branchesSection.active') : t('settings.branchesSection.inactive')}
                    </span>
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

export const LowStockAlertsSubView: React.FC = () => {
  const { t } = useI18n();
  const [alerts, setAlerts] = useState<LowStockAlertItem[]>([]);

  useEffect(() => {
    apiRequest<LowStockAlertItem[]>('/api/v1/inventory/alerts/')
      .then(setAlerts)
      .catch(() => setAlerts([]));
  }, []);

  return (
    <div data-testid="inventory-alerts-view">
      <div className="ref-page-header">
        <div>
          <h1 className="ref-page-title">{t('inventory.alerts.title')}</h1>
          <p className="card-subtitle" style={{ marginTop: 4 }}>{t('inventory.alerts.subtitle')}</p>
        </div>
      </div>

      <div className="ref-card">
        <div className="table-wrap" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('inventory.code')}</th>
                <th>{t('inventory.name')}</th>
                <th>{t('inventory.movements.warehouse')}</th>
                <th>{t('inventory.totalQty')}</th>
                <th>{t('inventory.reorderLevel')}</th>
                <th>{t('inventory.status')}</th>
              </tr>
            </thead>
            <tbody>
              {alerts.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: 28, color: '#64748b' }}>
                    {t('inventory.alerts.empty')}
                  </td>
                </tr>
              ) : (
                alerts.map((a) => (
                  <tr key={`${a.product_id}-${a.warehouse_id}`}>
                    <td><span className="pill-doc" dir="ltr">{a.product_code}</span></td>
                    <td style={{ fontWeight: 700, color: '#0b2142' }}>{a.product_name}</td>
                    <td>{a.warehouse_name}</td>
                    <td dir="ltr" className="num-cell">{formatDecimalString(a.quantity, true)}</td>
                    <td dir="ltr" className="num-cell">{formatDecimalString(a.reorder_level, true)}</td>
                    <td>
                      <span className={`pill-badge ${a.severity === 'OUT_OF_STOCK' ? 'pill-red' : 'pill-amber'}`}>
                        <AlertTriangle size={13} />
                        <span>{t(`inventory.statuses.${a.severity}`)}</span>
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
