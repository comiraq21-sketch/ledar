import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';

interface SearchComboboxProps<T> {
  items: T[];
  selectedText: string;
  onSelect: (item: T) => void;
  onClear?: () => void;
  onFreeTextChange?: (text: string) => void;
  filterFn: (item: T, query: string) => boolean;
  renderOption: (item: T) => React.ReactNode;
  getKey: (item: T) => string;
  placeholder: string;
  emptyText: string;
  disabled?: boolean;
  testId?: string;
  inputId?: string;
}

export function SearchCombobox<T>({
  items,
  selectedText,
  onSelect,
  onClear,
  onFreeTextChange,
  filterFn,
  renderOption,
  getKey,
  placeholder,
  emptyText,
  disabled = false,
  testId,
  inputId,
}: SearchComboboxProps<T>) {
  const [query, setQuery] = useState(selectedText);
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [dropdownStyle, setDropdownStyle] = useState<React.CSSProperties>({});

  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setQuery(selectedText);
  }, [selectedText]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || (selectedText && q === selectedText.trim().toLowerCase())) {
      return items.slice(0, 20);
    }
    return items.filter((item) => filterFn(item, q)).slice(0, 20);
  }, [items, query, selectedText, filterFn]);

  useEffect(() => {
    setHighlightIdx(0);
  }, [filtered.length, open]);

  const updatePosition = () => {
    if (!inputRef.current) return;
    const rect = inputRef.current.getBoundingClientRect();
    setDropdownStyle({
      position: 'fixed',
      top: rect.bottom + 4,
      left: rect.left,
      width: Math.max(rect.width, 300),
      maxWidth: 'calc(100vw - 24px)',
      zIndex: 220,
    });
  };

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onScrollOrResize = () => updatePosition();
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const choose = (item: T) => {
    onSelect(item);
    setOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      setOpen(true);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((prev) =>
        filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0
      );
    } else if (e.key === 'Enter' && open && filtered[highlightIdx]) {
      e.preventDefault();
      choose(filtered[highlightIdx]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div ref={wrapperRef} className="search-combo-wrap">
      <div className="search-combo-input-box">
        <Search size={14} className="search-combo-icon" />
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          className="input search-combo-input"
          value={query}
          disabled={disabled}
          placeholder={placeholder}
          onFocus={() => {
            updatePosition();
            setOpen(true);
          }}
          onChange={(e) => {
            const val = e.target.value;
            setQuery(val);
            setOpen(true);
            if (val === '' && onClear) {
              onClear();
            }
            onFreeTextChange?.(val);
          }}
          onKeyDown={handleKeyDown}
          data-testid={testId}
          autoComplete="off"
        />
        {query && !disabled && (
          <button
            type="button"
            className="search-combo-clear"
            aria-label="Clear"
            onClick={() => {
              setQuery('');
              onClear?.();
              onFreeTextChange?.('');
              setOpen(true);
              inputRef.current?.focus();
            }}
          >
            <X size={13} />
          </button>
        )}
      </div>

      {open && !disabled && (
        <div
          className="search-combo-popover"
          style={dropdownStyle}
          role="listbox"
          data-testid={testId ? `${testId}-results` : undefined}
        >
          {filtered.length === 0 ? (
            <div className="search-combo-empty">{emptyText}</div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={getKey(item)}
                type="button"
                role="option"
                aria-selected={idx === highlightIdx}
                className={`search-combo-option ${idx === highlightIdx ? 'highlighted' : ''}`}
                onMouseEnter={() => setHighlightIdx(idx)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(item);
                }}
              >
                {renderOption(item)}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
