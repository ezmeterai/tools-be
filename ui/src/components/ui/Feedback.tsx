import type { ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';
import { Button } from './Button';

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <p className="text-[14px] font-medium text-[var(--text-primary)]">{title}</p>
      {description ? (
        <p className="mt-1 max-w-md text-[13px] leading-5 text-[var(--text-secondary)]">
          {description}
        </p>
      ) : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function ErrorBanner({
  title = 'Gagal memuat data',
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-start justify-between gap-3 rounded-[var(--radius-card)] border border-[var(--sem-negative)]/20 bg-[var(--sem-negative-bg)] px-4 py-3"
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center text-[var(--sem-negative)]">
          <AlertCircle size={16} strokeWidth={1.5} />
        </span>
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-[var(--sem-negative)]">{title}</p>
          <p className="mt-0.5 text-[13px] text-[var(--text-primary)] break-words">
            {message}
          </p>
        </div>
      </div>
      {onRetry ? (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Coba lagi
        </Button>
      ) : null}
    </div>
  );
}

export function SkeletonBlock({ className }: { className: string }) {
  return (
    <div
      aria-hidden="true"
      className={`rounded-[var(--radius-tag)] bg-[var(--bg-raised)] ${className}`}
    />
  );
}
