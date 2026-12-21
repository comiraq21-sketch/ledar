import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, Printer } from 'lucide-react';
import { apiRequest } from '../../api/client';
import type { StockMovementItem, WarehouseStatsItem } from '../../api/types';
import { RowActions } from '../../components/RowActions';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { exportTableToExcel, printTableReport } from '../../utils/tableExport';
import { formatDecimalString } from '../accounting/formatters';

interface MovementsViewProps {
  onOpenJournalEntry?: (entryId: string, label?: string) => void;
}

export const MovementsView: React.FC<MovementsViewProps> = ({ onOpenJournalEntry }) => {
  const { t, dir } = useI18n();
  const { session } = useAuth();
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

  const handleExport = (mode: 'excel' | 'print') => {
    const headers = [
      t('inventory.movements.docNumber'),
      t('inventory.movements.date'),
      t('inventory.movements.type'),
      t('inventory.movements.warehouse'),
      t('inventory.movements.product'),
      t('inventory.movements.qtyIn'),
      t('inventory.movements.qtyOut'),
      t('inventory.movements.unitCost'),
      t('inventory.movements.totalCost'),
      t('inventory.movements.journalEntry'),
    ];
    const rows = movements.map((m) => [
      m.document_number,
      m.movement_date,
      m.movement_type,
      m.warehouse_name,
      m.product_name,
      m.quantity_in,
      m.quantity_out,
      m.unit_cost_iqd,
      m.total_cost_iqd,
      m.journal_entry_number ?? '',
    ]);
    if (mode === 'excel') {
      exportTableToExcel('ledar-stock-movements.csv', headers, rows);
    } else {
      printTableReport(t('inventory.movements.title'), session?.active_company?.name ?? t('brand.name'), headers, rows, dir);
    }
  };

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

          <TableToolbarActions
            onExportExcel={() => handleExport('excel')}
            onPrintPdf={() => handleExport('print')}
            testIdPrefix="movements"
          />
        </div>
      </div>

      <div className="ref-card">
        <div className="table-wrap" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('inventory.movements.docNumber')}</th>
                <th className="col-hide-sm">{t('inventory.movements.date')}</th>
                <th className="col-hide-md">{t('inventory.movements.type')}</th>
                <th className="col-hide-sm">{t('inventory.movements.warehouse')}</th>
                <th>{t('inventory.movements.product')}</th>
                <th>{t('inventory.movements.qtyIn')}</th>
                <th>{t('inventory.movements.qtyOut')}</th>
                <th className="col-hide-md">{t('inventory.movements.unitCost')}</th>
                <th className="col-hide-sm">{t('inventory.movements.totalCost')}</th>
                <th className="col-hide-sm">{t('inventory.movements.journalEntry')}</th>
                <th className="col-actions">{t('tableActions.column')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={11} style={{ textAlign: 'center', padding: 28 }}>
                    {t('common.loading')}
                  </td>
                </tr>
              ) : movements.length === 0 ? (
                <tr>
                  <td colSpan={11} style={{ textAlign: 'center', padding: 28, color: '#64748b' }}>
                    {t('inventory.movements.empty')}
                  </td>
                </tr>
              ) : (
                movements.map((m) => {
                  const badgeCls =
                    Number(m.quantity_in) > 0
                      ? 'pill-green'
                      : m.movement_type === 'TRANSFER_OUT'
                      ? 'pill-blue'
                      : 'pill-red';
                  return (
                    <tr key={m.id} data-testid={`movement-row-${m.document_number}`}>
                      <td>
                        <span className="pill-doc" dir="ltr">
                          {m.document_number}
                        </span>
                      </td>
                      <td dir="ltr" className="col-hide-sm">{m.movement_date}</td>
                      <td className="col-hide-md">
                        <span className={`pill-badge ${badgeCls}`}>
                          {t(`inventory.movements.types.${m.movement_type}`) || m.movement_type}
                        </span>
                      </td>
                      <td className="col-hide-sm">{m.warehouse_name}</td>
                      <td style={{ fontWeight: 700, color: '#0b2142' }}>{m.product_name}</td>
                      <td dir="ltr" className="num-cell" style={{ color: '#059669' }}>
                        {formatDecimalString(m.quantity_in)}
                      </td>
                      <td dir="ltr" className="num-cell" style={{ color: '#dc2626' }}>
                        {formatDecimalString(m.quantity_out)}
                      </td>
                      <td dir="ltr" className="num-cell col-hide-md">
                        {formatDecimalString(m.unit_cost_iqd, true)}
                      </td>
                      <td dir="ltr" className="num-cell col-hide-sm">
                        {formatDecimalString(m.total_cost_iqd, true)}
                      </td>
                      <td className="col-hide-sm">
                        {m.journal_entry_number && m.journal_entry_id ? (
                          <button
                            type="button"
                            className="pill-badge pill-green"
                            style={{ border: 'none', cursor: 'pointer' }}
                            dir="ltr"
                            onClick={() => onOpenJournalEntry?.(m.journal_entry_id!, m.journal_entry_number!)}
                          >
                            {m.journal_entry_number}
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="col-actions">
                        <RowActions
                          rowTestId={m.document_number}
                          actions={[
                            {
                              key: 'je',
                              label: t('tableActions.openJournal'),
                              icon: <BookOpen size={14} />,
                              tone: 'teal',
                              hidden: !m.journal_entry_id,
                              onClick: () =>
                                m.journal_entry_id &&
                                onOpenJournalEntry?.(m.journal_entry_id, m.journal_entry_number ?? undefined),
                            },
                            {
                              key: 'print',
                              label: t('tableActions.printPdf'),
                              icon: <Printer size={14} />,
                              tone: 'blue',
                              onClick: () =>
                                printTableReport(
                                  `${t('inventory.movements.title')} ${m.document_number}`,
                                  session?.active_company?.name ?? t('brand.name'),
                                  [t('inventory.movements.docNumber'), t('inventory.movements.date'), t('inventory.movements.warehouse'), t('inventory.movements.product'), t('inventory.movements.qtyIn'), t('inventory.movements.qtyOut'), t('inventory.movements.totalCost')],
                                  [[m.document_number, m.movement_date, m.warehouse_name, m.product_name, m.quantity_in, m.quantity_out, m.total_cost_iqd]],
                                  dir
                                ),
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
      </div>
    </div>
  );
};
