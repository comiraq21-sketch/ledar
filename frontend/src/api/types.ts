import type { LanguageCode } from '../i18n/types';

export type RoleCode = 'OWNER' | 'MANAGER' | 'ACCOUNTANT' | 'CASHIER' | 'EMPLOYEE' | 'WAREHOUSE_KEEPER' | 'VIEWER';
export type BranchScopeCode = 'ALL_BRANCHES' | 'SINGLE_BRANCH';

export interface UserProfile {
  id: string;
  email: string;
  full_name: string;
  preferred_language: LanguageCode;
}

export interface CompanySummary {
  id: string;
  name: string;
  code: string;
  role?: RoleCode;
  branch_scope?: BranchScopeCode;
  base_currency?: string;
  secondary_currency?: string;
  phone?: string;
  address?: string;
  tax_number?: string;
  invoice_footer_note?: string;
  print_template?: 'A4' | 'THERMAL_80';
  print_settings?: Record<string, unknown>;
  logo_url?: string | null;
  logo_data_url?: string | null;
}

export interface BranchSummary {
  id: string;
  name: string;
  code: string;
  is_active?: boolean;
  created_at?: string;
}

export interface SessionSubscriptionSummary {
  plan_code: 'BASIC' | 'PRO' | 'ENTERPRISE';
  plan_name_ar: string;
  plan_name_en: string;
  plan_name_ckb: string;
  status: 'TRIAL' | 'ACTIVE' | 'GRACE' | 'EXPIRED' | 'SUSPENDED';
  is_trial: boolean;
  is_read_only: boolean;
  expires_at: string;
  days_remaining: number;
  grace_days_left: number;
  expiring_soon: boolean;
  in_grace_period: boolean;
  suspended_reason?: string;
  ai_included: boolean;
  ai_level: 'NONE' | 'STANDARD' | 'ADVANCED';
  max_branches: number;
  max_users: number;
}

export interface SessionPayload {
  authenticated: boolean;
  is_platform_owner?: boolean;
  user?: UserProfile;
  requires_company_selection?: boolean;
  available_companies?: CompanySummary[];
  active_company?: CompanySummary | null;
  active_branch?: BranchSummary | null;
  available_branches?: BranchSummary[];
  branch_view_mode?: 'SINGLE' | 'ALL';
  can_view_all_branches?: boolean;
  role?: RoleCode | null;
  branch_scope?: BranchScopeCode | null;
  permissions?: string[];
  subscription?: SessionSubscriptionSummary | null;
  app_version?: string;
  build_date?: string;
}

export interface ExchangeRateItem {
  id: string;
  from_currency: string;
  to_currency: string;
  rate: string;
  effective_date: string;
  created_by_email: string | null;
  created_at: string;
}

export interface CompanyDetails {
  id: string;
  name: string;
  code: string;
  base_currency: string;
  secondary_currency: string;
  is_active: boolean;
  latest_exchange_rate: ExchangeRateItem | null;
}

export interface CompanyUserItem {
  id: string;
  user_id: string;
  email: string;
  full_name: string;
  preferred_language: LanguageCode;
  role: RoleCode;
  branch_scope: BranchScopeCode;
  assigned_branch_id: string | null;
  assigned_branch_name: string | null;
  is_active: boolean;
  created_at: string;
}

export interface AuditLogItem {
  id: string;
  action: string;
  actor_email: string | null;
  actor_name: string | null;
  branch_name: string | null;
  target_type: string;
  target_id: string;
  metadata: Record<string, unknown>;
  ip_address: string | null;
  created_at: string;
}

export type AccountTypeCode = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
export type NormalBalanceCode = 'DEBIT' | 'CREDIT';
export type JournalEntryTypeCode = 'MANUAL' | 'OPENING' | 'REVERSAL';
export type JournalEntryStatusCode = 'DRAFT' | 'POSTED' | 'REVERSED';
export type PartyTypeCode = 'NONE' | 'CUSTOMER' | 'SUPPLIER' | 'EMPLOYEE' | 'OTHER';
export type MovementTypeCode =
  | 'GENERAL'
  | 'RECEIPT'
  | 'PAYMENT'
  | 'SALE'
  | 'PURCHASE'
  | 'OPENING'
  | 'ADJUSTMENT'
  | 'REVERSAL';

export interface AccountItem {
  id: string;
  code: string;
  name: string;
  parent_id: string | null;
  parent_code: string | null;
  parent_name: string | null;
  account_type: AccountTypeCode;
  normal_balance: NormalBalanceCode;
  is_postable: boolean;
  is_active: boolean;
  is_system: boolean;
  system_code: string | null;
  debit_total_iqd: string;
  credit_total_iqd: string;
  balance_iqd: string;
}

export interface JournalLineItem {
  id: string;
  line_order: number;
  account_id: string;
  account_code: string;
  account_name: string;
  account_type: AccountTypeCode;
  party_type: PartyTypeCode;
  party_name: string;
  movement_type: MovementTypeCode;
  debit: string;
  credit: string;
  debit_iqd: string;
  credit_iqd: string;
  description: string;
}

export interface JournalEntryItem {
  id: string;
  entry_number: string;
  entry_date: string;
  branch_id: string;
  branch_name: string;
  currency: 'IQD' | 'USD';
  exchange_rate: string;
  entry_type: JournalEntryTypeCode;
  description: string;
  status: JournalEntryStatusCode;
  source_module: string;
  source_reference: string;
  reversed_entry_id: string | null;
  reversed_entry_number: string | null;
  reversal_entry_id: string | null;
  reversal_entry_number: string | null;
  created_by_name: string;
  created_by_email: string;
  posted_by_name: string | null;
  posted_at: string | null;
  created_at: string;
  total_debit: string;
  total_credit: string;
  total_debit_iqd: string;
  total_credit_iqd: string;
  lines: JournalLineItem[];
}

export interface DailyJournalMovement {
  id: string;
  entry_id: string;
  entry_number: string;
  entry_date: string;
  time: string;
  entry_type: JournalEntryTypeCode;
  entry_status: JournalEntryStatusCode;
  branch_id: string;
  branch_name: string;
  currency: 'IQD' | 'USD';
  exchange_rate: string;
  movement_type: MovementTypeCode;
  account_id: string;
  account_code: string;
  account_name: string;
  account_type: AccountTypeCode;
  party_type: PartyTypeCode;
  party_name: string;
  description: string;
  debit_iqd: string;
  credit_iqd: string;
  debit_usd: string;
  credit_usd: string;
  debit_iqd_equivalent: string;
  credit_iqd_equivalent: string;
}

export interface DailyJournalResponse {
  date: string | null;
  movements_count: number;
  entries_count: number;
  totals: {
    iqd_debit: string;
    iqd_credit: string;
    usd_debit: string;
    usd_credit: string;
    cash_balance_iqd: string;
  };
  movements: DailyJournalMovement[];
}

export interface UnitOfMeasureItem {
  id: string;
  code: string;
  name: string;
  is_active: boolean;
}

export interface CategoryItem {
  id: string;
  code: string;
  name: string;
  is_active: boolean;
}

export interface WarehouseStatsItem {
  id: string;
  code: string;
  name: string;
  branch_id: string;
  branch_name: string;
  is_default: boolean;
  is_active: boolean;
  total_quantity: string;
  products_count: number;
  total_value_iqd: string;
}

export interface ProductWarehouseStock {
  warehouse_id: string;
  warehouse_code: string;
  warehouse_name: string;
  quantity: string;
}

export interface ProductPackingItem {
  id: string;
  unit_name: string;
  label: string;
  conversion_factor: string;
  retail_price_iqd: string;
  purchase_price_iqd: string;
}

export interface ProductItem {
  id: string;
  code: string;
  name: string;
  name_en: string;
  name_ckb: string;
  barcode: string | null;
  category_id: string | null;
  category_name: string | null;
  base_unit_id: string;
  base_unit_name: string;
  secondary_unit_id: string | null;
  secondary_unit_name: string | null;
  conversion_factor: string | null;
  retail_price_iqd: string;
  wholesale_price_iqd: string;
  secondary_retail_price_iqd?: string | null;
  secondary_purchase_price_iqd?: string | null;
  packings?: ProductPackingItem[];
  retail_price_usd: string | null;
  wholesale_price_usd: string | null;
  reorder_level: string;
  track_expiry: boolean;
  track_serial: boolean;
  image_url?: string | null;
  is_active: boolean;
  average_cost_iqd: string;
  total_quantity: string;
  total_value_iqd: string;
  stock_status: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';
  warehouse_stocks: ProductWarehouseStock[];
}

export interface ProductsListResponse {
  warehouses: Array<{ id: string; code: string; name: string; branch_name: string }>;
  total_inventory_value_iqd: string;
  products: ProductItem[];
}

export interface StockMovementItem {
  id: string;
  document_number: string;
  doc_type: 'OPENING' | 'TRANSFER' | 'ADJUSTMENT';
  movement_type: 'OPENING_IN' | 'TRANSFER_OUT' | 'TRANSFER_IN' | 'ADJUSTMENT_IN' | 'ADJUSTMENT_OUT';
  movement_date: string;
  warehouse_id: string;
  warehouse_name: string;
  branch_name: string;
  product_id: string;
  product_code: string;
  product_name: string;
  quantity_in: string;
  quantity_out: string;
  unit_cost_iqd: string;
  total_cost_iqd: string;
  journal_entry_id: string | null;
  journal_entry_number: string | null;
  created_by_name: string;
  created_at: string;
}

export interface LowStockAlertItem {
  product_id: string;
  product_code: string;
  product_name: string;
  category_name: string | null;
  unit_name: string;
  warehouse_id: string;
  warehouse_name: string;
  branch_name: string;
  quantity: string;
  reorder_level: string;
  severity: 'LOW_STOCK' | 'OUT_OF_STOCK';
}

export interface SellableProductItem {
  id: string;
  code: string;
  name: string;
  barcode: string | null;
  category_name: string | null;
  unit_name: string;
  base_unit_id?: string;
  secondary_unit_id?: string | null;
  secondary_unit_name?: string | null;
  conversion_factor?: string | null;
  retail_price_iqd: string;
  wholesale_price_iqd: string;
  secondary_retail_price_iqd?: string | null;
  packings?: ProductPackingItem[];
  retail_price_usd: string | null;
  wholesale_price_usd: string | null;
  available_quantity: string;
  image_url?: string | null;
}

export interface SalesCatalogResponse {
  next_invoice_number?: string;
  branch: { id: string; name: string };
  warehouse: { id: string; name: string; code: string };
  warehouses?: Array<{ id: string; code: string; name: string; branch_id: string }>;
  latest_usd_rate: string;
  latest_usd_rate_date?: string;
  cash_accounts?: Array<{
    id: string;
    code: string;
    name: string;
    kind: 'CASHBOX' | 'BANK';
    currency: 'IQD' | 'USD';
    branch_id: string;
    is_default: boolean;
  }>;
  charge_accounts?: Array<{
    id: string;
    code: string;
    name: string;
    account_type: string;
  }>;
  sales_reps?: Array<{ id: string; name: string; role: string }>;
  max_discount_percent?: number;
  can_approve_discount?: boolean;
  can_override_credit_limit?: boolean;
  customers?: Array<{
    id: string;
    code: string;
    name: string;
    phone: string;
    address?: string;
    is_active: boolean;
    credit_limit_iqd: string | null;
    balance_iqd: string;
  }>;
  products: SellableProductItem[];
}

export interface SalesInvoiceLineItem {
  id: string;
  line_order: number;
  product_id: string;
  product_code: string;
  product_name: string;
  uom_name?: string;
  conversion_factor?: string;
  base_quantity?: string;
  quantity: string;
  unit_price?: string;
  line_discount?: string;
  line_total?: string;
}

export interface SalesInvoiceItem {
  id: string;
  invoice_number: string;
  invoice_date: string;
  due_date?: string | null;
  branch_id: string;
  branch_name: string;
  warehouse_id: string;
  warehouse_name: string;
  customer_name: string;
  customer_phone?: string;
  customer_address?: string;
  customer_previous_balance?: string | null;
  customer_current_balance?: string | null;
  currency: 'IQD' | 'USD';
  exchange_rate: string;
  price_tier: 'RETAIL' | 'WHOLESALE';
  payment_mode?: 'CASH' | 'CREDIT' | 'PARTIAL';
  cash_account_id?: string | null;
  cash_account_name?: string | null;
  is_pos: boolean;
  subtotal?: string;
  discount_amount?: string;
  extra_charges_total?: string;
  extra_charges_json?: Array<{ description: string; amount: string; account_id?: string | null; account_name?: string | null }>;
  total_amount?: string;
  returned_amount?: string;
  allowance_amount?: string;
  paid_amount?: string;
  remaining_amount?: string;
  sales_rep_name?: string;
  commission_type?: 'PERCENT' | 'AMOUNT';
  commission_value?: string;
  commission_amount?: string;
  delivery_mode?: 'PICKUP' | 'DELIVERY';
  delivery_address?: string;
  delivery_phone?: string;
  discount_approval_status?: 'NOT_REQUIRED' | 'PENDING' | 'APPROVED';
  status: 'DRAFT' | 'POSTED' | 'PARTIALLY_RETURNED' | 'RETURNED' | 'CANCELLED';
  notes: string;
  internal_notes?: string;
  attachments_json?: Array<{ name: string; size?: number; type?: string; data_url?: string }>;
  quotation_id?: string | null;
  quotation_number: string | null;
  journal_entry_id: string | null;
  journal_entry_number: string | null;
  inventory_document_number: string | null;
  created_by_name: string;
  created_at: string;
  lines: SalesInvoiceLineItem[];
}

export interface SalesReturnItem {
  id: string;
  return_number: string;
  return_date: string;
  invoice_id: string;
  invoice_number: string;
  customer_name: string;
  branch_name: string;
  settlement_type: 'CASH' | 'AR_CREDIT';
  total_amount: string;
  notes: string;
  journal_entry_id?: string | null;
  journal_entry_number: string | null;
  created_by_name: string;
  lines: Array<{
    id: string;
    invoice_line_id: string;
    product_id: string;
    product_code: string;
    product_name: string;
    quantity: string;
    unit_price: string;
    line_total: string;
  }>;
}

export interface QuotationItem {
  id: string;
  quotation_number: string;
  quotation_date: string;
  valid_until: string | null;
  branch_name: string;
  customer_name: string;
  currency: 'IQD' | 'USD';
  exchange_rate: string;
  price_tier: 'RETAIL' | 'WHOLESALE';
  subtotal: string;
  discount_amount: string;
  total_amount: string;
  status: 'OPEN' | 'CONVERTED' | 'CANCELLED';
  notes: string;
  converted_invoice_id: string | null;
  converted_invoice_number: string | null;
  lines: Array<{
    id: string;
    product_id: string;
    product_code: string;
    product_name: string;
    quantity: string;
    unit_price: string;
    line_discount: string;
    line_total: string;
  }>;
}

export interface CustomerReceiptItem {
  id: string;
  receipt_number: string;
  receipt_date: string;
  branch_name: string;
  invoice_id: string | null;
  invoice_number: string | null;
  customer_name: string;
  currency: 'IQD' | 'USD';
  exchange_rate: string;
  amount: string;
  amount_iqd: string;
  notes: string;
  journal_entry_id?: string | null;
  journal_entry_number: string | null;
  created_by_name: string;
}

export interface ContactItem {
  id: string;
  contact_type: 'CUSTOMER' | 'SUPPLIER';
  code: string;
  name: string;
  phone: string;
  address: string;
  credit_limit_iqd: string | null;
  notes: string;
  is_active: boolean;
  has_opening_balance: boolean;
  opening_journal_entry_id: string | null;
  opening_journal_entry_number: string | null;
  balance_iqd: string;
  balance_usd: string;
  remaining_credit_iqd?: string | null;
}

export interface ContactStatementLine {
  date: string;
  doc_type: string;
  doc_id: string;
  doc_number: string;
  description: string;
  currency: 'IQD' | 'USD';
  debit_iqd: string;
  credit_iqd: string;
  running_balance_iqd: string;
  settlement_note: string;
  link_type: 'invoice' | 'pinvoice' | 'entry' | 'return' | 'receipt' | 'voucher';
}

export interface ContactStatementResponse {
  contact: {
    id: string;
    code: string;
    name: string;
    contact_type: 'CUSTOMER' | 'SUPPLIER';
    phone: string;
    address: string;
    credit_limit_iqd: string | null;
    remaining_credit_iqd?: string | null;
    is_active: boolean;
  };
  opening_balance_iqd: string;
  total_debit_iqd: string;
  total_credit_iqd: string;
  closing_balance_iqd: string;
  closing_balance_usd: string;
  lines: ContactStatementLine[];
}

export interface DebtRowItem {
  contact_id: string;
  contact_type: 'CUSTOMER' | 'SUPPLIER';
  code: string;
  name: string;
  phone: string;
  balance_iqd: string;
  balance_usd: string;
  oldest_doc_id: string | null;
  oldest_doc_number: string | null;
  oldest_doc_date: string;
  due_date: string;
  is_overdue: boolean;
  days_overdue: number;
  link_type: 'invoice' | 'pinvoice' | 'entry';
}

export interface DebtsOverviewResponse {
  summary: {
    receivables_iqd: string;
    receivables_usd: string;
    payables_iqd: string;
    payables_usd: string;
    overdue_count: number;
    total_count: number;
  };
  debts: DebtRowItem[];
}

export interface CashBankAccountItem {
  id: string;
  code: string;
  name: string;
  kind: 'CASHBOX' | 'BANK';
  currency: 'IQD' | 'USD';
  branch_id: string;
  branch_name: string;
  bank_name: string;
  account_number: string;
  is_default: boolean;
  is_active: boolean;
  balance: string;
}

export interface CashBankStatementResponse {
  account: {
    id: string;
    code: string;
    name: string;
    kind: 'CASHBOX' | 'BANK';
    currency: 'IQD' | 'USD';
    branch_id: string;
    branch_name: string;
    bank_name: string;
    account_number: string;
    is_default: boolean;
  };
  opening_balance: string;
  total_in: string;
  total_out: string;
  balance: string;
  lines: Array<{
    date: string;
    doc_id: string;
    doc_number: string;
    entry_number: string;
    doc_type: string;
    description: string;
    debit: string;
    credit: string;
    running_balance: string;
  }>;
}

export interface ExpenseCategoryItem {
  id: string;
  code: string;
  name: string;
}

export interface TreasuryVoucherItem {
  id: string;
  voucher_number: string;
  voucher_type: 'RECEIPT' | 'PAYMENT' | 'EXPENSE' | 'TRANSFER';
  voucher_date: string;
  branch_id: string;
  branch_name: string;
  currency: 'IQD' | 'USD';
  exchange_rate: string;
  amount: string;
  amount_iqd: string;
  cash_account_id: string;
  cash_account_name: string;
  destination_cash_account_id: string | null;
  destination_cash_account_name: string | null;
  contact_id: string | null;
  contact_name: string | null;
  sales_invoice_id: string | null;
  sales_invoice_number: string | null;
  purchase_invoice_id: string | null;
  purchase_invoice_number: string | null;
  expense_category_id: string | null;
  expense_category_name: string | null;
  description: string;
  status: 'POSTED' | 'CANCELLED';
  journal_entry_id: string | null;
  journal_entry_number: string | null;
  reversal_journal_entry_number: string | null;
  created_by_name: string;
}

export interface PurchaseCatalogProduct {
  id: string;
  code: string;
  name: string;
  barcode: string | null;
  category_name: string | null;
  unit_name: string;
  base_unit_id?: string;
  secondary_unit_id?: string | null;
  secondary_unit_name?: string | null;
  conversion_factor?: string | null;
  available_quantity: string;
  average_cost_iqd: string;
  last_purchase_cost_iqd: string;
  secondary_purchase_price_iqd?: string | null;
  packings?: ProductPackingItem[];
  image_url?: string | null;
}

export interface PurchaseCatalogResponse {
  next_invoice_number?: string;
  branch: { id: string; name: string };
  warehouse: { id: string; name: string; code: string };
  warehouses?: Array<{ id: string; code: string; name: string; branch_id: string }>;
  latest_usd_rate: string;
  latest_usd_rate_date?: string;
  cash_accounts?: Array<{
    id: string;
    code: string;
    name: string;
    kind: string;
    currency: 'IQD' | 'USD';
    branch_id: string;
    is_default: boolean;
  }>;
  charge_accounts?: Array<{ id: string; code: string; name: string; account_type: string }>;
  can_edit_price?: boolean;
  can_apply_discount?: boolean;
  can_credit_purchase?: boolean;
  suppliers: string[];
  supplier_contacts?: Array<{
    id: string;
    code: string;
    name: string;
    phone: string;
    is_active: boolean;
    credit_limit_iqd: string | null;
    balance_iqd: string;
  }>;
  products: PurchaseCatalogProduct[];
}

export interface PurchaseInvoiceLineItem {
  id: string;
  line_order: number;
  product_id: string;
  product_code: string;
  product_name: string;
  product_image_url?: string | null;
  unit_name: string;
  quantity: string;
  returned_quantity: string;
  returnable_quantity: string;
  available_in_warehouse: string;
  unit_cost: string;
  line_discount: string;
  line_total: string;
  unit_cost_iqd: string;
  total_cost_iqd: string;
}

export interface PurchaseInvoiceSummary {
  id: string;
  invoice_number: string;
  supplier_invoice_number: string;
  invoice_date: string;
  due_date?: string | null;
  branch_id: string;
  branch_name: string;
  warehouse_id: string;
  warehouse_name: string;
  supplier_name: string;
  currency: 'IQD' | 'USD';
  exchange_rate: string;
  payment_mode?: 'CASH' | 'CREDIT' | 'PARTIAL';
  cash_account_id?: string | null;
  cash_account_name?: string | null;
  subtotal: string;
  discount_amount: string;
  extra_charges_total?: string;
  extra_charges_json?: Array<{ description: string; amount: string; account_id?: string | null; account_name?: string | null }>;
  total_amount: string;
  paid_amount: string;
  remaining_amount: string;
  status: 'DRAFT' | 'POSTED' | 'PARTIALLY_RETURNED' | 'RETURNED' | 'CANCELLED';
  notes: string;
  internal_notes?: string;
  attachments_json?: Array<{ name: string; size?: number; type?: string; data_url?: string }>;
  journal_entry_id: string | null;
  journal_entry_number: string | null;
  inventory_document_number: string | null;
  created_by_name: string;
  posted_by_name: string | null;
  posted_at: string | null;
  lines_count: number;
}

export interface PurchaseInvoiceDetail extends PurchaseInvoiceSummary {
  supplier_phone?: string;
  supplier_address?: string;
  supplier_previous_balance?: string | null;
  supplier_current_balance?: string | null;
  lines: PurchaseInvoiceLineItem[];
  movements: Array<{
    id: string;
    movement_type: string;
    product_code: string;
    product_name: string;
    warehouse_name: string;
    quantity_in: string;
    quantity_out: string;
    unit_cost_iqd: string;
    total_cost_iqd: string;
  }>;
  returns: Array<{
    id: string;
    return_number: string;
    return_date: string;
    settlement_type: 'CASH' | 'AP_DEBIT';
    total_amount: string;
    journal_entry_number: string | null;
  }>;
  payments: Array<{
    id: string;
    payment_number: string;
    payment_date: string;
    amount: string;
    currency: 'IQD' | 'USD';
    journal_entry_number: string | null;
  }>;
}

export interface PurchaseReturnItem {
  id: string;
  return_number: string;
  return_date: string;
  invoice_id: string;
  invoice_number: string;
  supplier_name: string;
  currency: 'IQD' | 'USD';
  branch_name: string;
  warehouse_name: string;
  settlement_type: 'CASH' | 'AP_DEBIT';
  total_amount: string;
  notes: string;
  journal_entry_id?: string | null;
  journal_entry_number: string | null;
  created_by_name: string;
}

export interface ContactItem {
  id: string;
  contact_type: 'CUSTOMER' | 'SUPPLIER';
  code: string;
  name: string;
  phone: string;
  address: string;
  credit_limit_iqd: string | null;
  notes: string;
  is_active: boolean;
  has_opening_balance: boolean;
  opening_journal_entry_id: string | null;
  opening_journal_entry_number: string | null;
  balance_iqd: string;
  balance_usd: string;
  remaining_credit_iqd?: string | null;
}

export interface ContactStatementLine {
  date: string;
  doc_type: string;
  doc_id: string;
  doc_number: string;
  description: string;
  currency: 'IQD' | 'USD';
  debit_iqd: string;
  credit_iqd: string;
  running_balance_iqd: string;
  settlement_note: string;
  link_type: 'invoice' | 'pinvoice' | 'entry' | 'return' | 'receipt' | 'voucher';
}

export interface ContactStatementResponse {
  contact: {
    id: string;
    code: string;
    name: string;
    contact_type: 'CUSTOMER' | 'SUPPLIER';
    phone: string;
    address: string;
    credit_limit_iqd: string | null;
    remaining_credit_iqd?: string | null;
    is_active: boolean;
  };
  opening_balance_iqd: string;
  total_debit_iqd: string;
  total_credit_iqd: string;
  closing_balance_iqd: string;
  closing_balance_usd: string;
  lines: ContactStatementLine[];
}

export interface DebtRowItem {
  contact_id: string;
  contact_type: 'CUSTOMER' | 'SUPPLIER';
  code: string;
  name: string;
  phone: string;
  balance_iqd: string;
  balance_usd: string;
  oldest_doc_id: string | null;
  oldest_doc_number: string | null;
  oldest_doc_date: string;
  due_date: string;
  is_overdue: boolean;
  days_overdue: number;
  link_type: 'invoice' | 'pinvoice' | 'entry';
}

export interface DebtsOverviewResponse {
  summary: {
    receivables_iqd: string;
    receivables_usd: string;
    payables_iqd: string;
    payables_usd: string;
    overdue_count: number;
    total_count: number;
  };
  debts: DebtRowItem[];
}

export interface CashBankAccountItem {
  id: string;
  code: string;
  name: string;
  kind: 'CASHBOX' | 'BANK';
  currency: 'IQD' | 'USD';
  branch_id: string;
  branch_name: string;
  bank_name: string;
  account_number: string;
  is_default: boolean;
  is_active: boolean;
  balance: string;
}

export interface CashBankStatementResponse {
  account: {
    id: string;
    code: string;
    name: string;
    kind: 'CASHBOX' | 'BANK';
    currency: 'IQD' | 'USD';
    branch_id: string;
    branch_name: string;
    bank_name: string;
    account_number: string;
    is_default: boolean;
  };
  opening_balance: string;
  total_in: string;
  total_out: string;
  balance: string;
  lines: Array<{
    date: string;
    doc_id: string;
    doc_number: string;
    entry_number: string;
    doc_type: string;
    description: string;
    debit: string;
    credit: string;
    running_balance: string;
  }>;
}

export interface ExpenseCategoryItem {
  id: string;
  code: string;
  name: string;
}

export interface TreasuryVoucherItem {
  id: string;
  voucher_number: string;
  voucher_type: 'RECEIPT' | 'PAYMENT' | 'EXPENSE' | 'TRANSFER';
  voucher_date: string;
  branch_id: string;
  branch_name: string;
  currency: 'IQD' | 'USD';
  exchange_rate: string;
  amount: string;
  amount_iqd: string;
  cash_account_id: string;
  cash_account_name: string;
  destination_cash_account_id: string | null;
  destination_cash_account_name: string | null;
  contact_id: string | null;
  contact_name: string | null;
  sales_invoice_id: string | null;
  sales_invoice_number: string | null;
  purchase_invoice_id: string | null;
  purchase_invoice_number: string | null;
  expense_category_id: string | null;
  expense_category_name: string | null;
  description: string;
  status: 'POSTED' | 'CANCELLED';
  journal_entry_id: string | null;
  journal_entry_number: string | null;
  reversal_journal_entry_number: string | null;
  created_by_name: string;
}

export interface SupplierPaymentItem {
  id: string;
  payment_number: string;
  payment_date: string;
  branch_name: string;
  invoice_id: string | null;
  invoice_number: string | null;
  supplier_name: string;
  currency: 'IQD' | 'USD';
  exchange_rate: string;
  amount: string;
  amount_iqd: string;
  notes: string;
  journal_entry_id?: string | null;
  journal_entry_number: string | null;
  created_by_name: string;
}

export interface ContactItem {
  id: string;
  contact_type: 'CUSTOMER' | 'SUPPLIER';
  code: string;
  name: string;
  phone: string;
  address: string;
  credit_limit_iqd: string | null;
  notes: string;
  is_active: boolean;
  has_opening_balance: boolean;
  opening_journal_entry_id: string | null;
  opening_journal_entry_number: string | null;
  balance_iqd: string;
  balance_usd: string;
  remaining_credit_iqd?: string | null;
}

export interface ContactStatementLine {
  date: string;
  doc_type: string;
  doc_id: string;
  doc_number: string;
  description: string;
  currency: 'IQD' | 'USD';
  debit_iqd: string;
  credit_iqd: string;
  running_balance_iqd: string;
  settlement_note: string;
  link_type: 'invoice' | 'pinvoice' | 'entry' | 'return' | 'receipt' | 'voucher';
}

export interface ContactStatementResponse {
  contact: {
    id: string;
    code: string;
    name: string;
    contact_type: 'CUSTOMER' | 'SUPPLIER';
    phone: string;
    address: string;
    credit_limit_iqd: string | null;
    remaining_credit_iqd?: string | null;
    is_active: boolean;
  };
  opening_balance_iqd: string;
  total_debit_iqd: string;
  total_credit_iqd: string;
  closing_balance_iqd: string;
  closing_balance_usd: string;
  lines: ContactStatementLine[];
}

export interface DebtRowItem {
  contact_id: string;
  contact_type: 'CUSTOMER' | 'SUPPLIER';
  code: string;
  name: string;
  phone: string;
  balance_iqd: string;
  balance_usd: string;
  oldest_doc_id: string | null;
  oldest_doc_number: string | null;
  oldest_doc_date: string;
  due_date: string;
  is_overdue: boolean;
  days_overdue: number;
  link_type: 'invoice' | 'pinvoice' | 'entry';
}

export interface DebtsOverviewResponse {
  summary: {
    receivables_iqd: string;
    receivables_usd: string;
    payables_iqd: string;
    payables_usd: string;
    overdue_count: number;
    total_count: number;
  };
  debts: DebtRowItem[];
}

export interface CashBankAccountItem {
  id: string;
  code: string;
  name: string;
  kind: 'CASHBOX' | 'BANK';
  currency: 'IQD' | 'USD';
  branch_id: string;
  branch_name: string;
  bank_name: string;
  account_number: string;
  is_default: boolean;
  is_active: boolean;
  balance: string;
}

export interface CashBankStatementResponse {
  account: {
    id: string;
    code: string;
    name: string;
    kind: 'CASHBOX' | 'BANK';
    currency: 'IQD' | 'USD';
    branch_id: string;
    branch_name: string;
    bank_name: string;
    account_number: string;
    is_default: boolean;
  };
  opening_balance: string;
  total_in: string;
  total_out: string;
  balance: string;
  lines: Array<{
    date: string;
    doc_id: string;
    doc_number: string;
    entry_number: string;
    doc_type: string;
    description: string;
    debit: string;
    credit: string;
    running_balance: string;
  }>;
}

export interface ExpenseCategoryItem {
  id: string;
  code: string;
  name: string;
}

export interface TreasuryVoucherItem {
  id: string;
  voucher_number: string;
  voucher_type: 'RECEIPT' | 'PAYMENT' | 'EXPENSE' | 'TRANSFER';
  voucher_date: string;
  branch_id: string;
  branch_name: string;
  currency: 'IQD' | 'USD';
  exchange_rate: string;
  amount: string;
  amount_iqd: string;
  cash_account_id: string;
  cash_account_name: string;
  destination_cash_account_id: string | null;
  destination_cash_account_name: string | null;
  contact_id: string | null;
  contact_name: string | null;
  sales_invoice_id: string | null;
  sales_invoice_number: string | null;
  purchase_invoice_id: string | null;
  purchase_invoice_number: string | null;
  expense_category_id: string | null;
  expense_category_name: string | null;
  description: string;
  status: 'POSTED' | 'CANCELLED';
  journal_entry_id: string | null;
  journal_entry_number: string | null;
  reversal_journal_entry_number: string | null;
  created_by_name: string;
}
