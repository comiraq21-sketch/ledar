import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../api/client';
import type { StockMovementItem, WarehouseStatsItem } from '../../api/types';
import { useI18n } from '../../i18n/I18nContext';
import { formatDecimalString } from '../accounting/formatters';

export const MovementsView: React.FC = () => {
  const { t } = useI18n();
  const [movements, setMovements] = useState<StockMovementItem[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseStatsItem[]>([]);
  const [warehouseFilter, setWarehouseFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (warehouseFilter) params.set('warehouse_id', warehouseFilter);
      if (typeFilter) params.set('movement_type', typeFilter);
      const [moves, whs] = await Promise.all([
        apiRequest<StockMovementItem[]>(`/api/v1/inventory/movements/?${params.toString()}`),
        apiRequest<WarehouseStatsItem[]>('/api/v1/inventory/warehouses/'),
      ]);
      setMovements(moves);
      setWarehouses(whs);
    } catch {
      setMovements([]);
    } finally {
      setLoading(false);
    }
  }, [warehouseFilter, typeFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  return (
    <div data-testid="inventory-movements-view">
      <div className="ref-page-header">
        <h1 className="ref-page-title">{t('inventory.movements.title')}</h1>
        <div className="ref-toolbar">
          <select className="select" style={{ width: 'auto' }} value={warehouseFilter} onChange={(e) => setWarehouseFilter(e.target.value)}>
            <option value="">{t('inventory.allWarehouses')}</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>

          <select className="select" style={{ width: 'auto' }} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="">{t('common.all')}</option>
            <option value="OPENING_IN">{t('inventory.movements.types.OPENING_IN')}</option>
            <option value="TRANSFER_OUT">{t('inventory.movements.types.TRANSFER_OUT')}</option>
            <option value="TRANSFER_IN">{t('inventory.movements.types.TRANSFER_IN')}</option>
            <option value="ADJUSTMENT_IN">{t('inventory.movements.types.ADJUSTMENT_IN')}</option>
            <option value="ADJUSTMENT_OUT">{t('inventory.movements.types.ADJUSTMENT_OUT')}</option>
          </select>
        </div>
      </div>

      <div className="ref-card">
        <div className="table-wrap" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('inventory.movements.docNumber')}</th>
                <th>{t('inventory.movements.date')}</th>
                <th>{t('inventory.movements.type')}</th>
                <th>{t('inventory.movements.warehouse')}</th>
                <th>{t('inventory.movements.product')}</th>
                <th>{t('inventory.movements.qtyIn')}</th>
                <th>{t('inventory.movements.qtyOut')}</th>
                <th>{t('inventory.movements.unitCost')}</th>
                <th>{t('inventory.movements.totalCost')}</th>
                <th>{t('inventory.movements.journalEntry')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={10} style={{ textAlign: 'center', padding: 28 }}>
                    {t('common.loading')}
                  </td>
                </tr>
              ) : movements.length === 0 ? (
                <tr>
                  <td colSpan={10} style={{ textAlign: 'center', padding: 28, color: '#64748b' }}>
                    {t('inventory.movements.empty')}
                  </td>
                </tr>
              ) : (
                movements.map((m) => {
                  const badgeCls =
                    m.movement_type === 'OPENING_IN' || m.movement_type === 'ADJUSTMENT_IN'
                      ? 'pill-green'
                      : m.movement_type === 'TRANSFER_IN' || m.movement_type === 'TRANSFER_OUT'
                      ? 'pill-blue'
                      : 'pill-red';
                  return (
                    <tr key={m.id}>
                      <td>
                        <span className="pill-doc" dir="ltr">
                          {m.document_number}
                        </span>
                      </td>
                      <td dir="ltr">{m.movement_date}</td>
                      <td>
                        <span className={`pill-badge ${badgeCls}`}>
                          {t(`inventory.movements.types.${m.movement_type}`)}
                        </span>
                      </td>
                      <td>{m.warehouse_name}</td>
                      <td style={{ fontWeight: 700, color: '#0b2142' }}>{m.product_name}</td>
                      <td dir="ltr" className="num-cell" style={{ color: '#059669' }}>
                        {formatDecimalString(m.quantity_in)}
                      </td>
                      <td dir="ltr" className="num-cell" style={{ color: '#dc2626' }}>
                        {formatDecimalString(m.quantity_out)}
                      </td>
                      <td dir="ltr" className="num-cell">
                        {formatDecimalString(m.unit_cost_iqd, true)}
                      </td>
                      <td dir="ltr" className="num-cell">
                        {formatDecimalString(m.total_cost_iqd, true)}
                      </td>
                      <td>
                        {m.journal_entry_number ? (
                          <span className="pill-badge pill-green" dir="ltr">
                            {m.journal_entry_number}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
