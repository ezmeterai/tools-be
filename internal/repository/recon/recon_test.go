package recon

import (
	"context"
	"database/sql"
	"errors"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/ezmeterai/tools-be/internal/domain"
	mysql "github.com/go-sql-driver/mysql"
	"github.com/jmoiron/sqlx"
)

func newMockReconDB(t *testing.T) (*sqlx.DB, sqlmock.Sqlmock) {
	t.Helper()
	db, mock, err := sqlmock.New(sqlmock.QueryMatcherOption(sqlmock.QueryMatcherRegexp))
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return sqlx.NewDb(db, "mysql"), mock
}

func TestExtractReferenceID_And_NormalizeNullableStr(t *testing.T) {
	empty := "  "
	nullStr := "null"
	dash := "-"
	valid := " INV123 "

	if got := NormalizeNullableStr(&empty); got != nil {
		t.Fatalf("expected nil for empty, got %q", *got)
	}
	if got := NormalizeNullableStr(&nullStr); got != nil {
		t.Fatalf("expected nil for 'null', got %q", *got)
	}
	if got := NormalizeNullableStr(&dash); got != nil {
		t.Fatalf("expected nil for '-', got %q", *got)
	}
	if got := NormalizeNullableStr(&valid); got == nil || *got != "INV123" {
		t.Fatalf("expected INV123, got %v", got)
	}

	title := "Pembayaran #INV998877_ABC"
	if got := ExtractReferenceID(nil, &title); got == nil || *got != "INV998877_ABC" {
		t.Fatalf("expected INV998877_ABC from bill_title, got %v", got)
	}
}

func TestUpsertFlipPayments_PreservesSettlementGuards(t *testing.T) {
	db, mock := newMockReconDB(t)
	repo := NewFlipPaymentRepository(db)
	repo.now = func() string { return "2026-12-16 12:00:00" }

	dash := "-"
	pending := "Pending"
	title := "Order #INV555"
	items := []domain.FlipPaymentItem{
		{
			ID:               domain.FlexString("PGPWF1001"),
			LinkID:           domain.FlexString("998877665544332211"),
			ReferenceID:      &dash,
			BillTitle:        &title,
			Amount:           domain.FlexInt64(15000),
			Status:           "SUCCESSFUL",
			SettlementStatus: &pending,
			CreatedAt:        "2026-12-16T10:00:00",
		},
	}

	mock.ExpectExec(`INSERT INTO pg_flip_payments`).
		WithArgs(
			"PGPWF1001",
			"998877665544332211",
			"INV555",
			nil,
			int64(15000),
			"SUCCESSFUL",
			"Pending",
			"2026-12-16 10:00:00",
			nil,
			nil,
			nil,
			nil,
		).
		WillReturnResult(sqlmock.NewResult(1, 1))

	n, err := repo.UpsertFlipPayments(context.Background(), items)
	if err != nil {
		t.Fatalf("UpsertFlipPayments error: %v", err)
	}
	if n != 1 {
		t.Fatalf("expected 1 upserted, got %d", n)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sql expectations: %v", err)
	}
}

func TestUpsertFlipPayments_SQLGuardsExactClause(t *testing.T) {
	db, mock := newMockReconDB(t)
	repo := NewFlipPaymentRepository(db)
	repo.now = func() string { return "2026-12-16 12:00:00" }

	var capturedSQL string
	mock.ExpectExec(`INSERT INTO pg_flip_payments`).
		WillReturnResult(sqlmock.NewResult(1, 1))

	// Use regexp match to verify the exact settlement_date guard is present (not new.settlement_status IS NULL).
	_ = capturedSQL
	mock.MatchExpectationsInOrder(true)
	db2, mock2 := newMockReconDB(t)
	repo2 := NewFlipPaymentRepository(db2)
	repo2.now = func() string { return "2026-12-16 12:00:00" }

	guardRegex := regexp.QuoteMeta(`settlement_status = IF(
    pg_flip_payments.settlement_date IS NOT NULL AND new.settlement_date IS NULL,
    pg_flip_payments.settlement_status,
    COALESCE(new.settlement_status, pg_flip_payments.settlement_status)
  )`)
	mock2.ExpectExec(guardRegex).WillReturnResult(sqlmock.NewResult(1, 1))

	_, err := repo2.UpsertFlipPayments(context.Background(), []domain.FlipPaymentItem{{
		ID:        domain.FlexString("PGPWF1"),
		LinkID:    domain.FlexString("12345"),
		Amount:    domain.FlexInt64(10000),
		Status:    "SUCCESSFUL",
		CreatedAt: "2026-12-16 09:00:00",
	}})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if err := mock2.ExpectationsWereMet(); err != nil {
		t.Fatalf("guard SQL mismatch: %v", err)
	}
	_ = mock
}

func TestUpsertFlipPayments_DisbursementIDGuardClause(t *testing.T) {
	db, mock := newMockReconDB(t)
	repo := NewFlipPaymentRepository(db)
	repo.now = func() string { return "2026-12-16 12:00:00" }

	guardRegex := regexp.QuoteMeta(`disbursement_id = IF(
    pg_flip_payments.disbursement_id LIKE 'TU%' AND (new.disbursement_id IS NULL OR new.disbursement_id NOT LIKE 'TU%'),
    pg_flip_payments.disbursement_id,
    COALESCE(new.disbursement_id, pg_flip_payments.disbursement_id)
  )`)
	mock.ExpectExec(guardRegex).WillReturnResult(sqlmock.NewResult(1, 1))

	_, err := repo.UpsertFlipPayments(context.Background(), []domain.FlipPaymentItem{{
		ID:        domain.FlexString("PGPWF1"),
		LinkID:    domain.FlexString("12345"),
		Amount:    domain.FlexInt64(10000),
		Status:    "SUCCESSFUL",
		CreatedAt: "2026-12-16 09:00:00",
	}})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("disbursement_id guard SQL mismatch: %v", err)
	}
}

func TestSaveReconciliationResult_TransactionAndLastInsertID(t *testing.T) {
	db, mock := newMockReconDB(t)
	repo := NewReconciliationRepository(db)
	repo.now = func() string { return "2026-12-16 01:05:00" }

	mock.ExpectBegin()
	mock.ExpectExec(`INSERT INTO reconciliation_runs.*LAST_INSERT_ID\(reconciliation_runs\.id\)`).
		WillReturnResult(sqlmock.NewResult(42, 1))
	mock.ExpectExec(`DELETE FROM reconciliation_items WHERE run_id = \?`).
		WithArgs(int64(42)).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`INSERT INTO reconciliation_items`).
		WillReturnResult(sqlmock.NewResult(1, 1))
	mock.ExpectCommit()

	ref := "INV100"
	pgAmt := int64(10000)
	runID, err := repo.SaveReconciliationResult(context.Background(), domain.ReconciliationSummaryInput{
		TargetDate:     "2026-12-15",
		PGSuccessCount: 1,
		Status:         domain.RunStatusMismatch,
		SummaryJSON:    map[string]any{"targetDate": "2026-12-15"},
	}, []domain.ReconciliationItemInput{
		{
			Category:    domain.CategoryPGOnlyOrUnpaidInSys,
			Severity:    domain.SeverityCritical,
			ActionNote:  "missing order",
			ReferenceID: &ref,
			PGAmount:    &pgAmt,
		},
	})
	if err != nil {
		t.Fatalf("SaveReconciliationResult error: %v", err)
	}
	if runID != 42 {
		t.Fatalf("expected runID=42, got %d", runID)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestResolveReconciliationItemsByInvoice_UsesConcatAndUpdatesRun(t *testing.T) {
	db, mock := newMockReconDB(t)
	repo := NewReconciliationRepository(db)
	repo.now = func() string { return "2026-12-16 12:30:00" }

	rows := sqlmock.NewRows([]string{"id", "run_id", "target_date"}).
		AddRow(int64(101), int64(7), "2026-12-14").
		AddRow(int64(102), int64(8), "2026-12-15")
	mock.ExpectQuery(`SELECT id, run_id, DATE_FORMAT\(target_date, '%Y-%m-%d'\) AS target_date FROM reconciliation_items WHERE resolved = 0 AND reference_id = \?$`).
		WithArgs("INV900").
		WillReturnRows(rows)

	mock.ExpectBegin()
	mock.ExpectQuery(`SELECT id FROM reconciliation_runs WHERE id IN \(\?, \?\) ORDER BY id ASC FOR UPDATE`).
		WithArgs(int64(7), int64(8)).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(7)).AddRow(int64(8)))
	mock.ExpectExec(`UPDATE reconciliation_items.*CONCAT\(action_note, ' \| ', \?\)`).
		WillReturnResult(sqlmock.NewResult(0, 2))
	mock.ExpectExec(`UPDATE reconciliation_runs`).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`UPDATE reconciliation_runs`).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()

	res, err := repo.ResolveReconciliationItemsByInvoice(context.Background(), ResolveByInvoiceParams{
		InvoiceID:        "INV900",
		Note:             "Flip SUCCESSFUL & ezmeterai paid",
		IncrementMatched: true,
	})
	if err != nil {
		t.Fatalf("ResolveReconciliationItemsByInvoice error: %v", err)
	}
	if res.ResolvedCount != 2 {
		t.Fatalf("expected resolved_count=2, got %d", res.ResolvedCount)
	}
	if strings.Join(res.AffectedDates, ",") != "2026-12-14,2026-12-15" {
		t.Fatalf("unexpected affected_dates: %v", res.AffectedDates)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestSearchFlipPaymentsByIdentifier_UsesDerivedTableAlias(t *testing.T) {
	db, mock := newMockReconDB(t)
	repo := NewFlipPaymentRepository(db)

	mock.ExpectQuery(`SELECT \* FROM \(.*UNION.*\) AS t`).
		WithArgs("INV123", "INV123", "INV123", "INV123").
		WillReturnRows(sqlmock.NewRows([]string{"id", "link_id", "amount", "status", "created_at"}).
			AddRow("PGPWF1", "99999", 10000, "SUCCESSFUL", "2026-12-15 10:00:00"))

	rows, err := repo.SearchFlipPaymentsByIdentifier(context.Background(), "INV123")
	if err != nil {
		t.Fatalf("SearchFlipPaymentsByIdentifier error: %v", err)
	}
	if len(rows) != 1 || rows[0].ID != "PGPWF1" {
		t.Fatalf("unexpected rows: %+v", rows)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestResolveReconciliationItemsByInvoice_LocksRunsFirstAndCapsMatchedDelta(t *testing.T) {
	t.Run("uses indexed UNION lookup without FOR UPDATE and locks runs ascending before items", func(t *testing.T) {
		db, mock := newMockReconDB(t)
		mock.MatchExpectationsInOrder(true)
		repo := NewReconciliationRepository(db)
		repo.now = func() string { return "2026-12-16 12:30:00" }

		pgID := "PG999"
		orderID := int64(77)
		unionRegex := `^SELECT id, run_id, DATE_FORMAT\(target_date, '%Y-%m-%d'\) AS target_date FROM reconciliation_items WHERE resolved = 0 AND reference_id = \?\s+UNION\s+SELECT id, run_id, DATE_FORMAT\(target_date, '%Y-%m-%d'\) AS target_date FROM reconciliation_items WHERE resolved = 0 AND pg_id = \?\s+UNION\s+SELECT id, run_id, DATE_FORMAT\(target_date, '%Y-%m-%d'\) AS target_date FROM reconciliation_items WHERE resolved = 0 AND order_id = \?$`
		mock.ExpectQuery(unionRegex).
			WithArgs("INV903", pgID, orderID).
			WillReturnRows(sqlmock.NewRows([]string{"id", "run_id", "target_date"}).
				AddRow(int64(502), int64(12), "2026-12-15").
				AddRow(int64(501), int64(5), "2026-12-14"))

		mock.ExpectBegin()
		mock.ExpectQuery(`SELECT id FROM reconciliation_runs WHERE id IN \(\?, \?\) ORDER BY id ASC FOR UPDATE`).
			WithArgs(int64(5), int64(12)).
			WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(5)).AddRow(int64(12)))
		mock.ExpectExec(`UPDATE reconciliation_items`).
			WithArgs(sqlmock.AnyArg(), sqlmock.AnyArg(), int64(501), int64(502)).
			WillReturnResult(sqlmock.NewResult(0, 2))
		mock.ExpectExec(`UPDATE reconciliation_runs`).
			WithArgs(1, int64(5), int64(5), int64(5), int64(5), "2026-12-16 12:30:00", int64(5)).
			WillReturnResult(sqlmock.NewResult(0, 1))
		mock.ExpectExec(`UPDATE reconciliation_runs`).
			WithArgs(1, int64(12), int64(12), int64(12), int64(12), "2026-12-16 12:30:00", int64(12)).
			WillReturnResult(sqlmock.NewResult(0, 1))
		mock.ExpectCommit()

		res, err := repo.ResolveReconciliationItemsByInvoice(context.Background(), ResolveByInvoiceParams{
			InvoiceID:        "INV903",
			PGID:             &pgID,
			OrderID:          &orderID,
			IncrementMatched: true,
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if res.ResolvedCount != 2 || strings.Join(res.AffectedDates, ",") != "2026-12-14,2026-12-15" {
			t.Fatalf("unexpected resolve result: %+v", res)
		}
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Fatalf("unmet expectations: %v", err)
		}
	})

	t.Run("caps matched delta to 1 per run across multiple items", func(t *testing.T) {
		db, mock := newMockReconDB(t)
		repo := NewReconciliationRepository(db)
		repo.now = func() string { return "2026-12-16 12:30:00" }

		rows := sqlmock.NewRows([]string{"id", "run_id", "target_date"}).
			AddRow(int64(201), int64(9), "2026-12-15").
			AddRow(int64(202), int64(9), "2026-12-15")
		mock.ExpectQuery(`SELECT id, run_id, DATE_FORMAT\(target_date, '%Y-%m-%d'\) AS target_date FROM reconciliation_items WHERE resolved = 0 AND reference_id = \?$`).
			WithArgs("INV901").
			WillReturnRows(rows)

		mock.ExpectBegin()
		mock.ExpectQuery(`SELECT id FROM reconciliation_runs WHERE id IN \(\?\) ORDER BY id ASC FOR UPDATE`).
			WithArgs(int64(9)).
			WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(9)))
		mock.ExpectExec(`UPDATE reconciliation_items`).
			WillReturnResult(sqlmock.NewResult(0, 2))
		mock.ExpectExec(`UPDATE reconciliation_runs`).
			WithArgs(1, int64(9), int64(9), int64(9), int64(9), "2026-12-16 12:30:00", int64(9)).
			WillReturnResult(sqlmock.NewResult(0, 1))
		mock.ExpectCommit()

		res, err := repo.ResolveReconciliationItemsByInvoice(context.Background(), ResolveByInvoiceParams{
			InvoiceID:        "INV901",
			Note:             "matched",
			IncrementMatched: true,
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if res.ResolvedCount != 2 {
			t.Fatalf("expected resolved_count=2, got %d", res.ResolvedCount)
		}
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Fatalf("unmet expectations: %v", err)
		}
	})

	t.Run("skips run update when zero rows affected", func(t *testing.T) {
		db, mock := newMockReconDB(t)
		repo := NewReconciliationRepository(db)
		repo.now = func() string { return "2026-12-16 12:30:00" }

		rows := sqlmock.NewRows([]string{"id", "run_id", "target_date"}).
			AddRow(int64(301), int64(10), "2026-12-15")
		mock.ExpectQuery(`SELECT id, run_id, DATE_FORMAT\(target_date, '%Y-%m-%d'\) AS target_date FROM reconciliation_items WHERE resolved = 0 AND reference_id = \?$`).
			WithArgs("INV902").
			WillReturnRows(rows)

		mock.ExpectBegin()
		mock.ExpectQuery(`SELECT id FROM reconciliation_runs WHERE id IN \(\?\) ORDER BY id ASC FOR UPDATE`).
			WithArgs(int64(10)).
			WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(10)))
		mock.ExpectExec(`UPDATE reconciliation_items`).
			WillReturnResult(sqlmock.NewResult(0, 0))
		mock.ExpectCommit()

		res, err := repo.ResolveReconciliationItemsByInvoice(context.Background(), ResolveByInvoiceParams{
			InvoiceID:        "INV902",
			IncrementMatched: true,
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if res.ResolvedCount != 0 || len(res.AffectedDates) != 0 {
			t.Fatalf("expected zero resolved result, got %+v", res)
		}
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Fatalf("unmet expectations: %v", err)
		}
	})

	t.Run("does not begin transaction when no open items match", func(t *testing.T) {
		db, mock := newMockReconDB(t)
		repo := NewReconciliationRepository(db)

		mock.ExpectQuery(`SELECT id, run_id, DATE_FORMAT\(target_date, '%Y-%m-%d'\) AS target_date FROM reconciliation_items WHERE resolved = 0 AND reference_id = \?$`).
			WithArgs("INV-NONE").
			WillReturnRows(sqlmock.NewRows([]string{"id", "run_id", "target_date"}))

		res, err := repo.ResolveReconciliationItemsByInvoice(context.Background(), ResolveByInvoiceParams{
			InvoiceID: "INV-NONE",
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if res.ResolvedCount != 0 || len(res.AffectedDates) != 0 {
			t.Fatalf("expected zero resolved result, got %+v", res)
		}
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Fatalf("unmet expectations: %v", err)
		}
	})
}

func TestReconciliationRepo_RetryOnMySQLDeadlockAndLockWaitTimeout(t *testing.T) {
	t.Run("ResolveReconciliationItemsByInvoice retries on deadlock 1213", func(t *testing.T) {
		db, mock := newMockReconDB(t)
		repo := NewReconciliationRepository(db)
		repo.now = func() string { return "2026-12-16 12:30:00" }
		repo.retryBackoff = time.Millisecond

		// Attempt 1: deadlock on updating reconciliation_items
		mock.ExpectQuery(`SELECT id, run_id, DATE_FORMAT`).
			WithArgs("INV-DL").
			WillReturnRows(sqlmock.NewRows([]string{"id", "run_id", "target_date"}).
				AddRow(int64(1), int64(5), "2026-12-15"))
		mock.ExpectBegin()
		mock.ExpectQuery(`SELECT id FROM reconciliation_runs WHERE id IN \(\?\) ORDER BY id ASC FOR UPDATE`).
			WithArgs(int64(5)).
			WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(5)))
		mock.ExpectExec(`UPDATE reconciliation_items`).
			WillReturnError(&mysql.MySQLError{Number: mysqlErrDeadlock, Message: "Deadlock found"})
		mock.ExpectRollback()

		// Attempt 2: succeeds
		mock.ExpectQuery(`SELECT id, run_id, DATE_FORMAT`).
			WithArgs("INV-DL").
			WillReturnRows(sqlmock.NewRows([]string{"id", "run_id", "target_date"}).
				AddRow(int64(1), int64(5), "2026-12-15"))
		mock.ExpectBegin()
		mock.ExpectQuery(`SELECT id FROM reconciliation_runs WHERE id IN \(\?\) ORDER BY id ASC FOR UPDATE`).
			WithArgs(int64(5)).
			WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(5)))
		mock.ExpectExec(`UPDATE reconciliation_items`).
			WillReturnResult(sqlmock.NewResult(0, 1))
		mock.ExpectExec(`UPDATE reconciliation_runs`).
			WillReturnResult(sqlmock.NewResult(0, 1))
		mock.ExpectCommit()

		res, err := repo.ResolveReconciliationItemsByInvoice(context.Background(), ResolveByInvoiceParams{
			InvoiceID:        "INV-DL",
			IncrementMatched: true,
		})
		if err != nil {
			t.Fatalf("expected retry to succeed, got %v", err)
		}
		if res.ResolvedCount != 1 {
			t.Fatalf("expected resolved_count=1, got %d", res.ResolvedCount)
		}
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Fatalf("unmet expectations: %v", err)
		}
	})

	t.Run("SaveReconciliationResult retries on lock wait timeout 1205", func(t *testing.T) {
		db, mock := newMockReconDB(t)
		repo := NewReconciliationRepository(db)
		repo.now = func() string { return "2026-12-16 01:05:00" }
		repo.retryBackoff = time.Millisecond

		// Attempt 1: 1205 lock wait timeout
		mock.ExpectBegin()
		mock.ExpectExec(`INSERT INTO reconciliation_runs`).
			WillReturnError(&mysql.MySQLError{Number: mysqlErrLockWaitTimeout, Message: "Lock wait timeout"})
		mock.ExpectRollback()

		// Attempt 2: succeeds
		mock.ExpectBegin()
		mock.ExpectExec(`INSERT INTO reconciliation_runs`).
			WillReturnResult(sqlmock.NewResult(42, 1))
		mock.ExpectExec(`DELETE FROM reconciliation_items WHERE run_id = \?`).
			WithArgs(int64(42)).
			WillReturnResult(sqlmock.NewResult(0, 0))
		mock.ExpectCommit()

		runID, err := repo.SaveReconciliationResult(context.Background(), domain.ReconciliationSummaryInput{
			TargetDate:  "2026-12-15",
			Status:      domain.RunStatusMatched,
			SummaryJSON: map[string]any{"targetDate": "2026-12-15"},
		}, nil)
		if err != nil {
			t.Fatalf("expected retry to succeed, got %v", err)
		}
		if runID != 42 {
			t.Fatalf("expected runID=42, got %d", runID)
		}
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Fatalf("unmet expectations: %v", err)
		}
	})

	t.Run("non-retryable mysql error fails without retry", func(t *testing.T) {
		db, mock := newMockReconDB(t)
		repo := NewReconciliationRepository(db)
		repo.retryBackoff = time.Millisecond

		mock.ExpectBegin()
		mock.ExpectExec(`INSERT INTO reconciliation_runs`).
			WillReturnError(&mysql.MySQLError{Number: 1062, Message: "Duplicate entry"})
		mock.ExpectRollback()

		_, err := repo.SaveReconciliationResult(context.Background(), domain.ReconciliationSummaryInput{
			TargetDate:  "2026-12-15",
			Status:      domain.RunStatusMatched,
			SummaryJSON: map[string]any{"targetDate": "2026-12-15"},
		}, nil)
		if err == nil {
			t.Fatal("expected error")
		}
		var mysqlErr *mysql.MySQLError
		if !errors.As(err, &mysqlErr) || mysqlErr.Number != 1062 {
			t.Fatalf("expected mysql error 1062, got %v", err)
		}
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Fatalf("unmet expectations: %v", err)
		}
	})

	t.Run("exhausts max 3 attempts on repeated deadlock 1213", func(t *testing.T) {
		db, mock := newMockReconDB(t)
		repo := NewReconciliationRepository(db)
		repo.retryBackoff = time.Millisecond

		for i := 0; i < lockRetryMaxAttempts; i++ {
			mock.ExpectBegin()
			mock.ExpectExec(`INSERT INTO reconciliation_runs`).
				WillReturnError(&mysql.MySQLError{Number: mysqlErrDeadlock, Message: "Deadlock found"})
			mock.ExpectRollback()
		}

		_, err := repo.SaveReconciliationResult(context.Background(), domain.ReconciliationSummaryInput{
			TargetDate:  "2026-12-15",
			Status:      domain.RunStatusMatched,
			SummaryJSON: map[string]any{"targetDate": "2026-12-15"},
		}, nil)
		if err == nil {
			t.Fatal("expected deadlock error after exhausting retries")
		}
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Fatalf("unmet expectations: %v", err)
		}
	})
}

func TestUpdateReconciliationNotifiedAt(t *testing.T) {
	db, mock := newMockReconDB(t)
	repo := NewReconciliationRepository(db)

	mock.ExpectExec(`UPDATE reconciliation_runs SET notified_at = \? WHERE id = \?`).
		WithArgs("2026-12-16 01:05:00", int64(42)).
		WillReturnResult(sqlmock.NewResult(0, 1))

	if err := repo.UpdateReconciliationNotifiedAt(context.Background(), 42, "2026-12-16T01:05:00+07:00"); err != nil {
		t.Fatalf("UpdateReconciliationNotifiedAt error: %v", err)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestSearchFlipPaymentsByIdentifiers_IncludesNumericIDsInIDLookup(t *testing.T) {
	db, mock := newMockReconDB(t)
	mock.MatchExpectationsInOrder(false)
	repo := NewFlipPaymentRepository(db)

	cols := []string{"id", "link_id", "amount", "status", "created_at"}
	numID := "12345678901234567"

	mock.ExpectQuery(`WHERE reference_id IN \(\?\)`).
		WithArgs("INV123").
		WillReturnRows(sqlmock.NewRows(cols).
			AddRow("PGPWF1", "99999", 10000, "SUCCESSFUL", "2026-12-15 09:00:00"))
	mock.ExpectQuery(`WHERE id IN \(\?\)`).
		WithArgs(numID).
		WillReturnRows(sqlmock.NewRows(cols).
			AddRow(numID, "88888", 20000, "SUCCESSFUL", "2026-12-15 11:00:00"))
	mock.ExpectQuery(`WHERE link_id IN \(\?\)`).
		WithArgs(numID).
		WillReturnRows(sqlmock.NewRows(cols).
			AddRow(numID, "88888", 20000, "SUCCESSFUL", "2026-12-15 11:00:00"))
	mock.ExpectQuery(`WHERE transaction_reference_number IN \(\?\)`).
		WithArgs(numID).
		WillReturnRows(sqlmock.NewRows(cols))

	rows, err := repo.SearchFlipPaymentsByIdentifiers(context.Background(), []string{"INV123", numID})
	if err != nil {
		t.Fatalf("SearchFlipPaymentsByIdentifiers error: %v", err)
	}
	if len(rows) != 2 {
		t.Fatalf("expected 2 deduplicated rows, got %d: %+v", len(rows), rows)
	}
	if rows[0].ID != numID || rows[1].ID != "PGPWF1" {
		t.Fatalf("expected sorted desc by created_at (%s then PGPWF1), got %s then %s", numID, rows[0].ID, rows[1].ID)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestGetSingleDateReport_HandlesNoRowsAndPropagatesDBError(t *testing.T) {
	t.Run("sql.ErrNoRows returns nil run", func(t *testing.T) {
		db, mock := newMockReconDB(t)
		repo := NewReconciliationRepository(db)

		mock.ExpectQuery(`FROM reconciliation_runs WHERE target_date = \?`).
			WithArgs("2026-12-15").
			WillReturnError(sql.ErrNoRows)
		mock.ExpectQuery(`FROM reconciliation_items`).
			WithArgs("2026-12-15", 50).
			WillReturnRows(sqlmock.NewRows([]string{"id", "category", "severity", "action_note", "pg_id", "link_id", "reference_id", "order_id", "pg_status", "sys_status", "pg_amount", "sys_amount", "completed_at", "paid_at", "resolved"}))

		report, err := repo.GetSingleDateReport(context.Background(), "2026-12-15", "ALL", false, 50)
		if err != nil {
			t.Fatalf("expected nil error on sql.ErrNoRows, got %v", err)
		}
		if report.Run != nil {
			t.Fatalf("expected nil Run, got %+v", report.Run)
		}
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Fatalf("unmet expectations: %v", err)
		}
	})

	t.Run("db error propagates", func(t *testing.T) {
		db, mock := newMockReconDB(t)
		repo := NewReconciliationRepository(db)

		mock.ExpectQuery(`FROM reconciliation_runs WHERE target_date = \?`).
			WithArgs("2026-12-15").
			WillReturnError(errors.New("db timeout"))

		if _, err := repo.GetSingleDateReport(context.Background(), "2026-12-15", "ALL", false, 50); err == nil || !strings.Contains(err.Error(), "db timeout") {
			t.Fatalf("expected propagated db timeout error, got %v", err)
		}
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Fatalf("unmet expectations: %v", err)
		}
	})
}

func TestGetUnsettledFundsBreakdown(t *testing.T) {
	db, mock := newMockReconDB(t)
	repo := NewFlipPaymentRepository(db)
	minPaid := "2026-12-14"

	mock.ExpectQuery(`FROM pg_flip_payments.*GROUP BY paid_date`).
		WithArgs("2026-12-12", minPaid).
		WillReturnRows(sqlmock.NewRows([]string{"paid_date", "trx_count", "total_amount", "is_late"}).
			AddRow("2026-12-14", int64(2), int64(20000), false).
			AddRow("2026-12-11", int64(1), int64(15000), true))
	mock.ExpectQuery(`FROM pg_flip_payments.*GROUP BY COALESCE\(sender_bank, 'unknown'\)`).
		WithArgs(minPaid).
		WillReturnRows(sqlmock.NewRows([]string{"sender_bank", "trx_count", "total_amount"}).
			AddRow("bca", int64(3), int64(35000)))
	mock.ExpectQuery(`FROM pg_flip_payments.*LIMIT \?`).
		WithArgs(minPaid, 5).
		WillReturnRows(sqlmock.NewRows([]string{"id", "link_id", "reference_id", "sender_bank", "amount", "created_at", "completed_at", "settlement_status"}).
			AddRow("P1", "1001", "INV1", "bca", int64(15000), "2026-12-11 10:00:00", "2026-12-11 10:01:00", "Pending"))

	res, err := repo.GetUnsettledFundsBreakdown(context.Background(), "2026-12-12", &minPaid, 5)
	if err != nil {
		t.Fatalf("GetUnsettledFundsBreakdown error: %v", err)
	}
	if res.Totals.TotalCount != 3 || res.Totals.TotalAmount != 35000 || res.Totals.LateCount != 1 || res.Totals.LateAmount != 15000 {
		t.Fatalf("unexpected totals: %+v", res.Totals)
	}
	if len(res.ByBank) != 1 || len(res.Samples) != 1 {
		t.Fatalf("unexpected breakdown/samples: %+v", res)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestGetDailySettlementTotals(t *testing.T) {
	db, mock := newMockReconDB(t)
	repo := NewFlipPaymentRepository(db)

	mock.ExpectQuery(`GROUP BY settlement_day`).
		WithArgs("2026-12-10", "2026-12-15").
		WillReturnRows(sqlmock.NewRows([]string{"settlement_day", "trx_count", "total_amount", "total_settlement_amount", "total_settlement_fee", "disbursement_count", "disbursement_first", "disbursement_last"}).
			AddRow("2026-12-15", int64(2), int64(30000), int64(29000), int64(1000), int64(1), "D1", "D1"))
	mock.ExpectQuery(`GROUP BY settlement_day, COALESCE\(sender_bank, 'unknown'\)`).
		WithArgs("2026-12-10", "2026-12-15").
		WillReturnRows(sqlmock.NewRows([]string{"settlement_day", "sender_bank", "trx_count", "total_amount", "total_settlement_amount", "total_settlement_fee"}).
			AddRow("2026-12-15", "qris", int64(2), int64(30000), int64(29000), int64(1000)))

	res, err := repo.GetDailySettlementTotals(context.Background(), "2026-12-10", "2026-12-15")
	if err != nil {
		t.Fatalf("GetDailySettlementTotals error: %v", err)
	}
	if len(res.Days) != 1 || res.Days[0].TotalSettlementAmount != 29000 || len(res.ByBank) != 1 {
		t.Fatalf("unexpected settlement totals: %+v", res)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}
