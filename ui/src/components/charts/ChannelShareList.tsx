import type { UnsettledBankItem } from '@/api/schemas';
import { formatBankLabel, formatNumber, formatRupiah } from '@/lib/format';

export function ChannelShareList({
  items,
  totalAmount,
}: {
  items: UnsettledBankItem[];
  totalAmount: number;
}) {
  if (items.length === 0) {
    return (
      <p className="py-6 text-[13px] text-[var(--text-muted)]">
        Tidak ada komposisi channel
      </p>
    );
  }

  const denominator = totalAmount > 0 ? totalAmount : items.reduce((s, i) => s + i.amount_idr, 0);

  return (
    <ul className="flex flex-col gap-3">
      {items.map((item, idx) => {
        const pct = denominator > 0 ? (item.amount_idr / denominator) * 100 : 0;
        const barWidth = Math.max(2, Math.min(100, pct));
        return (
          <li key={item.sender_bank} className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between gap-2 text-[13px]">
              <span className="font-medium text-[var(--text-primary)] truncate">
                {formatBankLabel(item.sender_bank)}
              </span>
              <span className="font-mono-tabular text-[12px] text-[var(--text-primary)] shrink-0">
                {formatRupiah(item.amount_idr)}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <div className="h-1.5 flex-1 overflow-hidden rounded-[3px] bg-[var(--bg-raised)]">
                <div
                  className="h-full rounded-[3px]"
                  style={{
                    width: `${barWidth}%`,
                    backgroundColor: idx === 0 ? 'var(--accent)' : 'var(--text-muted)',
                    opacity: idx === 0 ? 1 : 0.45,
                  }}
                />
              </div>
              <span className="font-mono-tabular text-[11px] text-[var(--text-muted)] w-14 text-right shrink-0">
                {pct.toFixed(1)}%
              </span>
            </div>
            <p className="text-[12px] text-[var(--text-muted)] font-mono-tabular">
              {formatNumber(item.count)} transaksi
            </p>
          </li>
        );
      })}
    </ul>
  );
}
