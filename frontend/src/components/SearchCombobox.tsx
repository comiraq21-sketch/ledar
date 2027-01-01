import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  maxResults?: number;
}

const IDEAL_POPOVER_MAX_HEIGHT = 300;
const FLIP_UPWARD_THRESHOLD = 220;
const VIEWPORT_MARGIN = 12;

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
  maxResults = 60,
}: SearchComboboxProps<T>) {
  const [query, setQuery] = useState(selectedText);
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [placement, setPlacement] = useState<'bottom' | 'top'>('bottom');
  const [dropdownStyle, setDropdownStyle] = useState<React.CSSProperties>({});

  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const focusInputOnOpenRef = useRef(false);
  const navModeRef = useRef<'keyboard' | 'mouse'>('keyboard');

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
      return items.slice(0, maxResults);
    }
    return items.filter((item) => filterFn(item, q)).slice(0, maxResults);
  }, [items, query, selectedText, filterFn, maxResults]);

  const meetsMinChars = useCallback(
    (val: string) => minChars <= 0 || val.trim().length >= minChars,
    [minChars]
  );

  const showDropdown = open && !disabled && meetsMinChars(query);

  useEffect(() => {
    setHighlightIdx(0);
    if (popoverRef.current) {
      popoverRef.current.scrollTop = 0;
    }
  }, [query, open]);

  // Keep keyboard-highlighted option visible inside the scrollable popover
  useEffect(() => {
    if (!showDropdown || navModeRef.current !== 'keyboard') return;
    const popover = popoverRef.current;
    if (!popover) return;
    const target = popover.querySelector<HTMLElement>(`[data-option-idx="${highlightIdx}"]`);
    if (target) {
      target.scrollIntoView({ block: 'nearest' });
    }
  }, [highlightIdx, showDropdown]);

  const updatePosition = useCallback(() => {
    const anchor = wrapperRef.current ?? inputRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const spaceBelow = vh - rect.bottom - VIEWPORT_MARGIN;
    const spaceAbove = rect.top - VIEWPORT_MARGIN;
    const openUpward = spaceBelow < FLIP_UPWARD_THRESHOLD && spaceAbove > spaceBelow;

    const width = Math.min(Math.max(rect.width, 320), vw - VIEWPORT_MARGIN * 2);
    const isRtl =
      document.documentElement.dir === 'rtl' ||
      window.getComputedStyle(anchor).direction === 'rtl';

    let left = isRtl ? rect.right - width : rect.left;
    left = Math.max(VIEWPORT_MARGIN, Math.min(left, vw - width - VIEWPORT_MARGIN));

    const availableHeight = openUpward ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(140, Math.min(IDEAL_POPOVER_MAX_HEIGHT, availableHeight - 6));

    setPlacement(openUpward ? 'top' : 'bottom');
    setDropdownStyle({
      position: 'fixed',
      top: openUpward ? undefined : rect.bottom + 6,
      bottom: openUpward ? vh - rect.top + 6 : undefined,
      left,
      width,
      maxWidth: `calc(100vw - ${VIEWPORT_MARGIN * 2}px)`,
      maxHeight,
      zIndex: 1200,
    });
  }, []);

  useEffect(() => {
    if (!showDropdown) return;
    updatePosition();
    const onScroll = (e: Event) => {
      if (popoverRef.current && e.target instanceof Node && popoverRef.current.contains(e.target)) {
        return;
      }
      updatePosition();
    };
    const onResize = () => updatePosition();
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [showDropdown, updatePosition, filtered.length]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      const insideWrapper = wrapperRef.current?.contains(target) ?? false;
      const insidePopover = popoverRef.current?.contains(target) ?? false;
      if (!insideWrapper && !insidePopover) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);

  const choose = (item: T) => {
    onSelect(item);
    setOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      if (meetsMinChars(query)) {
        e.preventDefault();
        navModeRef.current = 'keyboard';
        updatePosition();
        setOpen(true);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      navModeRef.current = 'keyboard';
      setHighlightIdx((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      navModeRef.current = 'keyboard';
      setHighlightIdx((prev) =>
        filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0
      );
    } else if (e.key === 'Home' && showDropdown && filtered.length > 0) {
      e.preventDefault();
      navModeRef.current = 'keyboard';
      setHighlightIdx(0);
    } else if (e.key === 'End' && showDropdown && filtered.length > 0) {
      e.preventDefault();
      navModeRef.current = 'keyboard';
      setHighlightIdx(filtered.length - 1);
    } else if (
      e.key === 'Enter' &&
      (showDropdown || (minChars > 0 && query.trim().length > 0)) &&
      filtered.length > 0
    ) {
      e.preventDefault();
      choose(filtered[highlightIdx] || filtered[0]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  const popoverNode = showDropdown ? (
    <div
      ref={popoverRef}
      className="search-combo-popover"
      style={dropdownStyle}
      role="listbox"
      data-placement={placement}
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
            data-option-idx={idx}
            aria-selected={idx === highlightIdx}
            className={`search-combo-option ${idx === highlightIdx ? 'highlighted' : ''}`}
            onMouseMove={() => {
              if (highlightIdx !== idx) {
                navModeRef.current = 'mouse';
                setHighlightIdx(idx);
              }
            }}
            onMouseDown={(e) => {
              e.preventDefault();
            }}
            onClick={() => choose(item)}
          >
            {renderOption(item)}
          </button>
        ))
      )}
    </div>
  ) : null;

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
            aria-expanded={showDropdown}
            aria-autocomplete="list"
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

      {popoverNode && typeof document !== 'undefined' ? createPortal(popoverNode, document.body) : popoverNode}
    </div>
  );
}
