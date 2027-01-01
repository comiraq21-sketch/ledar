/**
 * Centralized currency display helper for LEDAR.
 * Always displays "د.ع" for IQD (in Arabic / Kurdish) and "$" for USD.
 */
export function currencySymbol(code?: string | null, lang?: string): string {
  const normalized = String(code || 'IQD').trim().toUpperCase();
  if (normalized === 'USD' || normalized === '$') return '$';
  if (normalized === 'IQD' || normalized === 'د.ع') {
    const activeLang =
      lang ||
      (typeof document !== 'undefined' ? document.documentElement.lang : '') ||
      'ar';
    return activeLang === 'en' ? 'IQD' : 'د.ع';
  }
  return normalized;
}
