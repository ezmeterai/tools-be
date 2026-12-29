import { Fragment, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ChevronDown, ChevronRight, Download } from 'lucide-react';
import clsx from 'clsx';
import { callGetDailySettlements, callGetUnsettledFunds } from '@/api/client';
import type { UnsettledDateItem, UnsettledSample } from '@/api/schemas';
import {
  addDaysYMD,
  downloadCsv,
  formatBankLabel,
  formatNumber,
  formatRupiah,
  formatTimestampWIB,
  getTodayWIB,
  spanDaysInclusive,
  toCsv,
} from '@/lib/format';
import { getPaymentStatusTone } from '@/lib/diagnosis';
import { ChannelShareList } from '@/components/charts/ChannelShareList';
import { DailySettlementChart } from '@/components/charts/DailySettlementChart';
import { CodeBadge, CopyableId, RupiahAmount } from '@/components/ledger/LedgerPrimitives';
import { Button } from '@/components/ui/Button';
import { DataTable } from '@/components/ui/DataTable';
import { EmptyState, ErrorBanner, SkeletonBlock } from '@/components/ui/Feedback';

type SettlementsTab = 'unsettled' | 'daily';
type AgeFilterMode = 'all' | 'calendar' | 'business';

export function SettlementsPage() {
  const [activeTab, setActiveTab] = useState<SettlementsTab>('unsettled');

  // Unsettled filters
  const [ageMode, setAgeMode] = useState<AgeFilterMode>('all');
  const [ageValue, setAgeValue] = useState<number>(3);
  const [sampleLimit, setSampleLimit] = useState<number>(25);

  // Daily settlement filters
  const todayWIB = useMemo(() => getTodayWIB(), []);
  const [dailyPreset, setDailyPreset] = useState<7 | 14 | 30 | 90 | 'custom'>(7);
  const [customStart, setCustomStart] = useState(() => addDaysYMD(todayWIB, -6));
  const [customEnd, setCustomEnd] = useState(todayWIB);
  const [expandedDates, setExpandedDates] = useState<Set<string>>(() => new Set());

  const unsettledParams = useMemo(() => {
    const safeAge = Math.max(0, Math.min(3650, Number.isFinite(ageValue) ? ageValue : 0));
    return {
      min_age_days: ageMode === 'calendar' ? safeAge : 0,
      min_age_business_days: ageMode === 'business' ? safeAge : undefined,
      include_samples: true,
      sample_limit: sampleLimit,
    };
  }, [ageMode, ageValue, sampleLimit]);

  const unsettledQuery = useQuery({
    queryKey: ['unsettled', unsettledParams],
    queryFn: () => callGetUnsettledFunds(unsettledParams),
    enabled: activeTab === 'unsettled',
  });

  const customRangeError = useMemo(() => {
    if (dailyPreset !== 'custom') return null;
    if (!customStart || !customEnd) return 'Lengkapi tanggal awal dan tanggal akhir';
    if (customStart > customEnd) return 'Tanggal awal tidak boleh lebih besar dari tanggal akhir';
    if (spanDaysInclusive(customStart, customEnd) > 90) return 'Rentang maksimal adalah 90 hari';
    return null;
  }, [dailyPreset, customStart, customEnd]);

  const dailyParams = useMemo(() => {
    if (dailyPreset === 'custom') {
      return { start_date: customStart, end_date: customEnd };
    }
    return { days: dailyPreset };
  }, [dailyPreset, customStart, customEnd]);

  const dailyQuery = useQuery({
    queryKey: ['daily-settlements', dailyParams],
    queryFn: () => callGetDailySettlements(dailyParams),
    enabled: activeTab === 'daily' && !customRangeError,
  });

  const dateColumns = useMemo<ColumnDef<UnsettledDateItem, unknown>[]>(
    () => [
      {
        accessorKey: 'paid_date',
        header: 'Tanggal bayar',
        cell: ({ getValue }) => (
          <span className="font-mono-tabular text-[13px]">{String(getValue())}</span>
        ),
      },
      {
        accessorKey: 'count',
        header: 'Transaksi',
        meta: { align: 'right' },
        cell: ({ getValue }) => (
          <span className="font-mono-tabular">{formatNumber(Number(getValue()))}</span>
        ),
      },
      {
        accessorKey: 'amount_idr',
        header: 'Nominal',
        meta: { align: 'right' },
        cell: ({ getValue }) => <RupiahAmount amount={Number(getValue())} />,
      },
      {
        accessorKey: 'is_late',
        header: 'SLA',
        cell: ({ getValue }) =>
          getValue() ? (
            <CodeBadge tone="negative">Lewat SLA</CodeBadge>
          ) : (
            <CodeBadge tone="neutral">Normal</CodeBadge>
          ),
      },
    ],
    []
  );

  const sampleColumns = useMemo<ColumnDef<UnsettledSample, unknown>[]>(
    () => [
      {
        accessorKey: 'reference_id',
        header: 'Invoice / ref',
        cell: ({ row }) => {
          const ref = row.original.reference_id || row.original.link_id;
          return (
            <Link
              to={`/search?q=${encodeURIComponent(ref)}`}
              className="font-mono-tabular text-[12px] text-[var(--accent)] hover:underline"
            >
              {ref}
            </Link>
          );
        },
      },
      {
        accessorKey: 'id',
        header: 'PG ID',
        cell: ({ getValue }) => <CopyableId value={String(getValue())} />,
      },
      {
        accessorKey: 'sender_bank',
        header: 'Channel',
        cell: ({ getValue }) => (
          <span className="text-[12px] text-[var(--text-secondary)]">
            {formatBankLabel(getValue() as string | null)}
          </span>
        ),
      },
      {
        accessorKey: 'amount',
        header: 'Nominal',
        meta: { align: 'right' },
        cell: ({ getValue }) => <RupiahAmount amount={Number(getValue())} />,
      },
      {
        accessorKey: 'completed_at',
        header: 'Dibayar (WIB)',
        cell: ({ getValue }) => (
          <span className="font-mono-tabular text-[12px] text-[var(--text-secondary)]">
            {formatTimestampWIB(getValue() as string | null)}
          </span>
        ),
      },
      {
        accessorKey: 'settlement_status',
        header: 'Status',
        cell: ({ getValue }) => {
          const val = (getValue() as string | null) || 'Unsettled';
          return <CodeBadge tone={getPaymentStatusTone(val)}>{val}</CodeBadge>;
        },
      },
    ],
    []
  );

  const handleExportUnsettledCsv = () => {
    const data = unsettledQuery.data;
    if (!data) return;
    const rows = data.samples.map((s) => [
      s.id,
      s.link_id,
      s.reference_id ?? '',
      s.sender_bank ?? '',
      s.amount,
      s.created_at,
      s.completed_at ?? '',
      s.settlement_status ?? 'Unsettled',
    ]);
    const csv = toCsv(
      ['pg_id', 'link_id', 'reference_id', 'sender_bank', 'amount_idr', 'created_at', 'completed_at', 'settlement_status'],
      rows
    );
    downloadCsv(`dana-tertahan-${data.as_of_wib}.csv`, csv);
  };

  const handleExportDailyCsv = () => {
    const data = dailyQuery.data;
    if (!data) return;
    const rows = data.daily_settlements.map((d) => [
      d.settlement_date,
      d.transaction_count,
      d.total_amount_idr,
      d.total_settlement_amount_idr,
      d.total_settlement_fee_idr,
      d.disbursement_count,
      d.sample_disbursement_ids.join('; '),
    ]);
    const csv = toCsv(
      [
        'settlement_date',
        'transaction_count',
        'gross_amount_idr',
        'net_settlement_amount_idr',
        'settlement_fee_idr',
        'disbursement_count',
        'sample_disbursement_ids',
      ],
      rows
    );
    downloadCsv(`settlement-harian-${data.start_date}-${data.end_date}.csv`, csv);
  };

  const toggleExpanded = (date: string) => {
    setExpandedDates((prev) => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  };

  return (
    <div className="page-enter flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-medium leading-[1.15] tracking-[-0.015em] text-[var(--text-primary)]">
            Dana tertahan & settlement
          </h1>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            Pemantauan transaksi SUCCESSFUL belum cair dan rekap pencairan harian Flip
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={activeTab === 'unsettled' ? handleExportUnsettledCsv : handleExportDailyCsv}
          disabled={
            activeTab === 'unsettled'
              ? !unsettledQuery.data || unsettledQuery.data.samples.length === 0
              : !dailyQuery.data || dailyQuery.data.daily_settlements.length === 0
          }
        >
          <Download size={14} strokeWidth={1.5} />
          Ekspor CSV
        </Button>
      </div>

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Tampilan settlement"
        className="flex items-center gap-1 border-b border-[var(--border-hairline)]"
      >
        {(
          [
            { id: 'unsettled', label: 'Belum settled' },
            { id: 'daily', label: 'Settlement harian' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={clsx(
              'px-3 py-2.5 text-[13px] font-medium border-b-2 -mb-px cursor-pointer transition-colors duration-150',
              activeTab === tab.id
                ? 'border-[var(--accent)] text-[var(--text-primary)]'
                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'unsettled' ? (
        <div className="flex flex-col gap-5">
          {/* Filters + SLA banner */}
          <div className="ledger-card px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                <span>Filter usia</span>
                <select
                  value={ageMode}
                  onChange={(e) => setAgeMode(e.target.value as AgeFilterMode)}
                  className="ledger-input h-8 px-2"
                >
                  <option value="all">Semua transaksi</option>
                  <option value="calendar">Min hari kalender</option>
                  <option value="business">Min hari kerja (Sen–Jum)</option>
                </select>
              </label>

              {ageMode !== 'all' ? (
                <label className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                  <span>Minimal</span>
                  <input
                    type="number"
                    min={0}
                    max={3650}
                    value={ageValue}
                    onChange={(e) => setAgeValue(Number(e.target.value))}
                    className="ledger-input h-8 w-20 font-mono-tabular"
                  />
                  <span>hari</span>
                </label>
              ) : null}

              <label className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                <span>Batas sampel</span>
                <select
                  value={sampleLimit}
                  onChange={(e) => setSampleLimit(Number(e.target.value))}
                  className="ledger-input h-8 px-2 font-mono-tabular"
                >
                  {[10, 25, 50, 100].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {unsettledQuery.data ? (
              <p className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
                SLA &gt; {unsettledQuery.data.late_sla_business_days} hari kerja (Sen–Jum) · cutoff{' '}
                {unsettledQuery.data.late_cutoff_date}
              </p>
            ) : null}
          </div>

          {unsettledQuery.error ? (
            <ErrorBanner
              message={unsettledQuery.error.message}
              onRetry={() => void unsettledQuery.refetch()}
            />
          ) : null}

          {/* 4 stat cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="ledger-card p-5">
              <p className="text-[13px] text-[var(--text-secondary)]">Total belum settled</p>
              {unsettledQuery.isLoading ? (
                <SkeletonBlock className="mt-3 h-7 w-36" />
              ) : (
                <p className="mt-2 font-mono-tabular text-[26px] font-medium leading-none text-[var(--text-primary)]">
                  {formatRupiah(unsettledQuery.data?.summary.total_unsettled_amount_idr ?? 0)}
                </p>
              )}
            </div>
            <div className="ledger-card p-5">
              <p className="text-[13px] text-[var(--text-secondary)]">Jumlah transaksi</p>
              {unsettledQuery.isLoading ? (
                <SkeletonBlock className="mt-3 h-7 w-24" />
              ) : (
                <p className="mt-2 font-mono-tabular text-[26px] font-medium leading-none text-[var(--text-primary)]">
                  {formatNumber(unsettledQuery.data?.summary.total_unsettled_count ?? 0)}
                </p>
              )}
            </div>
            <div className="ledger-card p-5">
              <p className="text-[13px] text-[var(--text-secondary)]">Nominal lewat SLA</p>
              {unsettledQuery.isLoading ? (
                <SkeletonBlock className="mt-3 h-7 w-36" />
              ) : (
                <p className="mt-2 font-mono-tabular text-[26px] font-medium leading-none text-[var(--sem-negative)]">
                  {formatRupiah(unsettledQuery.data?.summary.late_unsettled_amount_idr ?? 0)}
                </p>
              )}
            </div>
            <div className="ledger-card p-5">
              <p className="text-[13px] text-[var(--text-secondary)]">Transaksi lewat SLA</p>
              {unsettledQuery.isLoading ? (
                <SkeletonBlock className="mt-3 h-7 w-24" />
              ) : (
                <p className="mt-2 font-mono-tabular text-[26px] font-medium leading-none text-[var(--sem-negative)]">
                  {formatNumber(unsettledQuery.data?.summary.late_unsettled_count ?? 0)}
                </p>
              )}
            </div>
          </div>

          {/* Asymmetric breakdown: 2/3 by paid date + 1/3 by channel */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-start">
            <section className="ledger-card xl:col-span-2 overflow-hidden">
              <div className="border-b border-[var(--border-hairline)] px-5 py-4">
                <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                  Breakdown per tanggal bayar
                </h2>
                <p className="text-[12px] text-[var(--text-muted)]">
                  Dikelompokkan berdasarkan tanggal bayar WIB
                </p>
              </div>
              {unsettledQuery.isLoading ? (
                <div className="p-5 flex flex-col gap-2">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <SkeletonBlock key={i} className="h-9 w-full" />
                  ))}
                </div>
              ) : (
                <DataTable
                  caption="Breakdown dana tertahan per tanggal bayar"
                  data={unsettledQuery.data?.by_paid_date ?? []}
                  columns={dateColumns}
                  emptyState={
                    <EmptyState
                      title="Tidak ada dana tertahan"
                      description="Seluruh transaksi Flip yang sesuai filter sudah settled."
                    />
                  }
                />
              )}
            </section>

            <section className="ledger-card p-5">
              <div className="mb-4 border-b border-[var(--border-hairline)] pb-3">
                <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                  Komposisi per channel
                </h2>
                <p className="text-[12px] text-[var(--text-muted)]">
                  Proporsi nominal berdasarkan bank pengirim
                </p>
              </div>
              {unsettledQuery.isLoading ? (
                <div className="flex flex-col gap-3">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <SkeletonBlock key={i} className="h-10 w-full" />
                  ))}
                </div>
              ) : (
                <ChannelShareList
                  items={unsettledQuery.data?.by_channel ?? []}
                  totalAmount={unsettledQuery.data?.summary.total_unsettled_amount_idr ?? 0}
                />
              )}
            </section>
          </div>

          {/* Oldest samples table */}
          <section className="ledger-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-5 py-4">
              <div>
                <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                  Sampel transaksi tertua
                </h2>
                <p className="text-[12px] text-[var(--text-muted)]">
                  Klik nomor invoice untuk membuka perbandingan 2-sisi di menu Cari transaksi
                </p>
              </div>
              {unsettledQuery.data ? (
                <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
                  {formatNumber(unsettledQuery.data.samples.length)} dari maks {formatNumber(sampleLimit)}
                </span>
              ) : null}
            </div>
            {unsettledQuery.isLoading ? (
              <div className="p-5 flex flex-col gap-2">
                {Array.from({ length: 5 }).map((_, i) => (
                  <SkeletonBlock key={i} className="h-9 w-full" />
                ))}
              </div>
            ) : (
              <DataTable
                caption="Sampel transaksi belum settled tertua"
                data={unsettledQuery.data?.samples ?? []}
                columns={sampleColumns}
                emptyState={
                  <EmptyState title="Tidak ada sampel transaksi" />
                }
              />
            )}
          </section>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {/* Daily range filters */}
          <div className="ledger-card px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {([7, 14, 30, 90] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDailyPreset(d)}
                  className={clsx(
                    'h-8 px-3 rounded-[var(--radius-control)] font-mono-tabular text-[12px] border cursor-pointer transition-colors duration-150',
                    dailyPreset === d
                      ? 'border-[var(--accent)] bg-[var(--accent-subtle)] text-[var(--text-primary)] font-medium'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  )}
                >
                  {d} hari
                </button>
              ))}
              <button
                type="button"
                onClick={() => setDailyPreset('custom')}
                className={clsx(
                  'h-8 px-3 rounded-[var(--radius-control)] text-[12px] border cursor-pointer transition-colors duration-150',
                  dailyPreset === 'custom'
                    ? 'border-[var(--accent)] bg-[var(--accent-subtle)] text-[var(--text-primary)] font-medium'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                )}
              >
                Kustom
              </button>
            </div>

            {dailyPreset === 'custom' ? (
              <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="ledger-input h-8 font-mono-tabular"
                  aria-label="Tanggal awal settlement"
                />
                <span>s/d</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="ledger-input h-8 font-mono-tabular"
                  aria-label="Tanggal akhir settlement"
                />
              </div>
            ) : dailyQuery.data ? (
              <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
                {dailyQuery.data.start_date} s/d {dailyQuery.data.end_date} ({dailyQuery.data.total_days} hari)
              </span>
            ) : null}
          </div>

          {customRangeError ? <ErrorBanner title="Rentang tanggal tidak valid" message={customRangeError} /> : null}
          {dailyQuery.error ? (
            <ErrorBanner
              message={dailyQuery.error.message}
              onRetry={() => void dailyQuery.refetch()}
            />
          ) : null}

          {/* 4 grand total cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="ledger-card p-5">
              <p className="text-[13px] text-[var(--text-secondary)]">Total transaksi</p>
              <p className="mt-2 font-mono-tabular text-[26px] font-medium leading-none">
                {dailyQuery.isLoading ? '—' : formatNumber(dailyQuery.data?.grand_total_transactions ?? 0)}
              </p>
            </div>
            <div className="ledger-card p-5">
              <p className="text-[13px] text-[var(--text-secondary)]">Gross amount</p>
              <p className="mt-2 font-mono-tabular text-[26px] font-medium leading-none">
                {dailyQuery.isLoading ? '—' : formatRupiah(dailyQuery.data?.grand_total_amount_idr ?? 0)}
              </p>
            </div>
            <div className="ledger-card p-5">
              <p className="text-[13px] text-[var(--text-secondary)]">Net settlement</p>
              <p className="mt-2 font-mono-tabular text-[26px] font-medium leading-none text-[var(--accent)]">
                {dailyQuery.isLoading ? '—' : formatRupiah(dailyQuery.data?.grand_total_settlement_amount_idr ?? 0)}
              </p>
            </div>
            <div className="ledger-card p-5">
              <p className="text-[13px] text-[var(--text-secondary)]">Total settlement fee</p>
              <p className="mt-2 font-mono-tabular text-[26px] font-medium leading-none">
                {dailyQuery.isLoading ? '—' : formatRupiah(dailyQuery.data?.grand_total_settlement_fee_idr ?? 0)}
              </p>
            </div>
          </div>

          {/* Chart */}
          <section className="ledger-card p-5">
            <div className="mb-4">
              <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                Tren settlement harian
              </h2>
              <p className="text-[12px] text-[var(--text-muted)]">
                Timeline kontinu termasuk hari tanpa pencairan (Rp 0)
              </p>
            </div>
            {dailyQuery.isLoading ? (
              <SkeletonBlock className="h-[280px] w-full" />
            ) : (
              <DailySettlementChart days={dailyQuery.data?.daily_settlements ?? []} />
            )}
          </section>

          {/* Expandable timeline table */}
          <section className="ledger-card overflow-hidden">
            <div className="border-b border-[var(--border-hairline)] px-5 py-4">
              <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                Rincian per tanggal
              </h2>
              <p className="text-[12px] text-[var(--text-muted)]">
                Pilih baris untuk melihat rincian channel dan contoh ID pencairan
              </p>
            </div>

            {dailyQuery.isLoading ? (
              <div className="p-5 flex flex-col gap-2">
                {Array.from({ length: 5 }).map((_, i) => (
                  <SkeletonBlock key={i} className="h-9 w-full" />
                ))}
              </div>
            ) : (dailyQuery.data?.daily_settlements.length ?? 0) === 0 ? (
              <EmptyState title="Tidak ada data settlement pada rentang ini" />
            ) : (
              <div className="table-scroll-region" tabIndex={0} role="region" aria-label="Rincian settlement harian">
                <table className="w-full border-collapse text-left">
                  <thead className="bg-[var(--bg-card)] border-b border-[var(--border-hairline)]">
                    <tr>
                      <th scope="col" className="h-9 px-3 text-[12px] font-medium text-[var(--text-muted)]">Tanggal</th>
                      <th scope="col" className="h-9 px-3 text-[12px] font-medium text-[var(--text-muted)] text-right">Transaksi</th>
                      <th scope="col" className="h-9 px-3 text-[12px] font-medium text-[var(--text-muted)] text-right">Gross</th>
                      <th scope="col" className="h-9 px-3 text-[12px] font-medium text-[var(--text-muted)] text-right">Fee</th>
                      <th scope="col" className="h-9 px-3 text-[12px] font-medium text-[var(--text-muted)] text-right">Cair bersih</th>
                      <th scope="col" className="h-9 px-3 text-[12px] font-medium text-[var(--text-muted)] text-right">Batch</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dailyQuery.data?.daily_settlements.map((day) => {
                      const isExpanded = expandedDates.has(day.settlement_date);
                      const hasDetails =
                        day.by_channel.length > 0 || day.sample_disbursement_ids.length > 0;
                      return (
                        <Fragment key={day.settlement_date}>
                          <tr
                            onClick={() => hasDetails && toggleExpanded(day.settlement_date)}
                            className={clsx(
                              'h-10 border-b border-[var(--border-hairline)] transition-colors duration-150',
                              hasDetails && 'cursor-pointer hover:bg-[var(--bg-hover)]'
                            )}
                          >
                            <td className="px-3 py-2 font-mono-tabular text-[13px] whitespace-nowrap">
                              <span className="inline-flex items-center gap-1.5">
                                <span className="inline-flex h-4 w-4 items-center justify-center text-[var(--text-muted)]">
                                  {hasDetails ? (
                                    isExpanded ? (
                                      <ChevronDown size={14} strokeWidth={1.5} />
                                    ) : (
                                      <ChevronRight size={14} strokeWidth={1.5} />
                                    )
                                  ) : null}
                                </span>
                                {day.settlement_date}
                              </span>
                            </td>
                            <td className="px-3 py-2 font-mono-tabular text-[13px] text-right">
                              {formatNumber(day.transaction_count)}
                            </td>
                            <td className="px-3 py-2 text-right">
                              <RupiahAmount amount={day.total_amount_idr} className="text-[13px]" />
                            </td>
                            <td className="px-3 py-2 text-right">
                              <RupiahAmount
                                amount={day.total_settlement_fee_idr}
                                className="text-[13px] text-[var(--text-secondary)]"
                              />
                            </td>
                            <td className="px-3 py-2 text-right">
                              <RupiahAmount
                                amount={day.total_settlement_amount_idr}
                                className="text-[13px] font-medium"
                              />
                            </td>
                            <td className="px-3 py-2 font-mono-tabular text-[13px] text-right text-[var(--text-secondary)]">
                              {formatNumber(day.disbursement_count)}
                            </td>
                          </tr>
                          {isExpanded ? (
                            <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-page)]">
                              <td colSpan={6} className="px-6 py-4">
                                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                                  <div className="lg:col-span-2">
                                    <p className="mb-2 text-[12px] font-medium text-[var(--text-secondary)]">
                                      Rincian per bank/channel
                                    </p>
                                    <table className="w-full border-collapse text-left">
                                      <thead>
                                        <tr className="border-b border-[var(--border-hairline)]">
                                          <th className="py-1.5 pr-3 text-[12px] font-medium text-[var(--text-muted)]">Channel</th>
                                          <th className="py-1.5 px-3 text-[12px] font-medium text-[var(--text-muted)] text-right">Trx</th>
                                          <th className="py-1.5 px-3 text-[12px] font-medium text-[var(--text-muted)] text-right">Gross</th>
                                          <th className="py-1.5 px-3 text-[12px] font-medium text-[var(--text-muted)] text-right">Fee</th>
                                          <th className="py-1.5 pl-3 text-[12px] font-medium text-[var(--text-muted)] text-right">Net</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {day.by_channel.map((ch) => (
                                          <tr
                                            key={ch.sender_bank}
                                            className="border-b border-[var(--border-hairline)] last:border-b-0"
                                          >
                                            <td className="py-1.5 pr-3 text-[12px] font-medium">
                                              {formatBankLabel(ch.sender_bank)}
                                            </td>
                                            <td className="py-1.5 px-3 font-mono-tabular text-[12px] text-right">
                                              {formatNumber(ch.count)}
                                            </td>
                                            <td className="py-1.5 px-3 text-right">
                                              <RupiahAmount amount={ch.amount_idr} className="text-[12px]" />
                                            </td>
                                            <td className="py-1.5 px-3 text-right">
                                              <RupiahAmount amount={ch.settlement_fee_idr} className="text-[12px] text-[var(--text-secondary)]" />
                                            </td>
                                            <td className="py-1.5 pl-3 text-right">
                                              <RupiahAmount amount={ch.settlement_amount_idr} className="text-[12px]" />
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                  <div>
                                    <p className="mb-2 text-[12px] font-medium text-[var(--text-secondary)]">
                                      Sampel ID pencairan
                                    </p>
                                    {day.sample_disbursement_ids.length === 0 ? (
                                      <p className="text-[12px] text-[var(--text-muted)]">—</p>
                                    ) : (
                                      <div className="flex flex-col gap-1.5">
                                        {day.sample_disbursement_ids.map((disbId) => (
                                          <CopyableId key={disbId} value={disbId} />
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          ) : null}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
