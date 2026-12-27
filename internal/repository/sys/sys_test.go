package sys

import (
	"context"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/jmoiron/sqlx"
)

func newMockSysDB(t *testing.T) (*sqlx.DB, sqlmock.Sqlmock) {
	t.Helper()
	db, mock, err := sqlmock.New(sqlmock.QueryMatcherOption(sqlmock.QueryMatcherRegexp))
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return sqlx.NewDb(db, "mysql"), mock
}

func TestSearchOrdersByKeys_ExecutesSeparateIndexedQueries(t *testing.T) {
	db, mock := newMockSysDB(t)
	repo := NewOrdersRepository(db)

	cols := []string{
		"order_id", "invoice_id", "order_status", "amount", "payment_fee", "total",
		"order_created_at", "link_id_reference", "payment_details", "paid_at",
		"channel_name", "channel_provider",
	}

	// Query 1: WHERE o.invoice_id IN (?)
	mock.ExpectQuery(`WHERE o\.invoice_id IN \(\?\)`).
		WithArgs("INV100").
		WillReturnRows(sqlmock.NewRows(cols).AddRow(
			int64(1), "INV100", "paid", int64(10000), int64(500), int64(10500),
			"2026-12-15 10:00:00", "987654321012345678", `{"link_id":987654321012345678}`, "2026-12-15 10:02:00",
			"Flip QRIS", "flip",
		))

	// Query 2: WHERE op.reference IN (?)
	mock.ExpectQuery(`WHERE op\.reference IN \(\?\)`).
		WithArgs("987654321012345678").
		WillReturnRows(sqlmock.NewRows(cols))

	rows, err := repo.SearchOrdersByKeys(context.Background(), []string{"INV100", "987654321012345678"})
	if err != nil {
		t.Fatalf("SearchOrdersByKeys error: %v", err)
	}
	if len(rows) != 1 {
		t.Fatalf("expected 1 order, got %d", len(rows))
	}
	if rows[0].LinkID == nil || *rows[0].LinkID != "987654321012345678" {
		t.Fatalf("expected big int link_id preserved, got %v", rows[0].LinkID)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestLookupOrdersByInvoiceIDs_LoadsProvider(t *testing.T) {
	db, mock := newMockSysDB(t)
	repo := NewOrdersRepository(db)

	cols := []string{"order_id", "invoice_id", "order_status", "total", "link_id", "paid_at", "provider"}
	mock.ExpectQuery(`LEFT JOIN payment_channels pc ON op\.payment_channel_id = pc\.id`).
		WithArgs("INV200", "INV201").
		WillReturnRows(sqlmock.NewRows(cols).
			AddRow(int64(20), "INV200", "paid", int64(25000), "DOKU-1", "2026-12-15 11:00:00", "doku").
			AddRow(int64(21), "INV201", "paid", int64(30000), "  ", "2026-12-15 12:00:00", "   "))

	rows, err := repo.LookupOrdersByInvoiceIDs(context.Background(), []string{"INV200", "INV201"})
	if err != nil {
		t.Fatalf("LookupOrdersByInvoiceIDs error: %v", err)
	}
	if len(rows) != 2 {
		t.Fatalf("expected 2 rows, got %d", len(rows))
	}
	if rows[0].Provider == nil || *rows[0].Provider != "doku" {
		t.Fatalf("expected provider doku, got %v", rows[0].Provider)
	}
	if rows[1].Provider != nil || rows[1].LinkID != nil {
		t.Fatalf("expected blank provider and link_id normalized to nil, got %+v", rows[1])
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestGetPaidFlipOrdersForDate_DeduplicatesAndLoadsProvider(t *testing.T) {
	db, mock := newMockSysDB(t)
	repo := NewOrdersRepository(db)

	cols := []string{"order_id", "invoice_id", "order_status", "total", "link_id", "paid_at", "provider"}
	mock.ExpectQuery(`pc\.provider AS provider`).
		WithArgs("2026-12-15 00:00:00", "2026-12-16 00:00:00", "2026-12-15 00:00:00", "2026-12-16 00:00:00").
		WillReturnRows(sqlmock.NewRows(cols).
			AddRow(int64(1), "INV1", "paid", int64(10000), "1001", "2026-12-15 09:00:00", "flip").
			AddRow(int64(1), "INV1", "paid", int64(10000), "1001", "2026-12-15 09:00:00", "flip"))

	rows, err := repo.GetPaidFlipOrdersForDate(context.Background(), "2026-12-15 00:00:00", "2026-12-16 00:00:00")
	if err != nil {
		t.Fatalf("GetPaidFlipOrdersForDate error: %v", err)
	}
	if len(rows) != 1 || rows[0].Provider == nil || *rows[0].Provider != "flip" {
		t.Fatalf("expected 1 deduplicated flip order, got %+v", rows)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}
