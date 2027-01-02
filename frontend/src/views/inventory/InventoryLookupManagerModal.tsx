import React, { useState } from 'react';
import { Check, Pencil, Plus, Ruler, Search, Tag, Trash2, X } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { CategoryItem, UnitOfMeasureItem } from '../../api/types';
import { useI18n } from '../../i18n/I18nContext';

type LookupItem = {
  id: string;
  code: string;
  name: string;
  is_active: boolean;
};

interface InventoryLookupManagerModalProps {
  mode: 'category' | 'unit';
  items: LookupItem[];
  selectedId: string;
  onClose: () => void;
  onUpdated: (items: CategoryItem[] | UnitOfMeasureItem[], nextSelectedId?: string) => void;
}

export const InventoryLookupManagerModal: React.FC<InventoryLookupManagerModalProps> = ({
  mode,
  items,
  selectedId,
  onClose,
  onUpdated,
}) => {
  const { t } = useI18n();
  const isCategory = mode === 'category';
  const baseUrl = isCategory ? '/api/v1/inventory/categories/' : '/api/v1/inventory/units/';

  const [list, setList] = useState<LookupItem[]>(items);
  const [search, setSearch] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editCode, setEditCode] = useState('');
  const [editName, setEditName] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setError(null);
    setBusy(true);
    try {
      const autoCode =
        newCode.trim() ||
        (isCategory
          ? String(1001 + (Date.now() % 8999))
          : `UOM-${String(Date.now()).slice(-4)}`);
      const created = await apiRequest<LookupItem>(baseUrl, {
        method: 'POST',
        body: { code: autoCode.toUpperCase(), name: newName.trim() },
      });
      setNewCode('');
      setNewName('');
      const next = [created, ...list.filter((it) => it.id !== created.id)];
      setList(next);
      onUpdated(next as CategoryItem[] | UnitOfMeasureItem[], created.id);
    } catch (ex) {
      setError(ex instanceof ApiError ? ex.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (item: LookupItem) => {
    setEditingId(item.id);
    setEditCode(item.code);
    setEditName(item.name);
    setConfirmDeleteId(null);
    setError(null);
  };

  const handleSaveEdit = async (id: string) => {
    if (!editName.trim() || !editCode.trim()) return;
    setError(null);
    setBusy(true);
    try {
      const updated = await apiRequest<LookupItem>(`${baseUrl}${id}/`, {
        method: 'PATCH',
        body: { code: editCode.trim().toUpperCase(), name: editName.trim() },
      });
      setEditingId(null);
      const next = list.map((it) => (it.id === id ? updated : it));
      setList(next);
      onUpdated(next as CategoryItem[] | UnitOfMeasureItem[]);
    } catch (ex) {
      setError(ex instanceof ApiError ? ex.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    setBusy(true);
    try {
      await apiRequest(`${baseUrl}${id}/`, { method: 'DELETE' });
      setConfirmDeleteId(null);
      const nextSelected = selectedId === id ? '' : undefined;
      const next = list.filter((it) => it.id !== id);
      setList(next);
      onUpdated(next as CategoryItem[] | UnitOfMeasureItem[], nextSelected);
    } catch (ex) {
      setError(ex instanceof ApiError ? ex.message : t('common.error'));
      setConfirmDeleteId(null);
    } finally {
      setBusy(false);
    }
  };

  const filtered = list.filter((it) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return it.name.toLowerCase().includes(q) || it.code.toLowerCase().includes(q);
  });

  return (
    <div
      className="modal-backdrop"
      style={{ zIndex: 1300 }}
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      data-testid={`lookup-manager-${mode}`}
    >
      <div
        className="modal-card"
        style={{
          maxWidth: 560,
          width: '94vw',
          maxHeight: '86vh',
          display: 'flex',
          flexDirection: 'column',
          padding: 0,
          overflow: 'hidden',
          borderRadius: 18,
          border: '1px solid #cbd5e1',
          boxShadow: '0 24px 60px rgba(11, 33, 66, 0.28)',
        }}
      >
        {/* Header */}
        <div
          style={{
            background: 'linear-gradient(135deg, #0b2142 0%, #13315c 100%)',
            color: '#ffffff',
            padding: '16px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span
              style={{
                width: 38,
                height: 38,
                borderRadius: 11,
                background: isCategory ? 'rgba(20, 184, 166, 0.22)' : 'rgba(59, 130, 246, 0.24)',
                color: isCategory ? '#5eead4' : '#93c5fd',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {isCategory ? <Tag size={19} /> : <Ruler size={19} />}
            </span>
            <div>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>
                {isCategory ? t('inventory.lookup.manageCategories') : t('inventory.lookup.manageUnits')}
              </h3>
              <p style={{ margin: '2px 0 0', fontSize: 12, color: 'rgba(255,255,255,0.75)' }}>
                {isCategory ? t('inventory.lookup.categoriesHint') : t('inventory.lookup.unitsHint')}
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
              width: 32,
              height: 32,
              borderRadius: 9,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
            aria-label={t('common.cancel')}
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: 18, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {error && (
            <div className="alert alert-error" style={{ margin: 0 }}>
              {error}
            </div>
          )}

          {/* Add New Form */}
          <form
            onSubmit={handleCreate}
            style={{
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: 12,
              padding: 12,
              display: 'grid',
              gridTemplateColumns: '110px 1fr auto',
              gap: 8,
              alignItems: 'end',
            }}
          >
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label" style={{ fontSize: 11.5 }}>{t('inventory.categories.code')}</label>
              <input
                className="input"
                dir="ltr"
                value={newCode}
                onChange={(e) => setNewCode(e.target.value)}
                placeholder={isCategory ? '1001' : 'BOX'}
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label" style={{ fontSize: 11.5 }}>
                {isCategory ? t('inventory.categories.name') : t('inventory.lookup.unitName')}
              </label>
              <input
                className="input"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={isCategory ? t('inventory.lookup.categoryPlaceholder') : t('inventory.lookup.unitPlaceholder')}
                required
              />
            </div>
            <button
              type="submit"
              className="btn-ref-teal"
              disabled={busy || !newName.trim()}
              style={{ height: 38, paddingInline: 14 }}
              data-testid={`lookup-add-${mode}-btn`}
            >
              <Plus size={15} />
              <span>{t('inventory.lookup.addBtn')}</span>
            </button>
          </form>

          {/* Search */}
          <div className="topbar-search" style={{ width: '100%' }}>
            <Search size={14} className="topbar-search-icon" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('inventory.lookup.searchPlaceholder')}
              style={{ width: '100%', backgroundColor: '#ffffff' }}
            />
          </div>

          {/* Items List */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {filtered.length === 0 ? (
              <div style={{ textAlign: 'center', padding: 24, color: '#64748b', fontSize: 13 }}>
                {t('common.noData')}
              </div>
            ) : (
              filtered.map((item) => {
                const isEditing = editingId === item.id;
                const isSelected = selectedId === item.id;
                const isConfirmDel = confirmDeleteId === item.id;
                return (
                  <div
                    key={item.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '10px 12px',
                      borderRadius: 11,
                      border: isSelected ? '1.5px solid #0d9488' : '1px solid #e2e8f0',
                      background: isSelected ? '#f0fdfa' : '#ffffff',
                      flexWrap: 'wrap',
                    }}
                  >
                    {isEditing ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, flexWrap: 'wrap' }}>
                        <input
                          className="input"
                          dir="ltr"
                          value={editCode}
                          onChange={(e) => setEditCode(e.target.value)}
                          style={{ width: 96, height: 34 }}
                        />
                        <input
                          className="input"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          style={{ flex: 1, minWidth: 140, height: 34 }}
                        />
                        <button
                          type="button"
                          className="btn-ref-teal"
                          style={{ height: 34, paddingInline: 10 }}
                          disabled={busy}
                          onClick={() => void handleSaveEdit(item.id)}
                        >
                          <Check size={14} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ height: 34, paddingInline: 10 }}
                          onClick={() => setEditingId(null)}
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ) : (
                      <>
                        <div
                          style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, cursor: 'pointer', minWidth: 0 }}
                          onClick={() => {
                            onUpdated(list as CategoryItem[] | UnitOfMeasureItem[], item.id);
                            onClose();
                          }}
                        >
                          <span className="pill-doc" dir="ltr">{item.code}</span>
                          <span style={{ fontWeight: 700, color: '#0b2142', fontSize: 13.5 }}>{item.name}</span>
                          {isSelected && (
                            <span className="pill-badge pill-green" style={{ fontSize: 11 }}>
                              <Check size={11} />
                              {t('inventory.lookup.selected')}
                            </span>
                          )}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          {isConfirmDel ? (
                            <>
                              <button
                                type="button"
                                className="btn"
                                style={{ background: '#dc2626', color: '#fff', fontSize: 12, padding: '4px 10px', borderRadius: 8 }}
                                disabled={busy}
                                onClick={() => void handleDelete(item.id)}
                              >
                                {t('inventory.lookup.confirmDelete')}
                              </button>
                              <button
                                type="button"
                                className="btn btn-secondary"
                                style={{ fontSize: 12, padding: '4px 10px', borderRadius: 8 }}
                                onClick={() => setConfirmDeleteId(null)}
                              >
                                {t('common.cancel')}
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="icon-btn"
                                title={t('tableActions.edit')}
                                onClick={() => startEdit(item)}
                                style={{ background: '#eff6ff', color: '#2563eb', borderRadius: 8, padding: 6 }}
                              >
                                <Pencil size={14} />
                              </button>
                              <button
                                type="button"
                                className="icon-btn"
                                title={t('tableActions.delete')}
                                onClick={() => setConfirmDeleteId(item.id)}
                                style={{ background: '#fef2f2', color: '#dc2626', borderRadius: 8, padding: 6 }}
                              >
                                <Trash2 size={14} />
                              </button>
                            </>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '12px 18px',
            borderTop: '1px solid #e2e8f0',
            background: '#f8fafc',
            display: 'flex',
            justifyContent: 'flex-end',
          }}
        >
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {t('inventory.lookup.done')}
          </button>
        </div>
      </div>
    </div>
  );
};
