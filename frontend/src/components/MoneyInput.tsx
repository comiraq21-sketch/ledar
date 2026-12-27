import React, { useLayoutEffect, useRef } from 'react';

const ARABIC_DIGITS: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

/**
 * Normalizes any user input or pasted text (including Arabic numerals, commas, or European dot-thousands like 850.000)
 * into a clean raw numeric string suitable for API submission.
 */
export function normalizeRawMoneyString(input: string, allowDecimal = true, allowNegative = false): string {
  if (!input) return '';
  let s = String(input)
    .replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_DIGITS[ch] ?? ch)
    .replace(/[\u066C\u060C,\s]/g, '');

  const isNeg = allowNegative && s.startsWith('-');
  s = s.replace(/-/g, '');

  // Handle pasted dot-thousands like "850.000" or "1.250.000"
  const dots = (s.match(/\./g) || []).length;
  if (dots > 1) {
    s = s.replace(/\./g, '');
  } else if (dots === 1 && !allowDecimal) {
    const [left, right] = s.split('.');
    // If pasted "850.000" (3 digits after single dot on integer currency), treat dot as thousands separator
    s = right.length === 3 ? `${left}${right}` : left;
  }

  let cleaned = '';
  let seenDot = false;
  for (const ch of s) {
    if (ch >= '0' && ch <= '9') {
      cleaned += ch;
    } else if (ch === '.' && allowDecimal && !seenDot) {
      seenDot = true;
      cleaned += cleaned === '' ? '0.' : '.';
    }
  }

  if (seenDot) {
    const [intPart, decPart] = cleaned.split('.');
    const trimmedInt = intPart.replace(/^0+(?=\d)/, '');
    cleaned = `${trimmedInt || '0'}.${decPart.slice(0, 4)}`;
  } else if (cleaned.length > 1) {
    cleaned = cleaned.replace(/^0+(?=\d)/, '');
  }

  return (isNeg && cleaned ? '-' : '') + cleaned;
}

/**
 * Formats a raw numeric string with thousands commas while preserving trailing dot or fractional digits while typing.
 */
export function formatLiveMoney(raw: string, allowDecimal = true): string {
  if (raw === '' || raw === null || raw === undefined) return '';
  const str = String(raw).trim();
  if (str === '-') return '-';
  const isNeg = str.startsWith('-');
  const unsigned = isNeg ? str.slice(1) : str;
  const hasDot = allowDecimal && unsigned.includes('.');
  const [intRaw, decRaw = ''] = unsigned.split('.');
  const intDigits = intRaw.replace(/\D/g, '');
  if (!intDigits && !hasDot) return '';
  const grouped = (intDigits || '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const suffix = hasDot ? `.${decRaw.replace(/\D/g, '')}` : '';
  return `${isNeg ? '-' : ''}${grouped}${suffix}`;
}

export interface MoneyInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> {
  value: string | number;
  onValueChange: (rawNumericValue: string) => void;
  currency?: 'IQD' | 'USD' | string;
  allowDecimal?: boolean;
  allowNegative?: boolean;
}

export const MoneyInput: React.FC<MoneyInputProps> = ({
  value,
  onValueChange,
  currency = 'IQD',
  allowDecimal,
  allowNegative = false,
  className = 'input',
  placeholder,
  style,
  onPaste,
  ...rest
}) => {
  const effectiveDecimal = allowDecimal ?? (currency === 'USD');
  const inputRef = useRef<HTMLInputElement>(null);
  const caretDigitsBeforeRef = useRef<number | null>(null);

  const rawStr = value === null || value === undefined ? '' : String(value);
  // Strip meaningless trailing ".00" on display for IQD initial values so "850000.00" renders as "850,000"
  const normalizedDisplayRaw =
    !effectiveDecimal && /^\-?\d+\.00$/.test(rawStr.trim())
      ? rawStr.trim().replace(/\.00$/, '')
      : rawStr;
  const formatted = formatLiveMoney(normalizedDisplayRaw, effectiveDecimal);

  useLayoutEffect(() => {
    const el = inputRef.current;
    const targetDigits = caretDigitsBeforeRef.current;
    if (!el || targetDigits === null || document.activeElement !== el) return;
    caretDigitsBeforeRef.current = null;

    let count = 0;
    let pos = formatted.length;
    for (let i = 0; i < formatted.length; i++) {
      if (count >= targetDigits) {
        pos = i;
        break;
      }
      if (formatted[i] !== ',') {
        count++;
      }
    }
    if (count >= targetDigits && pos === formatted.length) {
      // keep at end
    }
    try {
      el.setSelectionRange(pos, pos);
    } catch {
      // ignore on unsupported inputs
    }
  }, [formatted]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const el = e.target;
    const selStart = el.selectionStart ?? el.value.length;
    const beforeCursor = el.value.slice(0, selStart);
    const nonCommaBefore = beforeCursor
      .replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_DIGITS[ch] ?? ch)
      .replace(/[^0-9.\-]/g, '').length;
    caretDigitsBeforeRef.current = nonCommaBefore;

    const clean = normalizeRawMoneyString(el.value, effectiveDecimal, allowNegative);
    onValueChange(clean);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    onPaste?.(e);
    if (e.defaultPrevented) return;
    const pasted = e.clipboardData.getData('text');
    if (pasted) {
      e.preventDefault();
      const clean = normalizeRawMoneyString(pasted, effectiveDecimal, allowNegative);
      caretDigitsBeforeRef.current = clean.length;
      onValueChange(clean);
    }
  };

  return (
    <input
      ref={inputRef}
      type="text"
      inputMode={effectiveDecimal ? 'decimal' : 'numeric'}
      dir="ltr"
      className={className}
      value={formatted}
      placeholder={placeholder ?? (effectiveDecimal ? '0.00' : '0')}
      onChange={handleChange}
      onPaste={handlePaste}
      style={{ fontVariantNumeric: 'tabular-nums', ...style }}
      {...rest}
    />
  );
};
