import { useEffect, useMemo, useRef, useState } from 'react';
import type { DailySettlementDayItem } from '@/api/schemas';
import {
  formatNumber,
  formatRupiah,
  formatRupiahCompact,
  formatShortDate,
} from '@/lib/format';

export interface DailySettlementChartProps {
  /** Descending timeline returned by get_daily_settlements; reversed internally for chronological plotting. */
  days: DailySettlementDayItem[];
  height?: number;
}

/**
 * Moment 1: Grafik Komparasi Settlement Harian.
 * Neutral Graphite bars for historical days, single Deep Ledger Teal accent for active/selected day.
 */
export function DailySettlementChart({
  days,
  height = 280,
}: DailySettlementChartProps) {
  const ordered = useMemo(() => [...days].reverse(), [days]);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(720);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 0) setContainerWidth(w);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const selectedIndex =
    activeIndex !== null && activeIndex < ordered.length
      ? activeIndex
      : ordered.length > 0
        ? ordered.length - 1
        : null;

  const selectedDay = selectedIndex !== null ? ordered[selectedIndex] : null;

  const maxValue = useMemo(() => {
    const peak = ordered.reduce(
      (max, d) => Math.max(max, d.total_amount_idr, d.total_settlement_amount_idr),
      0
    );
    if (peak <= 0) return 1_000_000;
    const target = peak * 1.08;
    const magnitude = Math.pow(10, Math.floor(Math.log10(target)));
    const normalized = target / magnitude;
    const step = normalized <= 2 ? 2 : normalized <= 4 ? 4 : normalized <= 5 ? 5 : normalized <= 8 ? 8 : 10;
    return step * magnitude;
  }, [ordered]);

  if (ordered.length === 0) {
    return (
      <div className="flex h-[240px] items-center justify-center text-[13px] text-[var(--text-muted)]">
        Belum ada data settlement pada rentang tanggal ini
      </div>
    );
  }

  const isCompact = containerWidth < 480;
  const needsScroll = ordered.length > 10;
  const vbWidth = needsScroll
    ? Math.max(520, Math.round(containerWidth))
    : Math.max(280, Math.round(containerWidth));
  const vbHeight = isCompact ? 232 : height;
  const axisFontSize = isCompact ? 11 : 12;
  const padLeft = isCompact ? 62 : 76;
  const padRight = isCompact ? 8 : 16;
  const padTop = 16;
  const padBottom = isCompact ? 30 : 34;
  const plotW = vbWidth - padLeft - padRight;
  const plotH = vbHeight - padTop - padBottom;

  const gridTicks = [0, 0.25, 0.5, 0.75, 1];
  const step = plotW / ordered.length;
  const barWidth = Math.max(4, Math.min(isCompact ? 24 : 34, step * 0.6));
  const labelInterval =
    ordered.length > 30
      ? Math.ceil(ordered.length / 10)
      : ordered.length > 14
        ? Math.ceil(ordered.length / 8)
        : step < 44
          ? 2
          : 1;

  return (
    <div className="flex flex-col gap-3">
      {/* Inline readout strip for the focused/selected day */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 rounded-[var(--radius-control)] bg-[var(--bg-page)] px-3.5 py-2.5 border border-[var(--border-hairline)]">
        {selectedDay ? (
          <>
            <div className="flex items-baseline gap-2.5">
              <span className="font-mono-tabular text-[12px] font-medium text-[var(--text-primary)]">
                {selectedDay.settlement_date}
              </span>
              <span className="text-[12px] text-[var(--text-muted)]">
                {formatNumber(selectedDay.transaction_count)} transaksi ·{' '}
                {formatNumber(selectedDay.disbursement_count)} pencairan
              </span>
            </div>
            <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[12px]">
              <span className="text-[var(--text-secondary)]">
                Cair bersih{' '}
                <strong className="font-mono-tabular font-medium text-[var(--text-primary)]">
                  {formatRupiah(selectedDay.total_settlement_amount_idr)}
                </strong>
              </span>
              <span className="text-[var(--text-secondary)]">
                Fee{' '}
                <strong className="font-mono-tabular font-medium text-[var(--text-primary)]">
                  {formatRupiah(selectedDay.total_settlement_fee_idr)}
                </strong>
              </span>
            </div>
          </>
        ) : null}
      </div>

      {/* SVG plot */}
      <div ref={containerRef} className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${vbWidth} ${vbHeight}`}
          width={needsScroll ? vbWidth : '100%'}
          height={vbHeight}
          className={needsScroll ? 'min-w-[520px] block select-none' : 'w-full block select-none'}
          role="img"
          aria-label={`Grafik settlement harian dari ${ordered[0].settlement_date} hingga ${ordered[ordered.length - 1].settlement_date}`}
        >
          {/* Horizontal gridlines & Y-axis labels */}
          {gridTicks.map((ratio) => {
            const val = maxValue * ratio;
            const y = padTop + plotH - ratio * plotH;
            return (
              <g key={ratio}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={vbWidth - padRight}
                  y2={y}
                  stroke="var(--border-hairline)"
                  strokeWidth="1"
                />
                <text
                  x={padLeft - (isCompact ? 8 : 10)}
                  y={y + 4}
                  textAnchor="end"
                  fill="var(--text-secondary)"
                  fontFamily="var(--font-mono)"
                  fontSize={axisFontSize}
                >
                  {formatRupiahCompact(Math.round(val))}
                </text>
              </g>
            );
          })}

          {/* Bars */}
          {ordered.map((day, idx) => {
            const cx = padLeft + idx * step + step / 2;
            const x = cx - barWidth / 2;
            const netRatio = Math.max(0, day.total_settlement_amount_idr / maxValue);
            const netH = day.total_settlement_amount_idr > 0 ? Math.max(2, netRatio * plotH) : 0;
            const netY = padTop + plotH - netH;
            const isSelected = idx === selectedIndex;
            const showLabel = idx % labelInterval === 0 || idx === ordered.length - 1;

            return (
              <g
                key={day.settlement_date}
                tabIndex={0}
                role="button"
                aria-label={`${day.settlement_date}: cair bersih ${formatRupiah(day.total_settlement_amount_idr)}, fee ${formatRupiah(day.total_settlement_fee_idr)}`}
                onMouseEnter={() => setActiveIndex(idx)}
                onFocus={() => setActiveIndex(idx)}
                onClick={() => setActiveIndex(idx)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setActiveIndex(idx);
                  }
                }}
                className="cursor-pointer outline-none"
              >
                <title>
                  {`${day.settlement_date}: cair bersih ${formatRupiah(day.total_settlement_amount_idr)}, fee ${formatRupiah(day.total_settlement_fee_idr)}`}
                </title>
                {/* Invisible hit column */}
                <rect
                  x={padLeft + idx * step}
                  y={padTop}
                  width={step}
                  height={plotH}
                  fill="transparent"
                />

                {/* Subtle selection indicator at baseline only (avoids reading as a full-height bar) */}
                {isSelected ? (
                  <line
                    x1={cx - Math.min(step / 2 - 2, barWidth / 2 + 6)}
                    y1={padTop + plotH + 0.5}
                    x2={cx + Math.min(step / 2 - 2, barWidth / 2 + 6)}
                    y2={padTop + plotH + 0.5}
                    stroke="var(--accent)"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                ) : null}

                {/* Net settlement bar */}
                {netH > 0 ? (
                  <rect
                    x={x}
                    y={netY}
                    width={barWidth}
                    height={netH}
                    rx="3"
                    fill={isSelected ? 'var(--accent)' : 'var(--accent-bar-muted)'}
                    style={{
                      transition: 'fill 150ms var(--ease-out)',
                    }}
                  />
                ) : (
                  <line
                    x1={x}
                    y1={padTop + plotH - 1}
                    x2={x + barWidth}
                    y2={padTop + plotH - 1}
                    stroke={isSelected ? 'var(--accent)' : 'var(--border-strong)'}
                    strokeWidth={isSelected ? '2' : '1.5'}
                  />
                )}

                {/* X-axis label */}
                {showLabel ? (() => {
                  const labelBoxW = isCompact ? 42 : 46;
                  const labelBoxX = Math.max(
                    padLeft,
                    Math.min(vbWidth - padRight - labelBoxW, cx - labelBoxW / 2)
                  );
                  const textX = isSelected ? labelBoxX + labelBoxW / 2 : cx;
                  return (
                    <g>
                      {isSelected ? (
                        <rect
                          x={labelBoxX}
                          y={vbHeight - (isCompact ? 23 : 25)}
                          width={labelBoxW}
                          height={isCompact ? 18 : 20}
                          rx="4"
                          fill="var(--bg-raised)"
                          stroke="var(--border-strong)"
                          strokeWidth="1"
                        />
                      ) : null}
                      <text
                        x={textX}
                        y={vbHeight - (isCompact ? 10 : 11)}
                        textAnchor="middle"
                        fill={isSelected ? 'var(--text-primary)' : 'var(--text-secondary)'}
                        fontFamily="var(--font-mono)"
                        fontSize={axisFontSize}
                        fontWeight={isSelected ? 500 : 400}
                      >
                        {formatShortDate(day.settlement_date)}
                      </text>
                    </g>
                  );
                })() : null}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Quiet inline legend */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[12px] text-[var(--text-muted)]">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-2.5 rounded-[2px]"
              style={{ backgroundColor: 'var(--accent)' }}
            />
            Cair bersih (hari terpilih)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-2.5 rounded-[2px]"
              style={{ backgroundColor: 'var(--accent-bar-muted)' }}
            />
            Cair bersih (hari lain)
          </span>
        </div>
        <span>Fee ditampilkan pada rincian tanggal terpilih</span>
      </div>
    </div>
  );
}
