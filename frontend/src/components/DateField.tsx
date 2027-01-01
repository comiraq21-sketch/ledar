import React, { useEffect, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

interface DateFieldProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label?: string;
  testId?: string;
  disabled?: boolean;
  style?: React.CSSProperties;
}

const MONTHS: Record<string, string[]> = {
  ar: ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  ckb: ['کانوونی دووەم', 'شوبات', 'ئازار', 'نیسان', 'ئایار', 'حوزەیران', 'تەمموز', 'ئاب', 'ئەیلوول', 'تشرینی یەکەم', 'تشرینی دووەم', 'کانوونی یەکەم'],
};

const WEEKDAYS: Record<string, string[]> = {
  ar: ['أح', 'إث', 'ثل', 'أر', 'خم', 'جم', 'سب'],
  en: ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'],
  ckb: ['یە', 'دو', 'سێ', 'چو', 'پێ', 'هە', 'شە'],
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseIso(val: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((val || '').trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]);
  if (mo < 0 || mo > 11 || d < 1 || d > 31) return null;
  return { year: y, month: mo, day: d };
}

export const DateField: React.FC<DateFieldProps> = ({
  value,
  onChange,
  placeholder,
  label,
  testId,
  disabled = false,
  style,
}) => {
  const { language, dir } = useI18n();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(value || '');
  const rootRef = useRef<HTMLDivElement>(null);

  const initialParsed = parseIso(value);
  const now = new Date();
  const [viewYear, setViewYear] = useState<number>(initialParsed?.year ?? now.getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(initialParsed?.month ?? now.getMonth());

  useEffect(() => {
    setText(value || '');
    const p = parseIso(value);
    if (p) {
      setViewYear(p.year);
      setViewMonth(p.month);
    }
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleTextChange = (raw: string) => {
    setText(raw);
    const trimmed = raw.trim();
    if (trimmed === '') {
      onChange('');
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const p = parseIso(trimmed);
      if (p) {
        onChange(trimmed);
        setViewYear(p.year);
        setViewMonth(p.month);
      }
    }
  };

  const handleSelectDay = (day: number) => {
    const iso = `${viewYear}-${pad2(viewMonth + 1)}-${pad2(day)}`;
    setText(iso);
    onChange(iso);
    setOpen(false);
  };

  const handleToday = () => {
    const d = new Date();
    const iso = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    setText(iso);
    onChange(iso);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
    setOpen(false);
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    setText('');
    onChange('');
    setOpen(false);
  };

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const firstDayOfWeek = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const cells: Array<number | null> = [];
  for (let i = 0; i < firstDayOfWeek; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  const monthsArr = MONTHS[language] ?? MONTHS.ar;
  const weekdaysArr = WEEKDAYS[language] ?? WEEKDAYS.ar;
  const parsedVal = parseIso(value);

  return (
    <div ref={rootRef} className="ledar-date-field" style={style}>
      {label && <span className="ledar-date-label">{label}</span>}
      <div className="ledar-date-input-wrap">
        <button
          type="button"
          className="ledar-date-cal-btn"
          disabled={disabled}
          onClick={() => setOpen((o) => !o)}
          aria-label={language === 'en' ? 'Calendar' : language === 'ckb' ? 'ڕۆژژمێر' : 'التقويم'}
          tabIndex={-1}
        >
          <Calendar size={15} />
        </button>
        <input
          type="text"
          inputMode="numeric"
          className="ledar-date-input"
          dir="ltr"
          value={text}
          disabled={disabled}
          placeholder={placeholder ?? 'YYYY-MM-DD'}
          onChange={(e) => handleTextChange(e.target.value)}
          onFocus={() => !disabled && setOpen(true)}
          data-testid={testId}
        />
        {text && !disabled && (
          <button
            type="button"
            className="ledar-date-clear-btn"
            onClick={handleClear}
            aria-label={language === 'en' ? 'Clear' : language === 'ckb' ? 'سڕینەوە' : 'مسح'}
            tabIndex={-1}
          >
            <X size={13} />
          </button>
        )}
      </div>

      {open && !disabled && (
        <div className="ledar-date-popover" dir={dir} data-testid={testId ? `${testId}-popover` : undefined}>
          <div className="ledar-date-pop-head">
            <button type="button" className="ledar-date-nav-btn" onClick={prevMonth}>
              {dir === 'rtl' ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
            </button>
            <span className="ledar-date-pop-title">
              {monthsArr[viewMonth]} <span dir="ltr">{viewYear}</span>
            </span>
            <button type="button" className="ledar-date-nav-btn" onClick={nextMonth}>
              {dir === 'rtl' ? <ChevronLeft size={15} /> : <ChevronRight size={15} />}
            </button>
          </div>
          <div className="ledar-date-weekdays">
            {weekdaysArr.map((wd) => (
              <span key={wd}>{wd}</span>
            ))}
          </div>
          <div className="ledar-date-days">
            {cells.map((day, idx) => {
              if (day === null) return <span key={`e-${idx}`} />;
              const isSelected =
                parsedVal && parsedVal.year === viewYear && parsedVal.month === viewMonth && parsedVal.day === day;
              return (
                <button
                  key={day}
                  type="button"
                  className={`ledar-date-day ${isSelected ? 'selected' : ''}`}
                  onClick={() => handleSelectDay(day)}
                >
                  {day}
                </button>
              );
            })}
          </div>
          <div className="ledar-date-pop-foot">
            <button type="button" className="ledar-date-foot-btn" onClick={handleToday}>
              {language === 'en' ? 'Today' : language === 'ckb' ? 'ئەمڕۆ' : 'اليوم'}
            </button>
            <button type="button" className="ledar-date-foot-btn" onClick={handleClear}>
              {language === 'en' ? 'Clear' : language === 'ckb' ? 'سڕینەوە' : 'مسح'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
