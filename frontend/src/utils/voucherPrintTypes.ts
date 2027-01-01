export type VoucherDesignKey =
  | 'discount_allowance'
  | 'receipt'
  | 'payment'
  | 'currency_exchange'
  | 'cash_transfer';

export const VOUCHER_DESIGN_KEYS: VoucherDesignKey[] = [
  'discount_allowance',
  'receipt',
  'payment',
  'currency_exchange',
  'cash_transfer',
];

export type VoucherDesignPreset = 'classic_gold' | 'minimal_gold' | 'bordered_gold';

export interface VoucherPrintConfig {
  preset: VoucherDesignPreset;
  accent_color: string;
  text_color: string;
  background_color: string;
  font_family: 'arabic' | 'cairo' | 'system' | 'mono';
  font_size: 'sm' | 'md' | 'lg';
  margin_mm: number;
  show_logo: boolean;
  footer_note: string;
  sig_1: string;
  sig_2: string;
  sig_3: string;
  external_template_enabled?: boolean;
  external_template_name?: string;
  external_template_html?: string;
}

export type VoucherPrintSettingsMap = Record<VoucherDesignKey, VoucherPrintConfig>;

const BASE_VOUCHER_STYLE = {
  preset: 'classic_gold' as VoucherDesignPreset,
  accent_color: '#222222',
  text_color: '#000000',
  background_color: '#ffffff',
  font_family: 'arabic' as const,
  font_size: 'md' as const,
  margin_mm: 6,
  show_logo: true,
  footer_note: '',
  external_template_enabled: false,
  external_template_name: '',
  external_template_html: '',
};

export const DEFAULT_VOUCHER_PRINT_SETTINGS: VoucherPrintSettingsMap = {
  discount_allowance: {
    ...BASE_VOUCHER_STYLE,
    sig_1: 'توقيع الطرف',
    sig_2: 'توقيع الإدارة / الاعتماد',
    sig_3: 'توقيع المحاسب',
  },
  receipt: {
    ...BASE_VOUCHER_STYLE,
    sig_1: 'توقيع المستلم',
    sig_2: 'توقيع أمين الصندوق',
    sig_3: 'توقيع المحاسب',
  },
  payment: {
    ...BASE_VOUCHER_STYLE,
    sig_1: 'توقيع المستلم',
    sig_2: 'توقيع أمين الصندوق',
    sig_3: 'توقيع المحاسب',
  },
  currency_exchange: {
    ...BASE_VOUCHER_STYLE,
    sig_1: 'توقيع جهة التصريف',
    sig_2: 'توقيع أمين الصندوق',
    sig_3: 'توقيع المحاسب',
  },
  cash_transfer: {
    ...BASE_VOUCHER_STYLE,
    sig_1: 'توقيع المستلم',
    sig_2: 'توقيع أمين الصندوق',
    sig_3: 'توقيع المحاسب',
  },
};

export function mergeVoucherPrintSettings(
  raw?: Partial<Record<VoucherDesignKey, Partial<VoucherPrintConfig>>> | null,
  override?: Partial<Record<VoucherDesignKey, Partial<VoucherPrintConfig>>> | null
): VoucherPrintSettingsMap {
  const result = {} as VoucherPrintSettingsMap;
  for (const key of VOUCHER_DESIGN_KEYS) {
    const def = DEFAULT_VOUCHER_PRINT_SETTINGS[key];
    const fromRaw = raw?.[key] && typeof raw[key] === 'object' ? raw[key] : {};
    const fromOv = override?.[key] && typeof override[key] === 'object' ? override[key] : {};
    const merged: VoucherPrintConfig = {
      ...def,
      ...Object.fromEntries(Object.entries(fromRaw || {}).filter(([, v]) => v !== null && v !== undefined)),
      ...Object.fromEntries(Object.entries(fromOv || {}).filter(([, v]) => v !== null && v !== undefined)),
    };
    if (!merged.accent_color) merged.accent_color = def.accent_color;
    if (!merged.text_color) merged.text_color = def.text_color;
    if (!merged.background_color) merged.background_color = def.background_color;
    if (!merged.preset) merged.preset = def.preset;
    result[key] = merged;
  }
  return result;
}
