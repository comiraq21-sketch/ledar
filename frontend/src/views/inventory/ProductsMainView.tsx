import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  Warehouse,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type {
  CategoryItem,
  LowStockAlertItem,
  ProductItem,
  ProductsListResponse,
  UnitOfMeasureItem,
  WarehouseStatsItem,
} from '../../api/types';
import { ConfirmActionDialog, type ConfirmActionConfig } from '../../components/ConfirmActionDialog';
import { ListPagination, useListPagination } from '../../components/ListPagination';
import { MoneyInput } from '../../components/MoneyInput';
import { ProductThumbnail } from '../../components/ProductThumbnail';
import { RowActions } from '../../components/RowActions';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { exportTableToExcel, printBarcodeLabel, printTableReport } from '../../utils/tableExport';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { useDataSync } from '../../utils/dataSync';
import { formatDecimalString } from '../accounting/formatters';
import { ProductFormModal } from './ProductFormModal';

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
  const [advOpen, setAdvOpen] = useState(false);
  const [stockStatusFilter, setStockStatusFilter] = useState<'ALL' | 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK'>('ALL');
  const [activeFilter, setActiveFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');

  // Unified Add / Edit / Duplicate Product modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductItem | null>(null);
  const [duplicateProduct, setDuplicateProduct] = useState<ProductItem | null>(null);
  const [detailProduct, setDetailProduct] = useState<ProductItem | null>(null);

  const openAddModal = () => {
    setEditingProduct(null);
    setDuplicateProduct(null);
    setModalOpen(true);
  };

  const openEditModal = (p: ProductItem) => {
    setEditingProduct(p);
    setDuplicateProduct(null);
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
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [search, categoryFilter, warehouseFilter]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, session?.active_company?.id, session?.active_branch?.id]);

  useDataSync(() => {
    void loadAll();
  });

  const openDuplicateModal = (p: ProductItem) => {
    setEditingProduct(null);
    setDuplicateProduct(p);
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

  const products = data?.products ?? [];
  const whCols = data?.warehouses ?? [];

  const activeAdvCount = useMemo(() => {
    let c = 0;
    if (categoryFilter) c++;
    if (warehouseFilter) c++;
    if (stockStatusFilter !== 'ALL') c++;
    if (activeFilter !== 'ALL') c++;
    if (minPrice.trim()) c++;
    if (maxPrice.trim()) c++;
    return c;
  }, [categoryFilter, warehouseFilter, stockStatusFilter, activeFilter, minPrice, maxPrice]);

  const resetAdvanced = () => {
    setCategoryFilter('');
    setWarehouseFilter('');
    setStockStatusFilter('ALL');
    setActiveFilter('ALL');
    setMinPrice('');
    setMaxPrice('');
  };

  const displayedProducts = useMemo(() => {
    const minVal = minPrice.trim() ? Number(minPrice) : null;
    const maxVal = maxPrice.trim() ? Number(maxPrice) : null;
    return products.filter((p) => {
      if (stockStatusFilter !== 'ALL' && p.stock_status !== stockStatusFilter) return false;
      if (activeFilter === 'ACTIVE' && !p.is_active) return false;
      if (activeFilter === 'INACTIVE' && p.is_active) return false;
      const price = Number(p.retail_price_iqd || 0);
      if (minVal !== null && !Number.isNaN(minVal) && price < minVal) return false;
      if (maxVal !== null && !Number.isNaN(maxVal) && price > maxVal) return false;
      return true;
    });
  }, [products, stockStatusFilter, activeFilter, minPrice, maxPrice]);
  const pagination = useListPagination(displayedProducts, 25);

  return (
    <div className="sales-pro-view" data-testid="inventory-products-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#0d9488' }}>
            <Boxes size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('inventory.title')}</h1>
            <p className="card-subtitle">{t('inventory.subtitle')}</p>
          </div>
        </div>

        <div className="ref-toolbar">
          <div className="topbar-search">
            <Search size={15} className="topbar-search-icon" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('inventory.searchPlaceholder')}
              style={{ width: 200, backgroundColor: '#ffffff' }}
              data-testid="inv-search-input"
            />
          </div>
          <button
            type="button"
            className={`adv-search-btn ${advOpen || activeAdvCount > 0 ? 'active' : ''}`}
            onClick={() => setAdvOpen((v) => !v)}
            data-testid="inv-adv-search-btn"
          >
            <SlidersHorizontal size={15} />
            <span>{t('advSearch.button')}</span>
            {activeAdvCount > 0 && <span className="adv-search-badge">{activeAdvCount}</span>}
          </button>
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
                style={{ background: 'rgba(255,255,255,0.12)', color: '#ffffff', borderColor: 'rgba(255,255,255,0.28)' }}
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

      {advOpen && (
        <div className="adv-search-panel" data-testid="inv-adv-search-panel">
          <div className="adv-search-header">
            <span className="adv-search-title">
              <SlidersHorizontal size={16} /> {t('advSearch.title')}
            </span>
            <button type="button" className="btn btn-secondary" style={{ fontSize: 12, padding: '4px 10px' }} onClick={resetAdvanced}>
              <RotateCcw size={13} /> {t('advSearch.reset')}
            </button>
          </div>
          <div className="adv-search-grid">
            <div className="field">
              <label className="field-label">{t('inventory.category')}</label>
              <select className="select" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                <option value="">{t('inventory.allCategories')}</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label">{t('inventory.movements.warehouse')}</label>
              <select className="select" value={warehouseFilter} onChange={(e) => setWarehouseFilter(e.target.value)}>
                <option value="">{t('inventory.allWarehouses')}</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label">{t('inventory.status')}</label>
              <select className="select" value={stockStatusFilter} onChange={(e) => setStockStatusFilter(e.target.value as 'ALL' | 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK')}>
                <option value="ALL">{t('common.all')}</option>
                <option value="IN_STOCK">{t('inventory.statuses.IN_STOCK')}</option>
                <option value="LOW_STOCK">{t('inventory.statuses.LOW_STOCK')}</option>
                <option value="OUT_OF_STOCK">{t('inventory.statuses.OUT_OF_STOCK')}</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label">{t('inventory.adv.activityStatus')}</label>
              <select className="select" value={activeFilter} onChange={(e) => setActiveFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')}>
                <option value="ALL">{t('common.all')}</option>
                <option value="ACTIVE">{t('settings.branchesSection.active')}</option>
                <option value="INACTIVE">{t('settings.branchesSection.inactive')}</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label">{t('inventory.adv.minPrice')}</label>
              <MoneyInput className="input" currency="IQD" value={minPrice} onValueChange={setMinPrice} placeholder="0" />
            </div>
            <div className="field">
              <label className="field-label">{t('inventory.adv.maxPrice')}</label>
              <MoneyInput className="input" currency="IQD" value={maxPrice} onValueChange={setMaxPrice} placeholder="∞" />
            </div>
          </div>
        </div>
      )}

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

      {/* Products Table (Deep Navy Header) */}
      <div className="ref-card">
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
              ) : displayedProducts.length === 0 ? (
                <tr>
                  <td colSpan={10 + whCols.length} style={{ textAlign: 'center', padding: 28, color: '#64748b' }}>
                    {t('inventory.movements.empty')}
                  </td>
                </tr>
              ) : (
                pagination.pagedItems.map((p) => {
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
                        <button
                          type="button"
                          onClick={() => setDetailProduct(p)}
                          style={{
                            background: 'none',
                            border: 'none',
                            padding: 0,
                            textAlign: 'start',
                            fontWeight: 700,
                            color: '#0b2142',
                            lineHeight: 1.35,
                            cursor: 'pointer',
                          }}
                          title={p.name}
                          data-testid={`open-product-detail-${p.code}`}
                        >
                          {p.name}
                        </button>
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
          ) : displayedProducts.length === 0 ? (
            <div className="mobile-empty">{t('inventory.movements.empty')}</div>
          ) : (
            pagination.pagedItems.map((p) => {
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
                        { key: 'view', label: t('tableActions.view'), icon: <Eye size={14} />, tone: 'navy', onClick: () => setDetailProduct(p) },
                        { key: 'edit', label: t('tableActions.edit'), icon: <Pencil size={14} />, tone: 'blue', hidden: !canManage, onClick: () => openEditModal(p) },
                        { key: 'duplicate', label: t('tableActions.duplicate'), icon: <Copy size={14} />, tone: 'teal', hidden: !canManage, onClick: () => openDuplicateModal(p) },
                        { key: 'toggle', label: p.is_active ? t('tableActions.deactivate') : t('tableActions.activate'), icon: <Power size={14} />, tone: 'amber', hidden: !canManage, onClick: () => handleToggleProduct(p) },
                        { key: 'delete', label: t('tableActions.delete'), icon: <Trash2 size={14} />, tone: 'red', hidden: !canManage, onClick: () => handleDeleteProduct(p) },
                      ]}
                    />
                  </div>
                  <div className="mobile-card-grid">
                    <div>
                      <span>{t('inventory.totalQty')}</span>
                      <strong dir="ltr">{formatDecimalString(p.total_quantity, true)}</strong>
                    </div>
                    <div>
                      <span>{t('inventory.retailIqd')}</span>
                      <strong dir="ltr">{formatDecimalString(p.retail_price_iqd, true)} {t('common.iqdShort')}</strong>
                    </div>
                    <div>
                      <span>{t('inventory.stockValue')}</span>
                      <strong dir="ltr">{formatDecimalString(p.total_value_iqd, true)} {t('common.iqdShort')}</strong>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
        <ListPagination {...pagination.paginationProps} testIdPrefix="inventory-products" />
      </div>

      {modalOpen && (
        <ProductFormModal
          editingProduct={editingProduct}
          duplicateFrom={duplicateProduct}
          initialCategories={categories}
          initialUnits={units}
          onClose={() => {
            setModalOpen(false);
            setEditingProduct(null);
            setDuplicateProduct(null);
          }}
          onSaved={() => {
            setModalOpen(false);
            setEditingProduct(null);
            setDuplicateProduct(null);
            void loadAll();
          }}
        />
      )}

      {detailProduct && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={() => setDetailProduct(null)}>
          <div className="modal-card" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
            <div className="ledar-modal-header">
              <h2 className="card-title" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 10 }}>
                <ProductThumbnail src={detailProduct.image_url} name={detailProduct.name} size="xs" />
                <span>{detailProduct.name}</span>
              </h2>
              <button type="button" className="ledar-modal-close-btn" onClick={() => setDetailProduct(null)} aria-label={t('common.close')}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-scroll-body" style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 6 }}>
              <div className="mobile-card-grid" style={{ background: '#f8fafc', padding: 12, borderRadius: 10, border: '1px solid #e2e8f0' }}>
                <div><span>{t('inventory.code')}</span><strong dir="ltr">{detailProduct.code}</strong></div>
                <div><span>{t('inventory.baseUnit')}</span><strong>{detailProduct.base_unit_name}</strong></div>
                <div><span>{t('inventory.totalQty')}</span><strong dir="ltr">{formatDecimalString(detailProduct.total_quantity, true)} {detailProduct.base_unit_name}</strong></div>
                <div><span>{t('inventory.retailIqd')}</span><strong dir="ltr">{formatDecimalString(detailProduct.retail_price_iqd, true)} {t('common.iqdShort')}</strong></div>
                {detailProduct.packings && detailProduct.packings.length > 0 && (
                  <div style={{ gridColumn: '1 / -1', borderTop: '1px dashed #cbd5e1', paddingTop: 8 }}>
                    <span>{t('inventory.enableSecondaryPacking')}</span>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
                      {detailProduct.packings.map((pk) => (
                        <div key={pk.id} style={{ fontSize: 12.5, fontWeight: 700, color: '#0b2142' }}>
                          {pk.label} ({pk.conversion_factor} {detailProduct.base_unit_name}) — {t('inventory.cartonRetailPrice')}:{' '}
                          <span dir="ltr">{formatDecimalString(pk.retail_price_iqd, true)} {t('common.iqdShort')}</span> | {t('inventory.cartonPurchasePrice')}:{' '}
                          <span dir="ltr">{formatDecimalString(pk.purchase_price_iqd, true)} {t('common.iqdShort')}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              {detailProduct.warehouse_stocks && detailProduct.warehouse_stocks.length > 0 && (
                <div className="table-wrap" style={{ marginTop: 0 }}>
                  <table className="navy-table">
                    <thead>
                      <tr>
                        <th>{t('inventory.warehouse')}</th>
                        <th>{t('inventory.totalQty')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detailProduct.warehouse_stocks.map((ws) => (
                        <tr key={ws.warehouse_id}>
                          <td style={{ fontWeight: 700 }}>{ws.warehouse_name}</td>
                          <td dir="ltr" className="num-cell">{formatDecimalString(ws.quantity, true)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="modal-actions">
                {canManage && (
                  <button
                    type="button"
                    className="btn-ref-outline"
                    onClick={() => {
                      const target = detailProduct;
                      setDetailProduct(null);
                      openEditModal(target);
                    }}
                  >
                    <Pencil size={14} /> {t('tableActions.edit')}
                  </button>
                )}
                <button type="button" className="btn-ref-teal" onClick={() => setDetailProduct(null)}>
                  {t('common.close')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmActionDialog config={confirmCfg} onClose={() => setConfirmCfg(null)} />
    </div>
  );
};
