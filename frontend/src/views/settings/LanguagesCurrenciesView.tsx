import React, { useCallback, useEffect, useState } from 'react';
import { Coins, Globe } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { CompanyDetails, ExchangeRateItem } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import type { LanguageCode } from '../../i18n/types';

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
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} data-testid="languages-currencies-view">
      <div className="ref-card">
        <div className="ref-card-header">
          <div>
            <h1 className="card-title" style={{ fontSize: 20, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Globe size={20} /> {t('nav.sub.settings_languages_currencies')}
            </h1>
            <p className="card-subtitle">{t('settings.exchangeRate.title')}</p>
          </div>
        </div>

        {message && (
          <div className={`alert ${message.type === 'success' ? 'alert-success' : 'alert-error'}`} style={{ marginBottom: 14 }}>
            {message.text}
          </div>
        )}

        {/* Language & Currencies */}
        <div className="form-grid" style={{ marginBottom: 20 }}>
          <div className="field">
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
          <div className="field">
            <label className="field-label">{t('settings.companySection.baseCurrency')}</label>
            <input className="input" value={company?.base_currency ?? 'IQD'} disabled dir="ltr" />
          </div>
          <div className="field">
            <label className="field-label">{t('settings.companySection.secondaryCurrency')}</label>
            <input className="input" value={company?.secondary_currency ?? 'USD'} disabled dir="ltr" />
          </div>
        </div>

        {/* Exchange Rate (Lives ONLY here!) */}
        <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: 16 }}>
          <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <Coins size={17} /> {t('settings.exchangeRate.title')}
          </h2>
          <p className="card-subtitle" style={{ marginBottom: 14 }}>
            {company?.latest_exchange_rate
              ? `${t('settings.exchangeRate.current')}: 1 USD = ${company.latest_exchange_rate.rate} IQD (${company.latest_exchange_rate.effective_date})`
              : t('settings.exchangeRate.none')}
          </p>

          {canManageRates && (
            <form onSubmit={handleSaveRate} className="form-grid" style={{ marginBottom: 18, alignItems: 'end' }}>
              <div className="field">
                <label className="field-label">{t('settings.exchangeRate.rateLabel')}</label>
                <input
                  type="number"
                  step="0.0001"
                  className="input"
                  dir="ltr"
                  value={rateInput}
                  onChange={(e) => setRateInput(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label className="field-label">{t('settings.exchangeRate.dateLabel')}</label>
                <input
                  type="date"
                  className="input"
                  dir="ltr"
                  value={rateDateInput}
                  onChange={(e) => setRateDateInput(e.target.value)}
                  required
                />
              </div>
              <div>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {t('settings.exchangeRate.save')}
                </button>
              </div>
            </form>
          )}

          {loading ? (
            <p className="card-subtitle">{t('common.loading')}</p>
          ) : (
            <>
              <div className="table-wrap desktop-table-only">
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
                        <td dir="ltr" className="num-cell" style={{ fontWeight: 700 }}>
                          1 {r.from_currency} = {r.rate} {r.to_currency}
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
                      <strong dir="ltr">1 {r.from_currency} = {r.rate} {r.to_currency}</strong>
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
