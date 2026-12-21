import type { LanguageCode } from '../i18n/types';

export type RoleCode = 'OWNER' | 'MANAGER' | 'ACCOUNTANT' | 'CASHIER' | 'WAREHOUSE_KEEPER' | 'VIEWER';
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
}

export interface BranchSummary {
  id: string;
  name: string;
  code: string;
  is_active?: boolean;
  created_at?: string;
}

export interface SessionPayload {
  authenticated: boolean;
  user?: UserProfile;
  requires_company_selection?: boolean;
  available_companies?: CompanySummary[];
  active_company?: CompanySummary | null;
  active_branch?: BranchSummary | null;
  available_branches?: BranchSummary[];
  role?: RoleCode | null;
  branch_scope?: BranchScopeCode | null;
  permissions?: string[];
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
