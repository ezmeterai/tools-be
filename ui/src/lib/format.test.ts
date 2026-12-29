import { describe, expect, it } from 'vitest';
import {
  formatNumber,
  formatRupiah,
  formatShortDate,
  spanDaysInclusive,
  toCsv,
} from './format';

describe('format helpers', () => {
  it('formats Rupiah uniformly without decimals', () => {
    expect(formatRupiah(12450000)).toBe('Rp 12.450.000');
    expect(formatRupiah(0)).toBe('Rp 0');
    expect(formatRupiah(-5000)).toBe('-Rp 5.000');
    expect(formatRupiah(null)).toBe('—');
    expect(formatRupiah(undefined)).toBe('—');
  });

  it('formats integer counts and dates', () => {
    expect(formatNumber(1240)).toBe('1.240');
    expect(formatShortDate('2026-12-28')).toBe('28/12');
    expect(spanDaysInclusive('2026-12-22', '2026-12-28')).toBe(7);
  });

  it('escapes CSV values and neutralizes formula prefixes on strings', () => {
    const csv = toCsv(
      ['invoice', 'note', 'amount'],
      [
        ['INV-1', 'contains, comma and "quote"', 24000],
        ['=SUM(A1:A2)', 'safe', -5000],
      ]
    );
    expect(csv).toBe(
      'invoice,note,amount\r\nINV-1,"contains, comma and ""quote""",24000\r\n\'=SUM(A1:A2),safe,-5000'
    );
  });
});
