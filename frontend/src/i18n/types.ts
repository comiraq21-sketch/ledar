export type LanguageCode = 'ar' | 'en' | 'ckb';

export type TextDirection = 'rtl' | 'ltr';

export const LANGUAGE_META: Record<LanguageCode, { dir: TextDirection; nativeLabel: string }> = {
  ar: { dir: 'rtl', nativeLabel: 'العربية' },
  en: { dir: 'ltr', nativeLabel: 'English' },
  ckb: { dir: 'rtl', nativeLabel: 'کوردی سۆرانی' },
};
