import { z } from 'zod';

export const HealthResponseSchema = z.object({
  ok: z.boolean(),
  service: z.string(),
  mode: z.string().optional(),
  environment: z.string().optional(),
  timestamp: z.string().optional(),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const MetaResponseSchema = z.object({
  ok: z.boolean(),
  service: z.string(),
  version: z.string(),
  protocolVersion: z.string(),
  transport: z.string(),
  tools: z.array(z.string()),
});

export type MetaResponse = z.infer<typeof MetaResponseSchema>;

export const MeResponseSchema = z.object({
  ok: z.boolean(),
  email: z.string(),
  environment: z.string(),
});

export type MeResponse = z.infer<typeof MeResponseSchema>;

// --- get_unsettled_funds ---
export interface UnsettledTotals {
  total_unsettled_count: number;
  total_unsettled_amount_idr: number;
  late_unsettled_count: number;
  late_unsettled_amount_idr: number;
}

export interface UnsettledDateItem {
  paid_date: string;
  count: number;
  amount_idr: number;
  is_late: boolean;
}

export interface UnsettledBankItem {
  sender_bank: string;
  count: number;
  amount_idr: number;
}

export interface UnsettledSample {
  id: string;
  link_id: string;
  reference_id: string | null;
  sender_bank: string | null;
  amount: number;
  created_at: string;
  completed_at: string | null;
  settlement_status: string | null;
}

export interface UnsettledFundsOutput {
  as_of_wib: string;
  late_sla_business_days: number;
  late_rule: string;
  late_cutoff_date: string;
  filter_min_age_days: number;
  filter_min_age_business_days: number | null;
  summary: UnsettledTotals;
  by_paid_date: UnsettledDateItem[];
  by_channel: UnsettledBankItem[];
  samples: UnsettledSample[];
}

export interface UnsettledFundsParams {
  min_age_days?: number;
  min_age_business_days?: number;
  include_samples?: boolean;
  sample_limit?: number;
}

// --- get_daily_settlements ---
export interface DailySettlementBankItem {
  sender_bank: string;
  count: number;
  amount_idr: number;
  settlement_amount_idr: number;
  settlement_fee_idr: number;
}

export interface DailySettlementDayItem {
  settlement_date: string;
  transaction_count: number;
  total_amount_idr: number;
  total_settlement_amount_idr: number;
  total_settlement_fee_idr: number;
  disbursement_count: number;
  sample_disbursement_ids: string[];
  by_channel: DailySettlementBankItem[];
}

export interface DailySettlementsOutput {
  start_date: string;
  end_date: string;
  total_days: number;
  grand_total_transactions: number;
  grand_total_amount_idr: number;
  grand_total_settlement_amount_idr: number;
  grand_total_settlement_fee_idr: number;
  daily_settlements: DailySettlementDayItem[];
}

export interface DailySettlementsParams {
  days?: number;
  start_date?: string;
  end_date?: string;
}

// --- get_reconciliation_report ---
export interface ReconciliationRun {
  id: number;
  target_date: string;
  pg_success_count: number;
  pg_success_amount: number;
  sys_paid_count: number;
  sys_paid_amount: number;
  matched_count: number;
  pg_only_count: number;
  sys_only_count: number;
  amount_mismatch_count: number;
  status: string;
  summary_json?: string | null;
  notified_at?: string | null;
  created_at?: string;
  updated_at: string;
}

export interface ReconciliationItem {
  id: number;
  run_id?: number;
  target_date?: string;
  category: string;
  severity: string;
  action_note: string | null;
  pg_id: string | null;
  link_id: string | null;
  reference_id: string | null;
  order_id: number | null;
  pg_status: string | null;
  sys_status: string | null;
  pg_amount: number | null;
  sys_amount: number | null;
  completed_at: string | null;
  paid_at: string | null;
  resolved: boolean;
  created_at?: string;
}

export interface UnresolvedSummary {
  total_count: number;
  critical_count: number;
  warning_count: number;
  total_pg_amount_idr: number;
  total_sys_amount_idr: number;
}

export interface RecentSummaryReport {
  mode: 'recent_summary';
  filter: {
    start_date?: string | null;
    end_date?: string | null;
    category?: string;
    only_unresolved?: boolean;
  };
  unresolved_summary: UnresolvedSummary;
  runs: ReconciliationRun[];
  unresolved_items: ReconciliationItem[];
}

export interface SingleDateReport {
  mode: 'single_date';
  target_date: string;
  run: ReconciliationRun | null;
  discrepancies_returned: number;
  critical_items: ReconciliationItem[];
  warning_items: ReconciliationItem[];
}

export type ReconCategoryFilter =
  | 'ALL'
  | 'CRITICAL'
  | 'SYS_ONLY_OR_NOT_SUCCESS_IN_PG'
  | 'PG_ONLY_OR_UNPAID_IN_SYS'
  | 'AMOUNT_MISMATCH';

export interface ReconciliationReportParams {
  date?: string;
  start_date?: string;
  end_date?: string;
  days?: number;
  category?: ReconCategoryFilter;
  only_unresolved?: boolean;
  limit?: number;
}

// --- search_transaction ---
export interface CompactFlipPayment {
  id: string;
  link_id: string;
  reference_id: string | null;
  status: string;
  amount: number;
  bank: string | null;
  created_at: string;
  completed_at: string | null;
  settlement_status: string | null;
  settlement_date: string | null;
  disbursement_id: string | null;
  ref_no: string | null;
}

export interface SysSearchOrder {
  order_id: number;
  invoice_id: string;
  status: string;
  amount: number;
  fee: number;
  total: number;
  channel: string | null;
  provider: string | null;
  link_id: string | null;
  reference: string | null;
  created_at: string | null;
  paid_at: string | null;
}

export interface LiveFlipRow {
  id: string;
  link_id: string;
  status: string;
  amount: number;
  completed_at: string | null;
  settlement_status: string | null;
  ref_no: string | null;
}

export type LiveField =
  | LiveFlipRow[]
  | { skipped: string }
  | { error: string }
  | undefined;

export interface SearchTransactionItem {
  query: string;
  diagnosis: string;
  diagnosis_source?: string;
  flip: CompactFlipPayment[];
  system: SysSearchOrder[];
  live?: LiveField;
}

export interface SearchBatchOutput {
  total: number;
  results: SearchTransactionItem[];
}

export type SearchTransactionOutput = SearchTransactionItem | SearchBatchOutput;

export interface SearchTransactionParams {
  query?: string;
  queries?: string[];
  live_check?: boolean;
}

// --- run_reconciliation ---
export interface ReconFlipSummary {
  id: string;
  link_id: string;
  reference_id: string | null;
  status: string;
  amount: number;
  completed_at: string | null;
  settlement_status: string | null;
  settlement_date: string | null;
}

export interface ReconSysSummary {
  order_id: number;
  invoice_id: string;
  order_status: string;
  provider: string | null;
  total: number;
  link_id: string | null;
  reference: string | null;
  paid_at_wib: string | null;
}

export interface InvoiceReconciliationResult {
  invoice_id: string;
  status: string;
  provider?: string | null;
  note?: string;
  category?: string | null;
  severity?: string | null;
  action_note?: string;
  resolved_items_count?: number | null;
  affected_dates?: string[];
  updated_open_items_count?: number | null;
  live_checked: boolean;
  live_error?: string;
  flip: ReconFlipSummary | null;
  system: ReconSysSummary | null;
}

export interface DailyReconciliationResult {
  runId: number;
  notified?: boolean;
  targetDate: string;
  pgSuccessCount: number;
  pgSuccessAmount: number;
  sysPaidCount: number;
  sysPaidAmount: number;
  matchedCount: number;
  pgOnlyCount: number;
  sysOnlyCount: number;
  amountMismatchCount: number;
  status: string;
  discrepanciesCount: number;
}

export interface ByInvoiceReconciliationOutput {
  mode: 'by_invoice';
  total: number;
  results: InvoiceReconciliationResult[];
}

export interface DateRangeReconciliationOutput {
  mode: 'date_range';
  start_date: string;
  end_date: string;
  total_days: number;
  results: DailyReconciliationResult[];
}

export type RunReconciliationOutput =
  | InvoiceReconciliationResult
  | ByInvoiceReconciliationOutput
  | DailyReconciliationResult
  | DateRangeReconciliationOutput;

export type RunReconciliationParams =
  | { invoice_id: string }
  | { invoice_ids: string[] }
  | { date: string }
  | { start_date: string; end_date: string }
  | { days: number };

// --- sync_transactions ---
export interface SyncTransactionsOutput {
  ok: boolean;
  next_page: number | null;
  runId: number;
  startDate: string;
  endDate: string;
  pagesFetched: number;
  recordsUpserted: number;
  totalDataReported: number;
  totalPageReported: number;
  pageSize: number;
  lastPage: number;
  truncated: boolean;
  done: boolean;
}

export interface SyncTransactionsParams {
  days?: number;
  start_date?: string;
  end_date?: string;
  start_page?: number;
  max_pages?: number;
}
