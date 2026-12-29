import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import clsx from 'clsx';
import { callRunReconciliation, callSearchTransaction } from '@/api/client';
import type {
  InvoiceReconciliationResult,
  SearchTransactionItem,
} from '@/api/schemas';
import { ComparisonSlip } from '@/components/ledger/ComparisonSlip';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorBanner, SkeletonBlock } from '@/components/ui/Feedback';

function parseBatchQueries(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\s,;]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

export function SearchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();

  const initialQ = searchParams.get('q') ?? '';
  const initialLive = searchParams.get('live') === '1';

  const [mode, setMode] = useState<'single' | 'batch'>('single');
  const [singleQuery, setSingleQuery] = useState(initialQ);
  const [batchText, setBatchText] = useState('');
  const [liveCheck, setLiveCheck] = useState(initialLive);
  const [formError, setFormError] = useState<string | null>(null);
  const [verifyMap, setVerifyMap] = useState<
    Record<string, { result?: InvoiceReconciliationResult; error?: string }>
  >({});
  const [verifyingId, setVerifyingId] = useState<string | null>(null);

  const batchList = useMemo(() => parseBatchQueries(batchText), [batchText]);

  const searchMutation = useMutation({
    mutationFn: callSearchTransaction,
  });

  const verifyMutation = useMutation({
    mutationFn: async (invoiceId: string) => {
      const res = await callRunReconciliation({ invoice_id: invoiceId });
      if ('results' in res && Array.isArray(res.results)) {
        return res.results[0] as InvoiceReconciliationResult;
      }
      return res as InvoiceReconciliationResult;
    },
    onMutate: (invoiceId) => {
      setVerifyingId(invoiceId);
    },
    onSuccess: (result, invoiceId) => {
      setVerifyMap((prev) => ({ ...prev, [invoiceId]: { result } }));
      void queryClient.invalidateQueries({ queryKey: ['recon-recent'] });
      void queryClient.invalidateQueries({ queryKey: ['recon-open-count'] });
    },
    onError: (err, invoiceId) => {
      setVerifyMap((prev) => ({
        ...prev,
        [invoiceId]: {
          error: err instanceof Error ? err.message : 'Verifikasi gagal',
        },
      }));
    },
    onSettled: () => {
      setVerifyingId(null);
    },
  });

  // Auto-run if arriving with ?q=...
  useEffect(() => {
    const q = searchParams.get('q')?.trim();
    const live = searchParams.get('live') === '1';
    if (q && q.length >= 3) {
      setSingleQuery(q);
      setLiveCheck(live);
      setMode('single');
      setVerifyMap({});
      searchMutation.mutate({ query: q, live_check: live });
    }
    // Only react when URL query string changes intentionally
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setVerifyMap({});

    if (mode === 'single') {
      const trimmed = singleQuery.trim();
      if (trimmed.length < 3) {
        setFormError('Masukkan identifier minimal 3 karakter');
        return;
      }
      setSearchParams({ q: trimmed, ...(liveCheck ? { live: '1' } : {}) });
      searchMutation.mutate({ query: trimmed, live_check: liveCheck });
      return;
    }

    if (batchList.length === 0) {
      setFormError('Masukkan minimal 1 identifier transaksi');
      return;
    }
    if (batchList.length > 25) {
      setFormError('Maksimal 25 identifier unik per pencarian batch');
      return;
    }
    const tooShort = batchList.find((q) => q.length < 3);
    if (tooShort) {
      setFormError(`Identifier '${tooShort}' terlalu pendek (minimal 3 karakter)`);
      return;
    }
    searchMutation.mutate({ queries: batchList, live_check: liveCheck });
  };

  const results: SearchTransactionItem[] = searchMutation.data ?? [];

  return (
    <div className="page-enter flex flex-col gap-6">
      <div>
        <h1 className="text-[28px] font-medium leading-[1.15] tracking-[-0.015em] text-[var(--text-primary)]">
          Cari & investigasi transaksi
        </h1>
        <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
          Periksa kecocokan dua sisi antara mirror Flip, database ezMeterai, dan opsional live Flip API
        </p>
      </div>

      {/* Search card */}
      <form onSubmit={handleSubmit} className="ledger-card p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="group"
            aria-label="Mode pencarian"
            className="inline-flex rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-0.5"
          >
            <button
              type="button"
              onClick={() => setMode('single')}
              className={clsx(
                'h-7 px-3 rounded-[6px] text-[12px] cursor-pointer transition-colors duration-150',
                mode === 'single'
                  ? 'bg-[var(--bg-card)] text-[var(--text-primary)] font-medium shadow-[var(--shadow-sm)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              )}
            >
              Tunggal
            </button>
            <button
              type="button"
              onClick={() => setMode('batch')}
              className={clsx(
                'h-7 px-3 rounded-[6px] text-[12px] cursor-pointer transition-colors duration-150',
                mode === 'batch'
                  ? 'bg-[var(--bg-card)] text-[var(--text-primary)] font-medium shadow-[var(--shadow-sm)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              )}
            >
              Batch (maks 25)
            </button>
          </div>

          <label className="inline-flex items-center gap-2 text-[13px] text-[var(--text-secondary)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={liveCheck}
              onChange={(e) => setLiveCheck(e.target.checked)}
              className="ledger-checkbox"
            />
            <span>
              Cek langsung ke Flip API (<span className="font-mono-tabular text-[12px]">live_check</span>)
            </span>
          </label>
        </div>

        {mode === 'single' ? (
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]">
                <Search size={16} strokeWidth={1.5} />
              </span>
              <input
                id="tx-search-input"
                type="search"
                value={singleQuery}
                onChange={(e) => setSingleQuery(e.target.value)}
                placeholder="Cari invoice, PGPWF, atau link_id"
                className="ledger-input w-full pl-9 pr-12 font-mono-tabular"
              />
              <kbd className="ledger-keycap pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 hidden sm:inline-flex">
                /
              </kbd>
            </div>
            <Button type="submit" variant="primary" disabled={searchMutation.isPending}>
              {searchMutation.isPending ? 'Mencari' : 'Cari transaksi'}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <textarea
              id="tx-search-input"
              rows={4}
              value={batchText}
              onChange={(e) => setBatchText(e.target.value)}
              placeholder="Tempel hingga 25 identifier, pisahkan dengan baris baru atau koma"
              className="ledger-textarea w-full font-mono-tabular"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className={clsx(
                  'font-mono-tabular text-[12px]',
                  batchList.length > 25 ? 'text-[var(--sem-negative)]' : 'text-[var(--text-muted)]'
                )}
              >
                {batchList.length} / 25 identifier unik
              </span>
              <Button type="submit" variant="primary" disabled={searchMutation.isPending}>
                {searchMutation.isPending ? 'Mencari' : 'Cari batch'}
              </Button>
            </div>
          </div>
        )}

        {liveCheck ? (
          <p className="text-[12px] text-[var(--text-muted)]">
            Pengecekan live memanggil Flip API per link_id unik sehingga menambah latensi 1–3 detik.
          </p>
        ) : null}

        {formError ? (
          <p role="alert" className="text-[13px] text-[var(--sem-negative)]">
            {formError}
          </p>
        ) : null}
      </form>

      {/* Error */}
      {searchMutation.error ? (
        <ErrorBanner
          title="Pencarian gagal"
          message={searchMutation.error.message}
        />
      ) : null}

      {/* Results */}
      {searchMutation.isPending ? (
        <div className="flex flex-col gap-4">
          <SkeletonBlock className="h-[280px] w-full rounded-[var(--radius-card)]" />
        </div>
      ) : searchMutation.isSuccess && results.length === 0 ? (
        <div className="ledger-card">
          <EmptyState
            title="Transaksi tidak ditemukan"
            description="Periksa kembali penulisan invoice, PGPWF, atau link_id yang dicari."
          />
        </div>
      ) : results.length > 0 ? (
        <section className="flex flex-col gap-4" aria-label="Hasil pencarian transaksi">
          <div className="flex items-center justify-between">
            <h2 className="text-[14px] font-medium text-[var(--text-primary)]">
              Hasil pemeriksaan ({results.length})
            </h2>
          </div>
          {results.map((item) => {
            const flipPrimary =
              item.flip.find((f) => f.status === 'SUCCESSFUL') ?? item.flip[0];
            const sysPrimary =
              item.system.find((s) => s.status === 'paid') ?? item.system[0];
            const invoiceKey =
              sysPrimary?.invoice_id || flipPrimary?.reference_id || item.query;
            const verifyState = verifyMap[invoiceKey];

            return (
              <ComparisonSlip
                key={item.query}
                item={item}
                onVerifyInvoice={(inv) => verifyMutation.mutate(inv)}
                isVerifying={verifyingId === invoiceKey}
                verifyResult={verifyState?.result ?? null}
                verifyError={verifyState?.error ?? null}
              />
            );
          })}
        </section>
      ) : (
        <div className="ledger-card">
          <EmptyState
            title="Belum ada pencarian"
            description="Masukkan invoice ID (mis. INV...), Flip payment ID (PGPWF...), link_id, atau reference number untuk membuka slip perbandingan dua sisi."
          />
        </div>
      )}
    </div>
  );
}
