import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Banknote,
  CheckCircle2,
  Plus,
  Receipt,
  Save,
  Sparkles,
  Trash2,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type {
  AccountItem,
  CompanyDetails,
  ContactItem,
  JournalEntryItem,
  JournalEntryTypeCode,
  MovementTypeCode,
  PartyTypeCode,
} from '../../api/types';
import { DateField } from '../../components/DateField';
import { MoneyInput } from '../../components/MoneyInput';
import { SearchCombobox } from '../../components/SearchCombobox';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { currencySymbol } from '../../utils/currency';
import {
  decimalToScaledBigInt,
  formatDecimalString,
  scaledBigIntToString,
} from './formatters';

interface EmployeeOption {
  id: string;
  code: string;
  name: string;
  balance_iqd: string;
}

interface DraftLine {
  key: string;
  account_id: string;
  party_type: PartyTypeCode;
  party_id: string;
  party_name: string;
  movement_type: MovementTypeCode;
  debit: string;
  credit: string;
  description: string;
}

interface NewJournalEntryViewProps {
  onCreated: (entry: JournalEntryItem) => void;
  onDirtyChange: (dirty: boolean) => void;
}

const MOVEMENT_TYPES: MovementTypeCode[] = [
  'GENERAL',
  'RECEIPT',
  'PAYMENT',
  'SALE',
  'PURCHASE',
  'OPENING',
  'ADJUSTMENT',
];

function createEmptyLine(idx: number): DraftLine {
  return {
    key: `${Date.now()}-${idx}-${Math.random()}`,
    account_id: '',
    party_type: 'NONE',
    party_id: '',
    party_name: '',
    movement_type: 'GENERAL',
    debit: '',
    credit: '',
    description: '',
  };
}

function normalizeSearchText(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .trim();
}

function detectAccountPartyRole(acc?: AccountItem | null): 'CUSTOMER' | 'SUPPLIER' | 'EMPLOYEE' | 'NONE' {
  if (!acc) return 'NONE';
  const sys = (acc.system_code || '').toUpperCase();
  const code = (acc.code || '').trim();
  const name = acc.name || '';
  if (sys === 'AR' || code === '1103' || /ذمم العملاء|العملاء/i.test(name)) return 'CUSTOMER';
  if (sys === 'AP' || code === '2101' || code === '2201' || /ذمم الموردين|الموردين/i.test(name)) return 'SUPPLIER';
  if (sys === 'EMPLOYEE_AR' || code === '1105' || /ذمم الموظفين|سلف|موظف/i.test(name)) return 'EMPLOYEE';
  return 'NONE';
}

export const NewJournalEntryView: React.FC<NewJournalEntryViewProps> = ({
  onCreated,
  onDirtyChange,
}) => {
  const { t } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('accounting.manage');

  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [customers, setCustomers] = useState<ContactItem[]>([]);
  const [suppliers, setSuppliers] = useState<ContactItem[]>([]);
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [defaultRate, setDefaultRate] = useState('1310.000000');

  const [entryDate, setEntryDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [branchId, setBranchId] = useState(() => session?.active_branch?.id ?? '');
  const [entryType, setEntryType] = useState<JournalEntryTypeCode>('MANUAL');
  const [currency, setCurrency] = useState<'IQD' | 'USD'>('IQD');
  const [exchangeRate, setExchangeRate] = useState('1');
  const [description, setDescription] = useState('');
  const [lines, setLines] = useState<DraftLine[]>(() => [createEmptyLine(1), createEmptyLine(2)]);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const postableAccounts = useMemo(
    () => accounts.filter((a) => a.is_postable && a.is_active),
    [accounts]
  );

  const accountById = useMemo(() => {
    const map = new Map<string, AccountItem>();
    for (const a of accounts) map.set(a.id, a);
    return map;
  }, [accounts]);

  const loadRefs = useCallback(async () => {
    try {
      const [accList, company, custRes, suppRes, empRes] = await Promise.all([
        apiRequest<AccountItem[]>('/api/v1/accounting/accounts/'),
        apiRequest<CompanyDetails>('/api/v1/tenants/company/'),
        apiRequest<{ contacts?: ContactItem[] } | ContactItem[]>('/api/v1/contacts/?contact_type=CUSTOMER').catch(() => ({ contacts: [] })),
        apiRequest<{ contacts?: ContactItem[] } | ContactItem[]>('/api/v1/contacts/?contact_type=SUPPLIER').catch(() => ({ contacts: [] })),
        apiRequest<EmployeeOption[]>('/api/v1/accounting/employee-parties/').catch(() => []),
      ]);
      setAccounts(accList);
      const custList = Array.isArray(custRes) ? custRes : custRes?.contacts ?? [];
      const suppList = Array.isArray(suppRes) ? suppRes : suppRes?.contacts ?? [];
      setCustomers(custList);
      setSuppliers(suppList);
      setEmployees(Array.isArray(empRes) ? empRes : []);
      if (company.latest_exchange_rate?.rate) {
        setDefaultRate(company.latest_exchange_rate.rate);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadRefs();
  }, [loadRefs, session?.active_company?.id]);

  useEffect(() => {
    if (session?.active_branch?.id && !branchId) {
      setBranchId(session.active_branch.id);
    }
  }, [session?.active_branch?.id, branchId]);

  const isDirty = useMemo(() => {
    if (description.trim() !== '') return true;
    return lines.some(
      (l) =>
        l.account_id !== '' ||
        l.debit.trim() !== '' ||
        l.credit.trim() !== '' ||
        l.party_name.trim() !== '' ||
        l.description.trim() !== ''
    );
  }, [description, lines]);

  const onDirtyRef = useRef(onDirtyChange);
  onDirtyRef.current = onDirtyChange;

  useEffect(() => {
    onDirtyRef.current(isDirty);
    return () => onDirtyRef.current(false);
  }, [isDirty]);

  const isLineEmpty = (l: DraftLine) =>
    l.account_id === '' &&
    l.debit.trim() === '' &&
    l.credit.trim() === '' &&
    l.party_name.trim() === '' &&
    l.description.trim() === '';

  const isLineFilled = (l: DraftLine) =>
    l.account_id !== '' && (l.debit.trim() !== '' || l.credit.trim() !== '');

  const ensureTrailingEmpty = (nextLines: DraftLine[]): DraftLine[] => {
    const base = nextLines.length < 2 ? [...nextLines, createEmptyLine(nextLines.length + 1)] : nextLines;
    const last = base[base.length - 1];
    if (last && isLineFilled(last)) {
      return [...base, createEmptyLine(base.length + 1)];
    }
    return base;
  };

  const activeLines = useMemo(() => lines.filter((l) => !isLineEmpty(l)), [lines]);

  const { totalDebitStr, totalCreditStr, diffStr, isBalanced, hasValidLines, missingPartyLineIdx } =
    useMemo(() => {
      let debitSum = 0n;
      let creditSum = 0n;
      let validCount = 0;
      let missingIdx = -1;

      activeLines.forEach((l, idx) => {
        const d = decimalToScaledBigInt(l.debit);
        const c = decimalToScaledBigInt(l.credit);
        if (d > 0n) debitSum += d;
        if (c > 0n) creditSum += c;
        if (l.account_id && ((d > 0n && c === 0n) || (c > 0n && d === 0n))) {
          validCount += 1;
        }
        const acc = l.account_id ? accountById.get(l.account_id) : undefined;
        const reqRole = detectAccountPartyRole(acc);
        if (reqRole !== 'NONE') {
          if ((l.party_type === 'NONE' || !l.party_name.trim()) && missingIdx === -1) {
            missingIdx = idx;
          }
        }
      });

      const diff = debitSum - creditSum;
      const absDiff = diff < 0n ? -diff : diff;
      return {
        totalDebitStr: scaledBigIntToString(debitSum),
        totalCreditStr: scaledBigIntToString(creditSum),
        diffStr: scaledBigIntToString(absDiff),
        isBalanced: debitSum > 0n && diff === 0n,
        hasValidLines: activeLines.length >= 2 && validCount === activeLines.length,
        missingPartyLineIdx: missingIdx,
      };
    }, [activeLines, accountById]);

  const updateLine = (key: string, patch: Partial<DraftLine>) => {
    setLines((prev) =>
      ensureTrailingEmpty(
        prev.map((l) => {
          if (l.key !== key) return l;
          const next = { ...l, ...patch };
          if (patch.debit !== undefined && patch.debit.trim() !== '') {
            next.credit = '';
          }
          if (patch.credit !== undefined && patch.credit.trim() !== '') {
            next.debit = '';
          }
          return next;
        })
      )
    );
  };

  // Changing account IMMEDIATELY resets party_name & party_id and sets exact party_type automatically
  const handleSelectAccount = (key: string, acc: AccountItem | null) => {
    const reqRole = detectAccountPartyRole(acc);
    setLines((prev) =>
      ensureTrailingEmpty(
        prev.map((l) => {
          if (l.key !== key) return l;
          return {
            ...l,
            account_id: acc ? acc.id : '',
            party_type: reqRole,
            party_id: '',
            party_name: '',
          };
        })
      )
    );
  };

  // Quick Entry Templates (5 executive templates)
  const findAcc = (pred: (a: AccountItem) => boolean) => postableAccounts.find(pred);

  const applyTemplate = (tpl: 'expense_cash' | 'customer_receipt' | 'supplier_payment' | 'employee_advance' | 'cash_transfer') => {
    setError(null);
    const cashAcc = findAcc((a) => a.code === '1101' || a.system_code === 'CASH') ?? findAcc((a) => /صندوق/i.test(a.name));
    const bankAcc = findAcc((a) => a.code === '1102' || a.system_code === 'BANK') ?? findAcc((a) => a.id !== cashAcc?.id && /بنك|مصرف|صندوق/i.test(a.name));
    const arAcc = findAcc((a) => a.system_code === 'AR' || a.code === '1103');
    const apAcc = findAcc((a) => a.system_code === 'AP' || a.code === '2101' || a.code === '2201');
    const expAcc = findAcc((a) => a.code === '5103') ?? findAcc((a) => a.account_type === 'EXPENSE');
    const empAcc =
      findAcc((a) => a.system_code === 'EMPLOYEE_AR' || a.code === '1105') ??
      findAcc((a) => /ذمم الموظفين|سلف|موظف/i.test(a.name));

    const l1 = createEmptyLine(1);
    const l2 = createEmptyLine(2);

    if (tpl === 'expense_cash') {
      setDescription('مصروف تشغيلي من الصندوق');
      l1.account_id = expAcc?.id || '';
      l1.movement_type = 'PAYMENT';
      l1.description = 'إيجار / مصروف تشغيلي';
      l2.account_id = cashAcc?.id || '';
      l2.movement_type = 'PAYMENT';
      l2.description = 'صرف نقدي من الصندوق';
    } else if (tpl === 'customer_receipt') {
      setDescription('قبض دفعة من عميل');
      l1.account_id = cashAcc?.id || '';
      l1.movement_type = 'RECEIPT';
      l1.description = 'قبض نقدي بالصندوق';
      l2.account_id = arAcc?.id || '';
      l2.party_type = 'CUSTOMER';
      l2.movement_type = 'RECEIPT';
      l2.description = 'تخفيض ذمة العميل';
    } else if (tpl === 'supplier_payment') {
      setDescription('دفع دفعة لمورد');
      l1.account_id = apAcc?.id || '';
      l1.party_type = 'SUPPLIER';
      l1.movement_type = 'PAYMENT';
      l1.description = 'تخفيض ذمة المورد';
      l2.account_id = cashAcc?.id || '';
      l2.movement_type = 'PAYMENT';
      l2.description = 'صرف نقدي من الصندوق';
    } else if (tpl === 'employee_advance') {
      setDescription('سلفة موظف');
      l1.account_id = empAcc?.id || '';
      l1.party_type = detectAccountPartyRole(empAcc) !== 'NONE' ? detectAccountPartyRole(empAcc) : 'EMPLOYEE';
      l1.movement_type = 'PAYMENT';
      l1.description = 'سلفة نقدية للموظف';
      l2.account_id = cashAcc?.id || '';
      l2.movement_type = 'PAYMENT';
      l2.description = 'صرف سلفة من الصندوق';
    } else if (tpl === 'cash_transfer') {
      setDescription('تحويل نقدي بين صندوقين / بنك');
      l1.account_id = bankAcc?.id || '';
      l1.movement_type = 'GENERAL';
      l1.description = 'وارد تحويل نقدي';
      l2.account_id = cashAcc?.id || '';
      l2.movement_type = 'GENERAL';
      l2.description = 'صادر تحويل نقدي';
    }
    setLines([l1, l2]);
  };

  const handleSubmit = async (autoPost: boolean) => {
    setError(null);
    if (autoPost && missingPartyLineIdx >= 0) {
      setError(t('accounting.entry.arApPartyRequired'));
      return;
    }
    setSubmitting(true);
    try {
      const created = await apiRequest<JournalEntryItem>('/api/v1/accounting/entries/', {
        method: 'POST',
        body: {
          entry_date: entryDate,
          branch_id: branchId || session?.active_branch?.id,
          currency,
          exchange_rate: currency === 'IQD' ? '1' : exchangeRate.trim(),
          entry_type: entryType,
          description: description.trim(),
          auto_post: autoPost,
          lines: activeLines.map((l) => {
            const acc = l.account_id ? accountById.get(l.account_id) : undefined;
            const reqRole = detectAccountPartyRole(acc);
            return {
              account_id: l.account_id,
              party_type: reqRole,
              party_name: reqRole !== 'NONE' ? l.party_name.trim() : '',
              movement_type: l.movement_type,
              debit: l.debit.trim() || '0',
              credit: l.credit.trim() || '0',
              description: l.description.trim(),
            };
          }),
        },
      });
      onDirtyChange(false);
      onCreated(created);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSubmitting(false);
    }
  };

  if (!canManage) {
    return <div className="ref-card ref-card-pad alert alert-error">{t('common.accessDenied')}</div>;
  }

  const availableBranches = session?.available_branches ?? [];
  const canPickBranch = session?.branch_scope === 'ALL_BRANCHES' && availableBranches.length > 1;
  const anyPartyLineVisible = lines.some((l) => {
    const acc = l.account_id ? accountById.get(l.account_id) : undefined;
    return detectAccountPartyRole(acc) !== 'NONE';
  });

  const filterAccountOption = useCallback(
    (acc: AccountItem, rawQuery: string) => {
      const q = normalizeSearchText(rawQuery);
      if (!q) return true;
      const typeLabel = t(`accounting.chart.types.${acc.account_type}`);
      const hay = normalizeSearchText(`${acc.code} ${acc.name} ${typeLabel}`);
      return hay.includes(q);
    },
    [t]
  );

  const renderAccountOption = (acc: AccountItem) => {
    const bal = Number(acc.balance_iqd || 0);
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '2px 0' }}>
        <div className="combo-row-main" style={{ alignItems: 'center', gap: 8 }}>
          <span style={{ fontWeight: 800, color: '#0b2142', fontSize: 13.5 }}>{acc.name}</span>
          <span
            dir="ltr"
            style={{
              background: '#f0fdfa',
              color: '#0f766e',
              border: '1px solid #99f6e4',
              borderRadius: 6,
              padding: '1px 7px',
              fontSize: 11.5,
              fontWeight: 800,
              flexShrink: 0,
            }}
          >
            {acc.code}
          </span>
        </div>
        <div className="combo-row-sub" style={{ alignItems: 'center', gap: 8 }}>
          <span
            style={{
              background: '#eff6ff',
              color: '#1d4ed8',
              borderRadius: 6,
              padding: '1px 6px',
              fontSize: 11,
              fontWeight: 700,
            }}
          >
            {t(`accounting.chart.types.${acc.account_type}`)}
          </span>
          <span dir="ltr" style={{ fontSize: 11.5, fontWeight: 700, color: bal < 0 ? '#dc2626' : '#475569' }}>
            {formatDecimalString(acc.balance_iqd, true)} {currencySymbol('IQD')}
          </span>
        </div>
      </div>
    );
  };

  const renderPartyInputs = (l: DraftLine, idx: number, reqRole: 'CUSTOMER' | 'SUPPLIER' | 'EMPLOYEE' | 'NONE') => {
    if (reqRole === 'NONE') {
      return <span style={{ color: '#94a3b8', fontSize: 12 }}>—</span>;
    }

    if (reqRole === 'CUSTOMER') {
      return (
        <SearchCombobox
          items={customers}
          selectedText={l.party_name}
          onSelect={(c) => updateLine(l.key, { party_type: 'CUSTOMER', party_id: c.id, party_name: c.name })}
          onClear={() => updateLine(l.key, { party_type: 'CUSTOMER', party_id: '', party_name: '' })}
          filterFn={(c, q) =>
            c.name.toLowerCase().includes(q) ||
            c.code.toLowerCase().includes(q) ||
            Boolean(c.phone && c.phone.toLowerCase().includes(q))
          }
          getKey={(c) => c.id}
          renderOption={(c) => (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3, padding: '2px 0' }}>
              <div className="combo-row-main">
                <span style={{ fontWeight: 800, color: '#0b2142', fontSize: 13 }}>{c.name}</span>
                <span dir="ltr" style={{ fontSize: 11.5, color: '#64748b', fontWeight: 700 }}>{c.code}</span>
              </div>
              <div className="combo-row-sub">
                <span style={{ fontSize: 11, color: '#64748b' }}>{t('accounting.entry.partyTypes.CUSTOMER')}</span>
                <span dir="ltr" style={{ fontSize: 11.5, fontWeight: 700, color: Number(c.balance_iqd) > 0 ? '#dc2626' : '#059669' }}>
                  {formatDecimalString(c.balance_iqd, true)} {currencySymbol('IQD')}
                </span>
              </div>
            </div>
          )}
          placeholder={t('sales.search.customerPlaceholder')}
          emptyText={t('sales.search.noResults')}
          testId={`line-party-search-${idx}`}
        />
      );
    }

    if (reqRole === 'SUPPLIER') {
      return (
        <SearchCombobox
          items={suppliers}
          selectedText={l.party_name}
          onSelect={(s) => updateLine(l.key, { party_type: 'SUPPLIER', party_id: s.id, party_name: s.name })}
          onClear={() => updateLine(l.key, { party_type: 'SUPPLIER', party_id: '', party_name: '' })}
          filterFn={(s, q) =>
            s.name.toLowerCase().includes(q) ||
            s.code.toLowerCase().includes(q) ||
            Boolean(s.phone && s.phone.toLowerCase().includes(q))
          }
          getKey={(s) => s.id}
          renderOption={(s) => (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3, padding: '2px 0' }}>
              <div className="combo-row-main">
                <span style={{ fontWeight: 800, color: '#0b2142', fontSize: 13 }}>{s.name}</span>
                <span dir="ltr" style={{ fontSize: 11.5, color: '#64748b', fontWeight: 700 }}>{s.code}</span>
              </div>
              <div className="combo-row-sub">
                <span style={{ fontSize: 11, color: '#64748b' }}>{t('accounting.entry.partyTypes.SUPPLIER')}</span>
                <span dir="ltr" style={{ fontSize: 11.5, fontWeight: 700, color: Number(s.balance_iqd) > 0 ? '#d97706' : '#059669' }}>
                  {formatDecimalString(s.balance_iqd, true)} {currencySymbol('IQD')}
                </span>
              </div>
            </div>
          )}
          placeholder={t('purchases.search.supplierPlaceholder')}
          emptyText={t('sales.search.noResults')}
          testId={`line-party-search-${idx}`}
        />
      );
    }

    return (
      <SearchCombobox
        items={employees}
        selectedText={l.party_name}
        onSelect={(emp) => updateLine(l.key, { party_type: 'EMPLOYEE', party_id: emp.id, party_name: emp.name })}
        onClear={() => updateLine(l.key, { party_type: 'EMPLOYEE', party_id: '', party_name: '' })}
        filterFn={(emp, q) =>
          emp.name.toLowerCase().includes(q) || emp.code.toLowerCase().includes(q)
        }
        getKey={(emp) => emp.id}
        renderOption={(emp) => (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, padding: '2px 0' }}>
            <div className="combo-row-main">
              <span style={{ fontWeight: 800, color: '#0b2142', fontSize: 13 }}>{emp.name}</span>
              <span dir="ltr" style={{ fontSize: 11.5, color: '#64748b', fontWeight: 700 }}>{emp.code}</span>
            </div>
            <div className="combo-row-sub">
              <span style={{ fontSize: 11, color: '#64748b' }}>{t('accounting.entry.partyTypes.EMPLOYEE')}</span>
              <span dir="ltr" style={{ fontSize: 11.5, fontWeight: 700, color: Number(emp.balance_iqd) > 0 ? '#7c3aed' : '#059669' }}>
                {formatDecimalString(emp.balance_iqd, true)} {currencySymbol('IQD')}
              </span>
            </div>
          </div>
        )}
        placeholder={t('accounting.entry.employeePlaceholder')}
        emptyText={t('sales.search.noResults')}
        testId={`line-party-search-${idx}`}
      />
    );
  };

  return (
    <div className="sales-pro-view" data-testid="new-journal-entry-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#0d9488' }}>
            <Plus size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('accounting.entry.newTitle')}</h1>
            <p className="card-subtitle" style={{ marginTop: 2 }}>
              {t('accounting.entry.newSubtitle')}
            </p>
          </div>
        </div>

        <div className="ref-toolbar">
          <button
            type="button"
            className="btn-ref-outline"
            disabled={submitting || !hasValidLines}
            onClick={() => void handleSubmit(false)}
            data-testid="save-draft-btn"
          >
            <Save size={15} />
            <span>{t('accounting.entry.saveDraft')}</span>
          </button>

          <button
            type="button"
            className="btn-ref-teal"
            disabled={submitting || !isBalanced || !hasValidLines}
            onClick={() => void handleSubmit(true)}
            data-testid="save-post-btn"
          >
            <CheckCircle2 size={15} />
            <span>{t('accounting.entry.saveAndPost')}</span>
          </button>
        </div>
      </div>

      {/* Quick Journal Templates Strip */}
      <div className="ref-card ref-card-pad" style={{ marginBottom: 14 }} data-testid="journal-templates-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, fontSize: 13, fontWeight: 800, color: '#0b2142' }}>
          <Sparkles size={15} color="#c99a3b" />
          <span>{t('accounting.entry.quickTemplates')}</span>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn-ref-outline" onClick={() => applyTemplate('expense_cash')} data-testid="tpl-expense-cash">
            <Receipt size={14} color="#d97706" />
            <span>{t('accounting.entry.tplExpenseCash')}</span>
          </button>
          <button type="button" className="btn-ref-outline" onClick={() => applyTemplate('customer_receipt')} data-testid="tpl-customer-receipt">
            <Banknote size={14} color="#059669" />
            <span>{t('accounting.entry.tplCustomerReceipt')}</span>
          </button>
          <button type="button" className="btn-ref-outline" onClick={() => applyTemplate('supplier_payment')} data-testid="tpl-supplier-payment">
            <Wallet size={14} color="#2563eb" />
            <span>{t('accounting.entry.tplSupplierPayment')}</span>
          </button>
          <button type="button" className="btn-ref-outline" onClick={() => applyTemplate('employee_advance')} data-testid="tpl-employee-advance">
            <UserCheck size={14} color="#7c3aed" />
            <span>{t('accounting.entry.tplEmployeeAdvance')}</span>
          </button>
          <button type="button" className="btn-ref-outline" onClick={() => applyTemplate('cash_transfer')} data-testid="tpl-cash-transfer">
            <ArrowLeftRight size={14} color="#0d9488" />
            <span>{t('accounting.entry.tplCashTransfer')}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="alert alert-error" style={{ marginBottom: 14 }} data-testid="entry-error-banner">
          {error}
        </div>
      )}

      {/* Entry Header Card */}
      <div className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
        <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
          <div className="field">
            <label className="field-label">{t('accounting.entry.date')}</label>
            <DateField value={entryDate} onChange={setEntryDate} testId="entry-date-input" />
          </div>

          <div className="field">
            <label className="field-label">{t('accounting.entry.branch')}</label>
            {canPickBranch ? (
              <select
                className="select"
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                data-testid="entry-branch-select"
              >
                {availableBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            ) : (
              <input className="input" value={session?.active_branch?.name ?? ''} disabled />
            )}
          </div>

          <div className="field">
            <label className="field-label">{t('accounting.entry.entryType')}</label>
            <select
              className="select"
              value={entryType}
              onChange={(e) => setEntryType(e.target.value as JournalEntryTypeCode)}
              data-testid="entry-type-select"
            >
              <option value="MANUAL">{t('accounting.entry.types.MANUAL')}</option>
              <option value="OPENING">{t('accounting.entry.types.OPENING')}</option>
              <option value="ADJUSTMENT">{t('accounting.entry.types.ADJUSTMENT')}</option>
            </select>
          </div>

          <div className="field">
            <label className="field-label">{t('accounting.entry.currency')}</label>
            <select
              className="select"
              value={currency}
              onChange={(e) => {
                const next = e.target.value as 'IQD' | 'USD';
                setCurrency(next);
                setExchangeRate(next === 'IQD' ? '1' : defaultRate);
              }}
              data-testid="entry-currency-select"
            >
              <option value="IQD">{t('common.iqdFull')} ({t('common.iqdShort')})</option>
              <option value="USD">{t('common.usdFull')} ($)</option>
            </select>
          </div>

          {currency === 'USD' && (
            <div className="field">
              <label className="field-label">{t('accounting.entry.exchangeRate')}</label>
              <MoneyInput
                className="input"
                currency="USD"
                value={exchangeRate}
                onValueChange={setExchangeRate}
                data-testid="entry-rate-input"
              />
            </div>
          )}
        </div>

        <div className="field" style={{ marginTop: 12, marginBottom: 0 }}>
          <label className="field-label">{t('accounting.entry.description')}</label>
          <input
            type="text"
            className="input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t('accounting.entry.descriptionPlaceholder')}
            data-testid="entry-description-input"
          />
        </div>
      </div>

      {/* Entry Lines Card */}
      <div className="ref-card">
        <div
          className="ref-card-pad"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: '1px solid var(--ledar-border)',
          }}
        >
          <h2 className="card-title">{t('accounting.entry.linesTitle')}</h2>
          <button
            type="button"
            className="btn-ref-outline"
            onClick={() => setLines((prev) => [...prev, createEmptyLine(prev.length + 1)])}
            data-testid="add-line-btn"
          >
            <Plus size={15} />
            <span>{t('accounting.entry.addLine')}</span>
          </button>
        </div>

        {/* Desktop Table */}
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th style={{ minWidth: 240 }}>{t('accounting.entry.account')}</th>
                <th style={{ width: 130 }}>{t('accounting.entry.movementType')}</th>
                {anyPartyLineVisible && <th style={{ minWidth: 200 }}>{t('accounting.entry.partyName')}</th>}
                <th style={{ minWidth: 165 }}>{t('accounting.entry.lineDescription')}</th>
                <th style={{ width: 135 }}>{t('accounting.entry.debit')}</th>
                <th style={{ width: 135 }}>{t('accounting.entry.credit')}</th>
                <th style={{ width: 46 }} />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, idx) => {
                const selectedAcc = l.account_id ? accountById.get(l.account_id) : undefined;
                const reqRole = detectAccountPartyRole(selectedAcc);
                return (
                  <tr key={l.key} data-testid={`entry-line-row-${idx}`}>
                    <td>
                      <SearchCombobox
                        items={postableAccounts}
                        minChars={2}
                        selectedText={selectedAcc ? `${selectedAcc.code} — ${selectedAcc.name}` : ''}
                        onSelect={(acc) => handleSelectAccount(l.key, acc)}
                        onClear={() => handleSelectAccount(l.key, null)}
                        filterFn={filterAccountOption}
                        getKey={(acc) => acc.id}
                        renderOption={renderAccountOption}
                        placeholder={t('accounting.entry.accountSearchPlaceholder')}
                        emptyText={t('sales.search.noResults')}
                        testId={`line-account-${idx}`}
                      />
                    </td>
                    <td>
                      <select
                        className="select"
                        value={l.movement_type}
                        onChange={(e) => updateLine(l.key, { movement_type: e.target.value as MovementTypeCode })}
                      >
                        {MOVEMENT_TYPES.map((mt) => (
                          <option key={mt} value={mt}>
                            {t(`accounting.entry.movements.${mt}`)}
                          </option>
                        ))}
                      </select>
                    </td>
                    {anyPartyLineVisible && <td>{renderPartyInputs(l, idx, reqRole)}</td>}
                    <td>
                      <input
                        type="text"
                        className="input"
                        value={l.description}
                        onChange={(e) => updateLine(l.key, { description: e.target.value })}
                        placeholder={t('accounting.entry.lineDescription')}
                      />
                    </td>
                    <td>
                      <MoneyInput
                        className="input"
                        currency={currency}
                        value={l.debit}
                        onValueChange={(raw) => updateLine(l.key, { debit: raw })}
                        placeholder="0"
                        data-testid={`line-debit-${idx}`}
                      />
                    </td>
                    <td>
                      <MoneyInput
                        className="input"
                        currency={currency}
                        value={l.credit}
                        onValueChange={(raw) => updateLine(l.key, { credit: raw })}
                        placeholder="0"
                        data-testid={`line-credit-${idx}`}
                      />
                    </td>
                    <td>
                      {lines.length > 2 && (
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => setLines((prev) => prev.filter((item) => item.key !== l.key))}
                          aria-label={t('common.delete')}
                        >
                          <Trash2 size={15} color="#dc2626" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Dedicated Mobile Cards for Journal Lines */}
        <div className="mobile-cards-list" style={{ padding: 12 }} data-testid="mobile-journal-lines">
          {lines.map((l, idx) => {
            const selectedAcc = l.account_id ? accountById.get(l.account_id) : undefined;
            const reqRole = detectAccountPartyRole(selectedAcc);
            const showParty = reqRole !== 'NONE';
            return (
              <div key={`mob-${l.key}`} className="mobile-data-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ color: '#0b2142', fontSize: 13 }}>#{idx + 1}</strong>
                  {lines.length > 2 && (
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => setLines((prev) => prev.filter((item) => item.key !== l.key))}
                      aria-label={t('common.delete')}
                    >
                      <Trash2 size={15} color="#dc2626" />
                    </button>
                  )}
                </div>

                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('accounting.entry.account')}</label>
                  <SearchCombobox
                    items={postableAccounts}
                    minChars={2}
                    selectedText={selectedAcc ? `${selectedAcc.code} — ${selectedAcc.name}` : ''}
                    onSelect={(acc) => handleSelectAccount(l.key, acc)}
                    onClear={() => handleSelectAccount(l.key, null)}
                    filterFn={filterAccountOption}
                    getKey={(acc) => acc.id}
                    renderOption={renderAccountOption}
                    placeholder={t('accounting.entry.accountSearchPlaceholder')}
                    emptyText={t('sales.search.noResults')}
                  />
                </div>

                {showParty && (
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label className="field-label">{t('accounting.entry.partyName')}</label>
                    {renderPartyInputs(l, idx, reqRole)}
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label className="field-label">{t('accounting.entry.debit')}</label>
                    <MoneyInput
                      className="input"
                      currency={currency}
                      value={l.debit}
                      onValueChange={(raw) => updateLine(l.key, { debit: raw })}
                      placeholder="0"
                    />
                  </div>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label className="field-label">{t('accounting.entry.credit')}</label>
                    <MoneyInput
                      className="input"
                      currency={currency}
                      value={l.credit}
                      onValueChange={(raw) => updateLine(l.key, { credit: raw })}
                      placeholder="0"
                    />
                  </div>
                </div>

                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('accounting.entry.lineDescription')}</label>
                  <input
                    type="text"
                    className="input"
                    value={l.description}
                    onChange={(e) => updateLine(l.key, { description: e.target.value })}
                    placeholder={t('accounting.entry.lineDescription')}
                  />
                </div>
              </div>
            );
          })}
        </div>

        {/* Live Balance Footer */}
        <div
          className="ref-card-pad"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 16,
            borderTop: '1px solid var(--ledar-border)',
            backgroundColor: isBalanced ? '#f0fdf4' : '#fef2f2',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {isBalanced ? (
              <CheckCircle2 size={20} color="#059669" />
            ) : (
              <AlertCircle size={20} color="#dc2626" />
            )}
            <span
              style={{ fontWeight: 700, color: isBalanced ? '#065f46' : '#991b1b' }}
              data-testid="balance-status-text"
            >
              {isBalanced ? t('accounting.entry.balanced') : t('accounting.entry.unbalanced')}
            </span>
          </div>

          <div style={{ display: 'flex', gap: 22, flexWrap: 'wrap', fontWeight: 700 }}>
            <div>
              <span style={{ color: 'var(--ledar-muted)', marginInlineEnd: 6 }}>{t('accounting.entry.totalDebit')}:</span>
              <span dir="ltr" data-testid="total-debit-value">
                {formatDecimalString(totalDebitStr, true)} {currencySymbol(currency)}
              </span>
            </div>
            <div>
              <span style={{ color: 'var(--ledar-muted)', marginInlineEnd: 6 }}>{t('accounting.entry.totalCredit')}:</span>
              <span dir="ltr" data-testid="total-credit-value">
                {formatDecimalString(totalCreditStr, true)} {currencySymbol(currency)}
              </span>
            </div>
            <div>
              <span style={{ color: 'var(--ledar-muted)', marginInlineEnd: 6 }}>{t('accounting.entry.difference')}:</span>
              <span dir="ltr" style={{ color: isBalanced ? '#059669' : '#dc2626' }} data-testid="diff-value">
                {formatDecimalString(diffStr, true)} {currencySymbol(currency)}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
