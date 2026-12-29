import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef, RowSelectionState } from '@tanstack/react-table';
import { Download, ExternalLink, RefreshCw } from 'lucide-react';
import clsx from 'clsx';
import {
  callGetRecentReconciliationReport,
  callGetSingleDateReconciliationReport,
  callRunReconciliation,
} from '@/api/client';
import type {
  DailyReconciliationResult,
  InvoiceReconciliationResult,
  ReconCategoryFilter,
  ReconciliationItem,
  ReconciliationRun,
} from '@/api/schemas';
import {
  getCategoryMeta,
  getPaymentStatusTone,
  getRunStatusTone,
} from '@/lib/diagnosis';
import {
  addDaysYMD,
  downloadCsv,
  formatNumber,
  formatTimestampWIB,
  getTodayWIB,
  spanDaysInclusive,
  toCsv,
} from '@/lib/format';
import { DualStatusSeal, DualStatusSealLegend } from '@/components/ledger/DualStatusSeal';
import { CodeBadge, CopyableId, RupiahAmount } from '@/components/ledger/LedgerPrimitives';
import { Button } from '@/components/ui/Button';
import { DataTable } from '@/components/ui/DataTable';
import { EmptyState, ErrorBanner, SkeletonBlock } from '@/components/ui/Feedback';
import { ModalDialog } from '@/components/ui/ModalDialog';
import { SideDrawer } from '@/components/ui/SideDrawer';

const CATEGORY_OPTIONS: Array<{ value: ReconCategoryFilter; label: string }> = [
  { value: 'ALL', label: 'Semua kategori' },
  { value: 'CRITICAL', label: 'CRITICAL saja' },
  { value: 'PG_ONLY_OR_UNPAID_IN_SYS', label: 'PG_ONLY_OR_UNPAID_IN_SYS' },
  { value: 'SYS_ONLY_OR_NOT_SUCCESS_IN_PG', label: 'SYS_ONLY_OR_NOT_SUCCESS_IN_PG' },
  { value: 'AMOUNT_MISMATCH', label: 'AMOUNT_MISMATCH' },
];

type ReconTab = 'items' | 'runs';
type DailyReconMode = 'single' | 'range';

function getItemInvoiceKey(item: ReconciliationItem): string {
  return item.reference_id || item.link_id || item.pg_id || String(item.id);
}

export function ReconciliationPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();

  const initialTab: ReconTab = searchParams.get('tab') === 'runs' ? 'runs' : 'items';
  const initialDate = searchParams.get('date');

  const [activeTab, setActiveTab] = useState<ReconTab>(initialTab);
  const [days, setDays] = useState<7 | 14 | 30 | 90>(7);
  const [category, setCategory] = useState<ReconCategoryFilter>('ALL');
  const [onlyUnresolved, setOnlyUnresolved] = useState<boolean>(true);
  const [limit, setLimit] = useState<number>(50);
  const [localFilter, setLocalFilter] = useState('');
  const [selectedRunDate, setSelectedRunDate] = useState<string | null>(initialDate);

  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [activeItem, setActiveItem] = useState<ReconciliationItem | null>(null);

  // Result banners
  const [invoiceReconResults, setInvoiceReconResults] = useState<InvoiceReconciliationResult[] | null>(null);
  const [invoiceReconError, setInvoiceReconError] = useState<string | null>(null);
  const [dailyReconResults, setDailyReconResults] = useState<DailyReconciliationResult[] | null>(null);

  // Mode 2 modal state ("Hitung ulang rekon harian")
  const yesterdayWIB = useMemo(() => addDaysYMD(getTodayWIB(), -1), []);
  const [dailyModalOpen, setDailyModalOpen] = useState(false);
  const [dailyMode, setDailyMode] = useState<DailyReconMode>('single');
  const [dailyDate, setDailyDate] = useState(yesterdayWIB);
  const [dailyStart, setDailyStart] = useState(() => addDaysYMD(yesterdayWIB, -2));
  const [dailyEnd, setDailyEnd] = useState(yesterdayWIB);
  const [dailyModalError, setDailyModalError] = useState<string | null>(null);

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    const dateParam = searchParams.get('date');
    if (tabParam === 'runs') setActiveTab('runs');
    if (dateParam) setSelectedRunDate(dateParam);
  }, [searchParams]);

  const recentQuery = useQuery({
    queryKey: ['recon-recent', { days, category, only_unresolved: onlyUnresolved, limit }],
    queryFn: () =>
      callGetRecentReconciliationReport({
        days,
        category,
        only_unresolved: onlyUnresolved,
        limit,
      }),
  });

  const singleDateQuery = useQuery({
    queryKey: ['recon-single-date', { date: selectedRunDate, category }],
    queryFn: () =>
      callGetSingleDateReconciliationReport({
        date: selectedRunDate!,
        category,
        only_unresolved: false,
        limit: 200,
      }),
    enabled: activeTab === 'runs' && Boolean(selectedRunDate),
  });

  const verifyInvoicesMutation = useMutation({
    mutationFn: async (invoiceIds: string[]) => {
      const payload =
        invoiceIds.length === 1
          ? { invoice_id: invoiceIds[0] }
          : { invoice_ids: invoiceIds };
      const res = await callRunReconciliation(payload);
      if ('mode' in res && res.mode === 'by_invoice') {
        return res.results;
      }
      return [res as InvoiceReconciliationResult];
    },
    onSuccess: (results) => {
      setInvoiceReconError(null);
      setInvoiceReconResults(results);
      setRowSelection({});
      void queryClient.invalidateQueries({ queryKey: ['recon-recent'] });
      void queryClient.invalidateQueries({ queryKey: ['recon-single-date'] });
      void queryClient.invalidateQueries({ queryKey: ['recon-open-count'] });
    },
    onError: (err) => {
      setInvoiceReconError(err instanceof Error ? err.message : 'Verifikasi invoice gagal');
    },
  });

  const dailyReconMutation = useMutation({
    mutationFn: async () => {
      if (dailyMode === 'single') {
        const res = await callRunReconciliation({ date: dailyDate });
        if ('mode' in res && res.mode === 'date_range') return res.results;
        return [res as DailyReconciliationResult];
      }
      const res = await callRunReconciliation({
        start_date: dailyStart,
        end_date: dailyEnd,
      });
      if ('mode' in res && res.mode === 'date_range') return res.results;
      return [res as DailyReconciliationResult];
    },
    onSuccess: (results) => {
      setDailyReconResults(results);
      setDailyModalOpen(false);
      setDailyModalError(null);
      void queryClient.invalidateQueries({ queryKey: ['recon-recent'] });
      void queryClient.invalidateQueries({ queryKey: ['recon-single-date'] });
      void queryClient.invalidateQueries({ queryKey: ['recon-open-count'] });
    },
    onError: (err) => {
      setDailyModalError(err instanceof Error ? err.message : 'Rekonsiliasi harian gagal');
    },
  });

  const filteredItems = useMemo(() => {
    const raw = recentQuery.data?.unresolved_items ?? [];
    const term = localFilter.trim().toLowerCase();
    if (!term) return raw;
    return raw.filter((item) => {
      return (
        (item.reference_id ?? '').toLowerCase().includes(term) ||
        (item.pg_id ?? '').toLowerCase().includes(term) ||
        (item.link_id ?? '').toLowerCase().includes(term) ||
        item.category.toLowerCase().includes(term) ||
        (item.target_date ?? '').toLowerCase().includes(term)
      );
    });
  }, [recentQuery.data, localFilter]);

  const selectedInvoiceIds = useMemo(() => {
    const ids = new Set<string>();
    for (const item of filteredItems) {
      if (rowSelection[String(item.id)]) {
        if (item.reference_id) ids.add(item.reference_id);
      }
    }
    return Array.from(ids);
  }, [filteredItems, rowSelection]);

  const selectedRowCount = Object.values(rowSelection).filter(Boolean).length;

  const isTruncated =
    recentQuery.data &&
    recentQuery.data.unresolved_items.length === limit &&
    recentQuery.data.unresolved_summary.total_count > limit;

  const itemColumns = useMemo<ColumnDef<ReconciliationItem, unknown>[]>(
    () => [
      {
        id: 'select',
        enableSorting: false,
        header: ({ table }) => (
          <input
            type="checkbox"
            aria-label="Pilih semua baris"
            className="ledger-checkbox"
            checked={table.getIsAllRowsSelected()}
            onChange={table.getToggleAllRowsSelectedHandler()}
          />
        ),
        cell: ({ row }) => (
          <div onClick={(e) => e.stopPropagation()}>
            <input
              type="checkbox"
              aria-label={`Pilih ${getItemInvoiceKey(row.original)}`}
              className="ledger-checkbox"
              checked={row.getIsSelected()}
              disabled={!row.getCanSelect()}
              onChange={row.getToggleSelectedHandler()}
            />
          </div>
        ),
      },
      {
        accessorKey: 'target_date',
        header: 'Tanggal',
        cell: ({ getValue }) => (
          <span className="font-mono-tabular text-[12px] text-[var(--text-secondary)]">
            {(getValue() as string | undefined) || '—'}
          </span>
        ),
      },
      {
        id: 'seal',
        header: () => (
          <span title="Kiri: Flip (PG), kanan: Sistem (SYS)">Sisi</span>
        ),
        enableSorting: false,
        cell: ({ row }) => {
          const cat = getCategoryMeta(row.original.category);
          return <DualStatusSeal pg={cat.pgDot} sys={cat.sysDot} label={cat.label} />;
        },
      },
      {
        accessorKey: 'reference_id',
        header: 'Invoice / ref',
        cell: ({ row }) => {
          const ref = getItemInvoiceKey(row.original);
          return (
            <span className="font-mono-tabular text-[12px] font-medium text-[var(--text-primary)]">
              {ref}
            </span>
          );
        },
      },
      {
        accessorKey: 'category',
        header: 'Kategori',
        cell: ({ row }) => {
          const cat = getCategoryMeta(row.original.category);
          return <CodeBadge tone={cat.tone}>{cat.shortLabel}</CodeBadge>;
        },
      },
      {
        accessorKey: 'severity',
        header: 'Level',
        cell: ({ getValue }) => {
          const sev = String(getValue());
          return (
            <CodeBadge tone={sev === 'CRITICAL' ? 'negative' : 'warning'}>
              {sev}
            </CodeBadge>
          );
        },
      },
      {
        accessorKey: 'pg_amount',
        header: 'Flip',
        meta: { align: 'right' },
        cell: ({ getValue }) => <RupiahAmount amount={getValue() as number | null} className="text-[12px]" />,
      },
      {
        accessorKey: 'sys_amount',
        header: 'Sistem',
        meta: { align: 'right' },
        cell: ({ getValue }) => <RupiahAmount amount={getValue() as number | null} className="text-[12px]" />,
      },
      {
        id: 'action',
        header: 'Status',
        enableSorting: false,
        cell: ({ row }) =>
          row.original.resolved ? (
            <CodeBadge tone="positive">Resolved</CodeBadge>
          ) : (
            <span className="text-[12px] font-medium text-[var(--accent)]">Periksa</span>
          ),
      },
    ],
    []
  );

  const runColumns = useMemo<ColumnDef<ReconciliationRun, unknown>[]>(
    () => [
      {
        accessorKey: 'target_date',
        header: 'Tanggal',
        cell: ({ getValue }) => (
          <span className="font-mono-tabular text-[13px] font-medium">
            {String(getValue())}
          </span>
        ),
      },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ getValue }) => {
          const status = String(getValue());
          return <CodeBadge tone={getRunStatusTone(status)}>{status}</CodeBadge>;
        },
      },
      {
        accessorKey: 'pg_success_count',
        header: 'Flip',
        meta: { align: 'right' },
        cell: ({ getValue }) => (
          <span className="font-mono-tabular">{formatNumber(Number(getValue()))}</span>
        ),
      },
      {
        accessorKey: 'sys_paid_count',
        header: 'Sistem',
        meta: { align: 'right' },
        cell: ({ getValue }) => (
          <span className="font-mono-tabular">{formatNumber(Number(getValue()))}</span>
        ),
      },
      {
        accessorKey: 'matched_count',
        header: 'Match',
        meta: { align: 'right' },
        cell: ({ getValue }) => (
          <span className="font-mono-tabular">{formatNumber(Number(getValue()))}</span>
        ),
      },
      {
        accessorKey: 'pg_only_count',
        header: 'PG only',
        meta: { align: 'right' },
        cell: ({ getValue }) => (
          <span className="font-mono-tabular">{formatNumber(Number(getValue()))}</span>
        ),
      },
      {
        accessorKey: 'sys_only_count',
        header: 'SYS only',
        meta: { align: 'right' },
        cell: ({ getValue }) => (
          <span className="font-mono-tabular">{formatNumber(Number(getValue()))}</span>
        ),
      },
      {
        accessorKey: 'amount_mismatch_count',
        header: 'Selisih Rp',
        meta: { align: 'right' },
        cell: ({ getValue }) => (
          <span className="font-mono-tabular">{formatNumber(Number(getValue()))}</span>
        ),
      },
    ],
    []
  );

  const handleExportCsv = () => {
    const items = filteredItems;
    if (items.length === 0) return;
    const rows = items.map((it) => [
      it.id,
      it.target_date ?? '',
      it.severity,
      it.category,
      it.reference_id ?? '',
      it.pg_id ?? '',
      it.link_id ?? '',
      it.order_id ?? '',
      it.pg_status ?? '',
      it.sys_status ?? '',
      it.pg_amount ?? '',
      it.sys_amount ?? '',
      it.resolved,
      it.action_note ?? '',
    ]);
    const csv = toCsv(
      [
        'id',
        'target_date',
        'severity',
        'category',
        'reference_id',
        'pg_id',
        'link_id',
        'order_id',
        'pg_status',
        'sys_status',
        'pg_amount_idr',
        'sys_amount_idr',
        'resolved',
        'action_note',
      ],
      rows
    );
    downloadCsv(`rekonsiliasi-selisih-${days}-hari.csv`, csv);
  };

  const handleConfirmDailyRecon = () => {
    setDailyModalError(null);
    if (dailyMode === 'single') {
      if (!dailyDate) {
        setDailyModalError('Pilih tanggal rekonsiliasi');
        return;
      }
    } else {
      if (!dailyStart || !dailyEnd) {
        setDailyModalError('Lengkapi tanggal awal dan akhir');
        return;
      }
      if (dailyStart > dailyEnd) {
        setDailyModalError('Tanggal awal tidak boleh lebih besar dari tanggal akhir');
        return;
      }
      if (spanDaysInclusive(dailyStart, dailyEnd) > 14) {
        setDailyModalError('Rentang maksimal rekonsiliasi harian adalah 14 hari');
        return;
      }
    }
    dailyReconMutation.mutate();
  };

  const switchTab = (next: ReconTab) => {
    setActiveTab(next);
    const params = new URLSearchParams(searchParams);
    params.set('tab', next);
    if (next === 'items') params.delete('date');
    setSearchParams(params);
  };

  return (
    <div className="page-enter flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-medium leading-[1.15] tracking-[-0.015em] text-[var(--text-primary)]">
            Rekonsiliasi & selisih
          </h1>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            Periksa selisih transaksi Flip vs ezMeterai dan jalankan verifikasi per invoice atau harian
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={handleExportCsv}
            disabled={filteredItems.length === 0}
          >
            <Download size={14} strokeWidth={1.5} />
            Ekspor CSV
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setDailyModalError(null);
              setDailyModalOpen(true);
            }}
          >
            <RefreshCw size={14} strokeWidth={1.5} />
            Hitung ulang rekon harian
          </Button>
        </div>
      </div>

      {/* Mode 1 verification results banner */}
      {invoiceReconError ? (
        <ErrorBanner title="Verifikasi invoice gagal" message={invoiceReconError} />
      ) : null}
      {invoiceReconResults ? (
        <div className="ledger-card px-4 py-3 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[13px] font-medium text-[var(--text-primary)]">
              Hasil verifikasi & resolve ({invoiceReconResults.length} invoice)
            </p>
            <button
              type="button"
              onClick={() => setInvoiceReconResults(null)}
              className="text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Tutup
            </button>
          </div>
          <ul className="divide-y divide-[var(--border-hairline)]">
            {invoiceReconResults.map((res) => (
              <li
                key={res.invoice_id}
                className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-[12px]"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono-tabular font-medium text-[var(--text-primary)]">
                    {res.invoice_id}
                  </span>
                  <CodeBadge
                    tone={
                      res.status === 'MATCHED'
                        ? 'positive'
                        : res.status === 'MISMATCH'
                          ? 'negative'
                          : 'neutral'
                    }
                  >
                    {res.status}
                  </CodeBadge>
                </div>
                <span className="text-[var(--text-secondary)]">
                  {typeof res.resolved_items_count === 'number'
                    ? `${res.resolved_items_count} item di-resolve`
                    : res.note || res.action_note || '—'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Mode 2 daily recon results banner */}
      {dailyReconResults ? (
        <div className="ledger-card px-4 py-3 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[13px] font-medium text-[var(--text-primary)]">
              Rekonsiliasi harian selesai ({dailyReconResults.length} tanggal, tanpa notifikasi WA)
            </p>
            <button
              type="button"
              onClick={() => setDailyReconResults(null)}
              className="text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Tutup
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {dailyReconResults.map((r) => (
              <span
                key={r.targetDate}
                className="inline-flex items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2.5 py-1 text-[12px]"
              >
                <span className="font-mono-tabular">{r.targetDate}</span>
                <CodeBadge tone={getRunStatusTone(r.status)}>{r.status}</CodeBadge>
                <span className="font-mono-tabular text-[var(--text-muted)]">
                  {r.discrepanciesCount} selisih
                </span>
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Bagian rekonsiliasi"
        className="flex items-center gap-1 border-b border-[var(--border-hairline)]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'items'}
          onClick={() => switchTab('items')}
          className={clsx(
            'px-3 py-2.5 text-[13px] font-medium border-b-2 -mb-px cursor-pointer transition-colors duration-150',
            activeTab === 'items'
              ? 'border-[var(--accent)] text-[var(--text-primary)]'
              : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
          )}
        >
          Item selisih{' '}
          <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
            ({recentQuery.data?.unresolved_summary.total_count ?? 0})
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'runs'}
          onClick={() => switchTab('runs')}
          className={clsx(
            'px-3 py-2.5 text-[13px] font-medium border-b-2 -mb-px cursor-pointer transition-colors duration-150',
            activeTab === 'runs'
              ? 'border-[var(--accent)] text-[var(--text-primary)]'
              : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
          )}
        >
          Run harian{' '}
          <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
            ({recentQuery.data?.runs.length ?? 0})
          </span>
        </button>
      </div>

      {/* Filters */}
      <div className="ledger-card px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value) as 7 | 14 | 30 | 90)}
            className="ledger-input h-8 px-2"
            aria-label="Rentang hari"
          >
            <option value={7}>7 hari terakhir</option>
            <option value={14}>14 hari terakhir</option>
            <option value={30}>30 hari terakhir</option>
            <option value={90}>90 hari terakhir</option>
          </select>

          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as ReconCategoryFilter)}
            className="ledger-input h-8 px-2 font-mono-tabular text-[12px]"
            aria-label="Filter kategori"
          >
            {CATEGORY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          {activeTab === 'items' ? (
            <>
              <select
                value={limit}
                onChange={(e) => setLimit(Number(e.target.value))}
                className="ledger-input h-8 px-2 font-mono-tabular text-[12px]"
                aria-label="Batas baris"
              >
                {[25, 50, 100, 200].map((n) => (
                  <option key={n} value={n}>
                    Maks {n}
                  </option>
                ))}
              </select>

              <label className="inline-flex items-center gap-2 text-[13px] text-[var(--text-secondary)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={onlyUnresolved}
                  onChange={(e) => {
                    setOnlyUnresolved(e.target.checked);
                    setRowSelection({});
                  }}
                  className="ledger-checkbox"
                />
                <span>Hanya belum resolved</span>
              </label>
            </>
          ) : null}
        </div>

        {activeTab === 'items' ? (
          <input
            type="search"
            value={localFilter}
            onChange={(e) => setLocalFilter(e.target.value)}
            placeholder="Saring di tabel"
            aria-label="Saring item di tabel"
            className="ledger-input h-8 w-full sm:w-52"
          />
        ) : null}
      </div>

      {recentQuery.error ? (
        <ErrorBanner
          message={recentQuery.error.message}
          onRetry={() => void recentQuery.refetch()}
        />
      ) : null}

      {activeTab === 'items' ? (
        <div className="flex flex-col gap-3">
          {/* Truncation warning per plan.md Section 2.3 */}
          {isTruncated ? (
            <div className="rounded-[var(--radius-control)] border border-[var(--sem-warning)]/25 bg-[var(--sem-warning-bg)] px-4 py-2.5 text-[13px] text-[var(--sem-warning)]">
              Menampilkan {limit} dari {formatNumber(recentQuery.data.unresolved_summary.total_count)} item — persempit tanggal atau kategori untuk melihat sisanya.
            </div>
          ) : null}

          {/* Contextual batch action bar (Mode 1) */}
          {selectedRowCount > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-[var(--accent)]/30 bg-[var(--accent-subtle)] px-4 py-2.5">
              <span className="text-[13px] text-[var(--text-primary)]">
                <strong className="font-mono-tabular font-medium">{selectedRowCount}</strong> baris dipilih (
                <span className="font-mono-tabular">{selectedInvoiceIds.length}</span> invoice ID valid)
              </span>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={() => setRowSelection({})}>
                  Batalkan pilihan
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={
                    selectedInvoiceIds.length === 0 ||
                    selectedInvoiceIds.length > 100 ||
                    verifyInvoicesMutation.isPending
                  }
                  onClick={() => verifyInvoicesMutation.mutate(selectedInvoiceIds)}
                >
                  <RefreshCw
                    size={14}
                    strokeWidth={1.5}
                    className={verifyInvoicesMutation.isPending ? 'animate-spin' : undefined}
                  />
                  Verifikasi & resolve {selectedInvoiceIds.length} invoice
                </Button>
              </div>
            </div>
          ) : null}

          <section className="ledger-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-2.5">
              <DualStatusSealLegend />
              {!recentQuery.isLoading ? (
                <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
                  {formatNumber(filteredItems.length)} item
                </span>
              ) : null}
            </div>
            {recentQuery.isLoading ? (
              <div className="p-5 flex flex-col gap-2">
                {Array.from({ length: 6 }).map((_, i) => (
                  <SkeletonBlock key={i} className="h-9 w-full" />
                ))}
              </div>
            ) : (
              <DataTable
                caption="Daftar item selisih rekonsiliasi"
                data={filteredItems}
                columns={itemColumns}
                getRowId={(row) => String(row.id)}
                enableRowSelection={(row) =>
                  Boolean(row.original.reference_id) && selectedInvoiceIds.length <= 100
                }
                rowSelection={rowSelection}
                onRowSelectionChange={setRowSelection}
                onRowClick={(item) => setActiveItem(item)}
                emptyState={
                  <EmptyState
                    title="Tidak ada item selisih"
                    description="Tidak ditemukan selisih sesuai filter saat ini."
                  />
                }
              />
            )}
          </section>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <section className="ledger-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-2.5">
              <DualStatusSealLegend />
              {!recentQuery.isLoading ? (
                <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
                  {formatNumber(filteredItems.length)} item
                </span>
              ) : null}
            </div>
            {recentQuery.isLoading ? (
              <div className="p-5 flex flex-col gap-2">
                {Array.from({ length: 5 }).map((_, i) => (
                  <SkeletonBlock key={i} className="h-9 w-full" />
                ))}
              </div>
            ) : (
              <DataTable
                caption="Daftar run rekonsiliasi harian"
                data={recentQuery.data?.runs ?? []}
                columns={runColumns}
                onRowClick={(run) => {
                  setSelectedRunDate(run.target_date);
                  const params = new URLSearchParams(searchParams);
                  params.set('tab', 'runs');
                  params.set('date', run.target_date);
                  setSearchParams(params);
                }}
                emptyState={
                  <EmptyState title="Belum ada run rekonsiliasi" />
                }
              />
            )}
          </section>

          {/* Single-date detail view */}
          {selectedRunDate ? (
            <section className="ledger-card p-5 flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
                <div>
                  <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
                    Rincian run <span className="font-mono-tabular">{selectedRunDate}</span>
                  </h2>
                  {singleDateQuery.data?.run ? (
                    <p className="mt-0.5 text-[12px] text-[var(--text-muted)] font-mono-tabular">
                      Flip: {singleDateQuery.data.run.pg_success_count} · Sistem:{' '}
                      {singleDateQuery.data.run.sys_paid_count} · Match:{' '}
                      {singleDateQuery.data.run.matched_count}
                    </p>
                  ) : null}
                </div>
                {singleDateQuery.data?.run ? (
                  <CodeBadge tone={getRunStatusTone(singleDateQuery.data.run.status)}>
                    {singleDateQuery.data.run.status}
                  </CodeBadge>
                ) : null}
              </div>

              {singleDateQuery.isLoading ? (
                <SkeletonBlock className="h-24 w-full" />
              ) : singleDateQuery.error ? (
                <ErrorBanner message={singleDateQuery.error.message} />
              ) : singleDateQuery.data ? (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="rounded-[var(--radius-control)] border border-[var(--border-hairline)] p-4">
                    <h3 className="text-[13px] font-medium text-[var(--sem-negative)] mb-3">
                      Item kritis ({singleDateQuery.data.critical_items.length})
                    </h3>
                    {singleDateQuery.data.critical_items.length === 0 ? (
                      <p className="text-[12px] text-[var(--text-muted)]">Tidak ada item kritis</p>
                    ) : (
                      <ul className="divide-y divide-[var(--border-hairline)]">
                        {singleDateQuery.data.critical_items.map((it) => {
                          const cat = getCategoryMeta(it.category);
                          return (
                            <li key={it.id} className="py-2">
                              <button
                                type="button"
                                onClick={() => setActiveItem(it)}
                                className="w-full flex items-center justify-between gap-2 text-left cursor-pointer hover:opacity-80"
                              >
                                <span className="inline-flex items-center gap-2 min-w-0">
                                  <DualStatusSeal pg={cat.pgDot} sys={cat.sysDot} />
                                  <span className="font-mono-tabular text-[12px] truncate">
                                    {getItemInvoiceKey(it)}
                                  </span>
                                </span>
                                <RupiahAmount
                                  amount={it.pg_amount ?? it.sys_amount}
                                  className="text-[12px] shrink-0"
                                />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  <div className="rounded-[var(--radius-control)] border border-[var(--border-hairline)] p-4">
                    <h3 className="text-[13px] font-medium text-[var(--sem-warning)] mb-3">
                      Item peringatan ({singleDateQuery.data.warning_items.length})
                    </h3>
                    {singleDateQuery.data.warning_items.length === 0 ? (
                      <p className="text-[12px] text-[var(--text-muted)]">Tidak ada item peringatan</p>
                    ) : (
                      <ul className="divide-y divide-[var(--border-hairline)]">
                        {singleDateQuery.data.warning_items.map((it) => {
                          const cat = getCategoryMeta(it.category);
                          return (
                            <li key={it.id} className="py-2">
                              <button
                                type="button"
                                onClick={() => setActiveItem(it)}
                                className="w-full flex items-center justify-between gap-2 text-left cursor-pointer hover:opacity-80"
                              >
                                <span className="inline-flex items-center gap-2 min-w-0">
                                  <DualStatusSeal pg={cat.pgDot} sys={cat.sysDot} />
                                  <span className="font-mono-tabular text-[12px] truncate">
                                    {getItemInvoiceKey(it)}
                                  </span>
                                </span>
                                <RupiahAmount
                                  amount={it.pg_amount ?? it.sys_amount}
                                  className="text-[12px] shrink-0"
                                />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
      )}

      {/* Side Drawer Detail Item */}
      <SideDrawer
        open={activeItem !== null}
        onClose={() => setActiveItem(null)}
        title={activeItem ? getItemInvoiceKey(activeItem) : ''}
        headerMeta={
          activeItem ? (
            <div className="flex flex-wrap items-center gap-2">
              <DualStatusSeal
                pg={getCategoryMeta(activeItem.category).pgDot}
                sys={getCategoryMeta(activeItem.category).sysDot}
              />
              <CodeBadge
                tone={activeItem.severity === 'CRITICAL' ? 'negative' : 'warning'}
              >
                {activeItem.severity}
              </CodeBadge>
              <CodeBadge tone={getCategoryMeta(activeItem.category).tone}>
                {activeItem.category}
              </CodeBadge>
            </div>
          ) : null
        }
        footer={
          activeItem ? (
            <>
              <Link
                to={`/search?q=${encodeURIComponent(getItemInvoiceKey(activeItem))}&live=1`}
                className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-raised)]"
              >
                Buka di Pencarian (Live Check)
                <ExternalLink size={14} strokeWidth={1.5} />
              </Link>
              {activeItem.reference_id ? (
                <Button
                  variant="primary"
                  disabled={verifyInvoicesMutation.isPending}
                  onClick={() => {
                    if (!activeItem.reference_id) return;
                    verifyInvoicesMutation.mutate([activeItem.reference_id]);
                    setActiveItem(null);
                  }}
                >
                  <RefreshCw size={14} strokeWidth={1.5} />
                  Verifikasi & resolve invoice
                </Button>
              ) : null}
            </>
          ) : null
        }
      >
        {activeItem ? (
          <div className="flex flex-col gap-5">
            {activeItem.action_note ? (
              <div className="rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-3.5">
                <p className="text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                  Catatan tindakan
                </p>
                <p className="text-[13px] leading-5 text-[var(--text-primary)]">
                  {activeItem.action_note}
                </p>
              </div>
            ) : null}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-[var(--radius-control)] border border-[var(--border-hairline)] p-3.5">
                <p className="text-[12px] font-medium text-[var(--text-secondary)] mb-2.5">
                  Sisi Flip
                </p>
                <dl className="flex flex-col gap-2 text-[13px]">
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">Status</dt>
                    <dd>
                      {activeItem.pg_status ? (
                        <CodeBadge tone={getPaymentStatusTone(activeItem.pg_status)}>
                          {activeItem.pg_status}
                        </CodeBadge>
                      ) : '—'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">Nominal</dt>
                    <dd><RupiahAmount amount={activeItem.pg_amount} /></dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">PG ID</dt>
                    <dd><CopyableId value={activeItem.pg_id} /></dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">Link ID</dt>
                    <dd><CopyableId value={activeItem.link_id} /></dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">Selesai</dt>
                    <dd className="font-mono-tabular text-[12px]">
                      {formatTimestampWIB(activeItem.completed_at)}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-[var(--radius-control)] border border-[var(--border-hairline)] p-3.5">
                <p className="text-[12px] font-medium text-[var(--text-secondary)] mb-2.5">
                  Sisi ezMeterai
                </p>
                <dl className="flex flex-col gap-2 text-[13px]">
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">Status</dt>
                    <dd>
                      {activeItem.sys_status ? (
                        <CodeBadge tone={getPaymentStatusTone(activeItem.sys_status)}>
                          {activeItem.sys_status}
                        </CodeBadge>
                      ) : '—'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">Nominal</dt>
                    <dd><RupiahAmount amount={activeItem.sys_amount} /></dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">Order ID</dt>
                    <dd className="font-mono-tabular text-[12px]">
                      {activeItem.order_id ?? '—'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">Invoice</dt>
                    <dd><CopyableId value={activeItem.reference_id} truncate /></dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">Dibayar</dt>
                    <dd className="font-mono-tabular text-[12px]">
                      {formatTimestampWIB(activeItem.paid_at)}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          </div>
        ) : null}
      </SideDrawer>

      {/* Modal Konfirmasi: Hitung ulang rekon harian (Mode 2) */}
      <ModalDialog
        open={dailyModalOpen}
        onClose={() => setDailyModalOpen(false)}
        title="Hitung ulang rekon harian"
        description="Operasi ini menghitung ulang dan menimpa item selisih pada tanggal terpilih. Tidak mengirim notifikasi WhatsApp."
        footer={
          <>
            <Button
              variant="secondary"
              autoFocus
              onClick={() => setDailyModalOpen(false)}
            >
              Batal
            </Button>
            <Button
              variant="primary"
              disabled={dailyReconMutation.isPending}
              onClick={handleConfirmDailyRecon}
            >
              {dailyReconMutation.isPending ? 'Memproses' : 'Jalankan rekonsiliasi'}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setDailyMode('single')}
              className={clsx(
                'flex-1 h-9 rounded-[var(--radius-control)] border text-[13px] cursor-pointer transition-colors duration-150',
                dailyMode === 'single'
                  ? 'border-[var(--accent)] bg-[var(--accent-subtle)] text-[var(--text-primary)] font-medium'
                  : 'border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
              )}
            >
              Satu tanggal
            </button>
            <button
              type="button"
              onClick={() => setDailyMode('range')}
              className={clsx(
                'flex-1 h-9 rounded-[var(--radius-control)] border text-[13px] cursor-pointer transition-colors duration-150',
                dailyMode === 'range'
                  ? 'border-[var(--accent)] bg-[var(--accent-subtle)] text-[var(--text-primary)] font-medium'
                  : 'border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
              )}
            >
              Rentang (maks 14 hari)
            </button>
          </div>

          {dailyMode === 'single' ? (
            <label className="flex flex-col gap-1.5 text-[13px] text-[var(--text-secondary)]">
              <span>Tanggal target (WIB)</span>
              <input
                type="date"
                value={dailyDate}
                onChange={(e) => setDailyDate(e.target.value)}
                className="ledger-input font-mono-tabular"
              />
            </label>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex flex-col gap-1.5 text-[13px] text-[var(--text-secondary)]">
                <span>Tanggal awal</span>
                <input
                  type="date"
                  value={dailyStart}
                  onChange={(e) => setDailyStart(e.target.value)}
                  className="ledger-input font-mono-tabular"
                />
              </label>
              <label className="flex flex-col gap-1.5 text-[13px] text-[var(--text-secondary)]">
                <span>Tanggal akhir</span>
                <input
                  type="date"
                  value={dailyEnd}
                  onChange={(e) => setDailyEnd(e.target.value)}
                  className="ledger-input font-mono-tabular"
                />
              </label>
            </div>
          )}

          <p className="text-[12px] text-[var(--text-muted)]">
            Disarankan menjalankan 1–3 hari per klik agar selesai sebelum batas timeout proxy Cloudflare.
          </p>

          {dailyModalError ? (
            <p role="alert" className="text-[13px] text-[var(--sem-negative)]">
              {dailyModalError}
            </p>
          ) : null}
        </div>
      </ModalDialog>
    </div>
  );
}
