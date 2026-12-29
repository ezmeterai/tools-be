package service

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/ezmeterai/tools-be/internal/config"
	"github.com/ezmeterai/tools-be/internal/domain"
	"github.com/ezmeterai/tools-be/internal/integration/flip"
)

func TestSyncService_SingleDayTodayUsesDescAndEarlyStops(t *testing.T) {
	pgRepo := &mockFlipPaymentRepo{}
	syncRepo := &mockSyncRunRepo{}

	var capturedSortType string
	flipClient := &mockFlipClient{
		fetchPageFn: func(params flip.FetchPageParams) (domain.FlipPaymentListResponse, error) {
			capturedSortType = params.SortType
			return domain.FlipPaymentListResponse{
				TotalData:   3,
				DataPerPage: 200,
				TotalPage:   2,
				Page:        params.Page,
				Data: []domain.FlipPaymentItem{
					{ID: "P1", LinkID: "10001", Status: "SUCCESSFUL", Amount: 10000, CreatedAt: "2026-12-16 09:00:00"},
					// Older row triggers early stop on page 1 without fetching page 2
					{ID: "P2", LinkID: "10002", Status: "SUCCESSFUL", Amount: 10000, CreatedAt: "2026-12-15 23:59:59"},
				},
			}, nil
		},
	}

	svc := NewSyncService(pgRepo, syncRepo, flipClient, config.Config{
		LookbackDays: 2,
		FlipPageSize: 200,
	}, fixedClock{t: wibTime(2026, 12, 16, 12, 0)})

	today := "2026-12-16"
	res, err := svc.RunRollingSync(context.Background(), domain.SyncOptions{
		StartDate: &today,
		EndDate:   &today,
	})
	if err != nil {
		t.Fatalf("RunRollingSync error: %v", err)
	}
	if capturedSortType != "sort_desc" {
		t.Fatalf("expected sort_desc for single-day today sync, got %q", capturedSortType)
	}
	if !res.Done || res.PagesFetched != 1 || res.RecordsUpserted != 1 {
		t.Fatalf("expected early stop after 1 page and 1 today record, got %+v", res)
	}
	if syncRepo.finishedStatus != "success" {
		t.Fatalf("expected sync_run status success, got %q", syncRepo.finishedStatus)
	}
}

func TestSyncService_PipelinedMultiPage(t *testing.T) {
	pgRepo := &mockFlipPaymentRepo{}
	syncRepo := &mockSyncRunRepo{}

	flipClient := &mockFlipClient{
		fetchPageFn: func(params flip.FetchPageParams) (domain.FlipPaymentListResponse, error) {
			return domain.FlipPaymentListResponse{
				TotalData:   3,
				DataPerPage: 1,
				TotalPage:   3,
				Page:        params.Page,
				Data: []domain.FlipPaymentItem{
					{
						ID:        domain.FlexString("P" + string(rune('0'+params.Page))),
						LinkID:    "100001",
						Status:    "SUCCESSFUL",
						Amount:    10000,
						CreatedAt: "2026-12-02 12:00:00",
					},
				},
			}, nil
		},
	}

	svc := NewSyncService(pgRepo, syncRepo, flipClient, config.Config{
		LookbackDays: 2,
		FlipPageSize: 1,
	}, fixedClock{t: wibTime(2026, 12, 16, 12, 0)})

	startDate := "2026-12-01"
	endDate := "2026-12-05"
	res, err := svc.RunRollingSync(context.Background(), domain.SyncOptions{
		StartDate: &startDate,
		EndDate:   &endDate,
	})
	if err != nil {
		t.Fatalf("RunRollingSync error: %v", err)
	}
	if !res.Done || res.PagesFetched != 3 || res.RecordsUpserted != 3 {
		t.Fatalf("expected 3 pages and 3 records, got %+v", res)
	}
	if syncRepo.finishedStatus != "success" {
		t.Fatalf("expected sync_run status success, got %q", syncRepo.finishedStatus)
	}
}

func TestSyncService_AutoResumesPartialWithMaxPages(t *testing.T) {
	pgRepo := &mockFlipPaymentRepo{}
	detail := `{"lastPage":2,"totalDataReported":40,"totalPageReported":4}`
	syncRepo := &mockSyncRunRepo{
		partialRun: &domain.PartialSyncRun{
			ID:              9,
			PagesFetched:    2,
			RecordsUpserted: 20,
			DetailJSON:      &detail,
		},
	}

	var requestedPages []int
	flipClient := &mockFlipClient{
		fetchPageFn: func(params flip.FetchPageParams) (domain.FlipPaymentListResponse, error) {
			requestedPages = append(requestedPages, params.Page)
			return domain.FlipPaymentListResponse{
				TotalData:   40,
				DataPerPage: 10,
				TotalPage:   4,
				Page:        params.Page,
				Data: []domain.FlipPaymentItem{
					{
						ID:        domain.FlexString(fmt.Sprintf("P%d", params.Page)),
						LinkID:    "100001",
						Status:    "SUCCESSFUL",
						Amount:    10000,
						CreatedAt: "2026-12-15 12:00:00",
					},
				},
			}, nil
		},
	}

	svc := NewSyncService(pgRepo, syncRepo, flipClient, config.Config{
		LookbackDays: 2,
		FlipPageSize: 10,
	}, fixedClock{t: wibTime(2026, 12, 16, 12, 0)})

	maxPages := 1
	res, err := svc.RunRollingSync(context.Background(), domain.SyncOptions{
		MaxPages: &maxPages,
	})
	if err != nil {
		t.Fatalf("RunRollingSync first resume error: %v", err)
	}
	if syncRepo.markedRunningID != 9 || res.RunID != 9 {
		t.Fatalf("expected to resume run 9, got runID=%d marked=%d", res.RunID, syncRepo.markedRunningID)
	}
	if len(requestedPages) != 1 || requestedPages[0] != 3 {
		t.Fatalf("expected only page 3 to be fetched, got %v", requestedPages)
	}
	if res.LastPage != 3 || res.Done || syncRepo.finishedStatus != "partial" {
		t.Fatalf("expected partial run at lastPage=3, got res=%+v status=%q", res, syncRepo.finishedStatus)
	}

	// Simulate second MCP call resuming from updated partial detail.
	detail2 := `{"lastPage":3,"totalDataReported":40,"totalPageReported":4}`
	syncRepo.partialRun = &domain.PartialSyncRun{
		ID:              9,
		PagesFetched:    3,
		RecordsUpserted: 21,
		DetailJSON:      &detail2,
	}
	requestedPages = nil

	res2, err := svc.RunRollingSync(context.Background(), domain.SyncOptions{
		MaxPages: &maxPages,
	})
	if err != nil {
		t.Fatalf("RunRollingSync second resume error: %v", err)
	}
	if len(requestedPages) != 1 || requestedPages[0] != 4 {
		t.Fatalf("expected only page 4 to be fetched, got %v", requestedPages)
	}
	if res2.LastPage != 4 || !res2.Done || syncRepo.finishedStatus != "success" {
		t.Fatalf("expected completed run at lastPage=4, got res=%+v status=%q", res2, syncRepo.finishedStatus)
	}
}

func TestSyncService_FailureMarksRunFailed(t *testing.T) {
	pgRepo := &mockFlipPaymentRepo{}
	syncRepo := &mockSyncRunRepo{}
	flipClient := &mockFlipClient{
		fetchPageFn: func(_ flip.FetchPageParams) (domain.FlipPaymentListResponse, error) {
			return domain.FlipPaymentListResponse{}, errors.New("flip timeout")
		},
	}

	svc := NewSyncService(pgRepo, syncRepo, flipClient, config.Config{
		LookbackDays: 2,
		FlipPageSize: 200,
	}, fixedClock{t: wibTime(2026, 12, 16, 12, 0)})

	_, err := svc.RunRollingSync(context.Background(), domain.SyncOptions{})
	if err == nil {
		t.Fatal("expected error from Flip client failure")
	}
	if syncRepo.finishedStatus != "failed" {
		t.Fatalf("expected status failed, got %q", syncRepo.finishedStatus)
	}
	if syncRepo.finishedErrMsg == nil || *syncRepo.finishedErrMsg != "flip timeout" {
		t.Fatalf("expected error message 'flip timeout', got %v", syncRepo.finishedErrMsg)
	}
}

func TestSyncService_ResumeDiscoversNewlyAddedPages(t *testing.T) {
	pgRepo := &mockFlipPaymentRepo{}
	detail := `{"lastPage":2,"totalDataReported":40,"totalPageReported":4}`
	syncRepo := &mockSyncRunRepo{
		partialRun: &domain.PartialSyncRun{
			ID:              12,
			PagesFetched:    2,
			RecordsUpserted: 20,
			DetailJSON:      &detail,
		},
	}

	var mu sync.Mutex
	var requestedPages []int
	flipClient := &mockFlipClient{
		fetchPageFn: func(params flip.FetchPageParams) (domain.FlipPaymentListResponse, error) {
			mu.Lock()
			requestedPages = append(requestedPages, params.Page)
			mu.Unlock()
			return domain.FlipPaymentListResponse{
				TotalData:   60,
				DataPerPage: 10,
				TotalPage:   6,
				Page:        params.Page,
				Data: []domain.FlipPaymentItem{
					{
						ID:        domain.FlexString(fmt.Sprintf("P%d", params.Page)),
						LinkID:    "100001",
						Status:    "SUCCESSFUL",
						Amount:    10000,
						CreatedAt: "2026-12-15 12:00:00",
					},
				},
			}, nil
		},
	}

	svc := NewSyncService(pgRepo, syncRepo, flipClient, config.Config{
		LookbackDays: 2,
		FlipPageSize: 10,
	}, fixedClock{t: wibTime(2026, 12, 16, 12, 0)})

	res, err := svc.RunRollingSync(context.Background(), domain.SyncOptions{})
	if err != nil {
		t.Fatalf("RunRollingSync error: %v", err)
	}
	slices.Sort(requestedPages)
	wantPages := []int{3, 4, 5, 6}
	if !slices.Equal(requestedPages, wantPages) {
		t.Fatalf("expected requested pages %v, got %v", wantPages, requestedPages)
	}
	if res.LastPage != 6 || res.TotalPageReported != 6 || res.TotalDataReported != 60 || !res.Done {
		t.Fatalf("unexpected sync result: %+v", res)
	}
	if syncRepo.finishedStatus != "success" {
		t.Fatalf("expected status success, got %q", syncRepo.finishedStatus)
	}
}

func TestSyncService_ResumeDiscoversNewPagesRespectsMaxPages(t *testing.T) {
	pgRepo := &mockFlipPaymentRepo{}
	detail := `{"lastPage":2,"totalDataReported":40,"totalPageReported":4}`
	syncRepo := &mockSyncRunRepo{
		partialRun: &domain.PartialSyncRun{
			ID:              13,
			PagesFetched:    2,
			RecordsUpserted: 20,
			DetailJSON:      &detail,
		},
	}

	var mu sync.Mutex
	var requestedPages []int
	flipClient := &mockFlipClient{
		fetchPageFn: func(params flip.FetchPageParams) (domain.FlipPaymentListResponse, error) {
			mu.Lock()
			requestedPages = append(requestedPages, params.Page)
			mu.Unlock()
			return domain.FlipPaymentListResponse{
				TotalData:   60,
				DataPerPage: 10,
				TotalPage:   6,
				Page:        params.Page,
				Data: []domain.FlipPaymentItem{
					{
						ID:        domain.FlexString(fmt.Sprintf("P%d", params.Page)),
						LinkID:    "100001",
						Status:    "SUCCESSFUL",
						Amount:    10000,
						CreatedAt: "2026-12-15 12:00:00",
					},
				},
			}, nil
		},
	}

	svc := NewSyncService(pgRepo, syncRepo, flipClient, config.Config{
		LookbackDays: 2,
		FlipPageSize: 10,
	}, fixedClock{t: wibTime(2026, 12, 16, 12, 0)})

	maxPages := 2
	res, err := svc.RunRollingSync(context.Background(), domain.SyncOptions{
		MaxPages: &maxPages,
	})
	if err != nil {
		t.Fatalf("RunRollingSync error: %v", err)
	}
	slices.Sort(requestedPages)
	wantPages := []int{3, 4}
	if !slices.Equal(requestedPages, wantPages) {
		t.Fatalf("expected requested pages %v, got %v", wantPages, requestedPages)
	}
	if res.LastPage != 4 || res.TotalPageReported != 6 || !res.Truncated || res.Done {
		t.Fatalf("unexpected partial sync result: %+v", res)
	}
	if syncRepo.finishedStatus != "partial" {
		t.Fatalf("expected status partial, got %q", syncRepo.finishedStatus)
	}
}

func TestSyncService_LongRunDiscoversNewPagesMidSync(t *testing.T) {
	pgRepo := &mockFlipPaymentRepo{}
	syncRepo := &mockSyncRunRepo{}

	var mu sync.Mutex
	var requestedPages []int
	flipClient := &mockFlipClient{
		fetchPageFn: func(params flip.FetchPageParams) (domain.FlipPaymentListResponse, error) {
			mu.Lock()
			requestedPages = append(requestedPages, params.Page)
			mu.Unlock()
			totalPage := 2
			totalData := 20
			if params.Page >= 2 {
				totalPage = 4
				totalData = 40
			}
			return domain.FlipPaymentListResponse{
				TotalData:   totalData,
				DataPerPage: 10,
				TotalPage:   totalPage,
				Page:        params.Page,
				Data: []domain.FlipPaymentItem{
					{
						ID:        domain.FlexString(fmt.Sprintf("P%d", params.Page)),
						LinkID:    "100001",
						Status:    "SUCCESSFUL",
						Amount:    10000,
						CreatedAt: "2026-12-02 12:00:00",
					},
				},
			}, nil
		},
	}

	svc := NewSyncService(pgRepo, syncRepo, flipClient, config.Config{
		LookbackDays: 2,
		FlipPageSize: 10,
	}, fixedClock{t: wibTime(2026, 12, 16, 12, 0)})

	startDate := "2026-12-01"
	endDate := "2026-12-05"
	res, err := svc.RunRollingSync(context.Background(), domain.SyncOptions{
		StartDate: &startDate,
		EndDate:   &endDate,
	})
	if err != nil {
		t.Fatalf("RunRollingSync error: %v", err)
	}
	slices.Sort(requestedPages)
	wantPages := []int{1, 2, 3, 4}
	if !slices.Equal(requestedPages, wantPages) {
		t.Fatalf("expected requested pages %v, got %v", wantPages, requestedPages)
	}
	if !res.Done || res.LastPage != 4 || res.TotalPageReported != 4 || res.TotalDataReported != 40 {
		t.Fatalf("unexpected sync result: %+v", res)
	}
}

func TestSyncService_FailRunUsesBoundedTimeoutContext(t *testing.T) {
	pgRepo := &mockFlipPaymentRepo{}
	syncRepo := &mockSyncRunRepo{}
	flipClient := &mockFlipClient{
		fetchPageFn: func(_ flip.FetchPageParams) (domain.FlipPaymentListResponse, error) {
			return domain.FlipPaymentListResponse{}, context.Canceled
		},
	}

	svc := NewSyncService(pgRepo, syncRepo, flipClient, config.Config{
		LookbackDays: 2,
		FlipPageSize: 200,
	}, fixedClock{t: wibTime(2026, 12, 16, 12, 0)})

	canceledCtx, cancel := context.WithCancel(context.Background())
	cancel()

	_, err := svc.RunRollingSync(canceledCtx, domain.SyncOptions{})
	if err == nil {
		t.Fatal("expected error from canceled sync")
	}
	if !syncRepo.finishedCtxHasDeadline {
		t.Fatal("expected FinishSyncRun to receive a context with deadline")
	}
	if syncRepo.finishedCtxErr != nil {
		t.Fatalf("expected FinishSyncRun context to be active, got err=%v", syncRepo.finishedCtxErr)
	}
	remaining := time.Until(syncRepo.finishedCtxDeadline)
	if remaining <= 0 || remaining > failRunTimeout {
		t.Fatalf("expected FinishSyncRun deadline within (0, %v], got %v", failRunTimeout, remaining)
	}
}
