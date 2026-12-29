package service

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/ezmeterai/tools-be/internal/config"
	"github.com/ezmeterai/tools-be/internal/domain"
	"github.com/ezmeterai/tools-be/internal/integration/flip"
	"github.com/ezmeterai/tools-be/internal/platform/clock"
	"github.com/ezmeterai/tools-be/internal/repository/recon"
	"golang.org/x/sync/errgroup"
)

const failRunTimeout = 5 * time.Second

// SyncService orchestrates Flip payment synchronization.
type SyncService struct {
	reconFlip  recon.FlipPaymentRepository
	syncRepo   recon.SyncRunRepository
	flipClient flip.Client
	cfg        config.Config
	clk        clock.Clock
}

// NewSyncService creates a SyncService.
func NewSyncService(
	reconFlip recon.FlipPaymentRepository,
	syncRepo recon.SyncRunRepository,
	flipClient flip.Client,
	cfg config.Config,
	clk clock.Clock,
) *SyncService {
	if clk == nil {
		clk = clock.RealClock{}
	}
	return &SyncService{
		reconFlip:  reconFlip,
		syncRepo:   syncRepo,
		flipClient: flipClient,
		cfg:        cfg,
		clk:        clk,
	}
}

// RunRollingSync fetches paginated Flip payments and upserts them into pg_flip_payments with pipelined DB writes.
func (s *SyncService) RunRollingSync(ctx context.Context, opts domain.SyncOptions) (domain.SyncResult, error) {
	lookbackDays := s.cfg.LookbackDays
	if lookbackDays < 1 {
		lookbackDays = 2
	}
	pageSize := s.cfg.FlipPageSize
	if pageSize < 1 {
		pageSize = 200
	}

	if opts.StartFromPage != nil && *opts.StartFromPage < 1 {
		return domain.SyncResult{}, fmt.Errorf("startFromPage must be an integer >= 1, received %d", *opts.StartFromPage)
	}
	if opts.MaxPages != nil && *opts.MaxPages < 1 {
		return domain.SyncResult{}, fmt.Errorf("maxPages must be an integer >= 1, received %d", *opts.MaxPages)
	}

	today := clock.TodayWIBFrom(s.clk.Now())
	endDate := today
	if opts.EndDate != nil {
		trimmed := strings.TrimSpace(*opts.EndDate)
		if !clock.IsValidYMDDate(trimmed) {
			return domain.SyncResult{}, fmt.Errorf("endDate is not a valid YYYY-MM-DD calendar date: %q", *opts.EndDate)
		}
		if trimmed < today {
			endDate = trimmed
		}
	}

	var startDate string
	if opts.StartDate != nil {
		trimmed := strings.TrimSpace(*opts.StartDate)
		if !clock.IsValidYMDDate(trimmed) {
			return domain.SyncResult{}, fmt.Errorf("startDate is not a valid YYYY-MM-DD calendar date: %q", *opts.StartDate)
		}
		startDate = trimmed
	} else {
		var err error
		startDate, err = clock.AddDaysWIB(endDate, -lookbackDays)
		if err != nil {
			return domain.SyncResult{}, err
		}
	}

	if startDate > endDate {
		return domain.SyncResult{}, fmt.Errorf("startDate (%s) cannot be greater than endDate (%s)", startDate, endDate)
	}

	// Flip v3 requires end_date > start_date AND rejects end_date > today
	queryEndDate := endDate
	sortType := "sort_asc"
	var stopBeforeDate *string
	if queryEndDate <= startDate {
		nextDay, err := clock.AddDaysWIB(startDate, 1)
		if err != nil {
			return domain.SyncResult{}, err
		}
		if nextDay <= today {
			queryEndDate = nextDay
		} else {
			stopVal := startDate
			stopBeforeDate = &stopVal
			startDate, err = clock.AddDaysWIB(today, -1)
			if err != nil {
				return domain.SyncResult{}, err
			}
			queryEndDate = today
			sortType = "sort_desc"
		}
	}

	var (
		runID             int64
		pagesFetched      int
		recordsUpserted   int
		startFromPage     = 1
		runStartPage      = 1
		totalDataReported int
		totalPageReported int
		truncated         bool
		lastPage          int
	)

	explicitResume := opts.StartFromPage != nil && *opts.StartFromPage > 1
	var existingPartial *domain.PartialSyncRun
	if opts.StartFromPage == nil && stopBeforeDate == nil {
		var err error
		existingPartial, err = s.syncRepo.GetLatestPartialDailySync(ctx, startDate, queryEndDate)
		if err != nil {
			return domain.SyncResult{}, err
		}
	}

	wStart := startDate
	wEnd := queryEndDate

	switch {
	case explicitResume:
		var err error
		runID, err = s.syncRepo.CreateSyncRun(ctx, "daily_sync", &wStart, &wEnd)
		if err != nil {
			return domain.SyncResult{}, err
		}
		startFromPage = *opts.StartFromPage
		runStartPage = startFromPage
		lastPage = startFromPage - 1
	case existingPartial != nil:
		runID = existingPartial.ID
		pagesFetched = existingPartial.PagesFetched
		recordsUpserted = existingPartial.RecordsUpserted
		startFromPage = pagesFetched + 1
		if existingPartial.DetailJSON != nil && *existingPartial.DetailJSON != "" {
			var prev struct {
				LastPage          *int `json:"lastPage"`
				TotalDataReported *int `json:"totalDataReported"`
				TotalPageReported *int `json:"totalPageReported"`
			}
			if err := json.Unmarshal([]byte(*existingPartial.DetailJSON), &prev); err == nil {
				if prev.LastPage != nil && *prev.LastPage >= 0 {
					startFromPage = *prev.LastPage + 1
				}
				if prev.TotalDataReported != nil && *prev.TotalDataReported >= 0 {
					totalDataReported = *prev.TotalDataReported
				}
				if prev.TotalPageReported != nil && *prev.TotalPageReported >= 0 {
					totalPageReported = *prev.TotalPageReported
				}
			}
		}
		runStartPage = startFromPage
		lastPage = startFromPage - 1
		if err := s.syncRepo.MarkSyncRunRunning(ctx, runID); err != nil {
			return domain.SyncResult{}, err
		}
	default:
		var err error
		runID, err = s.syncRepo.CreateSyncRun(ctx, "daily_sync", &wStart, &wEnd)
		if err != nil {
			return domain.SyncResult{}, err
		}
	}

	var pendingWriteDone chan error
	waitPendingWrite := func() error {
		if pendingWriteDone == nil {
			return nil
		}
		err := <-pendingWriteDone
		pendingWriteDone = nil
		return err
	}

	failRun := func(cause error) (domain.SyncResult, error) {
		_ = waitPendingWrite()
		msg := cause.Error()
		failCtx, cancel := context.WithTimeout(context.Background(), failRunTimeout)
		defer cancel()
		_ = s.syncRepo.FinishSyncRun(failCtx, runID, "failed", pagesFetched, recordsUpserted, map[string]any{
			"totalDataReported": totalDataReported,
			"totalPageReported": totalPageReported,
			"pageSize":          pageSize,
			"lastPage":          lastPage,
			"truncated":         truncated,
		}, &msg)
		return domain.SyncResult{}, cause
	}

	stoppedEarlyByDate := false
	needsProbe := (startFromPage == 1 && totalPageReported == 0) ||
		explicitResume ||
		(existingPartial != nil && totalPageReported <= 0)

	if needsProbe {
		probePage := startFromPage
		probeRes, err := s.flipClient.FetchPaymentsPage(ctx, flip.FetchPageParams{
			StartDate:  startDate,
			EndDate:    queryEndDate,
			Page:       probePage,
			Pagination: pageSize,
			SortType:   sortType,
		})
		if err != nil {
			return failRun(err)
		}

		pagesFetched++
		totalDataReported = probeRes.TotalData
		totalPageReported = probeRes.TotalPage
		if totalPageReported > 0 {
			lastPage = probePage
			if totalPageReported < lastPage {
				lastPage = totalPageReported
			}
		} else {
			lastPage = 0
		}

		probeRows, reachedOlderRows := filterRowsByStopBeforeDate(probeRes.Data, stopBeforeDate)
		if len(probeRows) > 0 {
			n, err := s.reconFlip.UpsertFlipPayments(ctx, probeRows)
			if err != nil {
				return failRun(err)
			}
			recordsUpserted += n
		}
		if reachedOlderRows || len(probeRes.Data) == 0 {
			stoppedEarlyByDate = true
		}

		if err := s.syncRepo.UpdateSyncRunProgress(ctx, runID, pagesFetched, recordsUpserted, map[string]any{
			"totalDataReported": totalDataReported,
			"totalPageReported": totalPageReported,
			"pageSize":          pageSize,
			"lastPage":          lastPage,
		}); err != nil {
			return failRun(err)
		}
		startFromPage = probePage + 1
	}

	perRunMaxPages := s.cfg.MaxPagesPerRun
	if opts.MaxPages != nil && *opts.MaxPages > 0 {
		perRunMaxPages = *opts.MaxPages
	}
	computeRunEndPage := func() (int, bool) {
		endPage := totalPageReported
		isTruncated := false
		if perRunMaxPages > 0 {
			capped := runStartPage + perRunMaxPages - 1
			if capped < endPage {
				endPage = capped
				isTruncated = !stoppedEarlyByDate && totalPageReported > capped
			}
		}
		return endPage, isTruncated
	}
	thisRunEndPage, truncated := computeRunEndPage()

	const concurrency = 10
	if !stoppedEarlyByDate && startFromPage <= thisRunEndPage {
		for pStart := startFromPage; pStart <= thisRunEndPage; {
			var batchPages []int
			for p := pStart; p < pStart+concurrency && p <= thisRunEndPage; p++ {
				batchPages = append(batchPages, p)
			}

			// Fetch batch in parallel while waiting for previous DB write in parallel.
			var fetchResults []domain.FlipPaymentListResponse
			var fetchErr error

			fetchDone := make(chan struct{})
			go func(pages []int) {
				defer close(fetchDone)
				res := make([]domain.FlipPaymentListResponse, len(pages))
				g, gCtx := errgroup.WithContext(ctx)
				for idx, p := range pages {
					idx, p := idx, p
					g.Go(func() error {
						pageRes, err := s.flipClient.FetchPaymentsPage(gCtx, flip.FetchPageParams{
							StartDate:  startDate,
							EndDate:    queryEndDate,
							Page:       p,
							Pagination: pageSize,
							SortType:   sortType,
						})
						if err != nil {
							return err
						}
						res[idx] = pageRes
						return nil
					})
				}
				fetchErr = g.Wait()
				fetchResults = res
			}(batchPages)

			prevWriteErr := waitPendingWrite()
			<-fetchDone
			if prevWriteErr != nil {
				return failRun(prevWriteErr)
			}
			if fetchErr != nil {
				return failRun(fetchErr)
			}

			var combinedRaw []domain.FlipPaymentItem
			for _, res := range fetchResults {
				if res.TotalPage > totalPageReported {
					totalPageReported = res.TotalPage
				}
				if res.TotalData > totalDataReported {
					totalDataReported = res.TotalData
				}
				combinedRaw = append(combinedRaw, res.Data...)
			}
			combinedRows, reachedOlderRows := filterRowsByStopBeforeDate(combinedRaw, stopBeforeDate)
			earlyStop := reachedOlderRows || len(combinedRaw) == 0
			if earlyStop {
				stoppedEarlyByDate = true
			}
			thisRunEndPage, truncated = computeRunEndPage()
			batchLen := len(batchPages)
			batchLastPage := batchPages[len(batchPages)-1]

			// Launch background DB upsert for this batch to overlap with next Flip fetch.
			writeCh := make(chan error, 1)
			pendingWriteDone = writeCh
			go func(rows []domain.FlipPaymentItem, bLen, bLast, totalData, totalPage int, isTruncated bool) {
				if len(rows) > 0 {
					n, err := s.reconFlip.UpsertFlipPayments(ctx, rows)
					if err != nil {
						writeCh <- err
						return
					}
					recordsUpserted += n
				}
				pagesFetched += bLen
				lastPage = bLast
				if err := s.syncRepo.UpdateSyncRunProgress(ctx, runID, pagesFetched, recordsUpserted, map[string]any{
					"totalDataReported": totalData,
					"totalPageReported": totalPage,
					"pageSize":          pageSize,
					"lastPage":          lastPage,
					"truncated":         isTruncated,
				}); err != nil {
					writeCh <- err
					return
				}
				writeCh <- nil
			}(combinedRows, batchLen, batchLastPage, totalDataReported, totalPageReported, truncated)

			if earlyStop {
				break
			}
			pStart += len(batchPages)
		}
	}

	if err := waitPendingWrite(); err != nil {
		return failRun(err)
	}

	if stoppedEarlyByDate {
		truncated = false
	}
	done := stoppedEarlyByDate || totalPageReported == 0 || lastPage >= totalPageReported
	status := "partial"
	if done {
		status = "success"
	}

	detail := map[string]any{
		"totalDataReported": totalDataReported,
		"totalPageReported": totalPageReported,
		"pageSize":          pageSize,
		"lastPage":          lastPage,
		"truncated":         truncated,
		"done":              done,
	}
	if err := s.syncRepo.FinishSyncRun(ctx, runID, status, pagesFetched, recordsUpserted, detail, nil); err != nil {
		return domain.SyncResult{}, err
	}

	return domain.SyncResult{
		RunID:             runID,
		StartDate:         startDate,
		EndDate:           queryEndDate,
		PagesFetched:      pagesFetched,
		RecordsUpserted:   recordsUpserted,
		TotalDataReported: totalDataReported,
		TotalPageReported: totalPageReported,
		PageSize:          pageSize,
		LastPage:          lastPage,
		Truncated:         truncated,
		Done:              done,
	}, nil
}

func filterRowsByStopBeforeDate(rawRows []domain.FlipPaymentItem, stopBeforeDate *string) ([]domain.FlipPaymentItem, bool) {
	if stopBeforeDate == nil || *stopBeforeDate == "" {
		return rawRows, false
	}
	cutoff := *stopBeforeDate + " 00:00:00"
	rows := make([]domain.FlipPaymentItem, 0, len(rawRows))
	reachedOlder := false
	for _, r := range rawRows {
		if r.CreatedAt >= cutoff {
			rows = append(rows, r)
		} else if r.CreatedAt != "" {
			reachedOlder = true
		}
	}
	return rows, reachedOlder
}
