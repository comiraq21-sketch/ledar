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
