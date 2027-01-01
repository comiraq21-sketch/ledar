import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Barcode,
  Boxes,
  Copy,
  Eye,
  PackagePlus,
  Pencil,
  Plus,
  Power,
  RotateCcw,
  Ruler,
  Search,
  SlidersHorizontal,
  Tag,
  Trash2,
  Warehouse,
  X,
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
import { MoneyInput } from '../../components/MoneyInput';
import { ProductImageUploader } from '../../components/ProductImageUploader';
import { ProductThumbnail } from '../../components/ProductThumbnail';
import { RowActions } from '../../components/RowActions';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { exportTableToExcel, printBarcodeLabel, printTableReport } from '../../utils/tableExport';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { useDataSync } from '../../utils/dataSync';
import { formatDecimalString } from '../accounting/formatters';
import { InventoryLookupManagerModal } from './InventoryLookupManagerModal';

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
  const [lookupModal, setLookupModal] = useState<'category' | 'unit' | null>(null);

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
  const [secondaryEnabled, setSecondaryEnabled] = useState(false);
  const [secondaryUnitId, setSecondaryUnitId] = useState('');
  const [conversionFactor, setConversionFactor] = useState('');
  const [secondaryRetailIqd, setSecondaryRetailIqd] = useState('');
  const [secondaryPurchaseIqd, setSecondaryPurchaseIqd] = useState('');
  const [secondaryRetailTouched, setSecondaryRetailTouched] = useState(false);
  const [secondaryPurchaseTouched, setSecondaryPurchaseTouched] = useState(false);
  const [detailProduct, setDetailProduct] = useState<ProductItem | null>(null);

  const findDefaultCartonUnitId = useCallback(
    (unitList: UnitOfMeasureItem[], excludeId: string) => {
      const candidates = unitList.filter((u) => u.id !== excludeId);
      const cartonMatch = candidates.find(
        (u) =>
          ['BOX', 'CARTON', 'CTN'].includes((u.code || '').toUpperCase()) ||
          /كارتون|كرتون|carton|box/i.test(u.name || '')
      );
      return cartonMatch?.id || candidates[0]?.id || '';
    },
    []
  );

  const computeAutoCartonPrice = (piecePrice: string, factor: string) => {
    const p = Number(piecePrice);
    const f = Number(factor);
    if (!Number.isFinite(p) || !Number.isFinite(f) || p <= 0 || f <= 0) return '';
    return String(Math.round(p * f * 100) / 100);
  };

  const handleToggleSecondary = (enabled: boolean) => {
    setSecondaryEnabled(enabled);
    if (enabled) {
      const defUnit = secondaryUnitId && secondaryUnitId !== baseUnitId
        ? secondaryUnitId
        : findDefaultCartonUnitId(units, baseUnitId);
      const defFactor = conversionFactor || '24';
      setSecondaryUnitId(defUnit);
      setConversionFactor(defFactor);
      if (!secondaryRetailTouched) {
        setSecondaryRetailIqd(computeAutoCartonPrice(retailIqd, defFactor));
      }
      if (!secondaryPurchaseTouched) {
        setSecondaryPurchaseIqd(computeAutoCartonPrice(wholesaleIqd, defFactor));
      }
    } else {
      setSecondaryUnitId('');
      setConversionFactor('');
      setSecondaryRetailIqd('');
      setSecondaryPurchaseIqd('');
      setSecondaryRetailTouched(false);
      setSecondaryPurchaseTouched(false);
    }
  };

  const openAddModal = () => {
    setEditingProduct(null);
    setCode('');
    setName('');
    setNameEn('');
    setNameCkb('');
    setCategoryId('');
    setBarcode('');
    setSecondaryEnabled(false);
    setSecondaryUnitId('');
    setConversionFactor('');
    setSecondaryRetailIqd('');
    setSecondaryPurchaseIqd('');
    setSecondaryRetailTouched(false);
    setSecondaryPurchaseTouched(false);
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
    const hasSecondary = Boolean(p.secondary_unit_id && p.conversion_factor);
    setEditingProduct(p);
    setCode(p.code);
    setName(p.name);
    setNameEn(p.name_en || '');
    setNameCkb(p.name_ckb || '');
    setCategoryId(p.category_id || '');
    setBarcode(p.barcode || '');
    setBaseUnitId(p.base_unit_id);
    setSecondaryEnabled(hasSecondary);
    setSecondaryUnitId(p.secondary_unit_id || '');
    setConversionFactor(p.conversion_factor ? String(p.conversion_factor) : '');
    setSecondaryRetailIqd(p.secondary_retail_price_iqd || '');
    setSecondaryPurchaseIqd(p.secondary_purchase_price_iqd || '');
    setSecondaryRetailTouched(Boolean(p.secondary_retail_price_iqd));
    setSecondaryPurchaseTouched(Boolean(p.secondary_purchase_price_iqd));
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

  useDataSync(() => {
    void loadAll();
  });

  const openDuplicateModal = (p: ProductItem) => {
    const hasSecondary = Boolean(p.secondary_unit_id && p.conversion_factor);
    setEditingProduct(null);
    setCode(`${p.code}-COPY`);
    setName(`${p.name} (نسخة)`);
    setNameEn(p.name_en ? `${p.name_en} (Copy)` : '');
    setNameCkb(p.name_ckb || '');
    setCategoryId(p.category_id || '');
    setBarcode('');
    setBaseUnitId(p.base_unit_id);
    setSecondaryEnabled(hasSecondary);
    setSecondaryUnitId(p.secondary_unit_id || '');
    setConversionFactor(p.conversion_factor ? String(p.conversion_factor) : '');
    setSecondaryRetailIqd(p.secondary_retail_price_iqd || '');
    setSecondaryPurchaseIqd(p.secondary_purchase_price_iqd || '');
    setSecondaryRetailTouched(Boolean(p.secondary_retail_price_iqd));
    setSecondaryPurchaseTouched(Boolean(p.secondary_purchase_price_iqd));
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
    if (secondaryEnabled && (!secondaryUnitId || !conversionFactor.trim() || Number(conversionFactor) <= 0)) {
      setModalError(t('inventory.cartonPackingRequired'));
      return;
    }
    setSaving(true);
    setModalError(null);
    const resolvedSecUnit = secondaryEnabled ? secondaryUnitId : null;
    const resolvedFactor = secondaryEnabled ? conversionFactor.trim() : null;
    const resolvedSecRetail = secondaryEnabled
      ? (secondaryRetailIqd.trim() || computeAutoCartonPrice(retailIqd, conversionFactor) || null)
      : null;
    const resolvedSecPurchase = secondaryEnabled
      ? (secondaryPurchaseIqd.trim() || computeAutoCartonPrice(wholesaleIqd, conversionFactor) || null)
      : null;
    try {
      let targetProductId: string;
      if (editingProduct) {
        await apiRequest(`/api/v1/inventory/products/${editingProduct.id}/`, {
          method: 'PATCH',
          body: {
            name: name.trim(),
            name_en: nameEn.trim(),
            name_ckb: nameCkb.trim(),
            category_id: categoryId || null,
            base_unit_id: baseUnitId,
            secondary_unit_id: resolvedSecUnit,
            conversion_factor: resolvedFactor,
            secondary_retail_price_iqd: resolvedSecRetail,
            secondary_purchase_price_iqd: resolvedSecPurchase,
            barcode: barcode.trim() || null,
            retail_price_iqd: retailIqd.trim() || '0',
            wholesale_price_iqd: wholesaleIqd.trim() || '0',
            retail_price_usd: retailUsd.trim() || null,
            reorder_level: reorderLevel.trim() || '0',
            track_expiry: trackExpiry,
            track_serial: trackSerial,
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
            secondary_unit_id: resolvedSecUnit,
            conversion_factor: resolvedFactor,
            secondary_retail_price_iqd: resolvedSecRetail,
            secondary_purchase_price_iqd: resolvedSecPurchase,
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
                displayedProducts.map((p) => {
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
          ) : displayedProducts.length === 0 ? (
            <div className="mobile-empty">{t('inventory.movements.empty')}</div>
          ) : (
            displayedProducts.map((p) => {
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
      </div>

      {/* Executive Add / Edit Product Modal */}
      {modalOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalOpen(false);
          }}
          data-testid="product-modal"
        >
          <div
            className="modal-card"
            style={{
              maxWidth: 680,
              width: '95vw',
              maxHeight: '92vh',
              padding: 0,
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
              borderRadius: 18,
              border: '1px solid #cbd5e1',
              boxShadow: '0 24px 60px rgba(11, 33, 66, 0.28)',
            }}
          >
            {/* Modal Executive Header */}
            <div
              style={{
                background: 'linear-gradient(135deg, #0b2142 0%, #153462 100%)',
                color: '#ffffff',
                padding: '16px 22px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 12,
                    background: 'rgba(20, 184, 166, 0.22)',
                    color: '#5eead4',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <PackagePlus size={20} />
                </span>
                <div>
                  <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>
                    {editingProduct ? t('productImage.editProduct') : t('inventory.addProduct')}
                  </h2>
                  <p style={{ margin: '2px 0 0', fontSize: 12, color: 'rgba(255,255,255,0.75)' }}>
                    {t('inventory.productModalSubtitle')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                style={{
                  background: 'rgba(255,255,255,0.12)',
                  border: 'none',
                  color: '#ffffff',
                  width: 34,
                  height: 34,
                  borderRadius: 10,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                }}
                aria-label={t('common.cancel')}
              >
                <X size={17} />
              </button>
            </div>

            <form
              onSubmit={handleSaveProduct}
              style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}
            >
              <div style={{ padding: 20, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
                {modalError && (
                  <div className="alert alert-error" style={{ margin: 0 }}>
                    {modalError}
                  </div>
                )}

                {/* Section 1: Image & Identity */}
                <div
                  style={{
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    borderRadius: 14,
                    padding: 16,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 12,
                  }}
                >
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
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label">{t('inventory.code')}</label>
                      <input className="input" dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} disabled={Boolean(editingProduct)} required />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label">{t('inventory.barcode')}</label>
                      <input className="input" dir="ltr" value={barcode} onChange={(e) => setBarcode(e.target.value)} />
                    </div>
                  </div>

                  <div className="field" style={{ marginBottom: 0 }}>
                    <label className="field-label">{t('inventory.name')}</label>
                    <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
                  </div>

                  <div className="form-grid">
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label">{t('inventory.nameEn')}</label>
                      <input className="input" dir="ltr" value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label">{t('inventory.nameCkb')}</label>
                      <input className="input" value={nameCkb} onChange={(e) => setNameCkb(e.target.value)} />
                    </div>
                  </div>
                </div>

                {/* Section 2: Category & Base Unit with Popup Managers */}
                <div
                  style={{
                    background: '#ffffff',
                    border: '1px solid #e2e8f0',
                    borderRadius: 14,
                    padding: 16,
                  }}
                >
                  <div className="form-grid">
                    <div className="field" style={{ marginBottom: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                        <label className="field-label" style={{ margin: 0 }}>{t('inventory.category')}</label>
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => setLookupModal('category')}
                            data-testid="manage-categories-inline-btn"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              background: '#f0fdfa',
                              color: '#0f766e',
                              border: '1px solid #99f6e4',
                              borderRadius: 8,
                              padding: '3px 9px',
                              fontSize: 11.5,
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                          >
                            <Tag size={12} />
                            <span>{t('inventory.lookup.manageBtn')}</span>
                          </button>
                        )}
                      </div>
                      <select className="select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                        <option value="">—</option>
                        {categories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="field" style={{ marginBottom: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                        <label className="field-label" style={{ margin: 0 }}>{t('inventory.baseUnit')}</label>
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => setLookupModal('unit')}
                            data-testid="manage-units-inline-btn"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              background: '#eff6ff',
                              color: '#1d4ed8',
                              border: '1px solid #bfdbfe',
                              borderRadius: 8,
                              padding: '3px 9px',
                              fontSize: 11.5,
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                          >
                            <Ruler size={12} />
                            <span>{t('inventory.lookup.manageBtn')}</span>
                          </button>
                        )}
                      </div>
                      <select className="select" value={baseUnitId} onChange={(e) => setBaseUnitId(e.target.value)} required>
                        {units.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Secondary Packing Toggle (Carton) */}
                  <div
                    style={{
                      marginTop: 14,
                      padding: 12,
                      borderRadius: 12,
                      background: secondaryEnabled ? '#f0fdfa' : '#f8fafc',
                      border: `1px solid ${secondaryEnabled ? '#99f6e4' : '#e2e8f0'}`,
                    }}
                  >
                    <label
                      className="checkbox-row"
                      style={{ fontWeight: 700, color: '#0b2142', cursor: 'pointer' }}
                      data-testid="product-secondary-toggle-label"
                    >
                      <input
                        type="checkbox"
                        checked={secondaryEnabled}
                        onChange={(e) => handleToggleSecondary(e.target.checked)}
                        data-testid="product-secondary-toggle"
                      />
                      <span>{t('inventory.enableSecondaryPacking')}</span>
                    </label>

                    {secondaryEnabled && (
                      <div className="form-grid" style={{ marginTop: 12 }}>
                        <div className="field" style={{ marginBottom: 0 }}>
                          <label className="field-label">{t('inventory.secondaryUnit')} *</label>
                          <select
                            className="select"
                            value={secondaryUnitId}
                            onChange={(e) => setSecondaryUnitId(e.target.value)}
                            required
                            data-testid="product-secondary-unit-select"
                          >
                            <option value="">{t('inventory.noSecondaryUnit')}</option>
                            {units
                              .filter((u) => u.id !== baseUnitId)
                              .map((u) => (
                                <option key={u.id} value={u.id}>
                                  {u.name}
                                </option>
                              ))}
                          </select>
                        </div>
                        <div className="field" style={{ marginBottom: 0 }}>
                          <label className="field-label">{t('inventory.cartonPackingQty')} *</label>
                          <input
                            className="input"
                            dir="ltr"
                            type="number"
                            min="1"
                            step="any"
                            required
                            placeholder="24"
                            value={conversionFactor}
                            onChange={(e) => {
                              const nextFactor = e.target.value;
                              setConversionFactor(nextFactor);
                              if (!secondaryRetailTouched) {
                                setSecondaryRetailIqd(computeAutoCartonPrice(retailIqd, nextFactor));
                              }
                              if (!secondaryPurchaseTouched) {
                                setSecondaryPurchaseIqd(computeAutoCartonPrice(wholesaleIqd, nextFactor));
                              }
                            }}
                            data-testid="product-conversion-factor-input"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Section 3: Pricing & Stock Controls */}
                <div
                  style={{
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    borderRadius: 14,
                    padding: 16,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 12,
                  }}
                >
                  <div className="form-grid">
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label">{t('inventory.retailIqd')}</label>
                      <MoneyInput
                        className="input"
                        currency="IQD"
                        value={retailIqd}
                        onValueChange={(val) => {
                          setRetailIqd(val);
                          if (secondaryEnabled && !secondaryRetailTouched) {
                            setSecondaryRetailIqd(computeAutoCartonPrice(val, conversionFactor));
                          }
                        }}
                        required
                      />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label">{t('inventory.wholesaleIqd')}</label>
                      <MoneyInput
                        className="input"
                        currency="IQD"
                        value={wholesaleIqd}
                        onValueChange={(val) => {
                          setWholesaleIqd(val);
                          if (secondaryEnabled && !secondaryPurchaseTouched) {
                            setSecondaryPurchaseIqd(computeAutoCartonPrice(val, conversionFactor));
                          }
                        }}
                        required
                      />
                    </div>
                  </div>

                  {secondaryEnabled && (
                    <div className="form-grid" style={{ paddingTop: 4, borderTop: '1px dashed #cbd5e1' }}>
                      <div className="field" style={{ marginBottom: 0 }}>
                        <label className="field-label">{t('inventory.cartonRetailPrice')}</label>
                        <MoneyInput
                          className="input"
                          currency="IQD"
                          value={secondaryRetailIqd}
                          onValueChange={(val) => {
                            setSecondaryRetailTouched(true);
                            setSecondaryRetailIqd(val);
                          }}
                          data-testid="product-carton-retail-input"
                        />
                      </div>
                      <div className="field" style={{ marginBottom: 0 }}>
                        <label className="field-label">{t('inventory.cartonPurchasePrice')}</label>
                        <MoneyInput
                          className="input"
                          currency="IQD"
                          value={secondaryPurchaseIqd}
                          onValueChange={(val) => {
                            setSecondaryPurchaseTouched(true);
                            setSecondaryPurchaseIqd(val);
                          }}
                          data-testid="product-carton-purchase-input"
                        />
                      </div>
                    </div>
                  )}

                  <div className="form-grid">
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label">{t('inventory.retailUsd')}</label>
                      <MoneyInput className="input" currency="USD" value={retailUsd} onValueChange={setRetailUsd} />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label">{t('inventory.reorderLevel')}</label>
                      <input className="input" dir="ltr" inputMode="decimal" value={reorderLevel} onChange={(e) => setReorderLevel(e.target.value)} />
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', paddingTop: 4 }}>
                    <label className="checkbox-row">
                      <input type="checkbox" checked={trackExpiry} onChange={(e) => setTrackExpiry(e.target.checked)} />
                      <span>{t('inventory.trackExpiry')}</span>
                    </label>
                    <label className="checkbox-row">
                      <input type="checkbox" checked={trackSerial} onChange={(e) => setTrackSerial(e.target.checked)} />
                      <span>{t('inventory.trackSerial')}</span>
                    </label>
                  </div>
                </div>
              </div>

              {/* Modal Footer */}
              <div
                style={{
                  padding: '14px 22px',
                  borderTop: '1px solid #e2e8f0',
                  background: '#ffffff',
                  display: 'flex',
                  justifyContent: 'flex-end',
                  gap: 10,
                }}
              >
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
          selectedId={baseUnitId}
          onClose={() => setLookupModal(null)}
          onUpdated={(fresh, nextSelected) => {
            const nextUnits = fresh as UnitOfMeasureItem[];
            setUnits(nextUnits);
            if (nextSelected !== undefined) {
              setBaseUnitId(nextSelected || nextUnits[0]?.id || '');
            }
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
                {detailProduct.secondary_unit_name && detailProduct.conversion_factor && (
                  <>
                    <div><span>{t('inventory.secondaryUnit')}</span><strong>{detailProduct.secondary_unit_name}</strong></div>
                    <div><span>{t('inventory.cartonPackingQty')}</span><strong dir="ltr">1 {detailProduct.secondary_unit_name} = {formatDecimalString(String(detailProduct.conversion_factor), true)} {detailProduct.base_unit_name}</strong></div>
                    {detailProduct.secondary_retail_price_iqd && (
                      <div><span>{t('inventory.cartonRetailPrice')}</span><strong dir="ltr">{formatDecimalString(detailProduct.secondary_retail_price_iqd, true)} {t('common.iqdShort')}</strong></div>
                    )}
                    {detailProduct.secondary_purchase_price_iqd && (
                      <div><span>{t('inventory.cartonPurchasePrice')}</span><strong dir="ltr">{formatDecimalString(detailProduct.secondary_purchase_price_iqd, true)} {t('common.iqdShort')}</strong></div>
                    )}
                  </>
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
