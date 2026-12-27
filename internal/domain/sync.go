package domain

// SyncRun maps to a row in sync_runs.
type SyncRun struct {
	ID              int64   `db:"id" json:"id"`
	JobType         string  `db:"job_type" json:"job_type"`
	WindowStart     *string `db:"window_start" json:"window_start"`
	WindowEnd       *string `db:"window_end" json:"window_end"`
	PagesFetched    int     `db:"pages_fetched" json:"pages_fetched"`
	RecordsUpserted int     `db:"records_upserted" json:"records_upserted"`
	Status          string  `db:"status" json:"status"`
	DetailJSON      *string `db:"detail_json" json:"detail_json"`
	ErrorMessage    *string `db:"error_message" json:"error_message"`
	StartedAt       string  `db:"started_at" json:"started_at"`
	FinishedAt      *string `db:"finished_at" json:"finished_at"`
}

// PartialSyncRun is the subset loaded when resuming a partial daily sync.
type PartialSyncRun struct {
	ID              int64   `db:"id"`
	PagesFetched    int     `db:"pages_fetched"`
	RecordsUpserted int     `db:"records_upserted"`
	DetailJSON      *string `db:"detail_json"`
}

// SyncOptions configures RunRollingSync.
type SyncOptions struct {
	StartDate     *string
	EndDate       *string
	StartFromPage *int
	MaxPages      *int
}

// SyncResult is returned by RunRollingSync.
type SyncResult struct {
	RunID             int64  `json:"runId"`
	StartDate         string `json:"startDate"`
	EndDate           string `json:"endDate"`
	PagesFetched      int    `json:"pagesFetched"`
	RecordsUpserted   int    `json:"recordsUpserted"`
	TotalDataReported int    `json:"totalDataReported"`
	TotalPageReported int    `json:"totalPageReported"`
	PageSize          int    `json:"pageSize"`
	LastPage          int    `json:"lastPage"`
	Truncated         bool   `json:"truncated"`
	Done              bool   `json:"done"`
}
