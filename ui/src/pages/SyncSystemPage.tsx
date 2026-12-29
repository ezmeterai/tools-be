import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import clsx from 'clsx';
import {
  callSyncTransactions,
  fetchHealth,
  fetchMeta,
} from '@/api/client';
import type { SyncTransactionsOutput, SyncTransactionsParams } from '@/api/schemas';
import {
  addDaysYMD,
  formatNumber,
  formatTimestampWIB,
  getTodayWIB,
  spanDaysInclusive,
} from '@/lib/format';
import { CodeBadge } from '@/components/ledger/LedgerPrimitives';
import { Button } from '@/components/ui/Button';
import { ErrorBanner, SkeletonBlock } from '@/components/ui/Feedback';
import { ModalDialog } from '@/components/ui/ModalDialog';

type SyncPreset = '2d' | '1d' | 'custom';

export function SyncSystemPage() {
  const todayWIB = useMemo(() => getTodayWIB(), []);
  const [preset, setPreset] = useState<SyncPreset>('2d');
  const [customStart, setCustomStart] = useState(() => addDaysYMD(todayWIB, -2));
  const [customEnd, setCustomEnd] = useState(todayWIB);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [startPage, setStartPage] = useState<string>('');
  const [maxPages, setMaxPages] = useState<number>(20);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pendingParams, setPendingParams] = useState<SyncTransactionsParams | null>(null);
  const [sessionRuns, setSessionRuns] = useState<SyncTransactionsOutput[]>([]);

  const healthQuery = useQuery({
    queryKey: ['health'],
    queryFn: fetchHealth,
    staleTime: 15_000,
  });

  const metaQuery = useQuery({
    queryKey: ['meta'],
    queryFn: fetchMeta,
    staleTime: 60_000,
  });

  const syncMutation = useMutation({
    mutationFn: callSyncTransactions,
    onSuccess: (result) => {
      setSessionRuns((prev) => [result, ...prev]);
      setConfirmOpen(false);
      setPendingParams(null);
    },
  });

  const buildParams = (): { params?: SyncTransactionsParams; error?: string; needsConfirm?: boolean } => {
    const safeMaxPages = Math.trunc(maxPages);
    if (!Number.isFinite(safeMaxPages) || safeMaxPages < 1 || safeMaxPages > 100) {
      return { error: 'max_pages harus antara 1 sampai 100' };
    }
    const parsedStartPage = startPage.trim() === '' ? undefined : Number(startPage);
    if (
      parsedStartPage !== undefined &&
      (!Number.isInteger(parsedStartPage) || parsedStartPage < 1)
    ) {
      return { error: 'start_page harus berupa bilangan bulat ≥ 1' };
    }

    if (preset === '1d') {
      return {
        params: { days: 1, start_page: parsedStartPage, max_pages: safeMaxPages },
      };
    }
    if (preset === '2d') {
      return {
        params: { days: 2, start_page: parsedStartPage, max_pages: safeMaxPages },
      };
    }
    if (!customStart || !customEnd) {
      return { error: 'Lengkapi tanggal awal dan tanggal akhir' };
    }
    if (customStart > customEnd) {
      return { error: 'Tanggal awal tidak boleh lebih besar dari tanggal akhir' };
    }
    const span = spanDaysInclusive(customStart, customEnd);
    if (span > 7) {
      return { error: 'Rentang maksimal per panggilan sync_transactions adalah 7 hari' };
    }
    return {
      params: {
        start_date: customStart,
        end_date: customEnd,
        start_page: parsedStartPage,
        max_pages: safeMaxPages,
      },
      needsConfirm: span > 2,
    };
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const built = buildParams();
    if (built.error || !built.params) {
      setFormError(built.error ?? 'Parameter tidak valid');
      return;
    }
    if (built.needsConfirm) {
      setPendingParams(built.params);
      setConfirmOpen(true);
      return;
    }
    syncMutation.mutate(built.params);
  };

  const handleContinueNextPage = (run: SyncTransactionsOutput) => {
    if (!run.next_page) return;
    setFormError(null);
    syncMutation.mutate({
      start_date: run.startDate,
      end_date: run.endDate,
      start_page: run.next_page,
      max_pages: Math.min(100, Math.max(1, Math.trunc(maxPages))),
    });
  };

  const latestRun = sessionRuns[0] ?? null;

  return (
    <div className="page-enter flex flex-col gap-6">
      <div>
        <h1 className="text-[28px] font-medium leading-[1.15] tracking-[-0.015em] text-[var(--text-primary)]">
          Sinkronisasi & status sistem
        </h1>
        <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
          Tarik pembaruan transaksi dari Flip API ke mirror database dan pantau kesehatan layanan mcp-go
        </p>
      </div>

      {/* Asymmetric 2/3 + 1/3 layout */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-start">
        {/* Left: Sync trigger + execution cards */}
        <div className="xl:col-span-2 flex flex-col gap-4">
          <form onSubmit={handleSubmit} className="ledger-card p-5 flex flex-col gap-4">
            <div>
              <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                Sinkronisasi transaksi Flip
              </h2>
              <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                Default max_pages = 20 agar selesai aman sebelum batas timeout proxy. Gunakan tombol lanjut jika hasil parsial.
              </p>
            </div>

            <div className="flex flex-wrap gap-2" role="group" aria-label="Preset rentang sinkronisasi">
              {(
                [
                  { id: '2d', label: '2 hari terakhir' },
                  { id: '1d', label: 'Hari ini saja' },
                  { id: 'custom', label: 'Rentang kustom (maks 7 hari)' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setPreset(item.id)}
                  className={clsx(
                    'h-9 px-3 rounded-[var(--radius-control)] border text-[13px] cursor-pointer transition-colors duration-150',
                    preset === item.id
                      ? 'border-[var(--accent)] bg-[var(--accent-subtle)] text-[var(--text-primary)] font-medium'
                      : 'border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {preset === 'custom' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-lg">
                <label className="flex flex-col gap-1.5 text-[13px] text-[var(--text-secondary)]">
                  <span>Tanggal awal (WIB)</span>
                  <input
                    type="date"
                    value={customStart}
                    onChange={(e) => setCustomStart(e.target.value)}
                    className="ledger-input font-mono-tabular"
                  />
                </label>
                <label className="flex flex-col gap-1.5 text-[13px] text-[var(--text-secondary)]">
                  <span>Tanggal akhir (WIB)</span>
                  <input
                    type="date"
                    value={customEnd}
                    onChange={(e) => setCustomEnd(e.target.value)}
                    className="ledger-input font-mono-tabular"
                  />
                </label>
              </div>
            ) : null}

            {/* Collapsible pagination options */}
            <div className="border-t border-[var(--border-hairline)] pt-3">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                aria-expanded={showAdvanced}
              >
                {showAdvanced ? (
                  <ChevronDown size={15} strokeWidth={1.5} />
                ) : (
                  <ChevronRight size={15} strokeWidth={1.5} />
                )}
                Pengaturan paginasi
              </button>

              {showAdvanced ? (
                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-lg">
                  <label className="flex flex-col gap-1.5 text-[13px] text-[var(--text-secondary)]">
                    <span>start_page (opsional)</span>
                    <input
                      type="number"
                      min={1}
                      value={startPage}
                      onChange={(e) => setStartPage(e.target.value)}
                      placeholder="Otomatis"
                      className="ledger-input font-mono-tabular"
                    />
                  </label>
                  <label className="flex flex-col gap-1.5 text-[13px] text-[var(--text-secondary)]">
                    <span>max_pages (1–100)</span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={maxPages}
                      onChange={(e) => setMaxPages(Number(e.target.value))}
                      className="ledger-input font-mono-tabular"
                    />
                  </label>
                </div>
              ) : null}
            </div>

            {formError ? (
              <p role="alert" className="text-[13px] text-[var(--sem-negative)]">
                {formError}
              </p>
            ) : null}

            {syncMutation.error ? (
              <ErrorBanner
                title="Sinkronisasi gagal"
                message={syncMutation.error.message}
              />
            ) : null}

            <div className="flex items-center gap-3">
              <Button type="submit" variant="primary" disabled={syncMutation.isPending}>
                <RefreshCw
                  size={14}
                  strokeWidth={1.5}
                  className={syncMutation.isPending ? 'animate-spin' : undefined}
                />
                {syncMutation.isPending ? 'Menarik data Flip' : 'Jalankan sinkronisasi'}
              </Button>
            </div>
          </form>

          {/* Latest execution result */}
          {latestRun ? (
            <section className="ledger-card p-5 flex flex-col gap-4" aria-label="Hasil sinkronisasi terbaru">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
                <div className="flex items-center gap-2.5">
                  <h3 className="text-[15px] font-medium text-[var(--text-primary)]">
                    Run <span className="font-mono-tabular">#{latestRun.runId}</span>
                  </h3>
                  <CodeBadge tone={latestRun.done ? 'positive' : 'warning'}>
                    {latestRun.done ? 'Selesai' : 'Parsial'}
                  </CodeBadge>
                </div>
                <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
                  {latestRun.startDate} s/d {latestRun.endDate}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div>
                  <p className="text-[12px] text-[var(--text-muted)]">Halaman ditarik</p>
                  <p className="mt-1 font-mono-tabular text-[18px] font-medium text-[var(--text-primary)]">
                    {formatNumber(latestRun.pagesFetched)} / {formatNumber(latestRun.totalPageReported)}
                  </p>
                </div>
                <div>
                  <p className="text-[12px] text-[var(--text-muted)]">Record upsert</p>
                  <p className="mt-1 font-mono-tabular text-[18px] font-medium text-[var(--text-primary)]">
                    {formatNumber(latestRun.recordsUpserted)}
                  </p>
                </div>
                <div>
                  <p className="text-[12px] text-[var(--text-muted)]">Total data Flip</p>
                  <p className="mt-1 font-mono-tabular text-[18px] font-medium text-[var(--text-primary)]">
                    {formatNumber(latestRun.totalDataReported)}
                  </p>
                </div>
                <div>
                  <p className="text-[12px] text-[var(--text-muted)]">Halaman terakhir</p>
                  <p className="mt-1 font-mono-tabular text-[18px] font-medium text-[var(--text-primary)]">
                    {formatNumber(latestRun.lastPage)}
                  </p>
                </div>
              </div>

              {!latestRun.done && latestRun.next_page ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] border border-[var(--sem-warning)]/25 bg-[var(--sem-warning-bg)] px-4 py-3">
                  <p className="text-[13px] text-[var(--text-primary)]">
                    Penarikan berhenti karena batas halaman. Lanjutkan mulai halaman{' '}
                    <span className="font-mono-tabular font-medium">{latestRun.next_page}</span>.
                  </p>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={syncMutation.isPending}
                    onClick={() => handleContinueNextPage(latestRun)}
                  >
                    Lanjutkan dari halaman {latestRun.next_page}
                  </Button>
                </div>
              ) : null}
            </section>
          ) : null}

          {/* Session history */}
          {sessionRuns.length > 1 ? (
            <section className="ledger-card overflow-hidden">
              <div className="border-b border-[var(--border-hairline)] px-5 py-3">
                <h3 className="text-[14px] font-medium text-[var(--text-primary)]">
                  Riwayat sesi ini
                </h3>
              </div>
              <div className="table-scroll-region" tabIndex={0} role="region" aria-label="Riwayat sinkronisasi sesi">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)]">
                      <th className="h-9 px-4 text-[12px] font-medium text-[var(--text-muted)]">Run ID</th>
                      <th className="h-9 px-4 text-[12px] font-medium text-[var(--text-muted)]">Rentang</th>
                      <th className="h-9 px-4 text-[12px] font-medium text-[var(--text-muted)] text-right">Halaman</th>
                      <th className="h-9 px-4 text-[12px] font-medium text-[var(--text-muted)] text-right">Upsert</th>
                      <th className="h-9 px-4 text-[12px] font-medium text-[var(--text-muted)]">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sessionRuns.map((run, idx) => (
                      <tr key={`${run.runId}-${idx}`} className="h-10 border-b border-[var(--border-hairline)] last:border-b-0">
                        <td className="px-4 font-mono-tabular text-[12px]">#{run.runId}</td>
                        <td className="px-4 font-mono-tabular text-[12px] text-[var(--text-secondary)]">
                          {run.startDate} – {run.endDate}
                        </td>
                        <td className="px-4 font-mono-tabular text-[12px] text-right">
                          {run.pagesFetched} / {run.totalPageReported}
                        </td>
                        <td className="px-4 font-mono-tabular text-[12px] text-right">
                          {formatNumber(run.recordsUpserted)}
                        </td>
                        <td className="px-4">
                          <CodeBadge tone={run.done ? 'positive' : 'warning'}>
                            {run.done ? 'Selesai' : 'Parsial'}
                          </CodeBadge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}
        </div>

        {/* Right: Health + MCP metadata + Cron note */}
        <div className="flex flex-col gap-4">
          <section className="ledger-card p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                Kesehatan server
              </h2>
              <Button
                variant="ghost"
                size="sm"
                className="-mr-3"
                onClick={() => {
                  void healthQuery.refetch();
                  void metaQuery.refetch();
                }}
              >
                Cek ulang
              </Button>
            </div>

            {healthQuery.isLoading ? (
              <SkeletonBlock className="h-24 w-full" />
            ) : healthQuery.error ? (
              <ErrorBanner title="Tidak terjangkau" message={healthQuery.error.message} />
            ) : healthQuery.data ? (
              <dl className="flex flex-col gap-2 text-[13px] border-t border-[var(--border-hairline)] pt-3">
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-muted)]">Status</dt>
                  <dd>
                    <CodeBadge tone={healthQuery.data.ok ? 'positive' : 'negative'}>
                      {healthQuery.data.ok ? 'OK' : 'DOWN'}
                    </CodeBadge>
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-muted)]">Service</dt>
                  <dd className="font-mono-tabular text-[12px]">{healthQuery.data.service}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-muted)]">Environment</dt>
                  <dd className="font-mono-tabular text-[12px]">{healthQuery.data.environment || '—'}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-muted)]">Mode</dt>
                  <dd className="font-mono-tabular text-[12px]">{healthQuery.data.mode || '—'}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-muted)]">Waktu (WIB)</dt>
                  <dd className="font-mono-tabular text-[12px]">
                    {formatTimestampWIB(healthQuery.data.timestamp)}
                  </dd>
                </div>
              </dl>
            ) : null}
          </section>

          <section className="ledger-card p-5 flex flex-col gap-3">
            <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
              Metadata MCP
            </h2>
            {metaQuery.isLoading ? (
              <SkeletonBlock className="h-28 w-full" />
            ) : metaQuery.error ? (
              <ErrorBanner title="Gagal memuat metadata" message={metaQuery.error.message} />
            ) : metaQuery.data ? (
              <div className="flex flex-col gap-3 border-t border-[var(--border-hairline)] pt-3">
                <dl className="flex flex-col gap-2 text-[13px]">
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">Server</dt>
                    <dd className="font-mono-tabular text-[12px]">{metaQuery.data.service}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">Versi</dt>
                    <dd className="font-mono-tabular text-[12px]">{metaQuery.data.version}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">Protokol</dt>
                    <dd className="font-mono-tabular text-[12px]">{metaQuery.data.protocolVersion}</dd>
                  </div>
                </dl>
                <div>
                  <p className="mb-2 text-[12px] text-[var(--text-muted)]">
                    Tool aktif ({metaQuery.data.tools.length})
                  </p>
                  <ul className="flex flex-wrap gap-1.5">
                    {metaQuery.data.tools.map((t) => (
                      <li key={t}>
                        <CodeBadge tone="neutral">{t}</CodeBadge>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : null}
          </section>

          <section className="ledger-card p-5">
            <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
              Jadwal cron internal
            </h2>
            <p className="mt-2 text-[13px] leading-5 text-[var(--text-secondary)]">
              Scheduler internal layanan mcp-go berjalan setiap pukul{' '}
              <span className="font-mono-tabular text-[var(--text-primary)]">01:00 WIB</span>{' '}
              untuk rolling sync lalu rekonsiliasi harian{' '}
              <span className="whitespace-nowrap">H-1</span> dengan alert EasyWA saat ditemukan status{' '}
              <span className="font-mono-tabular">MISMATCH</span>.
            </p>
            <p className="mt-2 text-[12px] leading-5 text-[var(--text-muted)]">
              Riwayat tabel sync_runs sebelumnya belum diekspos di MVP zero-touch backend Go; daftar di atas hanya mencatat eksekusi sesi ini.
            </p>
          </section>
        </div>
      </div>

      {/* Confirmation modal for ranges > 2 days */}
      <ModalDialog
        open={confirmOpen}
        onClose={() => {
          setConfirmOpen(false);
          setPendingParams(null);
        }}
        title="Konfirmasi sinkronisasi rentang lebar"
        description={`Penarikan transaksi dari ${customStart} sampai ${customEnd} dapat memakan beberapa puluh detik tergantung jumlah halaman Flip API.`}
        footer={
          <>
            <Button
              variant="secondary"
              autoFocus
              onClick={() => {
                setConfirmOpen(false);
                setPendingParams(null);
              }}
            >
              Batal
            </Button>
            <Button
              variant="primary"
              disabled={syncMutation.isPending || !pendingParams}
              onClick={() => {
                if (pendingParams) syncMutation.mutate(pendingParams);
              }}
            >
              Jalankan sinkronisasi
            </Button>
          </>
        }
      >
        <p className="text-[13px] leading-5 text-[var(--text-secondary)]">
          Jika respons berhenti sebelum selesai (<span className="font-mono-tabular">done=false</span>), gunakan tombol lanjut dari halaman berikutnya agar tidak terjadi timeout proxy.
        </p>
      </ModalDialog>
    </div>
  );
}
