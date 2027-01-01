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
  minChars?: number;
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
  minChars = 0,
}: SearchComboboxProps<T>) {
  const [query, setQuery] = useState(selectedText);
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [dropdownStyle, setDropdownStyle] = useState<React.CSSProperties>({});

  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const focusInputOnOpenRef = useRef(false);

  useEffect(() => {
    setQuery(selectedText);
  }, [selectedText]);

  const showSelectedCard = Boolean(selectedText && selectedText.trim()) && !open;

  useEffect(() => {
    if (open && focusInputOnOpenRef.current) {
      focusInputOnOpenRef.current = false;
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    }
  }, [open]);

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
    const anchor = wrapperRef.current ?? inputRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    setDropdownStyle({
      position: 'fixed',
      top: rect.bottom + 4,
      left: Math.max(12, Math.min(rect.left, window.innerWidth - Math.max(rect.width, 280) - 12)),
      width: Math.min(Math.max(rect.width, 280), window.innerWidth - 24),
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

  const meetsMinChars = (val: string) => minChars <= 0 || val.trim().length >= minChars;
  const showDropdown = open && !disabled && meetsMinChars(query);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      if (meetsMinChars(query)) {
        updatePosition();
        setOpen(true);
      }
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
    } else if (e.key === 'Enter' && (showDropdown || (minChars > 0 && query.trim().length > 0)) && filtered.length > 0) {
      e.preventDefault();
      choose(filtered[highlightIdx] || filtered[0]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div ref={wrapperRef} className="search-combo-wrap">
      {showSelectedCard ? (
        <div
          id={inputId}
          role="button"
          tabIndex={disabled ? -1 : 0}
          aria-disabled={disabled}
          className={`search-combo-selected-box ${disabled ? 'is-disabled' : ''}`}
          data-testid={testId}
          onClick={() => {
            if (disabled) return;
            focusInputOnOpenRef.current = true;
            updatePosition();
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (disabled) return;
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              focusInputOnOpenRef.current = true;
              updatePosition();
              setOpen(true);
            }
          }}
          title={selectedText}
        >
          <Search size={14} className="search-combo-selected-icon" />
          <span className="search-combo-selected-text">{selectedText}</span>
          {!disabled && (
            <button
              type="button"
              className="search-combo-clear-inline"
              aria-label="مسح"
              onClick={(e) => {
                e.stopPropagation();
                setQuery('');
                onClear?.();
                onFreeTextChange?.('');
                focusInputOnOpenRef.current = true;
                if (minChars <= 0) {
                  updatePosition();
                  setOpen(true);
                } else {
                  setOpen(false);
                  requestAnimationFrame(() => inputRef.current?.focus());
                }
              }}
            >
              <X size={13} />
            </button>
          )}
        </div>
      ) : (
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
              if (meetsMinChars(query)) {
                updatePosition();
                setOpen(true);
              }
            }}
            onChange={(e) => {
              const val = e.target.value;
              setQuery(val);
              if (meetsMinChars(val)) {
                updatePosition();
                setOpen(true);
              } else {
                setOpen(false);
              }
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
              aria-label="مسح"
              onClick={() => {
                setQuery('');
                onClear?.();
                onFreeTextChange?.('');
                setOpen(minChars <= 0);
                inputRef.current?.focus();
              }}
            >
              <X size={13} />
            </button>
          )}
        </div>
      )}

      {showDropdown && (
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
