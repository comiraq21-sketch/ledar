/**
 * Converts a numeric monetary amount and currency code into clear, grammatically natural Arabic words.
 * Supports integers up to trillions and 2-digit fractional parts (fils / cents).
 */

const ONES = [
  '',
  'واحد',
  'اثنان',
  'ثلاثة',
  'أربعة',
  'خمسة',
  'ستة',
  'سبعة',
  'ثمانية',
  'تسعة',
];

const TEENS = [
  'عشرة',
  'أحد عشر',
  'اثنا عشر',
  'ثلاثة عشر',
  'أربعة عشر',
  'خمسة عشر',
  'ستة عشر',
  'سبعة عشر',
  'ثمانية عشر',
  'تسعة عشر',
];

const TENS = [
  '',
  'عشرة',
  'عشرون',
  'ثلاثون',
  'أربعون',
  'خمسون',
  'ستون',
  'سبعون',
  'ثمانون',
  'تسعون',
];

const HUNDREDS = [
  '',
  'مئة',
  'مئتان',
  'ثلاثمئة',
  'أربعمئة',
  'خمسمئة',
  'ستمئة',
  'سبعمئة',
  'ثمانمئة',
  'تسعمئة',
];

function underThousandToArabic(n: number): string {
  const num = Math.floor(n) % 1000;
  if (num === 0) return '';
  const h = Math.floor(num / 100);
  const rem = num % 100;
  const parts: string[] = [];
  if (h > 0) parts.push(HUNDREDS[h]);

  if (rem > 0) {
    if (rem < 10) {
      parts.push(ONES[rem]);
    } else if (rem < 20) {
      parts.push(TEENS[rem - 10]);
    } else {
      const u = rem % 10;
      const t = Math.floor(rem / 10);
      if (u > 0) {
        parts.push(`${ONES[u]} و${TENS[t]}`);
      } else {
        parts.push(TENS[t]);
      }
    }
  }
  return parts.join(' و');
}

interface ScaleForms {
  one: string;
  two: string;
  plural: string; // 3..10
  acc: string;    // 11..99 or >=100
}

const SCALES: ScaleForms[] = [
  { one: '', two: '', plural: '', acc: '' },
  { one: 'ألف', two: 'ألفان', plural: 'آلاف', acc: 'ألف' },
  { one: 'مليون', two: 'مليونان', plural: 'ملايين', acc: 'مليون' },
  { one: 'مليار', two: 'ملياران', plural: 'مليارات', acc: 'مليار' },
  { one: 'تريليون', two: 'تريليونان', plural: 'تريليونات', acc: 'تريليون' },
];

export function integerToArabicWords(value: bigint): string {
  if (value === 0n) return 'صفر';
  const groups: number[] = [];
  let rem = value;
  while (rem > 0n) {
    groups.push(Number(rem % 1000n));
    rem = rem / 1000n;
  }

  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (g === 0) continue;
    if (i === 0) {
      parts.push(underThousandToArabic(g));
      continue;
    }
    const scale = SCALES[i] ?? SCALES[SCALES.length - 1];
    if (g === 1) {
      parts.push(scale.one);
    } else if (g === 2) {
      parts.push(scale.two);
    } else if (g >= 3 && g <= 10) {
      parts.push(`${underThousandToArabic(g)} ${scale.plural}`);
    } else {
      parts.push(`${underThousandToArabic(g)} ${scale.acc}`);
    }
  }

  return parts.join(' و');
}

interface CurrencyGrammar {
  one: string;
  two: string;
  plural: string;
  acc: string;
  fracOne: string;
  fracTwo: string;
  fracPlural: string;
  fracAcc: string;
}

function resolveCurrencyGrammar(currency?: string | null): CurrencyGrammar {
  const clean = (currency || 'IQD').trim().toUpperCase();
  if (clean === 'USD' || clean === '$' || clean.includes('دولار') || clean.includes('DOLLAR')) {
    return {
      one: 'دولار أمريكي',
      two: 'دولاران أمريكيان',
      plural: 'دولارات أمريكية',
      acc: 'دولار أمريكي',
      fracOne: 'سنت',
      fracTwo: 'سنتان',
      fracPlural: 'سنتات',
      fracAcc: 'سنتاً',
    };
  }
  if (clean === 'EUR' || clean === '€') {
    return {
      one: 'يورو',
      two: 'يوروان',
      plural: 'يورو',
      acc: 'يورو',
      fracOne: 'سنت',
      fracTwo: 'سنتان',
      fracPlural: 'سنتات',
      fracAcc: 'سنتاً',
    };
  }
  return {
    one: 'دينار عراقي',
    two: 'ديناران عراقيان',
    plural: 'دنانير عراقية',
    acc: 'دينار عراقي',
    fracOne: 'فلس',
    fracTwo: 'فلسان',
    fracPlural: 'فلوس',
    fracAcc: 'فلساً',
  };
}

function formatUnit(n: bigint, forms: { one: string; two: string; plural: string; acc: string }): string {
  if (n === 0n) return `صفر ${forms.acc}`;
  if (n === 1n) return forms.one;
  if (n === 2n) return forms.two;
  const mod100 = Number(n % 100n);
  if (mod100 >= 3 && mod100 <= 10 && n < 100n) {
    return `${integerToArabicWords(n)} ${forms.plural}`;
  }
  return `${integerToArabicWords(n)} ${forms.acc}`;
}

function normalizeNumericString(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  let s = String(raw).trim();
  if (!s) return '';
  // Convert Eastern Arabic-Indic digits if present
  s = s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  s = s.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  // Keep digits and decimal point
  s = s.replace(/,/g, '').replace(/[^\d.]/g, '');
  if (!s || s === '.') return '';
  const parts = s.split('.');
  return parts.length > 1 ? `${parts[0] || '0'}.${parts[1]}` : parts[0];
}

export function amountToArabicWords(
  amount: string | number | null | undefined,
  currency?: string | null
): string {
  const norm = normalizeNumericString(amount);
  if (!norm) return '';

  const [intPartRaw, fracPartRaw = ''] = norm.split('.');
  let intVal: bigint;
  try {
    intVal = BigInt(intPartRaw || '0');
  } catch {
    return '';
  }

  const fracTwoDigits = (fracPartRaw + '00').slice(0, 2);
  const fracVal = BigInt(parseInt(fracTwoDigits, 10) || 0);
  const g = resolveCurrencyGrammar(currency);

  const mainText = formatUnit(intVal, {
    one: g.one,
    two: g.two,
    plural: g.plural,
    acc: g.acc,
  });

  if (fracVal > 0n) {
    const fracText = formatUnit(fracVal, {
      one: g.fracOne,
      two: g.fracTwo,
      plural: g.fracPlural,
      acc: g.fracAcc,
    });
    return `${mainText} و${fracText} فقط لا غير`;
  }

  return `${mainText} فقط لا غير`;
}
