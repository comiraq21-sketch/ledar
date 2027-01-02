import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  Check,
  Pencil,
  Plus,
  Tag,
  Trash2,
  Warehouse,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { CategoryItem, LowStockAlertItem, WarehouseStatsItem } from '../../api/types';
import { ConfirmActionDialog, type ConfirmActionConfig } from '../../components/ConfirmActionDialog';
import { ListPagination, useListPagination } from '../../components/ListPagination';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { UnifiedSummaryCards } from '../../components/UnifiedSummaryCards';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { useDataSync } from '../../utils/dataSync';
import { exportTableToExcel, printTableReport } from '../../utils/tableExport';
import { formatDecimalString } from '../accounting/formatters';

export const WarehousesSubView: React.FC = () => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('inventory.manage');
  const [warehouses, setWarehouses] = useState<WarehouseStatsItem[]>([]);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [branchId, setBranchId] = useState(() => session?.active_branch?.id ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [confirmWh, setConfirmWh] = useState<WarehouseStatsItem | null>(null);
  const [editingWhId, setEditingWhId] = useState<string | null>(null);
  const [editWhCode, setEditWhCode] = useState('');
  const [editWhName, setEditWhName] = useState('');

  const handleSaveWhEdit = async (id: string) => {
    setErr(null);
    try {
      await apiRequest(`/api/v1/inventory/warehouses/${id}/`, {
        method: 'PATCH',
        body: { code: editWhCode.trim(), name: editWhName.trim() },
      });
      setEditingWhId(null);
      await load();
    } catch (ex) {
      setErr(ex instanceof ApiError ? ex.message : t('common.error'));
    }
  };

  const load = useCallback(async () => {
    try {
      setWarehouses(await apiRequest<WarehouseStatsItem[]>('/api/v1/inventory/warehouses/'));
    } catch {
      setWarehouses([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, session?.active_company?.id, session?.active_branch?.id, session?.branch_view_mode]);

  useDataSync(() => {
    void load();
  });

  const handleDeleteWarehouse = async (w: WarehouseStatsItem) => {
    setErr(null);
    try {
      await apiRequest(`/api/v1/inventory/warehouses/${w.id}/`, { method: 'DELETE' });
      setConfirmWh(null);
      await load();
    } catch (ex) {
      setConfirmWh(null);
      setErr(ex instanceof ApiError ? ex.message : t('common.error'));
    }
  };

  const totals = useMemo(() => {
    let skus = 0;
    let qty = 0;
    let val = 0;
    for (const w of warehouses) {
      skus += w.products_count;
      qty += Number(w.total_quantity || 0);
      val += Number(w.total_value_iqd || 0);
    }
    return { count: warehouses.length, skus, qty, val };
  }, [warehouses]);
  const pagination = useListPagination(warehouses, 25);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      const created = await apiRequest<{ id: string; code: string; name: string; branch_id: string }>(
        '/api/v1/inventory/warehouses/',
        {
          method: 'POST',
          body: { branch_id: branchId || session?.active_branch?.id, code: code.trim(), name: name.trim() },
        }
      );
      const bObj = (session?.available_branches ?? []).find((b) => b.id === created.branch_id);
      setWarehouses((prev) => [
        ...prev,
        {
          id: created.id,
          code: created.code,
          name: created.name,
          branch_id: created.branch_id,
          branch_name: bObj?.name ?? session?.active_branch?.name ?? '',
          is_default: false,
          is_active: true,
          products_count: 0,
          total_quantity: '0.000',
          total_value_iqd: '0.00',
        },
      ]);
      setCode('');
      setName('');
      void load();
    } catch (ex) {
      setErr(ex instanceof ApiError ? ex.message : t('common.error'));
    }
  };

  return (
    <div className="sales-pro-view" data-testid="inventory-warehouses-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#059669' }}>
            <Warehouse size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('inventory.warehouses.title')}</h1>
            <p className="card-subtitle">{session?.active_company?.name}</p>
          </div>
        </div>
        <div className="ref-toolbar">
          <TableToolbarActions
            onExportExcel={() =>
              exportTableToExcel(
                'ledar-warehouses.csv',
                [t('inventory.warehouses.code'), t('inventory.warehouses.name'), t('inventory.warehouses.branch'), t('inventory.warehouses.productsCount'), t('inventory.warehouses.totalQty'), t('inventory.warehouses.totalValue')],
                warehouses.map((w) => [w.code, w.name, w.branch_name, w.products_count, formatDecimalString(w.total_quantity, true), `${formatDecimalString(w.total_value_iqd, true)} ${t('common.iqdShort')}`])
              )
            }
            onPrintPdf={() =>
              printTableReport(
                t('inventory.warehouses.title'),
                session?.active_company?.name ?? t('brand.name'),
                [t('inventory.warehouses.code'), t('inventory.warehouses.name'), t('inventory.warehouses.branch'), t('inventory.warehouses.productsCount'), t('inventory.warehouses.totalQty'), t('inventory.warehouses.totalValue')],
                warehouses.map((w) => [w.code, w.name, w.branch_name, w.products_count, formatDecimalString(w.total_quantity, true), `${w.total_value_iqd} IQD`]),
                dir,
                {
                  summaryCards: [
                    { label: t('inventory.warehouses.title'), value: String(totals.count), tone: 'navy' },
                    { label: t('inventory.warehouses.totalQty'), value: formatDecimalString(totals.qty.toFixed(3), true), tone: 'blue' },
                    { label: t('inventory.warehouses.totalValue'), value: `${formatDecimalString(totals.val.toFixed(2), true)} ${t('common.iqdShort')}`, tone: 'green' },
                  ],
                }
              )
            }
            testIdPrefix="warehouses"
          />
        </div>
      </div>

      <div className="kpi-grid-4" style={{ marginBottom: 18 }}>
        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('inventory.warehouses.title')}</div>
            <div className="kpi-value" dir="ltr">{totals.count}</div>
          </div>
          <span className="kpi-icon-box kpi-icon-navy"><Warehouse size={20} /></span>
        </div>
        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('inventory.warehouses.productsCount')}</div>
            <div className="kpi-value" dir="ltr">{totals.skus}</div>
          </div>
          <span className="kpi-icon-box kpi-icon-blue"><Boxes size={20} /></span>
        </div>
        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('inventory.warehouses.totalQty')}</div>
            <div className="kpi-value" dir="ltr">{formatDecimalString(totals.qty.toFixed(3), true)}</div>
          </div>
          <span className="kpi-icon-box kpi-icon-green"><Boxes size={20} /></span>
        </div>
        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('inventory.warehouses.totalValue')}</div>
            <div className="kpi-value" dir="ltr">{formatDecimalString(totals.val.toFixed(2), true)} {t('common.iqdShort')}</div>
          </div>
          <span className="kpi-icon-box kpi-icon-amber"><Warehouse size={20} /></span>
        </div>
      </div>

      {err && <div className="alert alert-error" style={{ marginBottom: 14 }}>{err}</div>}

      {canManage && (
        <form onSubmit={handleAdd} className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
          <div className="form-grid" style={{ alignItems: 'end' }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('inventory.warehouses.branch')}</label>
              <select className="select" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                {(session?.available_branches ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('inventory.warehouses.code')}</label>
              <input className="input" dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} required />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('inventory.warehouses.name')}</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div>
              <button type="submit" className="btn-ref-teal" style={{ width: '100%', justifyContent: 'center' }}>
                <Plus size={15} />
                <span>{t('inventory.warehouses.addWarehouse')}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="ref-card">
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('inventory.warehouses.code')}</th>
                <th>{t('inventory.warehouses.name')}</th>
                <th>{t('inventory.warehouses.branch')}</th>
                <th style={{ textAlign: 'center' }}>{t('inventory.warehouses.productsCount')}</th>
                <th style={{ textAlign: 'center' }}>{t('inventory.warehouses.totalQty')}</th>
                <th style={{ textAlign: 'center' }}>{t('inventory.warehouses.totalValue')}</th>
                {canManage && <th style={{ width: 70 }}>{t('common.actions')}</th>}
              </tr>
            </thead>
            <tbody>
              {pagination.pagedItems.map((w) => {
                const isEditing = editingWhId === w.id;
                return (
                <tr key={w.id}>
                  <td>
                    {isEditing ? (
                      <input className="input" dir="ltr" style={{ width: 96 }} value={editWhCode} onChange={(e) => setEditWhCode(e.target.value)} />
                    ) : (
                      <span className="pill-doc" dir="ltr">{w.code}</span>
                    )}
                  </td>
                  <td style={{ fontWeight: 700, color: '#0b2142' }}>
                    {isEditing ? (
                      <input className="input" value={editWhName} onChange={(e) => setEditWhName(e.target.value)} />
                    ) : (
                      w.name
                    )}
                  </td>
                  <td>{w.branch_name}</td>
                  <td dir="ltr" style={{ textAlign: 'center', fontWeight: 600 }}>{w.products_count}</td>
                  <td dir="ltr" style={{ textAlign: 'center', fontWeight: 600 }}>{formatDecimalString(w.total_quantity, true)}</td>
                  <td dir="ltr" style={{ textAlign: 'center', fontWeight: 700, color: '#0b2142' }}>
                    {formatDecimalString(w.total_value_iqd, true)} {t('common.iqdShort')}
                  </td>
                  {canManage && (
                    <td>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        {isEditing ? (
                          <>
                            <button type="button" className="btn-ref-teal" style={{ padding: '4px 8px' }} onClick={() => void handleSaveWhEdit(w.id)}>
                              <Check size={14} />
                            </button>
                            <button type="button" className="btn btn-secondary" style={{ padding: '4px 8px' }} onClick={() => setEditingWhId(null)}>
                              <X size={14} />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="icon-btn"
                              title={t('tableActions.edit')}
                              onClick={() => {
                                setEditingWhId(w.id);
                                setEditWhCode(w.code);
                                setEditWhName(w.name);
                              }}
                              data-testid={`edit-warehouse-${w.code}`}
                            >
                              <Pencil size={14} color="#2563eb" />
                            </button>
                            {!w.is_default && (
                              <button
                                type="button"
                                className="icon-btn"
                                title={t('common.delete')}
                                onClick={() => setConfirmWh(w)}
                                data-testid={`delete-warehouse-${w.code}`}
                              >
                                <Trash2 size={15} color="#dc2626" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="mobile-cards-list">
          {pagination.pagedItems.map((w) => (
            <div key={w.id} className="mobile-data-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <strong style={{ color: '#0b2142', fontSize: 14.5 }}>{w.name}</strong>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <span className="pill-doc" dir="ltr">{w.code}</span>
                  {canManage && !w.is_default && (
                    <button type="button" className="icon-btn" onClick={() => setConfirmWh(w)}>
                      <Trash2 size={15} color="#dc2626" />
                    </button>
                  )}
                </div>
              </div>
              <div className="mobile-card-grid">
                <div><span>{t('inventory.warehouses.branch')}</span><strong>{w.branch_name}</strong></div>
                <div><span>{t('inventory.warehouses.totalQty')}</span><strong dir="ltr">{formatDecimalString(w.total_quantity, true)}</strong></div>
                <div><span>{t('inventory.warehouses.totalValue')}</span><strong dir="ltr">{formatDecimalString(w.total_value_iqd, true)} {t('common.iqdShort')}</strong></div>
              </div>
            </div>
          ))}
        </div>
        <ListPagination {...pagination.paginationProps} testIdPrefix="inventory-warehouses" />
      </div>

      {confirmWh && (
        <ConfirmActionDialog
          config={{
            title: t('common.delete'),
            targetName: confirmWh.name,
            impact: `${t('inventory.warehouses.name')}: ${confirmWh.name} (${confirmWh.code})`,
            confirmLabel: t('common.delete'),
            tone: 'danger',
            requireReason: true,
            onConfirm: () => handleDeleteWarehouse(confirmWh),
          }}
          onClose={() => setConfirmWh(null)}
        />
      )}
    </div>
  );
};

export const CategoriesSubView: React.FC = () => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('inventory.manage');
  const [cats, setCats] = useState<CategoryItem[]>([]);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editCode, setEditCode] = useState('');
  const [editName, setEditName] = useState('');
  const [confirmCfg, setConfirmCfg] = useState<ConfirmActionConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pagination = useListPagination(cats, 25);
  const activeCatsCount = useMemo(() => cats.filter((c) => c.is_active).length, [cats]);

  const load = useCallback(async () => {
    try {
      setCats(await apiRequest<CategoryItem[]>('/api/v1/inventory/categories/'));
    } catch {
      setCats([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, session?.active_company?.id, session?.active_branch?.id, session?.branch_view_mode]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setErr(null);
    setSaving(true);
    try {
      const created = await apiRequest<CategoryItem>('/api/v1/inventory/categories/', {
        method: 'POST',
        body: { code: code.trim(), name: name.trim() },
      });
      setCats((prev) => [created, ...prev.filter((item) => item.id !== created.id)]);
      setCode('');
      setName('');
    } catch (ex) {
      setErr(ex instanceof ApiError ? ex.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async (id: string) => {
    if (saving) return;
    setErr(null);
    setSaving(true);
    try {
      const updated = await apiRequest<CategoryItem>(`/api/v1/inventory/categories/${id}/`, {
        method: 'PATCH',
        body: { code: editCode.trim(), name: editName.trim() },
      });
      setCats((prev) => prev.map((item) => (item.id === id ? updated : item)));
      setEditingId(null);
    } catch (ex) {
      setErr(ex instanceof ApiError ? ex.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const requestDeleteCategory = (cat: CategoryItem) => {
    setConfirmCfg({
      title: t('tableActions.confirmDeleteTitle'),
      targetName: `${cat.code} — ${cat.name}`,
      impact: t('inventory.lookup.categoriesHint'),
      confirmLabel: t('tableActions.delete'),
      tone: 'danger',
      onConfirm: async () => {
        setErr(null);
        try {
          await apiRequest(`/api/v1/inventory/categories/${cat.id}/`, { method: 'DELETE' });
          setCats((prev) => prev.filter((item) => item.id !== cat.id));
        } catch (ex) {
          setErr(ex instanceof ApiError ? ex.message : t('common.error'));
        }
      },
    });
  };

  return (
    <div className="sales-pro-view" data-testid="inventory-categories-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#0d9488' }}>
            <Tag size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('inventory.categories.title')}</h1>
            <p className="card-subtitle">{session?.active_company?.name}</p>
          </div>
        </div>
        <div className="ref-toolbar">
          <TableToolbarActions
            onExportExcel={() =>
              exportTableToExcel(
                'ledar-categories.csv',
                [t('inventory.categories.code'), t('inventory.categories.name'), t('inventory.status')],
                cats.map((c) => [c.code, c.name, c.is_active ? t('settings.branchesSection.active') : t('settings.branchesSection.inactive')])
              )
            }
            onPrintPdf={() =>
              printTableReport(
                t('inventory.categories.title'),
                session?.active_company?.name ?? t('brand.name'),
                [t('inventory.categories.code'), t('inventory.categories.name'), t('inventory.status')],
                cats.map((c) => [c.code, c.name, c.is_active ? t('settings.branchesSection.active') : t('settings.branchesSection.inactive')]),
                dir,
                { summaryCards: [{ label: t('inventory.categories.title'), value: String(cats.length), tone: 'navy' }] }
              )
            }
            testIdPrefix="categories"
          />
        </div>
      </div>

      {err && <div className="alert alert-error" style={{ marginBottom: 14 }}>{err}</div>}

      <UnifiedSummaryCards
        testIdPrefix="inventory-categories"
        items={[
          { label: t('inventory.categories.title'), value: String(cats.length), tone: 'navy', icon: <Tag size={20} /> },
          { label: t('settings.branchesSection.active'), value: String(activeCatsCount), tone: 'green', icon: <Check size={20} /> },
          { label: t('settings.branchesSection.inactive'), value: String(cats.length - activeCatsCount), tone: 'amber', icon: <X size={20} /> },
        ]}
      />

      {canManage && (
        <form onSubmit={handleAdd} className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
          <div className="form-grid" style={{ alignItems: 'end' }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('inventory.categories.code')}</label>
              <input className="input" dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} required />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('inventory.categories.name')}</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div>
              <button type="submit" className="btn-ref-teal" disabled={saving} style={{ width: '100%', justifyContent: 'center' }}>
                <Plus size={15} />
                <span>{t('inventory.categories.addCategory')}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="ref-card">
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('inventory.categories.code')}</th>
                <th>{t('inventory.categories.name')}</th>
                <th style={{ textAlign: 'center' }}>{t('inventory.status')}</th>
                {canManage && <th className="col-actions">{t('tableActions.column')}</th>}
              </tr>
            </thead>
            <tbody>
              {pagination.pagedItems.map((c) => {
                const isEditing = editingId === c.id;
                return (
                  <tr key={c.id} data-testid={`category-row-${c.code}`}>
                    <td>
                      {isEditing ? (
                        <input className="input" dir="ltr" value={editCode} onChange={(e) => setEditCode(e.target.value)} style={{ width: 110 }} />
                      ) : (
                        <span className="pill-doc" dir="ltr">{c.code}</span>
                      )}
                    </td>
                    <td style={{ fontWeight: 700, color: '#0b2142' }}>
                      {isEditing ? (
                        <input className="input" value={editName} onChange={(e) => setEditName(e.target.value)} />
                      ) : (
                        c.name
                      )}
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <span className={`status-pill ${c.is_active ? 'status-active' : 'status-inactive'}`}>
                        {c.is_active ? t('settings.branchesSection.active') : t('settings.branchesSection.inactive')}
                      </span>
                    </td>
                    {canManage && (
                      <td className="col-actions">
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          {isEditing ? (
                            <>
                              <button type="button" className="btn-ref-teal" disabled={saving} style={{ padding: '5px 10px' }} onClick={() => void handleSaveEdit(c.id)}>
                                <Check size={14} />
                              </button>
                              <button type="button" className="btn btn-secondary" style={{ padding: '5px 10px' }} onClick={() => setEditingId(null)}>
                                <X size={14} />
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="icon-btn"
                                title={t('tableActions.edit')}
                                onClick={() => {
                                  setEditingId(c.id);
                                  setEditCode(c.code);
                                  setEditName(c.name);
                                }}
                                style={{ background: '#eff6ff', color: '#2563eb', borderRadius: 8, padding: 6 }}
                              >
                                <Pencil size={14} />
                              </button>
                              <button
                                type="button"
                                className="icon-btn"
                                title={t('tableActions.delete')}
                                onClick={() => requestDeleteCategory(c)}
                                style={{ background: '#fef2f2', color: '#dc2626', borderRadius: 8, padding: 6 }}
                                data-testid={`delete-category-${c.code}`}
                              >
                                <Trash2 size={14} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="mobile-cards-list">
          {pagination.pagedItems.map((c) => (
            <div key={`mob-${c.id}`} className="mobile-data-card">
              <div className="mobile-card-top">
                <span className="pill-doc" dir="ltr">{c.code}</span>
                <span className={`status-pill ${c.is_active ? 'status-active' : 'status-inactive'}`}>
                  {c.is_active ? t('settings.branchesSection.active') : t('settings.branchesSection.inactive')}
                </span>
              </div>
              <div className="mobile-card-title">{c.name}</div>
              {canManage && (
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: '6px 12px', fontSize: 12.5 }}
                    onClick={() => {
                      setEditingId(c.id);
                      setEditCode(c.code);
                      setEditName(c.name);
                    }}
                  >
                    <Pencil size={13} /> {t('tableActions.edit')}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{ background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca', padding: '6px 12px', fontSize: 12.5 }}
                    onClick={() => requestDeleteCategory(c)}
                  >
                    <Trash2 size={13} /> {t('tableActions.delete')}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
        <ListPagination {...pagination.paginationProps} testIdPrefix="inventory-categories" />
      </div>
      <ConfirmActionDialog config={confirmCfg} onClose={() => setConfirmCfg(null)} />
    </div>
  );
};

export const LowStockAlertsSubView: React.FC = () => {
  const { t, dir } = useI18n();
  const { session } = useAuth();
  const [alerts, setAlerts] = useState<LowStockAlertItem[]>([]);

  useEffect(() => {
    apiRequest<LowStockAlertItem[]>('/api/v1/inventory/alerts/')
      .then(setAlerts)
      .catch(() => setAlerts([]));
  }, [session?.active_company?.id, session?.active_branch?.id, session?.branch_view_mode]);

  const outCount = useMemo(() => alerts.filter((a) => a.severity === 'OUT_OF_STOCK').length, [alerts]);
  const lowCount = useMemo(() => alerts.filter((a) => a.severity !== 'OUT_OF_STOCK').length, [alerts]);
  const pagination = useListPagination(alerts, 25);

  return (
    <div className="sales-pro-view" data-testid="inventory-alerts-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#dc2626' }}>
            <AlertTriangle size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('inventory.alerts.title')}</h1>
            <p className="card-subtitle">{t('inventory.alerts.subtitle')}</p>
          </div>
        </div>
        <div className="ref-toolbar">
          <TableToolbarActions
            onExportExcel={() =>
              exportTableToExcel(
                'ledar-low-stock-alerts.csv',
                [t('inventory.code'), t('inventory.name'), t('inventory.movements.warehouse'), t('inventory.totalQty'), t('inventory.reorderLevel'), t('inventory.status')],
                alerts.map((a) => [a.product_code, a.product_name, a.warehouse_name, formatDecimalString(a.quantity, true), formatDecimalString(a.reorder_level, true), t(`inventory.statuses.${a.severity}`)])
              )
            }
            onPrintPdf={() =>
              printTableReport(
                t('inventory.alerts.title'),
                session?.active_company?.name ?? t('brand.name'),
                [t('inventory.code'), t('inventory.name'), t('inventory.movements.warehouse'), t('inventory.totalQty'), t('inventory.reorderLevel'), t('inventory.status')],
                alerts.length > 0
                  ? alerts.map((a) => [a.product_code, a.product_name, a.warehouse_name, formatDecimalString(a.quantity, true), formatDecimalString(a.reorder_level, true), t(`inventory.statuses.${a.severity}`)])
                  : [['—', t('inventory.alerts.empty'), '—', '—', '—', '—']],
                dir,
                {
                  summaryCards: [
                    { label: t('inventory.lowAlertsCount'), value: String(alerts.length), tone: alerts.length > 0 ? 'red' : 'green' },
                    { label: t('inventory.statuses.OUT_OF_STOCK'), value: String(outCount), tone: 'red' },
                    { label: t('inventory.statuses.LOW_STOCK'), value: String(lowCount), tone: 'amber' },
                  ],
                }
              )
            }
            testIdPrefix="low-stock-alerts"
          />
        </div>
      </div>

      <div className="kpi-grid-4" style={{ marginBottom: 18 }}>
        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('inventory.lowAlertsCount')}</div>
            <div className="kpi-value" dir="ltr" style={{ color: alerts.length > 0 ? '#dc2626' : '#059669' }}>{alerts.length}</div>
          </div>
          <span className={`kpi-icon-box ${alerts.length > 0 ? 'kpi-icon-red' : 'kpi-icon-green'}`}><AlertTriangle size={20} /></span>
        </div>
        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('inventory.statuses.OUT_OF_STOCK')}</div>
            <div className="kpi-value" dir="ltr" style={{ color: '#dc2626' }}>{outCount}</div>
          </div>
          <span className="kpi-icon-box kpi-icon-red"><AlertTriangle size={20} /></span>
        </div>
        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('inventory.statuses.LOW_STOCK')}</div>
            <div className="kpi-value" dir="ltr" style={{ color: '#d97706' }}>{lowCount}</div>
          </div>
          <span className="kpi-icon-box kpi-icon-amber"><AlertTriangle size={20} /></span>
        </div>
      </div>

      <div className="ref-card">
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('inventory.code')}</th>
                <th>{t('inventory.name')}</th>
                <th>{t('inventory.movements.warehouse')}</th>
                <th style={{ textAlign: 'center' }}>{t('inventory.totalQty')}</th>
                <th style={{ textAlign: 'center' }}>{t('inventory.reorderLevel')}</th>
                <th style={{ textAlign: 'center' }}>{t('inventory.status')}</th>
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
                pagination.pagedItems.map((a) => (
                  <tr key={`${a.product_id}-${a.warehouse_id}`}>
                    <td><span className="pill-doc" dir="ltr">{a.product_code}</span></td>
                    <td style={{ fontWeight: 700, color: '#0b2142' }}>{a.product_name}</td>
                    <td>{a.warehouse_name}</td>
                    <td dir="ltr" style={{ textAlign: 'center', fontWeight: 700, color: '#dc2626' }}>
                      {formatDecimalString(a.quantity, true)}
                    </td>
                    <td dir="ltr" style={{ textAlign: 'center', fontWeight: 600 }}>
                      {formatDecimalString(a.reorder_level, true)}
                    </td>
                    <td style={{ textAlign: 'center' }}>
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

        <div className="mobile-cards-list">
          {alerts.length === 0 ? (
            <div className="mobile-empty">{t('inventory.alerts.empty')}</div>
          ) : (
            pagination.pagedItems.map((a) => (
              <div key={`${a.product_id}-${a.warehouse_id}`} className="mobile-data-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <strong style={{ color: '#0b2142', fontSize: 14 }}>{a.product_name}</strong>
                  <span className={`pill-badge ${a.severity === 'OUT_OF_STOCK' ? 'pill-red' : 'pill-amber'}`}>
                    {t(`inventory.statuses.${a.severity}`)}
                  </span>
                </div>
                <div className="mobile-card-grid">
                  <div><span>{t('inventory.movements.warehouse')}</span><strong>{a.warehouse_name}</strong></div>
                  <div><span>{t('inventory.totalQty')}</span><strong dir="ltr" style={{ color: '#dc2626' }}>{formatDecimalString(a.quantity, true)}</strong></div>
                  <div><span>{t('inventory.reorderLevel')}</span><strong dir="ltr">{formatDecimalString(a.reorder_level, true)}</strong></div>
                </div>
              </div>
            ))
          )}
        </div>
        <ListPagination {...pagination.paginationProps} testIdPrefix="inventory-alerts" />
      </div>
    </div>
  );
};
