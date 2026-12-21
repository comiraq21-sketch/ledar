/**
 * Formats a Decimal string (e.g. "11631000.00" or "100.50") with thousands separators
 * purely via string manipulation (never converts money to IEEE-754 float).
 */
export function formatDecimalString(raw: string | null | undefined, showZero = false): string {
  if (!raw) return showZero ? '0' : '—';
  const trimmed = raw.trim();
  if (!trimmed) return showZero ? '0' : '—';

  const negative = trimmed.startsWith('-');
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [intPartRaw, fracPartRaw = ''] = unsigned.split('.');

  const intClean = intPartRaw.replace(/^0+(?=\d)/, '') || '0';
  const fracTrimmed = fracPartRaw.replace(/0+$/, '');

  if (intClean === '0' && fracTrimmed === '') {
    return showZero ? '0' : '—';
  }

  const withCommas = intClean.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const sign = negative ? '-' : '';
  return fracTrimmed ? `${sign}${withCommas}.${fracTrimmed}` : `${sign}${withCommas}`;
}

export function isPositiveDecimalString(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return false;
  return /[1-9]/.test(trimmed);
}

/**
 * Exact integer-scaled (cents / 100) decimal arithmetic for UI totals preview
 * (server always performs authoritative Decimal calculation).
 */
export function decimalToScaledBigInt(raw: string): bigint {
  const trimmed = (raw || '').trim();
  if (!trimmed || !/^-?\d+(\.\d+)?$/.test(trimmed)) return 0n;
  const neg = trimmed.startsWith('-');
  const unsigned = neg ? trimmed.slice(1) : trimmed;
  const [iPart, fPart = ''] = unsigned.split('.');
  const frac2 = (fPart + '00').slice(0, 2);
  const val = BigInt(iPart || '0') * 100n + BigInt(frac2);
  return neg ? -val : val;
}

export function scaledBigIntToString(scaled: bigint): string {
  const neg = scaled < 0n;
  const abs = neg ? -scaled : scaled;
  const iPart = abs / 100n;
  const fPart = (abs % 100n).toString().padStart(2, '0');
  return `${neg ? '-' : ''}${iPart.toString()}.${fPart}`;
}
