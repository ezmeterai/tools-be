import { z } from 'zod';

export const ALLOWED_TOOLS = [
  'get_daily_settlements',
  'get_reconciliation_report',
  'get_unsettled_funds',
  'run_reconciliation',
  'search_transaction',
  'sync_transactions',
] as const;

export type AllowedToolName = (typeof ALLOWED_TOOLS)[number];

export const ALLOWED_TOOL_SET: ReadonlySet<string> = new Set<string>(ALLOWED_TOOLS);

export const WRITE_TOOLS: ReadonlySet<AllowedToolName> = new Set<AllowedToolName>([
  'run_reconciliation',
  'sync_transactions',
]);

export const RECON_CATEGORIES = [
  'ALL',
  'CRITICAL',
  'SYS_ONLY_OR_NOT_SUCCESS_IN_PG',
  'PG_ONLY_OR_UNPAID_IN_SYS',
  'AMOUNT_MISMATCH',
] as const;

export type ReconCategory = (typeof RECON_CATEGORIES)[number];

const YMD_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidYMDDate(value: string): boolean {
  const match = YMD_REGEX.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function daysBetweenYMD(startDate: string, endDate: string): number {
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  const startMs = Date.UTC(sy, sm - 1, sd);
  const endMs = Date.UTC(ey, em - 1, ed);
  return Math.round((endMs - startMs) / 86_400_000);
}

export const YMDDateSchema = z
  .string()
  .trim()
  .refine(isValidYMDDate, 'Tanggal harus berformat YYYY-MM-DD yang valid');

export const GetDailySettlementsArgsSchema = z
  .object({
    days: z.number().int().min(1).max(90).optional(),
    start_date: YMDDateSchema.optional(),
    end_date: YMDDateSchema.optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.start_date && val.end_date) {
      if (val.start_date > val.end_date) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'start_date tidak boleh lebih besar dari end_date',
          path: ['start_date'],
        });
      } else if (daysBetweenYMD(val.start_date, val.end_date) + 1 > 90) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Rentang maksimal get_daily_settlements adalah 90 hari',
          path: ['start_date'],
        });
      }
    }
  });

export const GetReconciliationReportArgsSchema = z
  .object({
    date: YMDDateSchema.optional(),
    start_date: YMDDateSchema.optional(),
    end_date: YMDDateSchema.optional(),
    days: z.number().int().min(1).max(90).optional(),
    category: z.enum(RECON_CATEGORIES).optional(),
    only_unresolved: z.boolean().optional(),
    limit: z.number().int().min(1).max(200).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.start_date && val.end_date && val.start_date > val.end_date) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'start_date tidak boleh lebih besar dari end_date',
        path: ['start_date'],
      });
    }
  });

export const GetUnsettledFundsArgsSchema = z
  .object({
    min_age_days: z.number().int().min(0).max(3650).optional(),
    min_age_business_days: z.number().int().min(0).max(3650).optional(),
    include_samples: z.boolean().optional(),
    sample_limit: z.number().int().min(1).max(100).optional(),
  })
  .strict();

export const SearchTransactionArgsSchema = z
  .object({
    query: z.string().trim().min(3, 'Query minimal 3 karakter').optional(),
    queries: z
      .array(z.string().trim().min(3, 'Setiap query minimal 3 karakter'))
      .min(1, 'Minimal 1 query')
      .max(25, 'Maksimal 25 query per panggilan')
      .optional(),
    live_check: z.boolean().optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    const combined = new Set<string>();
    if (val.query) combined.add(val.query);
    if (val.queries) {
      for (const q of val.queries) {
        if (q) combined.add(q);
      }
    }
    if (combined.size === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Isi parameter 'query' atau 'queries' (minimal 1, minimal 3 karakter)",
      });
    }
    if (combined.size > 25) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Maksimal 25 transaksi unik per panggilan search_transaction',
      });
    }
  });

export const RunReconciliationArgsSchema = z
  .object({
    invoice_id: z.string().trim().min(1, 'invoice_id tidak boleh kosong').optional(),
    invoice_ids: z
      .array(z.string().trim().min(1, 'Invoice ID tidak boleh kosong'))
      .min(1, 'Minimal 1 invoice_id')
      .max(100, 'Maksimal 100 invoice per panggilan')
      .optional(),
    date: YMDDateSchema.optional(),
    start_date: YMDDateSchema.optional(),
    end_date: YMDDateSchema.optional(),
    days: z.number().int().min(1).max(14).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    const hasInvoiceMode =
      val.invoice_id !== undefined || val.invoice_ids !== undefined;
    const hasDateMode =
      val.date !== undefined ||
      val.start_date !== undefined ||
      val.end_date !== undefined ||
      val.days !== undefined;

    if (hasInvoiceMode && hasDateMode) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'Parameter invoice_id/invoice_ids tidak dapat digabung dengan date/start_date/end_date/days',
      });
      return;
    }

    if (hasInvoiceMode) {
      const uniqueInvoices = new Set<string>();
      if (val.invoice_id) uniqueInvoices.add(val.invoice_id);
      if (val.invoice_ids) {
        for (const inv of val.invoice_ids) {
          if (inv) uniqueInvoices.add(inv);
        }
      }
      if (uniqueInvoices.size === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'invoice_id atau invoice_ids tidak boleh kosong',
        });
      }
      if (uniqueInvoices.size > 100) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Maksimal 100 invoice per panggilan run_reconciliation',
        });
      }
      return;
    }

    if (val.date !== undefined) {
      if (
        val.start_date !== undefined ||
        val.end_date !== undefined ||
        val.days !== undefined
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "Parameter 'date' tidak dapat digabung dengan 'start_date', 'end_date', atau 'days'",
        });
      }
      return;
    }

    if (val.start_date !== undefined || val.end_date !== undefined) {
      if (val.days !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "Parameter 'days' tidak dapat digabung dengan 'start_date' atau 'end_date'",
        });
        return;
      }
      if (val.start_date && val.end_date) {
        if (val.start_date > val.end_date) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'start_date tidak boleh lebih besar dari end_date',
            path: ['start_date'],
          });
        } else if (daysBetweenYMD(val.start_date, val.end_date) + 1 > 14) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'Rentang maksimal run_reconciliation adalah 14 hari',
            path: ['start_date'],
          });
        }
      }
    }
  });

export const SyncTransactionsArgsSchema = z
  .object({
    days: z.number().int().min(1).max(7).optional(),
    start_date: YMDDateSchema.optional(),
    end_date: YMDDateSchema.optional(),
    start_page: z.number().int().min(1).optional(),
    max_pages: z.number().int().min(1).max(100).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.start_date && val.end_date) {
      if (val.start_date > val.end_date) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'start_date tidak boleh lebih besar dari end_date',
          path: ['start_date'],
        });
      } else if (daysBetweenYMD(val.start_date, val.end_date) + 1 > 7) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Rentang maksimal per panggilan sync_transactions adalah 7 hari',
          path: ['start_date'],
        });
      }
    }
  });

export const TOOL_ARG_SCHEMAS: Record<AllowedToolName, z.ZodType<Record<string, unknown>>> = {
  get_daily_settlements: GetDailySettlementsArgsSchema as unknown as z.ZodType<Record<string, unknown>>,
  get_reconciliation_report: GetReconciliationReportArgsSchema as unknown as z.ZodType<Record<string, unknown>>,
  get_unsettled_funds: GetUnsettledFundsArgsSchema as unknown as z.ZodType<Record<string, unknown>>,
  run_reconciliation: RunReconciliationArgsSchema as unknown as z.ZodType<Record<string, unknown>>,
  search_transaction: SearchTransactionArgsSchema as unknown as z.ZodType<Record<string, unknown>>,
  sync_transactions: SyncTransactionsArgsSchema as unknown as z.ZodType<Record<string, unknown>>,
};

export function isAllowedTool(name: string): name is AllowedToolName {
  return ALLOWED_TOOL_SET.has(name);
}

/**
 * Produces a concise, non-sensitive summary of write tool parameters for structured audit logs.
 */
export function summarizeWriteParams(
  tool: AllowedToolName,
  args: Record<string, unknown>
): Record<string, unknown> {
  if (tool === 'run_reconciliation') {
    const invoiceId = typeof args.invoice_id === 'string' ? args.invoice_id : undefined;
    const invoiceIds = Array.isArray(args.invoice_ids) ? args.invoice_ids : undefined;
    if (invoiceId || invoiceIds) {
      const sample = invoiceIds
        ? (invoiceIds.slice(0, 3) as string[])
        : invoiceId
          ? [invoiceId]
          : [];
      return {
        mode: 'by_invoice',
        invoice_count: (invoiceIds?.length ?? 0) + (invoiceId ? 1 : 0),
        sample_invoices: sample,
      };
    }
    return {
      mode: 'date_range',
      date: args.date ?? null,
      start_date: args.start_date ?? null,
      end_date: args.end_date ?? null,
      days: args.days ?? null,
    };
  }

  if (tool === 'sync_transactions') {
    return {
      days: args.days ?? null,
      start_date: args.start_date ?? null,
      end_date: args.end_date ?? null,
      start_page: args.start_page ?? null,
      max_pages: args.max_pages ?? null,
    };
  }

  return {};
}
