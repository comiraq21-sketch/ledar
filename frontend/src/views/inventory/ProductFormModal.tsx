import React, { useCallback, useEffect, useState } from 'react';
import {
  Barcode,
  Boxes,
  PackagePlus,
  Plus,
  RefreshCw,
  Ruler,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { ApiError, apiRequest, apiUpload } from '../../api/client';
import type {
  CategoryItem,
  ProductItem,
  UnitOfMeasureItem,
} from '../../api/types';
import { MoneyInput } from '../../components/MoneyInput';
import { ProductImageUploader } from '../../components/ProductImageUploader';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { emitDataChanged } from '../../utils/dataSync';
import { InventoryLookupManagerModal } from './InventoryLookupManagerModal';

export interface ProductFormModalProps {
  editingProduct?: ProductItem | null;
  duplicateFrom?: ProductItem | null;
  warehouseId?: string;
  initialCategories?: CategoryItem[];
  initialUnits?: UnitOfMeasureItem[];
  onClose: () => void;
  onSaved: (productId: string) => void;
}

interface DraftPackingRow {
  key: string;
  conversion_factor: string;
  retail_price_iqd: string;
  purchase_price_iqd: string;
  retailTouched: boolean;
  purchaseTouched: boolean;
}

function makePackingRow(
  factor = '',
  baseRetail = '',
  baseCost = '',
  retailOverride?: string,
  costOverride?: string
): DraftPackingRow {
  const f = Number(factor);
  const r = Number(baseRetail);
  const c = Number(baseCost);
  const autoR = Number.isFinite(f) && f > 0 && Number.isFinite(r) && r > 0 ? String(Math.round(r * f * 100) / 100) : '';
  const autoC = Number.isFinite(f) && f > 0 && Number.isFinite(c) && c > 0 ? String(Math.round(c * f * 100) / 100) : '';
  return {
    key: `pk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    conversion_factor: factor,
    retail_price_iqd: retailOverride !== undefined ? retailOverride : autoR,
    purchase_price_iqd: costOverride !== undefined ? costOverride : autoC,
    retailTouched: retailOverride !== undefined && retailOverride !== '',
    purchaseTouched: costOverride !== undefined && costOverride !== '',
  };
}

export const ProductFormModal: React.FC<ProductFormModalProps> = ({
  editingProduct = null,
  duplicateFrom = null,
  warehouseId,
  initialCategories,
  initialUnits,
  onClose,
  onSaved,
}) => {
  const { t } = useI18n();
  const { hasPermission } = useAuth();
  const canManage = hasPermission('inventory.manage');
  const isEdit = Boolean(editingProduct);
  const seed = editingProduct || duplicateFrom;

  const [categories, setCategories] = useState<CategoryItem[]>(initialCategories ?? []);
  const [units, setUnits] = useState<UnitOfMeasureItem[]>(initialUnits ?? []);
  const [lookupModal, setLookupModal] = useState<'category' | 'unit' | null>(null);

  const [code, setCode] = useState(editingProduct ? editingProduct.code : '');
  const [barcode, setBarcode] = useState(editingProduct ? (editingProduct.barcode || '') : '');
  const [generatingId, setGeneratingId] = useState(false);

  const [name, setName] = useState(
    editingProduct ? editingProduct.name : duplicateFrom ? `${duplicateFrom.name} (نسخة)` : ''
  );
  const [nameEn, setNameEn] = useState(
    editingProduct
      ? editingProduct.name_en || ''
      : duplicateFrom?.name_en
      ? `${duplicateFrom.name_en} (Copy)`
      : ''
  );
  const [nameCkb, setNameCkb] = useState(seed?.name_ckb || '');
  const [categoryId, setCategoryId] = useState(seed?.category_id || '');
  const findDefaultPieceUnitId = (uoms: UnitOfMeasureItem[]) => {
    const piece = uoms.find(
      (u) =>
        ['PCS', 'PC', 'PIECE', 'UNIT'].includes((u.code || '').toUpperCase()) ||
        /قطعة|قطعه|piece/i.test(u.name || '')
    );
    return piece?.id || uoms[0]?.id || '';
  };
  const [baseUnitId, setBaseUnitId] = useState(
    seed?.base_unit_id || (initialUnits ? findDefaultPieceUnitId(initialUnits) : '')
  );

  const seedPackings: DraftPackingRow[] =
    seed?.packings && seed.packings.length > 0
      ? seed.packings.map((pk) =>
          makePackingRow(
            String(pk.conversion_factor),
            seed.retail_price_iqd,
            seed.wholesale_price_iqd,
            pk.retail_price_iqd,
            pk.purchase_price_iqd
          )
        )
      : seed?.secondary_unit_id && seed?.conversion_factor
      ? [
          makePackingRow(
            String(seed.conversion_factor),
            seed.retail_price_iqd,
            seed.wholesale_price_iqd,
            seed.secondary_retail_price_iqd || '',
            seed.secondary_purchase_price_iqd || ''
          ),
        ]
      : [];

  const [secondaryEnabled, setSecondaryEnabled] = useState(seedPackings.length > 0);
  const [packings, setPackings] = useState<DraftPackingRow[]>(seedPackings);

  const [retailIqd, setRetailIqd] = useState(seed?.retail_price_iqd || '');
  const [wholesaleIqd, setWholesaleIqd] = useState(seed?.wholesale_price_iqd || '');
  const [retailUsd, setRetailUsd] = useState(seed?.retail_price_usd || '');
  const [reorderLevel, setReorderLevel] = useState(seed?.reorder_level ?? '5');
  const [trackExpiry, setTrackExpiry] = useState(seed?.track_expiry ?? false);
  const [trackSerial, setTrackSerial] = useState(seed?.track_serial ?? false);

  // Optional immediate opening stock when created from invoice/POS
  const [openingQty, setOpeningQty] = useState('0');
  const [openingCost, setOpeningCost] = useState('0');

  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [imageRemoved, setImageRemoved] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const fetchNextIdentifiers = useCallback(async (target: 'both' | 'code' | 'barcode') => {
    setGeneratingId(true);
    try {
      const res = await apiRequest<{ code: string; barcode: string }>(
        '/api/v1/inventory/products/next-identifiers/'
      );
      if (target === 'both' || target === 'code') setCode(res.code);
      if (target === 'both' || target === 'barcode') setBarcode(res.barcode);
    } catch {
      // Fallback local valid EAN-13 if network temporarily fails
      if (target === 'both' || target === 'code') {
        setCode(`PRD-${Date.now().toString().slice(-4)}`);
      }
      if (target === 'both' || target === 'barcode') {
        const body = `200${Math.floor(100000000 + Math.random() * 899999999)}`;
        let sum = 0;
        for (let i = 0; i < 12; i++) {
          const d = Number(body[i]);
          sum += i % 2 === 0 ? d : d * 3;
        }
        const check = (10 - (sum % 10)) % 10;
        setBarcode(`${body}${check}`);
      }
    } finally {
      setGeneratingId(false);
    }
  }, []);

  // Load categories/units if not preloaded, and auto-generate code + barcode on create/duplicate
  useEffect(() => {
    if (!initialCategories || initialCategories.length === 0 || !initialUnits || initialUnits.length === 0) {
      Promise.all([
        apiRequest<CategoryItem[]>('/api/v1/inventory/categories/'),
        apiRequest<UnitOfMeasureItem[]>('/api/v1/inventory/units/'),
      ])
        .then(([cats, uoms]) => {
          setCategories(cats);
          setUnits(uoms);
          if (!baseUnitId && uoms.length > 0) setBaseUnitId(findDefaultPieceUnitId(uoms));
        })
        .catch(() => {
          // ignore
        });
    }
    if (!isEdit) {
      void fetchNextIdentifiers('both');
    } else if (!editingProduct?.barcode) {
      void fetchNextIdentifiers('barcode');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const computeAutoCartonPrice = (piecePrice: string, factor: string) => {
    const p = Number(piecePrice);
    const f = Number(factor);
    if (!Number.isFinite(p) || !Number.isFinite(f) || p <= 0 || f <= 0) return '';
    return String(Math.round(p * f * 100) / 100);
  };

  const handleToggleSecondary = (enabled: boolean) => {
    setSecondaryEnabled(enabled);
    if (enabled) {
      if (packings.length === 0) {
        setPackings([makePackingRow('12', retailIqd, wholesaleIqd)]);
      }
    } else {
      setPackings([]);
    }
  };

  const addPackingRow = () => {
    const existingFactors = new Set(packings.map((p) => p.conversion_factor.trim()));
    const suggested = !existingFactors.has('12') ? '12' : !existingFactors.has('24') ? '24' : !existingFactors.has('6') ? '6' : '';
    setPackings((prev) => [...prev, makePackingRow(suggested, retailIqd, wholesaleIqd)]);
  };

  const removePackingRow = (key: string) => {
    setPackings((prev) => prev.filter((row) => row.key !== key));
  };

  const updatePackingFactor = (key: string, nextFactor: string) => {
    setPackings((prev) =>
      prev.map((row) => {
        if (row.key !== key) return row;
        return {
          ...row,
          conversion_factor: nextFactor,
          retail_price_iqd: row.retailTouched ? row.retail_price_iqd : computeAutoCartonPrice(retailIqd, nextFactor),
          purchase_price_iqd: row.purchaseTouched ? row.purchase_price_iqd : computeAutoCartonPrice(wholesaleIqd, nextFactor),
        };
      })
    );
  };

  const handleBaseRetailChange = (val: string) => {
    setRetailIqd(val);
    if (secondaryEnabled) {
      setPackings((prev) =>
        prev.map((row) =>
          row.retailTouched ? row : { ...row, retail_price_iqd: computeAutoCartonPrice(val, row.conversion_factor) }
        )
      );
    }
  };

  const handleBaseCostChange = (val: string) => {
    setWholesaleIqd(val);
    if (secondaryEnabled) {
      setPackings((prev) =>
        prev.map((row) =>
          row.purchaseTouched ? row : { ...row, purchase_price_iqd: computeAutoCartonPrice(val, row.conversion_factor) }
        )
      );
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (imageError) return;
    if (!baseUnitId) {
      setModalError(t('salesQuick.unitRequired'));
      return;
    }
    if (!code.trim() || !barcode.trim()) {
      setModalError(t('inventory.codeBarcodeRequired'));
      return;
    }

    const cleanPackings: Array<{ conversion_factor: string; retail_price_iqd: string; purchase_price_iqd: string }> = [];
    if (secondaryEnabled) {
      if (packings.length === 0) {
        setModalError(t('inventory.cartonPackingRequired'));
        return;
      }
      const seenFactors = new Set<number>();
      for (const row of packings) {
        const fNum = Number(row.conversion_factor);
        if (!row.conversion_factor.trim() || !Number.isFinite(fNum) || fNum <= 0) {
          setModalError(t('inventory.cartonPackingRequired'));
          return;
        }
        if (seenFactors.has(fNum)) {
          setModalError(t('inventory.duplicatePackingFactor'));
          return;
        }
        seenFactors.add(fNum);
        cleanPackings.push({
          conversion_factor: row.conversion_factor.trim(),
          retail_price_iqd: row.retail_price_iqd.trim() || computeAutoCartonPrice(retailIqd, row.conversion_factor) || '0',
          purchase_price_iqd: row.purchase_price_iqd.trim() || computeAutoCartonPrice(wholesaleIqd, row.conversion_factor) || '0',
        });
      }
    }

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
            category_id: categoryId || null,
            base_unit_id: baseUnitId,
            packings: cleanPackings,
            barcode: barcode.trim(),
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
        const created = await apiRequest<{ id: string; name: string }>('/api/v1/inventory/products/', {
          method: 'POST',
          body: {
            code: code.trim(),
            name: name.trim(),
            name_en: nameEn.trim(),
            name_ckb: nameCkb.trim(),
            category_id: categoryId || null,
            barcode: barcode.trim(),
            base_unit_id: baseUnitId,
            packings: cleanPackings,
            retail_price_iqd: retailIqd.trim() || '0',
            wholesale_price_iqd: wholesaleIqd.trim() || '0',
            retail_price_usd: retailUsd.trim() || null,
            reorder_level: reorderLevel.trim() || '0',
            track_expiry: trackExpiry,
            track_serial: trackSerial,
          },
        });
        targetProductId = created.id;

        // Optional immediate opening stock when created from invoice/POS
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
      }

      if (imageFile) {
        const fd = new FormData();
        fd.append('image', imageFile);
        await apiUpload(`/api/v1/inventory/products/${targetProductId}/image/`, fd);
      } else if (editingProduct && imageRemoved && editingProduct.image_url) {
        await apiRequest(`/api/v1/inventory/products/${targetProductId}/image/`, { method: 'DELETE' });
      }

      emitDataChanged('inventory');
      onSaved(targetProductId);
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div
        className="modal-backdrop"
        role="dialog"
        aria-modal="true"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
        data-testid="product-modal"
      >
        <div
          className="modal-card"
          style={{
            maxWidth: 700,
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
          {/* Executive Navy-Gold Header */}
          <div
            style={{
              background: 'linear-gradient(135deg, #0b2142 0%, #153462 100%)',
              borderBottom: '3px solid #c99a3b',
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
                  {isEdit ? t('productImage.editProduct') : t('inventory.addProduct')}
                </h2>
                <p style={{ margin: '2px 0 0', fontSize: 12, color: 'rgba(255,255,255,0.75)' }}>
                  {t('inventory.productModalSubtitle')}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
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
              aria-label={t('common.close')}
            >
              <X size={17} />
            </button>
          </div>

          <form
            onSubmit={handleSubmit}
            style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}
          >
            <div style={{ padding: 20, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
              {modalError && (
                <div className="alert alert-error" style={{ margin: 0 }} data-testid="product-modal-error">
                  {modalError}
                </div>
              )}

              {/* Section 1: Image & Auto-Generated Identity */}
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
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 6 }}>
                      <label className="field-label" style={{ margin: 0 }}>{t('inventory.code')} *</label>
                      {!isEdit && (
                        <button
                          type="button"
                          onClick={() => void fetchNextIdentifiers('code')}
                          disabled={generatingId}
                          data-testid="regenerate-code-btn"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            background: '#f0fdfa',
                            color: '#0f766e',
                            border: '1px solid #99f6e4',
                            borderRadius: 8,
                            padding: '2px 8px',
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          <RefreshCw size={11} />
                          <span>{t('inventory.regenerate')}</span>
                        </button>
                      )}
                    </div>
                    <input
                      className="input"
                      dir="ltr"
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      disabled={isEdit}
                      required
                      data-testid="product-code-input"
                    />
                  </div>

                  <div className="field" style={{ marginBottom: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 6 }}>
                      <label className="field-label" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        <Barcode size={13} color="#64748b" />
                        <span>{t('inventory.barcode')} *</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => void fetchNextIdentifiers('barcode')}
                        disabled={generatingId}
                        data-testid="regenerate-barcode-btn"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          background: '#eff6ff',
                          color: '#1d4ed8',
                          border: '1px solid #bfdbfe',
                          borderRadius: 8,
                          padding: '2px 8px',
                          fontSize: 11.5,
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        <RefreshCw size={11} />
                        <span>{t('inventory.regenerate')}</span>
                      </button>
                    </div>
                    <input
                      className="input"
                      dir="ltr"
                      value={barcode}
                      onChange={(e) => setBarcode(e.target.value)}
                      required
                      data-testid="product-barcode-input"
                    />
                  </div>
                </div>

                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('inventory.name')} *</label>
                  <input
                    className="input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    autoFocus={!isEdit}
                    data-testid="product-name-input"
                  />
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

              {/* Section 2: Category, Base Unit & Secondary Packing Toggle */}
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
                      <label className="field-label" style={{ margin: 0 }}>{t('inventory.baseUnit')} *</label>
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

                {/* Secondary Packing Toggle (Fixed Carton Only — Dynamic Multi-Packing List) */}
                <div
                  style={{
                    marginTop: 14,
                    padding: 14,
                    borderRadius: 12,
                    background: secondaryEnabled ? '#f0fdfa' : '#f8fafc',
                    border: `1px solid ${secondaryEnabled ? '#99f6e4' : '#e2e8f0'}`,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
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
                      <button
                        type="button"
                        onClick={addPackingRow}
                        data-testid="add-packing-row-btn"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          background: '#0b2142',
                          color: '#ffffff',
                          border: 'none',
                          borderRadius: 9,
                          padding: '6px 12px',
                          fontSize: 12,
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        <Plus size={14} />
                        <span>{t('inventory.addPackingBtn')}</span>
                      </button>
                    )}
                  </div>

                  {secondaryEnabled && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
                      {packings.map((row, idx) => (
                        <div
                          key={row.key}
                          data-testid={`packing-row-${idx}`}
                          style={{
                            background: '#ffffff',
                            border: '1px solid #cbd5e1',
                            borderRadius: 10,
                            padding: 12,
                            display: 'grid',
                            gridTemplateColumns: 'auto 1fr 1fr 1fr auto',
                            gap: 10,
                            alignItems: 'end',
                          }}
                        >
                          <div style={{ paddingBottom: 8 }}>
                            <span
                              style={{
                                display: 'inline-block',
                                background: '#0b2142',
                                color: '#f5d07a',
                                fontWeight: 800,
                                fontSize: 12,
                                padding: '6px 11px',
                                borderRadius: 8,
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {t('inventory.cartonFixedLabel')}
                            </span>
                          </div>
                          <div className="field" style={{ marginBottom: 0 }}>
                            <label className="field-label" style={{ fontSize: 11.5 }}>
                              {t('inventory.cartonPackingShort')} *
                            </label>
                            <input
                              className="input"
                              dir="ltr"
                              type="number"
                              min="1"
                              step="any"
                              required
                              placeholder="12"
                              value={row.conversion_factor}
                              onChange={(e) => updatePackingFactor(row.key, e.target.value)}
                              data-testid={`packing-factor-input-${idx}`}
                            />
                          </div>
                          <div className="field" style={{ marginBottom: 0 }}>
                            <label className="field-label" style={{ fontSize: 11.5 }}>
                              {t('inventory.cartonRetailPrice')}
                            </label>
                            <MoneyInput
                              className="input"
                              currency="IQD"
                              value={row.retail_price_iqd}
                              onValueChange={(val) =>
                                setPackings((prev) =>
                                  prev.map((it) =>
                                    it.key === row.key ? { ...it, retail_price_iqd: val, retailTouched: true } : it
                                  )
                                )
                              }
                              data-testid={`packing-retail-input-${idx}`}
                            />
                          </div>
                          <div className="field" style={{ marginBottom: 0 }}>
                            <label className="field-label" style={{ fontSize: 11.5 }}>
                              {t('inventory.cartonPurchasePrice')}
                            </label>
                            <MoneyInput
                              className="input"
                              currency="IQD"
                              value={row.purchase_price_iqd}
                              onValueChange={(val) =>
                                setPackings((prev) =>
                                  prev.map((it) =>
                                    it.key === row.key ? { ...it, purchase_price_iqd: val, purchaseTouched: true } : it
                                  )
                                )
                              }
                              data-testid={`packing-purchase-input-${idx}`}
                            />
                          </div>
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() => removePackingRow(row.key)}
                            aria-label={t('common.delete')}
                            style={{ marginBottom: 4 }}
                            data-testid={`remove-packing-row-${idx}`}
                          >
                            <Trash2 size={15} color="#dc2626" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Section 3: Base Unit Pricing & Stock Controls */}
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
                    <label className="field-label">{t('inventory.baseRetailPrice')}</label>
                    <MoneyInput
                      className="input"
                      currency="IQD"
                      value={retailIqd}
                      onValueChange={handleBaseRetailChange}
                      required
                    />
                  </div>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label className="field-label">{t('inventory.baseCostPrice')}</label>
                    <MoneyInput
                      className="input"
                      currency="IQD"
                      value={wholesaleIqd}
                      onValueChange={handleBaseCostChange}
                      required
                    />
                  </div>
                </div>

                <div className="form-grid">
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label className="field-label">{t('inventory.retailUsd')}</label>
                    <MoneyInput className="input" currency="USD" value={retailUsd} onValueChange={setRetailUsd} />
                  </div>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label className="field-label">{t('inventory.reorderLevel')}</label>
                    <input
                      className="input"
                      dir="ltr"
                      inputMode="decimal"
                      value={reorderLevel}
                      onChange={(e) => setReorderLevel(e.target.value)}
                    />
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

              {/* Optional Opening Stock (when opened from Sales/Purchases/POS) */}
              {!isEdit && warehouseId && (
                <div
                  style={{
                    background: '#ffffff',
                    border: '1px solid #e2e8f0',
                    borderRadius: 14,
                    padding: 16,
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
                      marginBottom: 10,
                    }}
                  >
                    <Boxes size={15} color="#0d9488" />
                    <span>{t('salesQuick.sectionOpeningStock')}</span>
                  </div>
                  <div className="form-grid">
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label">{t('salesQuick.openingQty')}</label>
                      <input
                        className="input"
                        dir="ltr"
                        inputMode="decimal"
                        value={openingQty}
                        onChange={(e) => setOpeningQty(e.target.value)}
                      />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label">{t('salesQuick.openingCostIqd')}</label>
                      <MoneyInput
                        className="input"
                        currency="IQD"
                        value={openingCost}
                        onValueChange={setOpeningCost}
                      />
                    </div>
                  </div>
                </div>
              )}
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
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                {t('common.cancel')}
              </button>
              <button type="submit" className="btn-ref-teal" disabled={saving || generatingId} data-testid="product-modal-save-btn">
                {saving ? t('common.loading') : t('common.save')}
              </button>
            </div>
          </form>
        </div>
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
    </>
  );
};
