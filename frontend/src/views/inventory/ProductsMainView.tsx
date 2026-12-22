import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Barcode,
  Boxes,
  Copy,
  Eye,
  Pencil,
  Plus,
  Power,
  Search,
  Trash2,
  Warehouse,
} from 'lucide-react';
import { ApiError, apiRequest, apiUpload } from '../../api/client';
import type {
  CategoryItem,
  LowStockAlertItem,
  ProductItem,
  ProductsListResponse,
  UnitOfMeasureItem,
  WarehouseStatsItem,
} from '../../api/types';
import { ConfirmActionDialog, type ConfirmActionConfig } from '../../components/ConfirmActionDialog';
import { ProductImageUploader } from '../../components/ProductImageUploader';
import { ProductThumbnail } from '../../components/ProductThumbnail';
import { RowActions } from '../../components/RowActions';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { exportTableToExcel, printBarcodeLabel, printTableReport } from '../../utils/tableExport';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { formatDecimalString } from '../accounting/formatters';

interface ProductsMainViewProps {
  onGoTransfer: () => void;
  onGoAlerts: () => void;
}

export const ProductsMainView: React.FC<ProductsMainViewProps> = ({
  onGoTransfer,
  onGoAlerts,
}) => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('inventory.manage');
  const [confirmCfg, setConfirmCfg] = useState<ConfirmActionConfig | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [data, setData] = useState<ProductsListResponse | null>(null);
  const [warehouses, setWarehouses] = useState<WarehouseStatsItem[]>([]);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [units, setUnits] = useState<UnitOfMeasureItem[]>([]);
  const [alerts, setAlerts] = useState<LowStockAlertItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [warehouseFilter, setWarehouseFilter] = useState('');

  // Add / Edit Product modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductItem | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [nameCkb, setNameCkb] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [barcode, setBarcode] = useState('');
  const [baseUnitId, setBaseUnitId] = useState('');
  const [retailIqd, setRetailIqd] = useState('');
  const [wholesaleIqd, setWholesaleIqd] = useState('');
  const [retailUsd, setRetailUsd] = useState('');
  const [reorderLevel, setReorderLevel] = useState('5');
  const [trackExpiry, setTrackExpiry] = useState(false);
  const [trackSerial, setTrackSerial] = useState(false);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [imageRemoved, setImageRemoved] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const openAddModal = () => {
    setEditingProduct(null);
    setCode('');
    setName('');
    setNameEn('');
    setNameCkb('');
    setCategoryId('');
    setBarcode('');
    setRetailIqd('');
    setWholesaleIqd('');
    setRetailUsd('');
    setReorderLevel('5');
    setTrackExpiry(false);
    setTrackSerial(false);
    setImageFile(null);
    setImagePreviewUrl(null);
    setImageRemoved(false);
    setImageError(null);
    setModalError(null);
    setModalOpen(true);
  };

  const openEditModal = (p: ProductItem) => {
    setEditingProduct(p);
    setCode(p.code);
    setName(p.name);
    setNameEn(p.name_en || '');
    setNameCkb(p.name_ckb || '');
    setCategoryId(p.category_id || '');
    setBarcode(p.barcode || '');
    setBaseUnitId(p.base_unit_id);
    setRetailIqd(p.retail_price_iqd);
    setWholesaleIqd(p.wholesale_price_iqd);
    setRetailUsd(p.retail_price_usd || '');
    setReorderLevel(p.reorder_level);
    setTrackExpiry(p.track_expiry);
    setTrackSerial(p.track_serial);
    setImageFile(null);
    setImagePreviewUrl(null);
    setImageRemoved(false);
    setImageError(null);
    setModalError(null);
    setModalOpen(true);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (categoryFilter) params.set('category_id', categoryFilter);
      if (warehouseFilter) params.set('warehouse_id', warehouseFilter);

      const [prodRes, whRes, catRes, unitRes, alertRes] = await Promise.all([
        apiRequest<ProductsListResponse>(`/api/v1/inventory/products/?${params.toString()}`),
        apiRequest<WarehouseStatsItem[]>('/api/v1/inventory/warehouses/'),
        apiRequest<CategoryItem[]>('/api/v1/inventory/categories/'),
        apiRequest<UnitOfMeasureItem[]>('/api/v1/inventory/units/'),
        apiRequest<LowStockAlertItem[]>('/api/v1/inventory/alerts/'),
      ]);
      setData(prodRes);
      setWarehouses(whRes);
      setCategories(catRes);
      setUnits(unitRes);
      setAlerts(alertRes);
      if (unitRes.length > 0 && !baseUnitId) {
        setBaseUnitId(unitRes[0].id);
      }
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [search, categoryFilter, warehouseFilter, baseUnitId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, session?.active_company?.id, session?.active_branch?.id]);

  const openDuplicateModal = (p: ProductItem) => {
    setEditingProduct(null);
    setCode(`${p.code}-COPY`);
    setName(`${p.name} (نسخة)`);
    setNameEn(p.name_en ? `${p.name_en} (Copy)` : '');
    setNameCkb(p.name_ckb || '');
    setCategoryId(p.category_id || '');
    setBarcode('');
    setBaseUnitId(p.base_unit_id);
    setRetailIqd(p.retail_price_iqd);
    setWholesaleIqd(p.wholesale_price_iqd);
    setRetailUsd(p.retail_price_usd || '');
    setReorderLevel(p.reorder_level);
    setTrackExpiry(p.track_expiry);
    setTrackSerial(p.track_serial);
    setImageFile(null);
    setImagePreviewUrl(null);
    setImageRemoved(false);
    setImageError(null);
    setModalError(null);
    setModalOpen(true);
  };

  const handleToggleProduct = (p: ProductItem) => {
    setConfirmCfg({
      title: t('tableActions.confirmToggleTitle'),
      targetName: `${p.code} — ${p.name}`,
      impact: t('tableActions.impactToggleProduct'),
      confirmLabel: p.is_active ? t('tableActions.deactivate') : t('tableActions.activate'),
      tone: 'warning',
      showReason: true,
      onConfirm: async () => {
        setActionError(null);
        try {
          await apiRequest(`/api/v1/inventory/products/${p.id}/`, {
            method: 'PATCH',
            body: { is_active: !p.is_active },
          });
          await loadAll();
        } catch (err) {
          setActionError(err instanceof ApiError ? err.message : t('common.error'));
        }
      },
    });
  };

  const handleDeleteProduct = (p: ProductItem) => {
    setConfirmCfg({
      title: t('tableActions.confirmDeleteTitle'),
      targetName: `${p.code} — ${p.name}`,
      impact: t('tableActions.impactDeleteProduct'),
      confirmLabel: t('tableActions.delete'),
      tone: 'danger',
      showReason: true,
      onConfirm: async () => {
        setActionError(null);
        try {
          await apiRequest(`/api/v1/inventory/products/${p.id}/`, { method: 'DELETE' });
          await loadAll();
        } catch (err) {
          setActionError(err instanceof ApiError ? err.message : t('common.error'));
        }
      },
    });
  };

  const handleExportProducts = (mode: 'excel' | 'print') => {
    const headers = [
      t('inventory.code'),
      t('inventory.name'),
      t('inventory.category'),
      ...whCols.map((w) => w.name),
      t('inventory.totalQty'),
      t('inventory.avgCost'),
      t('inventory.retailIqd'),
      t('inventory.stockValue'),
      t('inventory.status'),
    ];
    const rows = products.map((p) => [
      p.code,
      p.name,
      p.category_name ?? '',
      ...p.warehouse_stocks.map((ws) => ws.quantity),
      p.total_quantity,
      p.average_cost_iqd,
      p.retail_price_iqd,
      p.total_value_iqd,
      t(`inventory.statuses.${p.stock_status}`),
    ]);
    if (mode === 'excel') {
      exportTableToExcel('ledar-products.csv', headers, rows);
    } else {
      printTableReport(t('inventory.title'), session?.active_company?.name ?? t('brand.name'), headers, rows, dir);
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (imageError) return;
    setSaving(true);
    setModalError(null);
    try {
      let targetProductId: string;
      if (editingProduct) {
        await apiRequest(`/api/v1/inventory/products/${editingProduct.id}/`, {
          method: 'PATCH',
          body: {
            name: name.trim(),
            name_en: nameEn.trim(),
            name_ckb: nameCkb.trim(),
            retail_price_iqd: retailIqd.trim() || '0',
            wholesale_price_iqd: wholesaleIqd.trim() || '0',
            reorder_level: reorderLevel.trim() || '0',
          },
        });
        targetProductId = editingProduct.id;
      } else {
        const created = await apiRequest<{ id: string }>('/api/v1/inventory/products/', {
          method: 'POST',
          body: {
            code: code.trim(),
            name: name.trim(),
            name_en: nameEn.trim(),
            name_ckb: nameCkb.trim(),
            category_id: categoryId || null,
            barcode: barcode.trim() || null,
            base_unit_id: baseUnitId,
            retail_price_iqd: retailIqd.trim() || '0',
            wholesale_price_iqd: wholesaleIqd.trim() || '0',
            retail_price_usd: retailUsd.trim() || null,
            reorder_level: reorderLevel.trim() || '0',
            track_expiry: trackExpiry,
            track_serial: trackSerial,
          },
        });
        targetProductId = created.id;
      }

      if (imageFile) {
        const fd = new FormData();
        fd.append('image', imageFile);
        await apiUpload(`/api/v1/inventory/products/${targetProductId}/image/`, fd);
      } else if (editingProduct && imageRemoved && editingProduct.image_url) {
        await apiRequest(`/api/v1/inventory/products/${targetProductId}/image/`, { method: 'DELETE' });
      }

      setModalOpen(false);
      await loadAll();
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const products = data?.products ?? [];
  const whCols = data?.warehouses ?? [];

  return (
    <div data-testid="inventory-products-view">
      <div className="ref-page-header">
        <div>
          <h1 className="ref-page-title">{t('inventory.title')}</h1>
          <p className="card-subtitle" style={{ marginTop: 4 }}>
            {t('inventory.subtitle')}
          </p>
        </div>

        <div className="ref-toolbar">
          <TableToolbarActions
            onExportExcel={() => handleExportProducts('excel')}
            onPrintPdf={() => handleExportProducts('print')}
            testIdPrefix="products"
          />
          {canManage && (
            <>
              <button
                type="button"
                className="btn-ref-outline"
                onClick={onGoTransfer}
                data-testid="inv-transfer-shortcut-btn"
              >
                <ArrowLeftRight size={15} />
                <span>{t('inventory.transferBtn')}</span>
              </button>
              <button
                type="button"
                className="btn-ref-teal"
                onClick={openAddModal}
                data-testid="inv-add-product-btn"
              >
                <Plus size={16} />
                <span>{t('inventory.addProduct')}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* KPI Cards: Total Inventory Value + Warehouses + Low Stock Alerts */}
      <div className="kpi-grid-4">
        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('inventory.totalValue')}</div>
            <div className="kpi-value" dir="ltr" data-testid="inv-total-value">
              {formatDecimalString(data?.total_inventory_value_iqd, true)} {t('common.iqdShort')}
            </div>
            <div className="kpi-sub-pill">
              {t('inventory.totalProducts')}: {products.length}
            </div>
          </div>
          <span className="kpi-icon-box kpi-icon-navy">
            <Boxes size={22} />
          </span>
        </div>

        {warehouses.slice(0, 2).map((wh, idx) => (
          <div className="kpi-card" key={wh.id} data-testid={`warehouse-card-${wh.code}`}>
            <div>
              <div className="kpi-label">{wh.name}</div>
              <div className="kpi-value" dir="ltr">
                {formatDecimalString(wh.total_quantity, true)}
              </div>
              <div className="kpi-sub-pill" dir="ltr">
                {formatDecimalString(wh.total_value_iqd, true)} {t('common.iqdShort')}
              </div>
            </div>
            <span className={`kpi-icon-box ${idx === 0 ? 'kpi-icon-green' : 'kpi-icon-blue'}`}>
              <Warehouse size={22} />
            </span>
          </div>
        ))}

        <div
          className="kpi-card"
          style={{ cursor: 'pointer' }}
          onClick={onGoAlerts}
          data-testid="inv-alerts-kpi"
        >
          <div>
            <div className="kpi-label">{t('inventory.lowAlertsCount')}</div>
            <div className="kpi-value" style={{ color: alerts.length > 0 ? '#dc2626' : '#059669' }}>
              {alerts.length}
            </div>
          </div>
          <span className={`kpi-icon-box ${alerts.length > 0 ? 'kpi-icon-red' : 'kpi-icon-green'}`}>
            <AlertTriangle size={22} />
          </span>
        </div>
      </div>

      {actionError && <div className="alert alert-error" style={{ marginBottom: 14 }}>{actionError}</div>}

      {/* Filters & Products Table (Deep Navy Header) */}
      <div className="ref-card">
        <div
          style={{
            padding: '14px 18px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
            borderBottom: '1px solid #eef2f6',
          }}
        >
          <div className="topbar-search">
            <Search size={15} className="topbar-search-icon" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('inventory.searchPlaceholder')}
              style={{ width: 240, backgroundColor: '#f8fafc' }}
              data-testid="inv-search-input"
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <select
              className="select"
              style={{ width: 'auto' }}
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="">{t('inventory.allCategories')}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              className="select"
              style={{ width: 'auto' }}
              value={warehouseFilter}
              onChange={(e) => setWarehouseFilter(e.target.value)}
            >
              <option value="">{t('inventory.allWarehouses')}</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th className="col-hide-sm">{t('inventory.code')}</th>
                <th className="col-thumb">{t('productImage.shortLabel')}</th>
                <th>{t('inventory.name')}</th>
                <th className="col-hide-md">{t('inventory.category')}</th>
                {whCols.map((w) => (
                  <th key={w.id} className="col-hide-sm">{w.name}</th>
                ))}
                <th>{t('inventory.totalQty')}</th>
                <th className="col-hide-sm">{t('inventory.avgCost')}</th>
                <th className="col-hide-sm">{t('inventory.retailIqd')}</th>
                <th className="col-hide-sm">{t('inventory.stockValue')}</th>
                <th>{t('inventory.status')}</th>
                <th className="col-actions">{t('tableActions.column')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={10 + whCols.length} style={{ textAlign: 'center', padding: 28 }}>
                    {t('common.loading')}
                  </td>
                </tr>
              ) : products.length === 0 ? (
                <tr>
                  <td colSpan={10 + whCols.length} style={{ textAlign: 'center', padding: 28, color: '#64748b' }}>
                    {t('inventory.movements.empty')}
                  </td>
                </tr>
              ) : (
                products.map((p) => {
                  const statusCls =
                    p.stock_status === 'IN_STOCK'
                      ? 'pill-green'
                      : p.stock_status === 'LOW_STOCK'
                      ? 'pill-amber'
                      : 'pill-red';
                  return (
                    <tr key={p.id} data-testid={`product-row-${p.code}`}>
                      <td dir="ltr" className="num-cell col-hide-sm">
                        <span className="pill-doc">{p.code}</span>
                      </td>
                      <td className="col-thumb">
                        <ProductThumbnail
                          src={p.image_url}
                          name={p.name}
                          size="sm"
                          testId={`product-thumb-${p.code}`}
                        />
                      </td>
                      <td>
                        <div style={{ fontWeight: 700, color: '#0b2142', lineHeight: 1.35 }} title={p.name}>
                          {p.name}
                        </div>
                        {p.barcode && (
                          <div style={{ fontSize: 11.5, color: '#64748b' }} dir="ltr">
                            {p.barcode}
                          </div>
                        )}
                      </td>
                      <td className="col-hide-md">{p.category_name ?? '—'}</td>
                      {p.warehouse_stocks.map((ws) => (
                        <td
                          key={ws.warehouse_id}
                          dir="ltr"
                          className="num-cell col-hide-sm"
                          data-testid={`stock-${p.code}-${ws.warehouse_code}`}
                        >
                          {formatDecimalString(ws.quantity, true)}
                        </td>
                      ))}
                      <td dir="ltr" className="num-cell" data-testid={`total-qty-${p.code}`}>
                        {formatDecimalString(p.total_quantity, true)}
                      </td>
                      <td dir="ltr" className="num-cell col-hide-sm">
                        {formatDecimalString(p.average_cost_iqd, true)}
                      </td>
                      <td dir="ltr" className="num-cell col-hide-sm">
                        <div>{formatDecimalString(p.retail_price_iqd, true)}</div>
                        {p.retail_price_usd && (
                          <div style={{ fontSize: 11.5, color: '#0d9488' }}>
                            ${formatDecimalString(p.retail_price_usd, true)}
                          </div>
                        )}
                      </td>
                      <td dir="ltr" className="num-cell col-hide-sm" data-testid={`stock-value-${p.code}`}>
                        {formatDecimalString(p.total_value_iqd, true)}
                      </td>
                      <td>
                        <span className={`pill-badge ${statusCls}`}>
                          {t(`inventory.statuses.${p.stock_status}`)}
                        </span>
                      </td>
                      <td className="col-actions">
                        <RowActions
                          rowTestId={p.code}
                          actions={[
                            {
                              key: 'view',
                              label: t('tableActions.view'),
                              icon: <Eye size={14} />,
                              tone: 'navy',
                              onClick: () => openEditModal(p),
                            },
                            {
                              key: 'edit',
                              label: t('tableActions.edit'),
                              icon: <Pencil size={14} />,
                              tone: 'blue',
                              hidden: !canManage,
                              onClick: () => openEditModal(p),
                              testId: `edit-product-${p.code}`,
                            },
                            {
                              key: 'barcode',
                              label: t('tableActions.printBarcode'),
                              icon: <Barcode size={14} />,
                              tone: 'purple',
                              onClick: () =>
                                printBarcodeLabel(
                                  p,
                                  session?.active_company?.name ?? t('brand.name'),
                                  t('common.iqdShort')
                                ),
                            },
                            {
                              key: 'duplicate',
                              label: t('tableActions.duplicate'),
                              icon: <Copy size={14} />,
                              tone: 'teal',
                              hidden: !canManage,
                              onClick: () => openDuplicateModal(p),
                            },
                            {
                              key: 'toggle',
                              label: p.is_active ? t('tableActions.deactivate') : t('tableActions.activate'),
                              icon: <Power size={14} />,
                              tone: 'amber',
                              hidden: !canManage,
                              onClick: () => handleToggleProduct(p),
                            },
                            {
                              key: 'delete',
                              label: t('tableActions.delete'),
                              icon: <Trash2 size={14} />,
                              tone: 'red',
                              hidden: !canManage,
                              onClick: () => handleDeleteProduct(p),
                              testId: `delete-product-${p.code}`,
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Dedicated Mobile Product Cards */}
        <div className="mobile-cards-list" data-testid="mobile-products-cards">
          {loading ? (
            <div className="mobile-empty">{t('common.loading')}</div>
          ) : products.length === 0 ? (
            <div className="mobile-empty">{t('inventory.movements.empty')}</div>
          ) : (
            products.map((p) => {
              const statusCls =
                p.stock_status === 'IN_STOCK'
                  ? 'pill-green'
                  : p.stock_status === 'LOW_STOCK'
                  ? 'pill-amber'
                  : 'pill-red';
              return (
                <div key={p.id} className="mobile-data-card" data-testid={`mobile-product-card-${p.code}`}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                    <ProductThumbnail src={p.image_url} name={p.name} size="sm" />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 800, color: '#0b2142', fontSize: 14, lineHeight: 1.3 }}>{p.name}</div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                        <span className="pill-doc" dir="ltr">{p.code}</span>
                        <span className={`pill-badge ${statusCls}`}>{t(`inventory.statuses.${p.stock_status}`)}</span>
                      </div>
                    </div>
                    <RowActions
                      rowTestId={`m-${p.code}`}
                      actions={[
                        { key: 'edit', label: t('tableActions.edit'), icon: <Pencil size={14} />, tone: 'blue', hidden: !canManage, onClick: () => openEditModal(p) },
                        { key: 'duplicate', label: t('tableActions.duplicate'), icon: <Copy size={14} />, tone: 'teal', hidden: !canManage, onClick: () => openDuplicateModal(p) },
                        { key: 'toggle', label: p.is_active ? t('tableActions.deactivate') : t('tableActions.activate'), icon: <Power size={14} />, tone: 'amber', hidden: !canManage, onClick: () => handleToggleProduct(p) },
                        { key: 'delete', label: t('tableActions.delete'), icon: <Trash2 size={14} />, tone: 'red', hidden: !canManage, onClick: () => handleDeleteProduct(p) },
                      ]}
                    />
                  </div>
                  <div className="mobile-card-grid">
                    <div>
                      <span>{t('inventory.table.total')}</span>
                      <strong dir="ltr">{formatDecimalString(p.total_quantity, true)}</strong>
                    </div>
                    <div>
                      <span>{t('inventory.table.retailPrice')}</span>
                      <strong dir="ltr">{formatDecimalString(p.retail_price_iqd, true)} {t('common.iqdShort')}</strong>
                    </div>
                    <div>
                      <span>{t('inventory.table.stockValue')}</span>
                      <strong dir="ltr">{formatDecimalString(p.total_value_iqd, true)} {t('common.iqdShort')}</strong>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Add / Edit Product Modal */}
      {modalOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" data-testid="product-modal">
          <div className="modal-card" style={{ maxWidth: 580, maxHeight: '90vh', overflowY: 'auto' }}>
            <h2 className="card-title" style={{ marginBottom: 14 }}>
              {editingProduct ? t('productImage.editProduct') : t('inventory.addProduct')}
            </h2>

            {modalError && (
              <div className="alert alert-error" style={{ marginBottom: 12 }}>
                {modalError}
              </div>
            )}

            <form onSubmit={handleSaveProduct} className="auth-form">
              <ProductImageUploader
                productName={name}
                currentImageUrl={editingProduct?.image_url}
                previewUrl={imagePreviewUrl}
                removed={imageRemoved}
                onSelectFile={(file, url) => {
                  setImageFile(file);
                  setImagePreviewUrl(url);
                  setImageRemoved(false);
                }}
                onRemove={() => {
                  setImageFile(null);
                  setImagePreviewUrl(null);
                  setImageRemoved(true);
                }}
                error={imageError}
                onError={setImageError}
              />

              <div className="form-grid">
                <div className="field">
                  <label className="field-label">{t('inventory.code')}</label>
                  <input className="input" dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} disabled={Boolean(editingProduct)} required />
                </div>
                <div className="field">
                  <label className="field-label">{t('inventory.barcode')}</label>
                  <input className="input" dir="ltr" value={barcode} onChange={(e) => setBarcode(e.target.value)} />
                </div>
              </div>

              <div className="field">
                <label className="field-label">{t('inventory.name')}</label>
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
              </div>

              <div className="form-grid">
                <div className="field">
                  <label className="field-label">{t('inventory.nameEn')}</label>
                  <input className="input" dir="ltr" value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
                </div>
                <div className="field">
                  <label className="field-label">{t('inventory.nameCkb')}</label>
                  <input className="input" value={nameCkb} onChange={(e) => setNameCkb(e.target.value)} />
                </div>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label className="field-label">{t('inventory.category')}</label>
                  <select className="select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                    <option value="">—</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label className="field-label">{t('inventory.baseUnit')}</label>
                  <select className="select" value={baseUnitId} onChange={(e) => setBaseUnitId(e.target.value)} required>
                    {units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label className="field-label">{t('inventory.retailIqd')}</label>
                  <input className="input" dir="ltr" inputMode="decimal" value={retailIqd} onChange={(e) => setRetailIqd(e.target.value)} required />
                </div>
                <div className="field">
                  <label className="field-label">{t('inventory.wholesaleIqd')}</label>
                  <input className="input" dir="ltr" inputMode="decimal" value={wholesaleIqd} onChange={(e) => setWholesaleIqd(e.target.value)} required />
                </div>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label className="field-label">{t('inventory.retailUsd')}</label>
                  <input className="input" dir="ltr" inputMode="decimal" value={retailUsd} onChange={(e) => setRetailUsd(e.target.value)} />
                </div>
                <div className="field">
                  <label className="field-label">{t('inventory.reorderLevel')}</label>
                  <input className="input" dir="ltr" inputMode="decimal" value={reorderLevel} onChange={(e) => setReorderLevel(e.target.value)} />
                </div>
              </div>

              <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
                <label className="checkbox-row">
                  <input type="checkbox" checked={trackExpiry} onChange={(e) => setTrackExpiry(e.target.checked)} />
                  <span>{t('inventory.trackExpiry')}</span>
                </label>
                <label className="checkbox-row">
                  <input type="checkbox" checked={trackSerial} onChange={(e) => setTrackSerial(e.target.checked)} />
                  <span>{t('inventory.trackSerial')}</span>
                </label>
              </div>

              <div className="modal-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>
                  {t('common.cancel')}
                </button>
                <button type="submit" className="btn-ref-teal" disabled={saving}>
                  {t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <ConfirmActionDialog config={confirmCfg} onClose={() => setConfirmCfg(null)} />
    </div>
  );
};
