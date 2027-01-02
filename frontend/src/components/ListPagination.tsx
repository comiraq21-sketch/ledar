import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

export type PageSizeOption = 25 | 50 | 250 | 'ALL';

export const PAGE_SIZE_OPTIONS: PageSizeOption[] = [25, 50, 250, 'ALL'];

export interface PaginationState<T> {
  pageItems: T[];
  pagedItems: T[];
  page: number;
  pageSize: PageSizeOption;
  totalItems: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
  setPage: (p: number) => void;
  setPageSize: (s: PageSizeOption) => void;
  paginationProps: {
    page: number;
    pageSize: PageSizeOption;
    totalItems: number;
    totalPages: number;
    startIndex: number;
    endIndex: number;
    onPageChange: (p: number) => void;
    onPageSizeChange: (s: PageSizeOption) => void;
  };
}

export function useListPagination<T>(
  items: T[],
  defaultSize: PageSizeOption = 25
): PaginationState<T> {
  const [pageSize, setPageSizeState] = useState<PageSizeOption>(defaultSize);
  const [page, setPageState] = useState<number>(1);

  const totalItems = items.length;
  const totalPages = useMemo(() => {
    if (pageSize === 'ALL' || totalItems === 0) return 1;
    return Math.max(1, Math.ceil(totalItems / pageSize));
  }, [pageSize, totalItems]);

  useEffect(() => {
    if (page > totalPages) setPageState(1);
  }, [page, totalPages]);

  const safePage = Math.min(page, totalPages);

  const { pageItems, startIndex, endIndex } = useMemo(() => {
    if (totalItems === 0) {
      return { pageItems: [] as T[], startIndex: 0, endIndex: 0 };
    }
    if (pageSize === 'ALL') {
      return { pageItems: items, startIndex: 1, endIndex: totalItems };
    }
    const start = (safePage - 1) * pageSize;
    const end = Math.min(start + pageSize, totalItems);
    return {
      pageItems: items.slice(start, end),
      startIndex: start + 1,
      endIndex: end,
    };
  }, [items, pageSize, safePage, totalItems]);

  const setPageSize = (s: PageSizeOption) => {
    setPageSizeState(s);
    setPageState(1);
  };

  const setPage = (p: number) => {
    setPageState(Math.max(1, Math.min(totalPages, p)));
  };

  return {
    pageItems,
    pagedItems: pageItems,
    page: safePage,
    pageSize,
    totalItems,
    totalPages,
    startIndex,
    endIndex,
    setPage,
    setPageSize,
    paginationProps: {
      page: safePage,
      pageSize,
      totalItems,
      totalPages,
      startIndex,
      endIndex,
      onPageChange: setPage,
      onPageSizeChange: setPageSize,
    },
  };
}

interface ListPaginationProps {
  page: number;
  pageSize: PageSizeOption;
  totalItems: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: PageSizeOption) => void;
  testId?: string;
  testIdPrefix?: string;
}

export const ListPagination: React.FC<ListPaginationProps> = ({
  page,
  pageSize,
  totalItems,
  totalPages,
  startIndex,
  endIndex,
  onPageChange,
  onPageSizeChange,
  testId,
  testIdPrefix,
}) => {
  const resolvedTestId = testId || (testIdPrefix ? `${testIdPrefix}-pagination` : 'list-pagination');
  const { t, dir } = useI18n();

  const pageNumbers = useMemo(() => {
    if (totalPages <= 5) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    const start = Math.max(1, Math.min(page - 2, totalPages - 4));
    return Array.from({ length: 5 }, (_, i) => start + i);
  }, [page, totalPages]);

  const PrevIcon = dir === 'rtl' ? ChevronRight : ChevronLeft;
  const NextIcon = dir === 'rtl' ? ChevronLeft : ChevronRight;

  return (
    <div className="ledar-pagination-bar" data-testid={resolvedTestId}>
      <div className="ledar-pagination-info">
        {totalItems === 0
          ? t('pagination.empty')
          : t('pagination.showing', {
              from: String(startIndex),
              to: String(endIndex),
              total: String(totalItems),
            })}
      </div>

      <div className="ledar-pagination-sizes" role="group" aria-label={t('pagination.perPage')}>
        <span className="ledar-pagination-size-lbl">{t('pagination.perPage')}</span>
        {PAGE_SIZE_OPTIONS.map((opt) => (
          <button
            key={String(opt)}
            type="button"
            className={`ledar-page-size-btn ${pageSize === opt ? 'active' : ''}`}
            onClick={() => onPageSizeChange(opt)}
            data-testid={`${resolvedTestId}-size-${String(opt).toLowerCase()}`}
          >
            {opt === 'ALL' ? t('pagination.all') : opt}
          </button>
        ))}
      </div>

      {totalPages > 1 && pageSize !== 'ALL' && (
        <div className="ledar-pagination-nav">
          <button
            type="button"
            className="ledar-page-nav-btn"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            aria-label={t('pagination.prev')}
          >
            <PrevIcon size={15} />
          </button>
          {pageNumbers.map((num) => (
            <button
              key={num}
              type="button"
              className={`ledar-page-num-btn ${page === num ? 'active' : ''}`}
              onClick={() => onPageChange(num)}
            >
              {num}
            </button>
          ))}
          <button
            type="button"
            className="ledar-page-nav-btn"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            aria-label={t('pagination.next')}
          >
            <NextIcon size={15} />
          </button>
        </div>
      )}
    </div>
  );
};
