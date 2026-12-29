package service

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/ezmeterai/tools-be/internal/domain"
)

func TestExtractNumericFlipLinkID(t *testing.T) {
	ref := "777888999"
	tests := []struct {
		name    string
		details string
		ref     *string
		want    string
	}{
		{
			name:    "object with 19-digit integer link_id",
			details: `{"link_id":1234567890123456789}`,
			want:    "1234567890123456789",
		},
		{
			name:    "single encoded JSON string with nested data.bill_link_id",
			details: `"{\"data\":{\"bill_link_id\":987654321098765432}}"`,
			want:    "987654321098765432",
		},
		{
			name:    "double encoded JSON string",
			details: `"\"{\\\"link_id\\\":\\\"555666777888999111\\\"}\""`,
			want:    "555666777888999111",
		},
		{
			name:    "regex fallback on non-JSON string",
			details: `"raw prefix \"bill_link_id\": 11223344556677889 trailing"`,
			want:    "11223344556677889",
		},
		{
			name:    "numeric reference fallback",
			details: `null`,
			ref:     &ref,
			want:    "777888999",
		},
		{
			name:    "non-numeric reference ignored",
			details: `{}`,
			ref:     strPtr("INV-ABC"),
			want:    "",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := domain.ExtractNumericFlipLinkID(json.RawMessage(tc.details), tc.ref)
			if tc.want == "" {
				if got != nil {
					t.Fatalf("expected nil, got %q", *got)
				}
				return
			}
			if got == nil || *got != tc.want {
				t.Fatalf("got %v, want %q", got, tc.want)
			}
		})
	}
}

func TestRunDailyReconciliation_Pass1AndPass2AndNotify(t *testing.T) {
	pgRepo := &mockFlipPaymentRepo{
		successfulForDate: []domain.PgFlipPayment{
			// 1. Exact match
			{ID: "PG1", LinkID: "10001", ReferenceID: strPtr("INV1"), Amount: 10000, Status: "SUCCESSFUL", CreatedAt: "2026-12-15 09:00:00"},
			// 2. Amount mismatch
			{ID: "PG2", LinkID: "10002", ReferenceID: strPtr("INV2"), Amount: 20500, Status: "SUCCESSFUL", CreatedAt: "2026-12-15 10:00:00"},
			// 3. PG only (unpaid in sys)
			{ID: "PG3", LinkID: "10003", ReferenceID: strPtr("INV3"), Amount: 30000, Status: "SUCCESSFUL", CreatedAt: "2026-12-15 11:00:00"},
		},
		byKeysResult: []domain.PgFlipPayment{
			// Cross-midnight match for INV4
			{ID: "PG4", LinkID: "10004", ReferenceID: strPtr("INV4"), Amount: 40000, Status: "SUCCESSFUL", CreatedAt: "2026-12-14 23:59:50"},
		},
	}
	sysRepo := &mockOrdersRepo{
		paidOnDate: []domain.SysOrder{
			{OrderID: 1, InvoiceID: "INV1", OrderStatus: "paid", Total: 10000, LinkID: strPtr("10001")},
			{OrderID: 2, InvoiceID: "INV2", OrderStatus: "paid", Total: 20000, LinkID: strPtr("10002")},
			// Cross-midnight paid on 2026-12-15
			{OrderID: 4, InvoiceID: "INV4", OrderStatus: "paid", Total: 40000, LinkID: strPtr("10004")},
			// Sys only
			{OrderID: 5, InvoiceID: "INV5", OrderStatus: "paid", Total: 50000, LinkID: strPtr("10005")},
		},
		lookupByInv: []domain.SysOrder{
			{OrderID: 3, InvoiceID: "INV3", OrderStatus: "pending", Total: 30000, LinkID: strPtr("10003")},
		},
	}
	var events []string
	reconRepo := &mockReconciliationRepo{
		onSave:           func() { events = append(events, "save") },
		onUpdateNotified: func() { events = append(events, "update_notified_at") },
	}
	notifier := &mockNotifier{
		returnOK: true,
		onSend:   func() { events = append(events, "notify") },
	}
	svc := NewReconcileService(pgRepo, reconRepo, sysRepo, nil, notifier, fixedClock{t: wibTime(2026, 12, 16, 1, 0)})

	res, err := svc.RunDailyReconciliation(context.Background(), "", true)
	if err != nil {
		t.Fatalf("RunDailyReconciliation error: %v", err)
	}
	if res.TargetDate != "2026-12-15" {
		t.Fatalf("expected default H-1 targetDate 2026-12-15, got %s", res.TargetDate)
	}
	if res.MatchedCount != 2 || res.AmountMismatchCount != 1 || res.PGOnlyCount != 1 || res.SysOnlyCount != 1 {
		t.Fatalf("unexpected counts: %+v", res)
	}
	if res.Status != domain.RunStatusMismatch || !res.Notified || len(notifier.messages) != 1 {
		t.Fatalf("unexpected status/notify: %+v msgs=%d", res, len(notifier.messages))
	}
	if !strings.Contains(notifier.messages[0], "*[FLIP RECONCILIATION 2026-12-15]* — *MISMATCH*") {
		t.Fatalf("unexpected WA message: %s", notifier.messages[0])
	}
	wantEvents := []string{"save", "notify", "update_notified_at"}
	if !slices.Equal(events, wantEvents) {
		t.Fatalf("expected event order %v, got %v", wantEvents, events)
	}
	if reconRepo.savedSummary.NotifiedAt != nil {
		t.Fatalf("expected initial SaveReconciliationResult NotifiedAt to be nil, got %v", *reconRepo.savedSummary.NotifiedAt)
	}
	if reconRepo.notifiedRunID != res.RunID || reconRepo.notifiedAt == nil {
		t.Fatalf("expected notified_at updated for runID=%d, got runID=%d notifiedAt=%v", res.RunID, reconRepo.notifiedRunID, reconRepo.notifiedAt)
	}
}

func TestRunDailyReconciliation_SaveFailureSkipsNotification(t *testing.T) {
	pgRepo := &mockFlipPaymentRepo{
		successfulForDate: []domain.PgFlipPayment{
			{ID: "PG1", LinkID: "10001", ReferenceID: strPtr("INV1"), Amount: 10000, Status: "SUCCESSFUL", CreatedAt: "2026-12-15 09:00:00"},
		},
	}
	sysRepo := &mockOrdersRepo{}
	reconRepo := &mockReconciliationRepo{saveErr: errors.New("mysql down")}
	notifier := &mockNotifier{returnOK: true}
	svc := NewReconcileService(pgRepo, reconRepo, sysRepo, nil, notifier, fixedClock{t: wibTime(2026, 12, 16, 1, 0)})

	_, err := svc.RunDailyReconciliation(context.Background(), "2026-12-15", true)
	if err == nil || !strings.Contains(err.Error(), "mysql down") {
		t.Fatalf("expected mysql down error, got %v", err)
	}
	if len(notifier.messages) != 0 {
		t.Fatalf("expected 0 WhatsApp messages when save fails, got %d", len(notifier.messages))
	}
	if reconRepo.notifiedAt != nil {
		t.Fatalf("expected notifiedAt to remain nil when save fails, got %v", *reconRepo.notifiedAt)
	}
}

func TestRunDailyReconciliation_MatchedSuppressesNotification(t *testing.T) {
	pgRepo := &mockFlipPaymentRepo{
		successfulForDate: []domain.PgFlipPayment{
			{ID: "PG1", LinkID: "10001", ReferenceID: strPtr("INV1"), Amount: 10000, Status: "SUCCESSFUL", CreatedAt: "2026-12-15 09:00:00"},
		},
	}
	sysRepo := &mockOrdersRepo{
		paidOnDate: []domain.SysOrder{
			{OrderID: 1, InvoiceID: "INV1", OrderStatus: "paid", Total: 10000, LinkID: strPtr("10001")},
		},
	}
	reconRepo := &mockReconciliationRepo{}
	notifier := &mockNotifier{returnOK: true}
	svc := NewReconcileService(pgRepo, reconRepo, sysRepo, nil, notifier, fixedClock{t: wibTime(2026, 12, 16, 1, 0)})

	res, err := svc.RunDailyReconciliation(context.Background(), "2026-12-15", true)
	if err != nil {
		t.Fatalf("RunDailyReconciliation error: %v", err)
	}
	if res.Status != domain.RunStatusMatched {
		t.Fatalf("expected status %s, got %s", domain.RunStatusMatched, res.Status)
	}
	if res.Notified {
		t.Fatalf("expected Notified=false when status is matched, got true")
	}
	if len(notifier.messages) != 0 {
		t.Fatalf("expected 0 notifier calls when status is matched, got %d", len(notifier.messages))
	}
	if reconRepo.savedSummary.NotifiedAt != nil {
		t.Fatalf("expected NotifiedAt=nil when notification is suppressed, got %v", *reconRepo.savedSummary.NotifiedAt)
	}
}

func TestReconcileByInvoices_LiveCheckAndAutoResolve(t *testing.T) {
	liveFetched := false
	pgRepo := &mockFlipPaymentRepo{
		byKeysFn: func(_, _ []string) ([]domain.PgFlipPayment, error) {
			if !liveFetched {
				// Before live check: PG pending
				return []domain.PgFlipPayment{
					{ID: "PG10", LinkID: "1234567", ReferenceID: strPtr("INV10"), Amount: 15000, Status: "PENDING", CreatedAt: "2026-12-15 10:00:00"},
				}, nil
			}
			// After live upsert: SUCCESSFUL
			return []domain.PgFlipPayment{
				{ID: "PG10", LinkID: "1234567", ReferenceID: strPtr("INV10"), Amount: 15000, Status: "SUCCESSFUL", CreatedAt: "2026-12-15 10:00:00"},
			}, nil
		},
	}
	sysRepo := &mockOrdersRepo{
		orderDetails: []domain.SysOrderWithPayment{
			{
				OrderID:     10,
				InvoiceID:   "INV10",
				OrderStatus: "paid",
				Total:       15000,
				Reference:   strPtr("1234567"),
				Provider:    strPtr("flip"),
			},
			{
				OrderID:     11,
				InvoiceID:   "INV11",
				OrderStatus: "paid",
				Total:       20000,
				Reference:   strPtr("XEND-1"),
				Provider:    strPtr("xendit"),
			},
		},
	}
	flipClient := &mockFlipClient{
		fetchSingleLinkFn: func(linkID string) (domain.FlipPaymentListResponse, error) {
			liveFetched = true
			return domain.FlipPaymentListResponse{
				Data: []domain.FlipPaymentItem{
					{
						ID:        domain.FlexString("PG10"),
						LinkID:    domain.FlexString(linkID),
						Amount:    domain.FlexInt64(15000),
						Status:    "SUCCESSFUL",
						CreatedAt: "2026-12-15 10:00:00",
					},
				},
			}, nil
		},
	}
	reconRepo := &mockReconciliationRepo{}
	svc := NewReconcileService(pgRepo, reconRepo, sysRepo, flipClient, nil, fixedClock{t: wibTime(2026, 12, 16, 12, 0)})

	results, err := svc.ReconcileByInvoices(context.Background(), []string{"INV10", "INV11"})
	if err != nil {
		t.Fatalf("ReconcileByInvoices error: %v", err)
	}
	if len(results) != 2 {
		t.Fatalf("expected 2 results, got %d", len(results))
	}
	if results[0].Status != "MATCHED" || !results[0].LiveChecked {
		t.Fatalf("expected INV10 MATCHED with live_checked=true, got %+v", results[0])
	}
	if results[1].Status != "NON_FLIP_PROVIDER" {
		t.Fatalf("expected INV11 NON_FLIP_PROVIDER, got %+v", results[1])
	}
	if len(reconRepo.resolvedCalls) != 2 {
		t.Fatalf("expected 2 resolve calls, got %d", len(reconRepo.resolvedCalls))
	}
	byInv := make(map[string]bool)
	for _, rc := range reconRepo.resolvedCalls {
		byInv[rc.InvoiceID] = rc.IncrementMatched
	}
	if !byInv["INV10"] || byInv["INV11"] {
		t.Fatalf("unexpected IncrementMatched flags: %+v", reconRepo.resolvedCalls)
	}
}

func TestRunDailyReconciliation_CrossProviderDoublePaymentFlaggedCritical(t *testing.T) {
	pgRepo := &mockFlipPaymentRepo{
		successfulForDate: []domain.PgFlipPayment{
			{ID: "PG-X", LinkID: "20001", ReferenceID: strPtr("INV-X"), Amount: 25000, Status: "SUCCESSFUL", CreatedAt: "2026-12-15 09:00:00"},
		},
	}
	sysRepo := &mockOrdersRepo{
		lookupByInv: []domain.SysOrder{
			{OrderID: 77, InvoiceID: "INV-X", OrderStatus: "paid", Total: 25000, LinkID: strPtr("DOKU-1"), Provider: strPtr("doku")},
		},
	}
	reconRepo := &mockReconciliationRepo{}
	svc := NewReconcileService(pgRepo, reconRepo, sysRepo, nil, nil, fixedClock{t: wibTime(2026, 12, 16, 1, 0)})

	res, err := svc.RunDailyReconciliation(context.Background(), "2026-12-15", false)
	if err != nil {
		t.Fatalf("RunDailyReconciliation error: %v", err)
	}
	if res.Status != domain.RunStatusMismatch || res.PGOnlyCount != 1 || res.MatchedCount != 0 {
		t.Fatalf("expected MISMATCH with pgOnly=1 matched=0, got %+v", res)
	}
	if len(reconRepo.savedItems) != 1 ||
		reconRepo.savedItems[0].Severity != domain.SeverityCritical ||
		reconRepo.savedItems[0].Category != domain.CategoryPGOnlyOrUnpaidInSys ||
		!strings.Contains(reconRepo.savedItems[0].ActionNote, "doku") {
		t.Fatalf("unexpected saved discrepancy: %+v", reconRepo.savedItems)
	}
}

func TestReconcileByInvoices_DuplicateSuccessfulFlipNotAutoResolved(t *testing.T) {
	pgRepo := &mockFlipPaymentRepo{
		byKeysResult: []domain.PgFlipPayment{
			{ID: "PG1", LinkID: "1234567", ReferenceID: strPtr("INV-DUP"), Amount: 15000, Status: "SUCCESSFUL", CreatedAt: "2026-12-15 09:00:00"},
			{ID: "PG2", LinkID: "1234567", ReferenceID: strPtr("INV-DUP"), Amount: 15000, Status: "SUCCESSFUL", CreatedAt: "2026-12-15 10:00:00"},
		},
	}
	sysRepo := &mockOrdersRepo{
		orderDetails: []domain.SysOrderWithPayment{
			{OrderID: 50, InvoiceID: "INV-DUP", OrderStatus: "paid", Total: 15000, Reference: strPtr("1234567"), Provider: strPtr("flip")},
		},
	}
	reconRepo := &mockReconciliationRepo{}
	svc := NewReconcileService(pgRepo, reconRepo, sysRepo, nil, nil, fixedClock{t: wibTime(2026, 12, 16, 12, 0)})

	results, err := svc.ReconcileByInvoices(context.Background(), []string{"INV-DUP"})
	if err != nil {
		t.Fatalf("ReconcileByInvoices error: %v", err)
	}
	if len(results) != 1 {
		t.Fatalf("expected 1 result, got %d", len(results))
	}
	if results[0].Status != "MISMATCH" || results[0].Severity == nil || *results[0].Severity != domain.SeverityCritical {
		t.Fatalf("expected MISMATCH CRITICAL, got %+v", results[0])
	}
	if len(reconRepo.resolvedCalls) != 0 {
		t.Fatalf("duplicate SUCCESSFUL payments must not auto-resolve, got %d resolve calls", len(reconRepo.resolvedCalls))
	}
	if len(reconRepo.updatedOpenCalls) != 1 {
		t.Fatalf("expected 1 update open items call, got %d", len(reconRepo.updatedOpenCalls))
	}
}

func TestPickBestPG_Deterministic(t *testing.T) {
	p1 := domain.PgFlipPayment{ID: "PG1", Status: "SUCCESSFUL", CreatedAt: "2026-12-15 09:00:00", CompletedAt: strPtr("2026-12-15 09:05:00")}
	p2 := domain.PgFlipPayment{ID: "PG2", Status: "SUCCESSFUL", CreatedAt: "2026-12-15 08:00:00", CompletedAt: strPtr("2026-12-15 09:10:00")}
	p3 := domain.PgFlipPayment{ID: "PG3", Status: "SUCCESSFUL", CreatedAt: "2026-12-15 08:00:00", CompletedAt: strPtr("2026-12-15 09:10:00")}

	g1 := pickBestPG([]domain.PgFlipPayment{p1, p2})
	g2 := pickBestPG([]domain.PgFlipPayment{p2, p1})
	if g1 == nil || g2 == nil || g1.ID != "PG2" || g2.ID != "PG2" {
		t.Fatalf("expected latest CompletedAt PG2 regardless of order, got %v / %v", g1, g2)
	}

	t1 := pickBestPG([]domain.PgFlipPayment{p2, p3})
	t2 := pickBestPG([]domain.PgFlipPayment{p3, p2})
	if t1 == nil || t2 == nil || t1.ID != "PG3" || t2.ID != "PG3" {
		t.Fatalf("expected deterministic ID tie-breaker PG3 regardless of order, got %v / %v", t1, t2)
	}
}
