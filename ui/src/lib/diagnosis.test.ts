import { describe, expect, it } from 'vitest';
import { formatDiagnosisSource, getDiagnosisMeta } from './diagnosis';

describe('diagnosis helpers', () => {
  it('translates legacy d1_mirror+system label in UI only', () => {
    expect(formatDiagnosisSource('d1_mirror+system')).toBe('Mirror Flip + Sistem');
    expect(formatDiagnosisSource('live_flip+system')).toBe('Live Flip API + Sistem');
    expect(formatDiagnosisSource(undefined)).toBe('Mirror Flip + Sistem');
  });

  it('maps all 12 backend diagnosis states cleanly', () => {
    const cases: Array<[string, string, string]> = [
      ['MATCHED', 'positive', 'ok'],
      ['AMOUNT_MISMATCH', 'warning', 'warn'],
      ['CRITICAL_PG_SUCCESS_SYS_NOT_PAID', 'negative', 'ok'],
      ['CRITICAL_SYS_PAID_PG_NOT_SUCCESS', 'negative', 'err'],
      ['CRITICAL_PG_SUCCESS_SYS_MISSING', 'negative', 'ok'],
      ['CRITICAL_SYS_PAID_PG_MISSING', 'negative', 'none'],
      ['WARNING_FLIP_SUCCESS_NON_FLIP_SYS (provider=midtrans)', 'warning', 'ok'],
      ['NON_FLIP_PROVIDER (provider=midtrans, status=paid)', 'neutral', 'none'],
      ['BOTH_NOT_PAID (PG=FAILED, SYS=expired)', 'neutral', 'warn'],
      ['PG_ONLY (FAILED)', 'neutral', 'warn'],
      ['SYS_ONLY (pending)', 'neutral', 'none'],
      ['NOT_FOUND_IN_BOTH', 'neutral', 'none'],
    ];

    for (const [diag, expectedTone, expectedPgDot] of cases) {
      const meta = getDiagnosisMeta(diag);
      expect(meta.tone).toBe(expectedTone);
      expect(meta.pgDot).toBe(expectedPgDot);
      expect(meta.label.length).toBeGreaterThan(0);
    }
  });
});
