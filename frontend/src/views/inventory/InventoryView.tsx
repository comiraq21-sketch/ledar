import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  ClipboardCheck,
  History,
  Package,
  Tags,
  Warehouse,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { MovementsView } from './MovementsView';
import { ProductsMainView } from './ProductsMainView';
import { StocktakeView } from './StocktakeView';
import { TransferStockView } from './TransferStockView';
import {
  CategoriesSubView,
  LowStockAlertsSubView,
  WarehousesSubView,
} from './WarehousesCategoriesAlertsViews';

type InvSection = 'products' | 'warehouses' | 'transfer' | 'stocktake' | 'movements' | 'categories' | 'alerts';

export const InventoryView: React.FC = () => {
  const { t } = useI18n();
  const { hasPermission } = useAuth();
  const canManage = hasPermission('inventory.manage');

  const [section, setSection] = useState<InvSection>('products');

  if (!hasPermission('inventory.view')) {
    return <div className="ref-card ref-card-pad alert alert-error">{t('common.accessDenied')}</div>;
  }

  return (
    <div data-testid="inventory-module-view">
      <nav className="accounting-subnav" aria-label={t('nav.inventory')}>
        <button
          type="button"
          className={`accounting-subnav-btn ${section === 'products' ? 'active' : ''}`}
          onClick={() => setSection('products')}
          data-testid="inv-sub-products"
        >
          <Package size={15} />
          <span>{t('inventory.subnav.products')}</span>
        </button>

        <button
          type="button"
          className={`accounting-subnav-btn ${section === 'warehouses' ? 'active' : ''}`}
          onClick={() => setSection('warehouses')}
          data-testid="inv-sub-warehouses"
        >
          <Warehouse size={15} />
          <span>{t('inventory.subnav.warehouses')}</span>
        </button>

        {canManage && (
          <button
            type="button"
            className={`accounting-subnav-btn ${section === 'transfer' ? 'active' : ''}`}
            onClick={() => setSection('transfer')}
            data-testid="inv-sub-transfer"
          >
            <ArrowLeftRight size={15} />
            <span>{t('inventory.subnav.transfer')}</span>
          </button>
        )}

        <button
          type="button"
          className={`accounting-subnav-btn ${section === 'stocktake' ? 'active' : ''}`}
          onClick={() => setSection('stocktake')}
          data-testid="inv-sub-stocktake"
        >
          <ClipboardCheck size={15} />
          <span>{t('inventory.subnav.stocktake')}</span>
        </button>

        <button
          type="button"
          className={`accounting-subnav-btn ${section === 'movements' ? 'active' : ''}`}
          onClick={() => setSection('movements')}
          data-testid="inv-sub-movements"
        >
          <History size={15} />
          <span>{t('inventory.subnav.movements')}</span>
        </button>

        <button
          type="button"
          className={`accounting-subnav-btn ${section === 'categories' ? 'active' : ''}`}
          onClick={() => setSection('categories')}
          data-testid="inv-sub-categories"
        >
          <Tags size={15} />
          <span>{t('inventory.subnav.categories')}</span>
        </button>

        <button
          type="button"
          className={`accounting-subnav-btn ${section === 'alerts' ? 'active' : ''}`}
          onClick={() => setSection('alerts')}
          data-testid="inv-sub-alerts"
        >
          <AlertTriangle size={15} />
          <span>{t('inventory.subnav.alerts')}</span>
        </button>
      </nav>

      {section === 'products' ? (
        <ProductsMainView
          onGoTransfer={() => setSection('transfer')}
          onGoAlerts={() => setSection('alerts')}
        />
      ) : section === 'warehouses' ? (
        <WarehousesSubView />
      ) : section === 'transfer' ? (
        <TransferStockView />
      ) : section === 'stocktake' ? (
        <StocktakeView />
      ) : section === 'movements' ? (
        <MovementsView />
      ) : section === 'categories' ? (
        <CategoriesSubView />
      ) : (
        <LowStockAlertsSubView />
      )}
    </div>
  );
};
