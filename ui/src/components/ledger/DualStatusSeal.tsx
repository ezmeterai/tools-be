import clsx from 'clsx';
import type { SealDotState } from '@/lib/diagnosis';

export interface DualStatusSealProps {
  pg: SealDotState;
  sys: SealDotState;
  label?: string;
}

const dotColorMap: Record<SealDotState, string> = {
  ok: 'var(--sem-positive)',
  err: 'var(--sem-negative)',
  warn: 'var(--sem-warning)',
  none: 'transparent',
};

const dotStrokeMap: Record<SealDotState, string> = {
  ok: 'var(--sem-positive)',
  err: 'var(--sem-negative)',
  warn: 'var(--sem-warning)',
  none: 'var(--text-muted)',
};

const dotLabelMap: Record<SealDotState, string> = {
  ok: 'sesuai',
  err: 'gagal atau tidak cocok',
  warn: 'perlu perhatian',
  none: 'tidak ditemukan',
};

/**
 * Signature element: Segel Status 2-Sisi (PG ⇄ SYS).
 * Two 6px dots linked by a 12px horizontal line communicating both sides at a glance.
 * Always includes explicit left/right text semantics so status can be read without relying on color.
 */
export function DualStatusSeal({ pg, sys, label }: DualStatusSealProps) {
  const sideSummary = `Kiri: Flip (PG) ${dotLabelMap[pg]}, kanan: Sistem (SYS) ${dotLabelMap[sys]}`;
  const ariaLabel = label ? `${label} — ${sideSummary}` : sideSummary;

  return (
    <span
      className="inline-flex items-center shrink-0 align-middle"
      role="img"
      aria-label={ariaLabel}
      title={ariaLabel}
    >
      <svg
        width="28"
        height="10"
        viewBox="0 0 28 10"
        fill="none"
        aria-hidden="true"
      >
        <line
          x1="8"
          y1="5"
          x2="20"
          y2="5"
          stroke="var(--border-strong)"
          strokeWidth="1.5"
        />
        <circle
          cx="5"
          cy="5"
          r="3"
          fill={dotColorMap[pg]}
          stroke={dotStrokeMap[pg]}
          strokeWidth="1.5"
        />
        <circle
          cx="23"
          cy="5"
          r="3"
          fill={dotColorMap[sys]}
          stroke={dotStrokeMap[sys]}
          strokeWidth="1.5"
        />
      </svg>
    </span>
  );
}

/**
 * Quiet one-line legend explaining the left/right dot order of DualStatusSeal without color reliance.
 */
export function DualStatusSealLegend({ className }: { className?: string }) {
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1.5 text-[12px] text-[var(--text-muted)]',
        className
      )}
      title="Segel status 2-sisi: titik kiri adalah Flip (PG), titik kanan adalah Sistem (SYS)"
    >
      <span className="font-mono-tabular text-[11px] text-[var(--text-secondary)]">PG</span>
      <svg
        width="22"
        height="8"
        viewBox="0 0 22 8"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <line x1="6" y1="4" x2="16" y2="4" stroke="var(--border-strong)" strokeWidth="1.5" />
        <circle cx="4" cy="4" r="2.25" fill="var(--text-muted)" />
        <circle cx="18" cy="4" r="2.25" fill="var(--text-muted)" />
      </svg>
      <span className="font-mono-tabular text-[11px] text-[var(--text-secondary)]">SYS</span>
      <span>(kiri Flip, kanan Sistem)</span>
    </span>
  );
}
