import type {
  DailySettlementsOutput,
  DailySettlementsParams,
  HealthResponse,
  MeResponse,
  MetaResponse,
  RecentSummaryReport,
  ReconciliationReportParams,
  RunReconciliationOutput,
  RunReconciliationParams,
  SearchTransactionItem,
  SearchTransactionOutput,
  SearchTransactionParams,
  SingleDateReport,
  SyncTransactionsOutput,
  SyncTransactionsParams,
  UnsettledFundsOutput,
  UnsettledFundsParams,
} from './schemas';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });

  let payload: unknown = null;
  const contentType = response.headers.get('Content-Type') ?? '';
  if (contentType.includes('application/json')) {
    payload = await response.json().catch(() => null);
  } else {
    const text = await response.text().catch(() => '');
    payload = text ? { message: text } : null;
  }

  if (!response.ok) {
    const errObj =
      payload && typeof payload === 'object'
        ? (payload as { error?: string; message?: string })
        : {};
    throw new ApiError(
      response.status,
      errObj.error || `HTTP_${response.status}`,
      errObj.message || `Permintaan gagal dengan status HTTP ${response.status}`
    );
  }

  return payload as T;
}

export function fetchHealth(): Promise<HealthResponse> {
  return requestJson<HealthResponse>('/api/health');
}

export function fetchMeta(): Promise<MetaResponse> {
  return requestJson<MetaResponse>('/api/meta');
}

export function fetchMe(): Promise<MeResponse> {
  return requestJson<MeResponse>('/api/me');
}

function callTool<T>(toolName: string, args: object): Promise<T> {
  return requestJson<T>(`/api/tools/${encodeURIComponent(toolName)}`, {
    method: 'POST',
    body: JSON.stringify(args),
  });
}

export function callGetUnsettledFunds(
  params: UnsettledFundsParams = {}
): Promise<UnsettledFundsOutput> {
  return callTool<UnsettledFundsOutput>('get_unsettled_funds', params);
}

export function callGetDailySettlements(
  params: DailySettlementsParams = {}
): Promise<DailySettlementsOutput> {
  return callTool<DailySettlementsOutput>('get_daily_settlements', params);
}

export function callGetRecentReconciliationReport(
  params: Omit<ReconciliationReportParams, 'date'> = {}
): Promise<RecentSummaryReport> {
  return callTool<RecentSummaryReport>('get_reconciliation_report', params);
}

export function callGetSingleDateReconciliationReport(
  params: Omit<ReconciliationReportParams, 'start_date' | 'end_date' | 'days'> & {
    date: string;
  }
): Promise<SingleDateReport> {
  return callTool<SingleDateReport>('get_reconciliation_report', params);
}

export async function callSearchTransaction(
  params: SearchTransactionParams
): Promise<SearchTransactionItem[]> {
  const data = await callTool<SearchTransactionOutput>('search_transaction', params);
  if (data && typeof data === 'object' && 'results' in data && Array.isArray(data.results)) {
    return data.results;
  }
  return [data as SearchTransactionItem];
}

export function callRunReconciliation(
  params: RunReconciliationParams
): Promise<RunReconciliationOutput> {
  return callTool<RunReconciliationOutput>('run_reconciliation', params);
}

export function callSyncTransactions(
  params: SyncTransactionsParams
): Promise<SyncTransactionsOutput> {
  return callTool<SyncTransactionsOutput>('sync_transactions', params);
}
