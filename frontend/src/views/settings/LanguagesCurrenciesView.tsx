import React, { useCallback, useEffect, useState } from 'react';
import { Coins, Globe } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { CompanyDetails, ExchangeRateItem } from '../../api/types';
import { DateField } from '../../components/DateField';
import { MoneyInput } from '../../components/MoneyInput';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import type { LanguageCode } from '../../i18n/types';

import { currencySymbol } from '../../utils/currency';
export const LanguagesCurrenciesView: React.FC = () => {
  const { t, language } = useI18n();
  const { session, hasPermission, changeLanguage } = useAuth();
  const canManageRates = hasPermission('exchange_rate.manage');

  const [company, setCompany] = useState<CompanyDetails | null>(null);
  const [rates, setRates] = useState<ExchangeRateItem[]>([]);
  const [rateInput, setRateInput] = useState('');
  const [rateDateInput, setRateDateInput] = useState(() => new Date().toISOString().slice(0, 10));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [co, rList] = await Promise.all([
        apiRequest<CompanyDetails>('/api/v1/tenants/company/'),
        apiRequest<ExchangeRateItem[]>('/api/v1/tenants/exchange-rates/'),
      ]);
      setCompany(co);
      setRates(rList);
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadData();
  }, [loadData, session?.active_company?.id]);

  const handleSaveRate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      await apiRequest('/api/v1/tenants/exchange-rates/', {
        method: 'POST',
        body: {
          rate: rateInput.trim(),
          effective_date: rateDateInput,
        },
      });
      setRateInput('');
      await loadData();
      setMessage({ type: 'success', text: t('settings.companySection.saved') });
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="sales-pro-view settings-pro-view" data-testid="languages-currencies-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#2563eb' }}>
            <Globe size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('nav.sub.settings_languages_currencies')}</h1>
            <p className="card-subtitle">{t('settings.exchangeRate.title')}</p>
          </div>
        </div>
        {company?.latest_exchange_rate && (
          <span className="pill-badge pill-gold" dir="ltr">
            1 USD = {company.latest_exchange_rate.rate} IQD
          </span>
        )}
      </div>

      <div className="sales-pro-kpi-strip">
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}><Globe size={18} /></span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('topbar.language')}</span>
            <span className="sales-pro-kpi-value" style={{ fontSize: 15 }}>{t(`languages.${language}`)}</span>
          </div>
        </div>
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0d9488' }}><Coins size={18} /></span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('settings.companySection.baseCurrency')}</span>
            <span className="sales-pro-kpi-value" dir="ltr">{company?.base_currency ?? 'IQD'}</span>
          </div>
        </div>
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#c99a3b' }}><Coins size={18} /></span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('settings.companySection.secondaryCurrency')}</span>
            <span className="sales-pro-kpi-value" dir="ltr">{company?.secondary_currency ?? 'USD'}</span>
          </div>
        </div>
      </div>

      {message && message.type === 'error' && (
        <div className="alert alert-error">
          {message.text}
        </div>
      )}

      {/* Language & Currencies Card */}
      <div className="settings-pro-section-card">
        <div className="settings-pro-section-head">
          <h2 className="settings-pro-section-title">
            <Globe size={16} color="#2563eb" /> {t('nav.sub.settings_languages_currencies')}
          </h2>
        </div>
        <div className="settings-pro-section-body form-grid">
          <div className="field" style={{ marginBottom: 0 }}>
            <label className="field-label">{t('topbar.language')}</label>
            <select
              className="select"
              value={language}
              onChange={(e) => void changeLanguage(e.target.value as LanguageCode)}
            >
              <option value="ar">{t('languages.ar')}</option>
              <option value="en">{t('languages.en')}</option>
              <option value="ckb">{t('languages.ckb')}</option>
            </select>
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label className="field-label">{t('settings.companySection.baseCurrency')}</label>
            <input className="input" value={company?.base_currency ?? 'IQD'} disabled dir="ltr" />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label className="field-label">{t('settings.companySection.secondaryCurrency')}</label>
            <input className="input" value={company?.secondary_currency ?? 'USD'} disabled dir="ltr" />
          </div>
        </div>
      </div>

      {/* Exchange Rate Card (Lives ONLY here!) */}
      <div className="settings-pro-section-card">
        <div className="settings-pro-section-head">
          <h2 className="settings-pro-section-title">
            <Coins size={16} color="#c99a3b" /> {t('settings.exchangeRate.title')}
          </h2>
          <span className="card-subtitle" style={{ margin: 0 }}>
            {company?.latest_exchange_rate
              ? `${t('settings.exchangeRate.current')}: 1 $ = ${company.latest_exchange_rate.rate} ${t('common.iqdShort')} (${company.latest_exchange_rate.effective_date})`
              : t('settings.exchangeRate.none')}
          </span>
        </div>
        <div className="settings-pro-section-body">
          {canManageRates && (
            <form onSubmit={handleSaveRate} className="form-grid" style={{ marginBottom: 18, alignItems: 'end' }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('settings.exchangeRate.rateLabel')}</label>
                <MoneyInput
                  className="input"
                  currency="USD"
                  value={rateInput}
                  onValueChange={setRateInput}
                  required
                />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('settings.exchangeRate.dateLabel')}</label>
                <DateField value={rateDateInput} onChange={setRateDateInput} testId="exchange-rate-date" />
              </div>
              <div>
                <button type="submit" className="btn-ref-teal" disabled={saving}>
                  {t('settings.exchangeRate.save')}
                </button>
              </div>
            </form>
          )}

          {loading ? (
            <p className="card-subtitle">{t('common.loading')}</p>
          ) : (
            <>
              <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
                <table className="navy-table">
                  <thead>
                    <tr>
                      <th>{t('settings.exchangeRate.dateLabel')}</th>
                      <th>{t('settings.exchangeRate.rateLabel')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rates.map((r) => (
                      <tr key={r.id}>
                        <td dir="ltr">{r.effective_date}</td>
                        <td dir="ltr" className="num-cell" style={{ fontWeight: 700, color: '#0b2142' }}>
                          1 {currencySymbol(r.from_currency)} = {r.rate} {currencySymbol(r.to_currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mobile-cards-list">
                {rates.map((r) => (
                  <div key={r.id} className="mobile-data-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span dir="ltr">{r.effective_date}</span>
                      <strong dir="ltr">1 {currencySymbol(r.from_currency)} = {r.rate} {currencySymbol(r.to_currency)}</strong>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
