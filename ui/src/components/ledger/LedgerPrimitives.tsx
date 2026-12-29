import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import clsx from 'clsx';
import { formatRupiah } from '@/lib/format';
import type { SemanticTone } from '@/lib/diagnosis';

export function RupiahAmount({
  amount,
  className,
}: {
  amount: number | null | undefined;
  className?: string;
}) {
  return (
    <span className={clsx('font-mono-tabular whitespace-nowrap', className)}>
      {formatRupiah(amount)}
    </span>
  );
}

const toneClasses: Record<SemanticTone, string> = {
  positive: 'text-[var(--sem-positive)] bg-[var(--sem-positive-bg)]',
  negative: 'text-[var(--sem-negative)] bg-[var(--sem-negative-bg)]',
  warning: 'text-[var(--sem-warning)] bg-[var(--sem-warning-bg)]',
  neutral: 'text-[var(--text-secondary)] bg-[var(--sem-neutral-bg)]',
};

export function CodeBadge({
  children,
  tone = 'neutral',
  className,
}: {
  children: string;
  tone?: SemanticTone;
  className?: string;
}) {
  return (
    <span
      className={clsx(
        'inline-flex items-center rounded-[var(--radius-tag)] px-1.5 py-0.5',
        'font-mono-tabular text-[11px] font-medium leading-4 whitespace-nowrap',
        toneClasses[tone],
        className
      )}
    >
      {children}
    </span>
  );
}

export function CopyableId({
  value,
  className,
  truncate = false,
}: {
  value: string | null | undefined;
  className?: string;
  truncate?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  if (!value) {
    return <span className="font-mono-tabular text-[var(--text-muted)]">—</span>;
  }

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API can be unavailable in restricted contexts; keep UI quiet.
    }
  };

  return (
    <span className={clsx('inline-flex items-center gap-1 min-w-0', className)}>
      <span
        className={clsx(
          'font-mono-tabular text-[12px] text-[var(--text-primary)]',
          truncate && 'truncate max-w-[180px]'
        )}
        title={value}
      >
        {value}
      </span>
      <button
        type="button"
        onClick={handleCopy}
        aria-label={copied ? `Disalin ${value}` : `Salin ${value}`}
        title={copied ? 'Disalin' : 'Salin'}
        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
      >
        {copied ? (
          <Check size={12} strokeWidth={1.75} className="text-[var(--sem-positive)]" />
        ) : (
          <Copy size={12} strokeWidth={1.5} />
        )}
      </button>
    </span>
  );
}
