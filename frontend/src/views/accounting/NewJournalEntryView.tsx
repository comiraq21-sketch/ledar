import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Plus, Save, Trash2 } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type {
  AccountItem,
  CompanyDetails,
  JournalEntryItem,
  JournalEntryTypeCode,
  MovementTypeCode,
  PartyTypeCode,
} from '../../api/types';
import { DateField } from '../../components/DateField';
import { MoneyInput } from '../../components/MoneyInput';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import {
  decimalToScaledBigInt,
  formatDecimalString,
  scaledBigIntToString,
} from './formatters';

import { currencySymbol } from '../../utils/currency';
interface DraftLine {
  key: string;
  account_id: string;
  party_type: PartyTypeCode;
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

const PARTY_TYPES: PartyTypeCode[] = ['NONE', 'CUSTOMER', 'SUPPLIER', 'EMPLOYEE', 'OTHER'];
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
    party_name: '',
    movement_type: 'GENERAL',
    debit: '',
    credit: '',
    description: '',
  };
}

export const NewJournalEntryView: React.FC<NewJournalEntryViewProps> = ({
  onCreated,
  onDirtyChange,
}) => {
  const { t } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('accounting.manage');

  const [accounts, setAccounts] = useState<AccountItem[]>([]);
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

  const loadRefs = useCallback(async () => {
    try {
      const [accList, company] = await Promise.all([
        apiRequest<AccountItem[]>('/api/v1/accounting/accounts/'),
        apiRequest<CompanyDetails>('/api/v1/tenants/company/'),
      ]);
      setAccounts(accList);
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

  const { totalDebitStr, totalCreditStr, diffStr, isBalanced, hasValidLines } = useMemo(() => {
    let debitSum = 0n;
    let creditSum = 0n;
    let validCount = 0;

    for (const l of lines) {
      const d = decimalToScaledBigInt(l.debit);
      const c = decimalToScaledBigInt(l.credit);
      if (d > 0n) debitSum += d;
      if (c > 0n) creditSum += c;
      if (l.account_id && ((d > 0n && c === 0n) || (c > 0n && d === 0n))) {
        validCount += 1;
      }
    }

    const diff = debitSum - creditSum;
    const absDiff = diff < 0n ? -diff : diff;
    return {
      totalDebitStr: scaledBigIntToString(debitSum),
      totalCreditStr: scaledBigIntToString(creditSum),
      diffStr: scaledBigIntToString(absDiff),
      isBalanced: debitSum > 0n && diff === 0n,
      hasValidLines: validCount >= 2 && validCount === lines.length,
    };
  }, [lines]);

  const updateLine = (key: string, patch: Partial<DraftLine>) => {
    setLines((prev) =>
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
    );
  };

  const handleSubmit = async (autoPost: boolean) => {
    setError(null);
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
          lines: lines.map((l) => ({
            account_id: l.account_id,
            party_type: l.party_type,
            party_name: l.party_name.trim(),
            movement_type: l.movement_type,
            debit: l.debit.trim() || '0',
            credit: l.credit.trim() || '0',
            description: l.description.trim(),
          })),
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
            data-testid="post-entry-btn"
          >
            <CheckCircle2 size={15} />
            <span>{t('accounting.entry.postEntry')}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="alert alert-error" style={{ marginBottom: 14 }} data-testid="new-entry-error">
          {error}
        </div>
      )}

      {/* Header Fields White Card */}
      <div className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
        <div className="form-grid">
          <div className="field">
            <label className="field-label">{t('accounting.entry.date')}</label>
            <DateField value={entryDate} onChange={setEntryDate} testId="new-entry-date" />
          </div>

          <div className="field">
            <label className="field-label">{t('accounting.entry.branch')}</label>
            {canPickBranch ? (
              <select className="select" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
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
            >
              <option value="MANUAL">{t('accounting.entry.types.MANUAL')}</option>
              <option value="OPENING">{t('accounting.entry.types.OPENING')}</option>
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
            >
              <option value="IQD">{t('common.iqdFull')} ({t('common.iqdShort')})</option>
              <option value="USD">{t('common.usdFull')} ($)</option>
            </select>
          </div>

          <div className="field">
            <label className="field-label">{t('accounting.entry.exchangeRate')}</label>
            <MoneyInput
              className="input"
              currency="IQD"
              value={currency === 'IQD' ? '1' : exchangeRate}
              disabled={currency === 'IQD'}
              onValueChange={setExchangeRate}
            />
          </div>
        </div>

        <div className="field" style={{ marginTop: 14 }}>
          <label className="field-label">{t('accounting.entry.description')}</label>
          <input
            className="input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t('accounting.entry.descriptionPlaceholder')}
            data-testid="entry-description-input"
          />
        </div>
      </div>

      {/* Lines Table with Deep Navy Header */}
      <div className="ref-card">
        <div className="table-wrap" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th style={{ minWidth: 200 }}>{t('accounting.entry.account')}</th>
                <th style={{ minWidth: 110 }}>{t('accounting.entry.partyType')}</th>
                <th style={{ minWidth: 140 }}>{t('accounting.entry.partyName')}</th>
                <th style={{ minWidth: 115 }}>{t('accounting.entry.movementType')}</th>
                <th className="th-debit-accent" style={{ minWidth: 125 }}>{t('accounting.entry.debit')}</th>
                <th className="th-credit-accent" style={{ minWidth: 125 }}>{t('accounting.entry.credit')}</th>
                <th style={{ minWidth: 150 }}>{t('accounting.entry.description')}</th>
                <th style={{ width: 48 }} />
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => (
                <tr key={line.key}>
                  <td>
                    <select
                      className="select"
                      value={line.account_id}
                      onChange={(e) => updateLine(line.key, { account_id: e.target.value })}
                      data-testid={`line-account-${index}`}
                    >
                      <option value="">{t('accounting.entry.selectAccount')}</option>
                      {postableAccounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code} — {a.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select
                      className="select"
                      value={line.party_type}
                      onChange={(e) => updateLine(line.key, { party_type: e.target.value as PartyTypeCode })}
                    >
                      {PARTY_TYPES.map((pt) => (
                        <option key={pt} value={pt}>
                          {t(`accounting.entry.partyTypes.${pt}`)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      className="input"
                      value={line.party_name}
                      disabled={line.party_type === 'NONE'}
                      onChange={(e) => updateLine(line.key, { party_name: e.target.value })}
                    />
                  </td>
                  <td>
                    <select
                      className="select"
                      value={line.movement_type}
                      onChange={(e) =>
                        updateLine(line.key, { movement_type: e.target.value as MovementTypeCode })
                      }
                    >
                      {MOVEMENT_TYPES.map((mt) => (
                        <option key={mt} value={mt}>
                          {t(`accounting.entry.movements.${mt}`)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="td-debit-accent">
                    <MoneyInput
                      className="input input-debit"
                      currency={currency}
                      placeholder="0"
                      value={line.debit}
                      onValueChange={(raw) => updateLine(line.key, { debit: raw })}
                      data-testid={`line-debit-${index}`}
                    />
                  </td>
                  <td className="td-credit-accent">
                    <MoneyInput
                      className="input input-credit"
                      currency={currency}
                      placeholder="0"
                      value={line.credit}
                      onValueChange={(raw) => updateLine(line.key, { credit: raw })}
                      data-testid={`line-credit-${index}`}
                    />
                  </td>
                  <td>
                    <input
                      className="input"
                      value={line.description}
                      onChange={(e) => updateLine(line.key, { description: e.target.value })}
                    />
                  </td>
                  <td>
                    {lines.length > 2 && (
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={t('accounting.entry.removeLine')}
                        onClick={() => setLines((prev) => prev.filter((item) => item.key !== line.key))}
                      >
                        <Trash2 size={15} color="#b91c1c" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div style={{ padding: '12px 16px', borderTop: '1px solid #eef2f6' }}>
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

        {/* Live Balance Footer Strip */}
        <div
          className={`balance-bar ${isBalanced ? 'balance-bar-ok' : 'balance-bar-err'}`}
          data-testid="new-entry-balance-bar"
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            {isBalanced ? (
              <CheckCircle2 size={18} color="#0f766e" />
            ) : (
              <AlertCircle size={18} color="#b91c1c" />
            )}
            <span>
              {t('accounting.entry.totals')}: {t('accounting.entry.debit')}{' '}
              <span dir="ltr">{formatDecimalString(totalDebitStr, true)}</span> {currencySymbol(currency)} |{' '}
              {t('accounting.entry.credit')}{' '}
              <span dir="ltr">{formatDecimalString(totalCreditStr, true)}</span> {currencySymbol(currency)}
            </span>
            <span>|</span>
            <span>
              {t('accounting.entry.difference')}:{' '}
              <span dir="ltr">{formatDecimalString(diffStr, true)}</span> {currencySymbol(currency)}
            </span>
          </div>
          <span>
            {isBalanced ? `${t('accounting.entry.balanced')} ✓` : t('accounting.entry.unbalanced')}
          </span>
        </div>
      </div>

      {/* Bottom Summary Cards & Immutability Strip (fills bottom area cleanly) */}
      <div className="kpi-grid-4" style={{ marginTop: 18, marginBottom: 0 }}>
        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('accounting.entry.debit')}</div>
            <div className="kpi-value" style={{ color: '#059669' }} dir="ltr">
              {formatDecimalString(totalDebitStr, true)} {currencySymbol(currency)}
            </div>
          </div>
          <span className="kpi-icon-box kpi-icon-green">
            <CheckCircle2 size={20} />
          </span>
        </div>

        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('accounting.entry.credit')}</div>
            <div className="kpi-value" style={{ color: '#dc2626' }} dir="ltr">
              {formatDecimalString(totalCreditStr, true)} {currencySymbol(currency)}
            </div>
          </div>
          <span className="kpi-icon-box kpi-icon-red">
            <AlertCircle size={20} />
          </span>
        </div>

        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('accounting.entry.difference')}</div>
            <div className="kpi-value" dir="ltr">
              {formatDecimalString(diffStr, true)} {currencySymbol(currency)}
            </div>
          </div>
          <span className={`kpi-icon-box ${isBalanced ? 'kpi-icon-green' : 'kpi-icon-gold'}`}>
            <Save size={20} />
          </span>
        </div>

        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('accounting.entry.exchangeRate')}</div>
            <div className="kpi-value" style={{ fontSize: 17 }} dir="ltr">
              {currency === 'IQD' ? '1 IQD' : `1 USD = ${formatDecimalString(exchangeRate, true)} IQD`}
            </div>
          </div>
          <span className="kpi-icon-box kpi-icon-navy">
            <Plus size={20} />
          </span>
        </div>
      </div>

      <div className="audit-footer-strip">
        <span>{t('accounting.entry.immutableNotice')}</span>
      </div>
    </div>
  );
};
