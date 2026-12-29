import { RefreshCw } from 'lucide-react';
import type {
  InvoiceReconciliationResult,
  LiveField,
  SearchTransactionItem,
} from '@/api/schemas';
import {
  formatDiagnosisSource,
  getDiagnosisMeta,
  getPaymentStatusTone,
} from '@/lib/diagnosis';
import { formatBankLabel, formatRupiah, formatTimestampWIB } from '@/lib/format';
import { Button } from '@/components/ui/Button';
import { DualStatusSeal } from './DualStatusSeal';
import { CodeBadge, CopyableId, RupiahAmount } from './LedgerPrimitives';

export interface ComparisonSlipProps {
  item: SearchTransactionItem;
  onVerifyInvoice?: (invoiceId: string) => void;
  isVerifying?: boolean;
  verifyResult?: InvoiceReconciliationResult | null;
  verifyError?: string | null;
}

function renderLiveSection(live: LiveField) {
  if (!live) return null;

  if (!Array.isArray(live)) {
    if ('skipped' in live) {
      return (
        <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-page)] px-5 py-3 text-[12px] text-[var(--text-secondary)]">
          Live Flip API dilewati: <span className="font-mono-tabular">{live.skipped}</span>
        </div>
      );
    }
    return (
      <div className="border-t border-[var(--border-hairline)] bg-[var(--sem-negative-bg)] px-5 py-3 text-[12px] text-[var(--sem-negative)]">
        Live Flip API gagal: {live.error}
      </div>
    );
  }

  return (
    <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-page)] px-5 py-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-[12px] font-medium text-[var(--text-secondary)]">
          Respons langsung Flip API ({live.length} baris)
        </p>
      </div>
      {live.length === 0 ? (
        <p className="text-[12px] text-[var(--text-muted)]">
          Tidak ada baris pembayaran pada endpoint live Flip API untuk link_id ini
        </p>
      ) : (
        <div className="table-scroll-region" tabIndex={0} role="region" aria-label="Respons live Flip API">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-[var(--border-hairline)]">
                <th className="py-1.5 pr-3 text-[12px] font-medium text-[var(--text-muted)]">PG ID</th>
                <th className="py-1.5 px-3 text-[12px] font-medium text-[var(--text-muted)]">Status</th>
                <th className="py-1.5 px-3 text-[12px] font-medium text-[var(--text-muted)] text-right">Nominal</th>
                <th className="py-1.5 px-3 text-[12px] font-medium text-[var(--text-muted)]">Settlement</th>
                <th className="py-1.5 pl-3 text-[12px] font-medium text-[var(--text-muted)]">Selesai</th>
              </tr>
            </thead>
            <tbody>
              {live.map((row) => (
                <tr key={row.id} className="border-b border-[var(--border-hairline)] last:border-b-0">
                  <td className="py-2 pr-3"><CopyableId value={row.id} /></td>
                  <td className="py-2 px-3">
                    <CodeBadge tone={getPaymentStatusTone(row.status)}>{row.status}</CodeBadge>
                  </td>
                  <td className="py-2 px-3 text-right"><RupiahAmount amount={row.amount} /></td>
                  <td className="py-2 px-3">
                    {row.settlement_status ? (
                      <CodeBadge tone={getPaymentStatusTone(row.settlement_status)}>
                        {row.settlement_status}
                      </CodeBadge>
                    ) : (
                      <span className="text-[12px] text-[var(--text-muted)]">—</span>
                    )}
                  </td>
                  <td className="py-2 pl-3 font-mono-tabular text-[12px] text-[var(--text-secondary)]">
                    {formatTimestampWIB(row.completed_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function FieldRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 border-b border-[var(--border-hairline)] last:border-b-0">
      <dt className="text-[12px] text-[var(--text-muted)] shrink-0">{label}</dt>
      <dd className="text-[13px] text-[var(--text-primary)] text-right min-w-0 truncate">
        {children}
      </dd>
    </div>
  );
}

/**
 * Moment 2: Slip Komparasi 2-Sisi (Flip ⇄ ezMeterai).
 */
export function ComparisonSlip({
  item,
  onVerifyInvoice,
  isVerifying = false,
  verifyResult,
  verifyError,
}: ComparisonSlipProps) {
  const diag = getDiagnosisMeta(item.diagnosis);
  const flipPrimary = item.flip.find((f) => f.status === 'SUCCESSFUL') ?? item.flip[0] ?? null;
  const sysPrimary = item.system.find((s) => s.status === 'paid') ?? item.system[0] ?? null;
  const targetInvoiceId =
    sysPrimary?.invoice_id || flipPrimary?.reference_id || item.query;

  return (
    <article className="ledger-card overflow-hidden">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-4">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <CopyableId value={item.query} className="text-[14px]" />
          <DualStatusSeal pg={diag.pgDot} sys={diag.sysDot} label={diag.label} />
          <CodeBadge tone={diag.tone}>{diag.code}</CodeBadge>
          {item.diagnosis_source ? (
            <span className="rounded-[var(--radius-tag)] bg-[var(--bg-raised)] px-2 py-0.5 text-[12px] text-[var(--text-secondary)]">
              {formatDiagnosisSource(item.diagnosis_source)}
            </span>
          ) : null}
        </div>
        {onVerifyInvoice && diag.canVerifyInvoice ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onVerifyInvoice(targetInvoiceId)}
            disabled={isVerifying}
          >
            <RefreshCw
              size={14}
              strokeWidth={1.5}
              className={isVerifying ? 'animate-spin' : undefined}
            />
            {isVerifying ? 'Memverifikasi' : 'Verifikasi & resolve invoice'}
          </Button>
        ) : null}
      </header>

      {/* Operational guidance strip */}
      <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-page)] px-5 py-2.5 text-[13px] text-[var(--text-secondary)]">
        <span className="font-medium text-[var(--text-primary)]">{diag.label}</span>
        {' — '}
        {diag.guidance}
      </div>

      {/* Inline verify feedback */}
      {verifyError ? (
        <div className="border-b border-[var(--border-hairline)] bg-[var(--sem-negative-bg)] px-5 py-2.5 text-[13px] text-[var(--sem-negative)]">
          Gagal memverifikasi {targetInvoiceId}: {verifyError}
        </div>
      ) : null}
      {verifyResult ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--border-hairline)] bg-[var(--accent-subtle)] px-5 py-2.5 text-[13px] text-[var(--text-primary)]">
          <span>Hasil verifikasi:</span>
          <CodeBadge
            tone={
              verifyResult.status === 'MATCHED'
                ? 'positive'
                : verifyResult.status === 'MISMATCH'
                  ? 'negative'
                  : 'neutral'
            }
          >
            {verifyResult.status}
          </CodeBadge>
          {typeof verifyResult.resolved_items_count === 'number' ? (
            <span className="text-[12px] text-[var(--text-secondary)]">
              {verifyResult.resolved_items_count} item terbuka di-resolve
              {verifyResult.affected_dates && verifyResult.affected_dates.length > 0
                ? ` (${verifyResult.affected_dates.join(', ')})`
                : ''}
            </span>
          ) : null}
          {verifyResult.live_checked ? (
            <span className="text-[12px] text-[var(--text-secondary)]">
              Live Flip diperiksa
            </span>
          ) : null}
        </div>
      ) : null}

      {/* Two-sided ledger body */}
      <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-hairline)]">
        {/* Left: Flip side */}
        <section className="px-5 py-4" aria-label="Sisi Flip">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-[13px] font-medium text-[var(--text-primary)]">
              Sisi Flip
            </h3>
            <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
              {item.flip.length} baris
            </span>
          </div>

          {flipPrimary ? (
            <dl>
              <FieldRow label="Status">
                <CodeBadge tone={getPaymentStatusTone(flipPrimary.status)}>
                  {flipPrimary.status}
                </CodeBadge>
              </FieldRow>
              <FieldRow label="Nominal">
                <RupiahAmount amount={flipPrimary.amount} />
              </FieldRow>
              <FieldRow label="Bank">
                <span className="font-mono-tabular text-[12px]">
                  {formatBankLabel(flipPrimary.bank)}
                </span>
              </FieldRow>
              <FieldRow label="PG ID">
                <CopyableId value={flipPrimary.id} />
              </FieldRow>
              <FieldRow label="Link ID">
                <CopyableId value={flipPrimary.link_id} />
              </FieldRow>
              <FieldRow label="Ref invoice">
                <CopyableId value={flipPrimary.reference_id} truncate />
              </FieldRow>
              <FieldRow label="Selesai (WIB)">
                <span className="font-mono-tabular text-[12px]">
                  {formatTimestampWIB(flipPrimary.completed_at)}
                </span>
              </FieldRow>
              <FieldRow label="Settlement">
                <span className="inline-flex items-center gap-1.5">
                  <CodeBadge tone={getPaymentStatusTone(flipPrimary.settlement_status)}>
                    {flipPrimary.settlement_status || 'Unsettled'}
                  </CodeBadge>
                  <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
                    {flipPrimary.settlement_date || '—'}
                  </span>
                </span>
              </FieldRow>
            </dl>
          ) : (
            <p className="py-4 text-[13px] text-[var(--text-muted)]">
              Tidak ada transaksi pada mirror Flip
            </p>
          )}
        </section>

        {/* Right: ezMeterai side */}
        <section className="px-5 py-4" aria-label="Sisi ezMeterai">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-[13px] font-medium text-[var(--text-primary)]">
              Sisi ezMeterai
            </h3>
            <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
              {item.system.length} order
            </span>
          </div>

          {sysPrimary ? (
            <dl>
              <FieldRow label="Status">
                <CodeBadge tone={getPaymentStatusTone(sysPrimary.status)}>
                  {sysPrimary.status}
                </CodeBadge>
              </FieldRow>
              <FieldRow label="Total">
                <span>
                  <RupiahAmount amount={sysPrimary.total} />{' '}
                  <span className="text-[12px] text-[var(--text-muted)]">
                    (fee {formatRupiah(sysPrimary.fee)})
                  </span>
                </span>
              </FieldRow>
              <FieldRow label="Channel">
                <span className="text-[12px] text-[var(--text-primary)]">
                  {sysPrimary.channel || '—'}{' '}
                  <span className="font-mono-tabular text-[var(--text-muted)]">
                    ({sysPrimary.provider || 'none'})
                  </span>
                </span>
              </FieldRow>
              <FieldRow label="Order ID">
                <span className="font-mono-tabular text-[12px]">
                  {sysPrimary.order_id}
                </span>
              </FieldRow>
              <FieldRow label="Invoice ID">
                <CopyableId value={sysPrimary.invoice_id} truncate />
              </FieldRow>
              <FieldRow label="Link ID">
                <CopyableId value={sysPrimary.link_id} />
              </FieldRow>
              <FieldRow label="Dibayar (WIB)">
                <span className="font-mono-tabular text-[12px]">
                  {formatTimestampWIB(sysPrimary.paid_at)}
                </span>
              </FieldRow>
              <FieldRow label="Dibuat (WIB)">
                <span className="font-mono-tabular text-[12px]">
                  {formatTimestampWIB(sysPrimary.created_at)}
                </span>
              </FieldRow>
            </dl>
          ) : (
            <p className="py-4 text-[13px] text-[var(--text-muted)]">
              Tidak ada order pada database ezMeterai
            </p>
          )}
        </section>
      </div>

      {/* Conditional live Flip API section */}
      {renderLiveSection(item.live)}
    </article>
  );
}
