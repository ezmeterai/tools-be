package scheduler

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/ezmeterai/mcp-go/internal/domain"
	"github.com/ezmeterai/mcp-go/internal/platform/clock"
)

type fixedClock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *fixedClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *fixedClock) Set(t time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = t
}

type stubSyncer struct {
	fn func(ctx context.Context, opts domain.SyncOptions) (domain.SyncResult, error)
}

func (s stubSyncer) RunRollingSync(ctx context.Context, opts domain.SyncOptions) (domain.SyncResult, error) {
	return s.fn(ctx, opts)
}

type stubReconciler struct {
	fn func(ctx context.Context, targetDate string, notify bool) (domain.DailyReconciliationResult, error)
}

func (s stubReconciler) RunDailyReconciliation(ctx context.Context, targetDate string, notify bool) (domain.DailyReconciliationResult, error) {
	return s.fn(ctx, targetDate, notify)
}

func discardLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func TestParseSpec(t *testing.T) {
	valid := []string{
		"0 1 * * *",
		"*/15 0-6 1,15 1-12 1-5",
		"30 23 * * 7",
		"0 0 1 1 *",
	}
	for _, spec := range valid {
		if _, err := ParseSpec(spec); err != nil {
			t.Errorf("ParseSpec(%q) unexpected error: %v", spec, err)
		}
	}

	invalid := []string{
		"",
		"0 1 * *",
		"60 1 * * *",
		"0 24 * * *",
		"0 1 0 * *",
		"0 1 * 13 *",
		"0 1 * * 8",
		"*/0 1 * * *",
		"5-2 1 * * *",
		"abc 1 * * *",
	}
	for _, spec := range invalid {
		if _, err := ParseSpec(spec); err == nil {
			t.Errorf("ParseSpec(%q) expected error, got nil", spec)
		}
	}
}

func TestScheduleNext_WIB(t *testing.T) {
	sched, err := ParseSpec("0 1 * * *")
	if err != nil {
		t.Fatalf("ParseSpec: %v", err)
	}

	// Before 01:00 WIB -> same day 01:00 WIB
	before := time.Date(2026, 12, 16, 0, 30, 0, 0, clock.WIBLoc)
	got := sched.Next(before)
	want := time.Date(2026, 12, 16, 1, 0, 0, 0, clock.WIBLoc)
	if !got.Equal(want) {
		t.Fatalf("before 01:00: got %v, want %v", got, want)
	}

	// Exactly at 01:00 WIB -> next day 01:00 WIB
	at := time.Date(2026, 12, 16, 1, 0, 0, 0, clock.WIBLoc)
	got = sched.Next(at)
	want = time.Date(2026, 12, 17, 1, 0, 0, 0, clock.WIBLoc)
	if !got.Equal(want) {
		t.Fatalf("at 01:00: got %v, want %v", got, want)
	}

	// UTC 17:45 on Dec 31 = WIB 00:45 on Jan 1 -> Jan 1 01:00 WIB
	utcYearEnd := time.Date(2026, 12, 31, 17, 45, 0, 0, time.UTC)
	got = sched.Next(utcYearEnd)
	want = time.Date(2027, 1, 1, 1, 0, 0, 0, clock.WIBLoc)
	if !got.Equal(want) {
		t.Fatalf("UTC->WIB rollover: got %v, want %v", got, want)
	}
}

func TestDailyScheduler_RunOnce_MultiRoundThenReconcileWithNotify(t *testing.T) {
	var syncCalls, reconCalls int
	var gotNotify bool
	var gotTargetDate string

	syncer := stubSyncer{fn: func(_ context.Context, _ domain.SyncOptions) (domain.SyncResult, error) {
		syncCalls++
		if syncCalls == 1 {
			return domain.SyncResult{RunID: 1, PagesFetched: 40, RecordsUpserted: 400, LastPage: 40, TotalPageReported: 60, Done: false}, nil
		}
		return domain.SyncResult{RunID: 1, PagesFetched: 20, RecordsUpserted: 200, LastPage: 60, TotalPageReported: 60, Done: true}, nil
	}}
	reconciler := stubReconciler{fn: func(_ context.Context, targetDate string, notify bool) (domain.DailyReconciliationResult, error) {
		reconCalls++
		gotTargetDate = targetDate
		gotNotify = notify
		return domain.DailyReconciliationResult{RunID: 2, TargetDate: "2026-12-15", Status: domain.RunStatusMatched}, nil
	}}

	sched, err := NewDailyScheduler("0 1 * * *", syncer, reconciler, &fixedClock{t: time.Date(2026, 12, 16, 1, 0, 0, 0, clock.WIBLoc)}, discardLogger())
	if err != nil {
		t.Fatalf("NewDailyScheduler: %v", err)
	}
	if err := sched.RunOnce(context.Background()); err != nil {
		t.Fatalf("RunOnce error: %v", err)
	}
	if syncCalls != 2 || reconCalls != 1 {
		t.Fatalf("expected syncCalls=2 reconCalls=1, got %d / %d", syncCalls, reconCalls)
	}
	if gotTargetDate != "" || !gotNotify {
		t.Fatalf("expected targetDate='' notify=true, got %q / %v", gotTargetDate, gotNotify)
	}
}

func TestDailyScheduler_RunOnce_SyncErrorSkipsReconcile(t *testing.T) {
	reconCalled := false
	syncer := stubSyncer{fn: func(_ context.Context, _ domain.SyncOptions) (domain.SyncResult, error) {
		return domain.SyncResult{}, errors.New("flip down")
	}}
	reconciler := stubReconciler{fn: func(_ context.Context, _ string, _ bool) (domain.DailyReconciliationResult, error) {
		reconCalled = true
		return domain.DailyReconciliationResult{}, nil
	}}

	sched, err := NewDailyScheduler("0 1 * * *", syncer, reconciler, nil, discardLogger())
	if err != nil {
		t.Fatalf("NewDailyScheduler: %v", err)
	}
	if err := sched.RunOnce(context.Background()); err == nil {
		t.Fatal("expected error from failing sync")
	}
	if reconCalled {
		t.Fatal("reconciliation must not run when sync fails")
	}
}

func TestDailyScheduler_RunOnce_OverlapGuardSkipsConcurrentRun(t *testing.T) {
	entered := make(chan struct{})
	release := make(chan struct{})
	var syncCalls atomic.Int32

	syncer := stubSyncer{fn: func(_ context.Context, _ domain.SyncOptions) (domain.SyncResult, error) {
		if syncCalls.Add(1) == 1 {
			close(entered)
			<-release
		}
		return domain.SyncResult{Done: true}, nil
	}}
	reconciler := stubReconciler{fn: func(_ context.Context, _ string, _ bool) (domain.DailyReconciliationResult, error) {
		return domain.DailyReconciliationResult{}, nil
	}}

	sched, err := NewDailyScheduler("0 1 * * *", syncer, reconciler, nil, discardLogger())
	if err != nil {
		t.Fatalf("NewDailyScheduler: %v", err)
	}

	errCh := make(chan error, 1)
	go func() {
		errCh <- sched.RunOnce(context.Background())
	}()

	<-entered
	if err := sched.RunOnce(context.Background()); err != nil {
		t.Fatalf("overlapping RunOnce should return nil, got %v", err)
	}
	close(release)
	if err := <-errCh; err != nil {
		t.Fatalf("first RunOnce failed: %v", err)
	}
	if syncCalls.Load() != 1 {
		t.Fatalf("expected exactly 1 sync call due to overlap guard, got %d", syncCalls.Load())
	}
}

func TestDailyScheduler_StartAndStop(t *testing.T) {
	triggered := make(chan struct{}, 1)
	clk := &fixedClock{}
	// Set clock just before next minute so the timer fires quickly in real time.
	now := time.Now().In(clock.WIBLoc)
	nextMin := now.Truncate(time.Minute).Add(time.Minute)
	// Backdate clock 20ms before nextMin so schedule.Next(clk.Now()) is ~20ms ahead of clk.Now().
	clk.Set(nextMin.Add(-20 * time.Millisecond))

	syncer := stubSyncer{fn: func(_ context.Context, _ domain.SyncOptions) (domain.SyncResult, error) {
		return domain.SyncResult{Done: true}, nil
	}}
	reconciler := stubReconciler{fn: func(_ context.Context, _ string, notify bool) (domain.DailyReconciliationResult, error) {
		if notify {
			select {
			case triggered <- struct{}{}:
			default:
			}
		}
		// Advance clock past this minute so the next wait is ~1m instead of spinning.
		clk.Set(nextMin.Add(time.Second))
		return domain.DailyReconciliationResult{Status: domain.RunStatusMatched}, nil
	}}

	sched, err := NewDailyScheduler("* * * * *", syncer, reconciler, clk, discardLogger())
	if err != nil {
		t.Fatalf("NewDailyScheduler: %v", err)
	}

	rootCtx, cancel := context.WithCancel(context.Background())
	defer cancel()
	sched.Start(rootCtx)
	// Calling Start twice must be a safe no-op.
	sched.Start(rootCtx)

	select {
	case <-triggered:
	case <-time.After(2 * time.Second):
		t.Fatal("scheduler did not trigger within 2s")
	}

	stopCtx, stopCancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer stopCancel()
	if err := sched.Stop(stopCtx); err != nil {
		t.Fatalf("Stop failed: %v", err)
	}
}
