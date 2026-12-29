export type SealDotState = 'ok' | 'err' | 'warn' | 'none';
export type SemanticTone = 'positive' | 'negative' | 'warning' | 'neutral';

export interface DiagnosisMeta {
  code: string;
  label: string;
  tone: SemanticTone;
  pgDot: SealDotState;
  sysDot: SealDotState;
  guidance: string;
  canVerifyInvoice: boolean;
}

export interface CategoryMeta {
  code: string;
  label: string;
  shortLabel: string;
  tone: SemanticTone;
  pgDot: SealDotState;
  sysDot: SealDotState;
}

/**
 * Translates legacy backend diagnosis_source strings purely at UI display layer (Q7).
 */
export function formatDiagnosisSource(source?: string | null): string {
  if (!source) return 'Mirror Flip + Sistem';
  switch (source.trim()) {
    case 'd1_mirror+system':
      return 'Mirror Flip + Sistem';
    case 'live_flip+system':
      return 'Live Flip API + Sistem';
    default:
      return source;
  }
}

/**
 * Maps all 12 diagnosis states emitted by internal/service/search.go.
 */
export function getDiagnosisMeta(diagnosis: string): DiagnosisMeta {
  const raw = diagnosis.trim();

  if (raw === 'MATCHED') {
    return {
      code: raw,
      label: 'Cocok kedua sisi',
      tone: 'positive',
      pgDot: 'ok',
      sysDot: 'ok',
      guidance: 'Pembayaran Flip SUCCESSFUL dan order ezMeterai paid dengan nominal sama.',
      canVerifyInvoice: true,
    };
  }

  if (raw === 'AMOUNT_MISMATCH') {
    return {
      code: raw,
      label: 'Nominal berbeda',
      tone: 'warning',
      pgDot: 'warn',
      sysDot: 'warn',
      guidance: 'Kedua sisi berhasil dibayar tetapi nominal berbeda. Periksa biaya layanan atau diskon.',
      canVerifyInvoice: true,
    };
  }

  if (raw === 'CRITICAL_PG_SUCCESS_SYS_NOT_PAID') {
    return {
      code: raw,
      label: 'Flip sukses, sistem belum paid',
      tone: 'negative',
      pgDot: 'ok',
      sysDot: 'err',
      guidance: 'Dana diterima di Flip namun order di ezMeterai belum paid. Kemungkinan callback tertunda atau gagal.',
      canVerifyInvoice: true,
    };
  }

  if (raw === 'CRITICAL_SYS_PAID_PG_NOT_SUCCESS') {
    return {
      code: raw,
      label: 'Sistem paid, Flip belum sukses',
      tone: 'negative',
      pgDot: 'err',
      sysDot: 'ok',
      guidance: 'Order tercatat paid di ezMeterai namun transaksi Flip belum SUCCESSFUL. Audit manual diperlukan.',
      canVerifyInvoice: true,
    };
  }

  if (raw === 'CRITICAL_PG_SUCCESS_SYS_MISSING') {
    return {
      code: raw,
      label: 'Flip sukses, order tidak ada',
      tone: 'negative',
      pgDot: 'ok',
      sysDot: 'none',
      guidance: 'Transaksi SUCCESSFUL di Flip namun order tidak ditemukan di ezMeterai.',
      canVerifyInvoice: true,
    };
  }

  if (raw === 'CRITICAL_SYS_PAID_PG_MISSING') {
    return {
      code: raw,
      label: 'Sistem paid, Flip tidak ada',
      tone: 'negative',
      pgDot: 'none',
      sysDot: 'ok',
      guidance: 'Order paid di ezMeterai (provider Flip) namun data pembayaran tidak ditemukan di Flip.',
      canVerifyInvoice: true,
    };
  }

  if (raw.startsWith('WARNING_FLIP_SUCCESS_NON_FLIP_SYS')) {
    return {
      code: raw,
      label: 'Potensi pembayaran ganda',
      tone: 'warning',
      pgDot: 'ok',
      sysDot: 'warn',
      guidance: 'Flip SUCCESSFUL namun order paid lewat provider selain Flip. Periksa risiko double payment.',
      canVerifyInvoice: true,
    };
  }

  if (raw.startsWith('NON_FLIP_PROVIDER')) {
    return {
      code: raw,
      label: 'Provider non-Flip',
      tone: 'neutral',
      pgDot: 'none',
      sysDot: 'ok',
      guidance: 'Order diproses melalui provider selain Flip sehingga di luar cakupan rekonsiliasi Flip.',
      canVerifyInvoice: true,
    };
  }

  if (raw.startsWith('BOTH_NOT_PAID')) {
    return {
      code: raw,
      label: 'Belum dibayar di kedua sisi',
      tone: 'neutral',
      pgDot: 'warn',
      sysDot: 'warn',
      guidance: 'Belum ada pembayaran sukses pada Flip maupun ezMeterai.',
      canVerifyInvoice: true,
    };
  }

  if (raw.startsWith('PG_ONLY')) {
    return {
      code: raw,
      label: 'Hanya di Flip (belum sukses)',
      tone: 'neutral',
      pgDot: 'warn',
      sysDot: 'none',
      guidance: 'Ditemukan di Flip dengan status non-SUCCESSFUL dan tidak ada order terkait di ezMeterai.',
      canVerifyInvoice: false,
    };
  }

  if (raw.startsWith('SYS_ONLY')) {
    return {
      code: raw,
      label: 'Hanya di sistem (belum paid)',
      tone: 'neutral',
      pgDot: 'none',
      sysDot: 'warn',
      guidance: 'Order ada di ezMeterai dengan status belum paid dan tidak ditemukan di Flip.',
      canVerifyInvoice: false,
    };
  }

  return {
    code: raw || 'NOT_FOUND_IN_BOTH',
    label: 'Tidak ditemukan',
    tone: 'neutral',
    pgDot: 'none',
    sysDot: 'none',
    guidance: 'Identifier tidak ditemukan pada mirror Flip maupun database ezMeterai.',
    canVerifyInvoice: false,
  };
}

export function getCategoryMeta(category: string): CategoryMeta {
  switch (category) {
    case 'PG_ONLY_OR_UNPAID_IN_SYS':
      return {
        code: category,
        label: 'Flip sukses / belum paid di sistem',
        shortLabel: 'PG only / unpaid',
        tone: 'negative',
        pgDot: 'ok',
        sysDot: 'err',
      };
    case 'SYS_ONLY_OR_NOT_SUCCESS_IN_PG':
      return {
        code: category,
        label: 'Sistem paid / Flip belum sukses',
        shortLabel: 'SYS only / pending',
        tone: 'negative',
        pgDot: 'err',
        sysDot: 'ok',
      };
    case 'AMOUNT_MISMATCH':
      return {
        code: category,
        label: 'Selisih nominal',
        shortLabel: 'Amount mismatch',
        tone: 'warning',
        pgDot: 'warn',
        sysDot: 'warn',
      };
    default:
      return {
        code: category,
        label: category,
        shortLabel: category,
        tone: 'neutral',
        pgDot: 'none',
        sysDot: 'none',
      };
  }
}

export function getRunStatusTone(status: string): SemanticTone {
  if (status === 'MATCHED') return 'positive';
  if (status === 'MISMATCH' || status === 'ERROR') return 'negative';
  return 'neutral';
}

export function getPaymentStatusTone(status: string | null | undefined): SemanticTone {
  if (!status) return 'neutral';
  const s = status.trim().toUpperCase();
  if (s === 'SUCCESSFUL' || s === 'PAID' || s === 'SETTLED') return 'positive';
  if (s === 'FAILED' || s === 'CANCELLED' || s === 'CANCELED' || s === 'EXPIRED') return 'negative';
  if (s === 'PENDING' || s === 'UNSETTLED' || s === 'NEED_CONFIRMATION') return 'warning';
  return 'neutral';
}
