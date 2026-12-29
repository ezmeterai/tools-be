import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  callGetDailySettlements,
  callGetRecentReconciliationReport,
  callGetUnsettledFunds,
} from '@/api/client';
import type { ReconciliationRun } from '@/api/schemas';
import { getCategoryMeta, getRunStatusTone } from '@/lib/diagnosis';
import { formatNumber, formatRupiah } from '@/lib/format';
import { DailySettlementChart } from '@/components/charts/DailySettlementChart';
import { DualStatusSeal, DualStatusSealLegend } from '@/components/ledger/DualStatusSeal';
import { CodeBadge, RupiahAmount } from '@/components/ledger/LedgerPrimitives';
import { DataTable } from '@/components/ui/DataTable';
import { EmptyState, ErrorBanner, SkeletonBlock } from '@/components/ui/Feedback';
import clsx from 'clsx';

function StatCard({
  label,
  value,
  unit,
  meta,
  loading,
}: {
  label: string;
  value: string;
  unit?: string;
  meta: string;
  loading?: boolean;
}) {
  return (
    <div className="ledger-card p-5 flex flex-col justify-between gap-3">
      <p className="text-[13px] font-normal text-[var(--text-secondary)]">{label}</p>
      {loading ? (
        <div className="flex flex-col gap-2">
          <SkeletonBlock className="h-7 w-32" />
          <SkeletonBlock className="h-4 w-40" />
        </div>
      ) : (
        <div>
          <p className="flex items-baseline gap-1.5 leading-none">
            <span className="font-mono-tabular text-[26px] font-medium tracking-[-0.01em] text-[var(--text-primary)]">
              {value}
            </span>
            {unit ? (
              <span className="text-[14px] font-normal text-[var(--text-secondary)]">
                {unit}
              </span>
            ) : null}
          </p>
          <p className="mt-2 text-[12px] leading-4 text-[var(--text-muted)]">{meta}</p>
        </div>
      )}
    </div>
  );
}

export function OverviewPage() {
  const navigate = useNavigate();
  const [chartDays, setChartDays] = useState<7 | 14 | 30>(7);

  const reconQuery = useQuery({
    queryKey: ['recon-recent', { days: 7, only_unresolved: true, limit: 50 }],
    queryFn: () =>
      callGetRecentReconciliationReport({
        days: 7,
        only_unresolved: true,
        limit: 50,
      }),
  });

  const unsettledQuery = useQuery({
    queryKey: ['unsettled', { include_samples: false }],
    queryFn: () => callGetUnsettledFunds({ include_samples: false }),
  });

  const settlementQuery = useQuery({
    queryKey: ['daily-settlements', { days: chartDays }],
    queryFn: () => callGetDailySettlements({ days: chartDays }),
  });

  const summary = reconQuery.data?.unresolved_summary;
  const criticalItems = useMemo(() => {
    const items = reconQuery.data?.unresolved_items ?? [];
    return items.slice(0, 5);
  }, [reconQuery.data]);

  const runColumns = useMemo<ColumnDef<ReconciliationRun, unknown>[]>(
    () => [
      {
        accessorKey: 'target_date',
        header: 'Tanggal',
        cell: ({ getValue }) => (
          <span className="font-mono-tabular text-[13px]">{String(getValue())}</span>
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
        id: 'open_count',
        header: 'Terbuka',
        meta: { align: 'right' },
        accessorFn: (row) =>
          row.pg_only_count + row.sys_only_count + row.amount_mismatch_count,
        cell: ({ getValue }) => {
          const n = Number(getValue());
          return (
            <span
              className={clsx(
                'font-mono-tabular',
                n > 0 ? 'font-medium text-[var(--sem-negative)]' : 'text-[var(--text-muted)]'
              )}
            >
              {formatNumber(n)}
            </span>
          );
        },
      },
      {
        accessorKey: 'pg_success_amount',
        header: 'Nominal Flip',
        meta: { align: 'right' },
        cell: ({ getValue }) => <RupiahAmount amount={Number(getValue())} />,
      },
    ],
    []
  );

  const firstError =
    reconQuery.error || unsettledQuery.error || settlementQuery.error;

  return (
    <div className="page-enter flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-medium leading-[1.15] tracking-[-0.015em] text-[var(--text-primary)]">
            Ringkasan operasional
          </h1>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            Posisi selisih rekonsiliasi, dana tertahan Flip, dan arus settlement harian
          </p>
        </div>
        <Link
          to="/search"
          className="text-[13px] font-medium text-[var(--accent)] hover:underline"
        >
          Investigasi transaksi
        </Link>
      </div>

      {firstError ? (
        <ErrorBanner
          message={firstError.message}
          onRetry={() => {
            void reconQuery.refetch();
            void unsettledQuery.refetch();
            void settlementQuery.refetch();
          }}
        />
      ) : null}

      {/* 4 Compact Stat Cards (numbers only, no sparklines or decorative icons) */}
      <section aria-label="Indikator utama" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard
          label="Selisih terbuka"
          loading={reconQuery.isLoading}
          value={formatNumber(summary?.total_count ?? 0)}
          unit="item"
          meta={`${formatNumber(summary?.critical_count ?? 0)} kritis, ${formatNumber(summary?.warning_count ?? 0)} peringatan`}
        />
        <StatCard
          label="Belum settled"
          loading={unsettledQuery.isLoading}
          value={formatRupiah(unsettledQuery.data?.summary.total_unsettled_amount_idr ?? 0)}
          meta={`${formatNumber(unsettledQuery.data?.summary.late_unsettled_count ?? 0)} transaksi lewat SLA`}
        />
        <StatCard
          label={`Cair bersih ${chartDays} hari`}
          loading={settlementQuery.isLoading}
          value={formatRupiah(settlementQuery.data?.grand_total_settlement_amount_idr ?? 0)}
          meta={`Fee ${formatRupiah(settlementQuery.data?.grand_total_settlement_fee_idr ?? 0)}`}
        />
        <StatCard
          label="Batas SLA settlement"
          loading={unsettledQuery.isLoading}
          value={String(unsettledQuery.data?.late_sla_business_days ?? 3)}
          unit="hari kerja"
          meta={
            unsettledQuery.data?.late_cutoff_date
              ? `Cutoff ≤ ${unsettledQuery.data.late_cutoff_date}`
              : 'Senin sampai Jumat'
          }
        />
      </section>

      {/* Asymmetric Middle Row: 2/3 Main Chart + 1/3 Critical Discrepancy List */}
      <section className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
        <div className="ledger-card p-5 xl:col-span-2 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                Settlement harian
              </h2>
              <p className="text-[12px] text-[var(--text-muted)]">
                Nominal cair bersih dan potongan fee per tanggal settlement WIB
              </p>
            </div>
            <div
              role="group"
              aria-label="Rentang hari grafik settlement"
              className="inline-flex shrink-0 rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-0.5"
            >
              {([7, 14, 30] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={chartDays === d}
                  aria-label={`Tampilkan ${d} hari terakhir`}
                  onClick={() => setChartDays(d)}
                  className={clsx(
                    'h-7 px-2.5 rounded-[6px] font-mono-tabular text-[12px] whitespace-nowrap cursor-pointer transition-colors duration-150',
                    chartDays === d
                      ? 'bg-[var(--bg-card)] text-[var(--text-primary)] font-medium shadow-[var(--shadow-sm)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  )}
                >
                  {d} hari
                </button>
              ))}
            </div>
          </div>

          {settlementQuery.isLoading ? (
            <SkeletonBlock className="h-[280px] w-full" />
          ) : (
            <DailySettlementChart days={settlementQuery.data?.daily_settlements ?? []} />
          )}
        </div>

        <div className="ledger-card p-5 flex flex-col">
          <div className="flex items-start justify-between gap-2 pb-3 border-b border-[var(--border-hairline)]">
            <div>
              <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                Selisih terbuka terbaru
              </h2>
              <DualStatusSealLegend className="mt-0.5" />
            </div>
            <Link
              to="/reconciliation"
              className="pt-0.5 text-[12px] font-medium text-[var(--accent)] hover:underline whitespace-nowrap"
            >
              Lihat semua
            </Link>
          </div>

          {reconQuery.isLoading ? (
            <div className="flex flex-col gap-3 py-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <SkeletonBlock key={i} className="h-11 w-full" />
              ))}
            </div>
          ) : criticalItems.length === 0 ? (
            <EmptyState
              title="Tidak ada selisih terbuka"
              description="Seluruh transaksi 7 hari terakhir cocok antara Flip dan ezMeterai."
            />
          ) : (
            <ul className="flex-1 divide-y divide-[var(--border-hairline)]">
              {criticalItems.map((item) => {
                const cat = getCategoryMeta(item.category);
                const ref = item.reference_id || item.link_id || item.pg_id || `#${item.id}`;
                const displayAmount = item.pg_amount ?? item.sys_amount ?? 0;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => navigate(`/search?q=${encodeURIComponent(ref)}`)}
                      className="w-full py-3 flex items-center justify-between gap-3 text-left transition-colors duration-150 hover:bg-[var(--bg-hover)] -mx-2 px-2 rounded-[var(--radius-control)] cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <DualStatusSeal pg={cat.pgDot} sys={cat.sysDot} label={cat.label} />
                        <div className="min-w-0">
                          <p className="font-mono-tabular text-[12px] font-medium text-[var(--text-primary)] truncate">
                            {ref}
                          </p>
                          <p className="text-[12px] text-[var(--text-muted)] truncate">
                            {cat.shortLabel} · {item.target_date || '—'}
                          </p>
                        </div>
                      </div>
                      <RupiahAmount
                        amount={displayAmount}
                        className="text-[12px] text-[var(--text-primary)] shrink-0"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* Bottom section: Recent reconciliation runs table */}
      <section className="ledger-card overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-4">
          <div>
            <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
              Run rekonsiliasi 7 hari terakhir
            </h2>
            <p className="text-[12px] text-[var(--text-muted)]">
              Pilih tanggal untuk memeriksa rincian item kritis dan peringatan
            </p>
          </div>
          <Link
            to="/reconciliation?tab=runs"
            className="text-[12px] font-medium text-[var(--accent)] hover:underline whitespace-nowrap"
          >
            Buka daftar run
          </Link>
        </div>

        {reconQuery.isLoading ? (
          <div className="p-5 flex flex-col gap-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <SkeletonBlock key={i} className="h-9 w-full" />
            ))}
          </div>
        ) : (
          <DataTable
            caption="Run rekonsiliasi 7 hari terakhir"
            data={reconQuery.data?.runs ?? []}
            columns={runColumns}
            onRowClick={(run) =>
              navigate(`/reconciliation?tab=runs&date=${encodeURIComponent(run.target_date)}`)
            }
            emptyState={
              <EmptyState
                title="Belum ada run rekonsiliasi"
                description="Jalankan rekonsiliasi harian pada menu Rekonsiliasi untuk membuat ringkasan."
              />
            }
          />
        )}
      </section>
    </div>
  );
}
