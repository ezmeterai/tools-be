import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type RowSelectionState,
  type SortingState,
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import clsx from 'clsx';

export interface DataTableProps<TData> {
  caption: string;
  data: TData[];
  columns: ColumnDef<TData, unknown>[];
  initialSorting?: SortingState;
  getRowId?: (originalRow: TData, index: number) => string;
  enableRowSelection?: boolean | ((row: { original: TData }) => boolean);
  rowSelection?: RowSelectionState;
  onRowSelectionChange?: (updater: RowSelectionState) => void;
  onRowClick?: (row: TData) => void;
  emptyState?: ReactNode;
  maxHeightClass?: string;
}

export function DataTable<TData>({
  caption,
  data,
  columns,
  initialSorting = [],
  getRowId,
  enableRowSelection = false,
  rowSelection,
  onRowSelectionChange,
  onRowClick,
  emptyState,
  maxHeightClass,
}: DataTableProps<TData>) {
  const [sorting, setSorting] = useState<SortingState>(initialSorting);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollState, setScrollState] = useState({
    hasOverflow: false,
    canScrollLeft: false,
    canScrollRight: false,
  });

  const updateScrollState = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    const hasOverflow = maxScroll > 4;
    const canScrollLeft = el.scrollLeft > 4;
    const canScrollRight = maxScroll - el.scrollLeft > 4;
    setScrollState((prev) =>
      prev.hasOverflow === hasOverflow &&
      prev.canScrollLeft === canScrollLeft &&
      prev.canScrollRight === canScrollRight
        ? prev
        : { hasOverflow, canScrollLeft, canScrollRight }
    );
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    updateScrollState();
    const ro = new ResizeObserver(updateScrollState);
    ro.observe(el);
    if (el.firstElementChild) {
      ro.observe(el.firstElementChild);
    }
    return () => ro.disconnect();
  }, [updateScrollState, data.length, columns.length]);

  const table = useReactTable({
    data,
    columns,
    state: {
      sorting,
      ...(rowSelection !== undefined ? { rowSelection } : {}),
    },
    getRowId,
    enableRowSelection,
    onSortingChange: setSorting,
    onRowSelectionChange: onRowSelectionChange
      ? (updater) => {
          const current = rowSelection ?? {};
          const next = typeof updater === 'function' ? updater(current) : updater;
          onRowSelectionChange(next);
        }
      : undefined,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  if (data.length === 0 && emptyState) {
    return <>{emptyState}</>;
  }

  return (
    <div className="flex flex-col">
      <div className="relative">
        <div
          ref={scrollRef}
          onScroll={updateScrollState}
          tabIndex={0}
          role="region"
          aria-label={caption}
          className={clsx('table-scroll-region', maxHeightClass && `${maxHeightClass} overflow-y-auto`)}
        >
          <table className="w-full border-collapse text-left">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 z-10 bg-[var(--bg-card)]">
          {table.getHeaderGroups().map((headerGroup) => (
            <tr key={headerGroup.id} className="border-b border-[var(--border-hairline)]">
              {headerGroup.headers.map((header) => {
                const canSort = header.column.getCanSort();
                const sorted = header.column.getIsSorted();
                const meta = header.column.columnDef.meta as
                  | { align?: 'left' | 'right' | 'center'; className?: string }
                  | undefined;
                return (
                  <th
                    key={header.id}
                    scope="col"
                    className={clsx(
                      'h-9 px-3 text-[12px] font-medium text-[var(--text-muted)] whitespace-nowrap',
                      meta?.align === 'right' && 'text-right',
                      meta?.align === 'center' && 'text-center',
                      meta?.className
                    )}
                    aria-sort={
                      sorted === 'asc'
                        ? 'ascending'
                        : sorted === 'desc'
                          ? 'descending'
                          : undefined
                    }
                  >
                    {header.isPlaceholder ? null : canSort ? (
                      <button
                        type="button"
                        onClick={header.column.getToggleSortingHandler()}
                        className={clsx(
                          'inline-flex items-center gap-1 cursor-pointer transition-colors duration-150 hover:text-[var(--text-primary)]',
                          meta?.align === 'right' && 'ml-auto flex-row-reverse'
                        )}
                      >
                        {flexRender(
                          header.column.columnDef.header,
                          header.getContext()
                        )}
                        <span className="inline-flex h-4 w-4 items-center justify-center text-[var(--text-muted)]">
                          {sorted === 'asc' ? (
                            <ArrowUp size={13} strokeWidth={1.5} />
                          ) : sorted === 'desc' ? (
                            <ArrowDown size={13} strokeWidth={1.5} />
                          ) : (
                            <ArrowUpDown size={13} strokeWidth={1.5} />
                          )}
                        </span>
                      </button>
                    ) : (
                      flexRender(header.column.columnDef.header, header.getContext())
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((row) => {
            const isSelected = row.getIsSelected();
            return (
              <tr
                key={row.id}
                onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                onKeyDown={
                  onRowClick
                    ? (e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          onRowClick(row.original);
                        }
                      }
                    : undefined
                }
                tabIndex={onRowClick ? 0 : undefined}
                data-selected={isSelected || undefined}
                className={clsx(
                  'h-10 border-b border-[var(--border-hairline)] last:border-b-0',
                  'transition-colors duration-150',
                  isSelected
                    ? 'bg-[var(--accent-subtle)]'
                    : 'hover:bg-[var(--bg-hover)]',
                  onRowClick && 'cursor-pointer'
                )}
              >
                {row.getVisibleCells().map((cell) => {
                  const meta = cell.column.columnDef.meta as
                    | { align?: 'left' | 'right' | 'center'; className?: string }
                    | undefined;
                  return (
                    <td
                      key={cell.id}
                      className={clsx(
                        'px-3 py-2 text-[13px] leading-5 text-[var(--text-primary)] whitespace-nowrap',
                        meta?.align === 'right' && 'text-right',
                        meta?.align === 'center' && 'text-center',
                        meta?.className
                      )}
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
          </table>
        </div>

        {scrollState.canScrollLeft ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 z-10 w-6"
            style={{ background: 'linear-gradient(to right, var(--bg-card), transparent)' }}
          />
        ) : null}

        {scrollState.canScrollRight ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 z-10 w-8"
            style={{ background: 'linear-gradient(to left, var(--bg-card), transparent)' }}
          />
        ) : null}
      </div>

      {scrollState.hasOverflow ? (
        <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-page)] px-4 py-2 text-[12px] text-[var(--text-secondary)]">
          <span>
            {scrollState.canScrollRight
              ? 'Geser untuk lihat kolom lain'
              : 'Geser ke kiri untuk kolom awal'}
          </span>
          <span aria-hidden="true" className="font-mono-tabular text-[var(--text-muted)]">
            {scrollState.canScrollRight ? '→' : '←'}
          </span>
        </div>
      ) : null}
    </div>
  );
}
