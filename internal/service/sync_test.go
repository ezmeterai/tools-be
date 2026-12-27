package service

import (
	"context"
	"testing"

	"github.com/ezmeterai/mcp-go/internal/config"
	"github.com/ezmeterai/mcp-go/internal/domain"
	"github.com/ezmeterai/mcp-go/internal/integration/flip"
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
