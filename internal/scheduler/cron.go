package scheduler

import (
	"context"
	"fmt"
	"log/slog"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/ezmeterai/tools-be/internal/domain"
	"github.com/ezmeterai/tools-be/internal/platform/clock"
)

const maxSyncRounds = 200

// SyncRunner triggers rolling Flip payment sync rounds.
type SyncRunner interface {
	RunRollingSync(ctx context.Context, opts domain.SyncOptions) (domain.SyncResult, error)
}

// ReconcileRunner runs daily reconciliation with optional EasyWA notification.
type ReconcileRunner interface {
	RunDailyReconciliation(ctx context.Context, targetDateArg string, notify bool) (domain.DailyReconciliationResult, error)
}

// Schedule represents a parsed 5-field cron expression evaluated in WIB (Asia/Jakarta).
type Schedule struct {
	minutes       uint64
	hours         uint32
	daysOfMonth   uint32
	months        uint16
	daysOfWeek    uint8
	domRestricted bool
	dowRestricted bool
}

// ParseSpec parses a standard 5-field cron expression: minute hour dom month dow.
func ParseSpec(spec string) (Schedule, error) {
	fields := strings.Fields(strings.TrimSpace(spec))
	if len(fields) != 5 {
		return Schedule{}, fmt.Errorf("cron spec must have 5 fields, got %d (%q)", len(fields), spec)
	}

	mins, _, err := parseField(fields[0], 0, 59, false)
	if err != nil {
		return Schedule{}, fmt.Errorf("invalid cron minute %q: %w", fields[0], err)
	}
	hours, _, err := parseField(fields[1], 0, 23, false)
	if err != nil {
		return Schedule{}, fmt.Errorf("invalid cron hour %q: %w", fields[1], err)
	}
	dom, domWild, err := parseField(fields[2], 1, 31, false)
	if err != nil {
		return Schedule{}, fmt.Errorf("invalid cron day-of-month %q: %w", fields[2], err)
	}
	months, _, err := parseField(fields[3], 1, 12, false)
	if err != nil {
		return Schedule{}, fmt.Errorf("invalid cron month %q: %w", fields[3], err)
	}
	dow, dowWild, err := parseField(fields[4], 0, 6, true)
	if err != nil {
		return Schedule{}, fmt.Errorf("invalid cron day-of-week %q: %w", fields[4], err)
	}

	return Schedule{
		minutes:       mins,
		hours:         uint32(hours),
		daysOfMonth:   uint32(dom),
		months:        uint16(months),
		daysOfWeek:    uint8(dow),
		domRestricted: !domWild,
		dowRestricted: !dowWild,
	}, nil
}

func parseField(expr string, minVal, maxVal int, allowSevenAsZero bool) (uint64, bool, error) {
	if expr == "*" {
		var mask uint64
		for i := minVal; i <= maxVal; i++ {
			mask |= 1 << uint(i)
		}
		return mask, true, nil
	}

	var mask uint64
	parts := strings.Split(expr, ",")
	for _, part := range parts {
		part = strings.TrimSpace(part)
		if part == "" {
			return 0, false, fmt.Errorf("empty list element")
		}

		step := 1
		rangePart := part
		if strings.Contains(part, "/") {
			stepParts := strings.Split(part, "/")
			if len(stepParts) != 2 || stepParts[1] == "" {
				return 0, false, fmt.Errorf("invalid step syntax %q", part)
			}
			parsedStep, err := strconv.Atoi(stepParts[1])
			if err != nil || parsedStep <= 0 {
				return 0, false, fmt.Errorf("step must be a positive integer in %q", part)
			}
			step = parsedStep
			rangePart = stepParts[0]
		}

		var start, end int
		switch {
		case rangePart == "*":
			start = minVal
			end = maxVal
		case strings.Contains(rangePart, "-"):
			bounds := strings.Split(rangePart, "-")
			if len(bounds) != 2 || bounds[0] == "" || bounds[1] == "" {
				return 0, false, fmt.Errorf("invalid range %q", rangePart)
			}
			var err error
			start, err = parseCronNumber(bounds[0], minVal, maxVal, allowSevenAsZero)
			if err != nil {
				return 0, false, err
			}
			end, err = parseCronNumber(bounds[1], minVal, maxVal, allowSevenAsZero)
			if err != nil {
				return 0, false, err
			}
			if start > end {
				return 0, false, fmt.Errorf("range start %d exceeds end %d", start, end)
			}
		default:
			v, err := parseCronNumber(rangePart, minVal, maxVal, allowSevenAsZero)
			if err != nil {
				return 0, false, err
			}
			start = v
			if strings.Contains(part, "/") {
				end = maxVal
			} else {
				end = v
			}
		}

		for i := start; i <= end; i += step {
			mask |= 1 << uint(i)
		}
	}
	if mask == 0 {
		return 0, false, fmt.Errorf("field matches no values")
	}
	return mask, false, nil
}

func parseCronNumber(raw string, minVal, maxVal int, allowSevenAsZero bool) (int, error) {
	v, err := strconv.Atoi(raw)
	if err != nil {
		return 0, fmt.Errorf("invalid number %q", raw)
	}
	if allowSevenAsZero && v == 7 {
		return 0, nil
	}
	if v < minVal || v > maxVal {
		return 0, fmt.Errorf("value %d out of range [%d, %d]", v, minVal, maxVal)
	}
	return v, nil
}

// Next returns the next matching WIB instant strictly after after.
// Returns the zero time if no match is found within 5 years.
func (s Schedule) Next(after time.Time) time.Time {
	t := after.In(clock.WIBLoc).Truncate(time.Minute).Add(time.Minute)
	yearLimit := t.Year() + 5

	for t.Year() <= yearLimit {
		if s.months&(1<<uint(t.Month())) == 0 {
			t = time.Date(t.Year(), t.Month()+1, 1, 0, 0, 0, 0, clock.WIBLoc)
			continue
		}
		if !s.dayMatches(t) {
			t = time.Date(t.Year(), t.Month(), t.Day()+1, 0, 0, 0, 0, clock.WIBLoc)
			continue
		}
		if s.hours&(1<<uint(t.Hour())) == 0 {
			t = time.Date(t.Year(), t.Month(), t.Day(), t.Hour()+1, 0, 0, 0, clock.WIBLoc)
			continue
		}
		if s.minutes&(1<<uint(t.Minute())) == 0 {
			t = t.Add(time.Minute)
			continue
		}
		return t
	}
	return time.Time{}
}

func (s Schedule) dayMatches(t time.Time) bool {
	domMatch := s.daysOfMonth&(1<<uint(t.Day())) != 0
	dowMatch := s.daysOfWeek&(1<<uint(t.Weekday())) != 0
	// Standard Vixie cron: when both DOM and DOW are restricted, either match suffices.
	if s.domRestricted && s.dowRestricted {
		return domMatch || dowMatch
	}
	return domMatch && dowMatch
}

// DailyScheduler runs rolling Flip sync followed by daily reconciliation (with WA alert) on a WIB cron schedule.
type DailyScheduler struct {
	schedule   Schedule
	spec       string
	syncer     SyncRunner
	reconciler ReconcileRunner
	clk        clock.Clock
	logger     *slog.Logger

	running atomic.Bool

	mu      sync.Mutex
	started bool
	cancel  context.CancelFunc
	doneCh  chan struct{}
}

// NewDailyScheduler constructs a DailyScheduler for the given 5-field WIB cron spec.
func NewDailyScheduler(
	spec string,
	syncer SyncRunner,
	reconciler ReconcileRunner,
	clk clock.Clock,
	logger *slog.Logger,
) (*DailyScheduler, error) {
	sched, err := ParseSpec(spec)
	if err != nil {
		return nil, err
	}
	if clk == nil {
		clk = clock.RealClock{}
	}
	if logger == nil {
		logger = slog.Default()
	}
	return &DailyScheduler{
		schedule:   sched,
		spec:       strings.TrimSpace(spec),
		syncer:     syncer,
		reconciler: reconciler,
		clk:        clk,
		logger:     logger,
	}, nil
}

// RunOnce executes one full sync loop (until Done=true) and then daily reconciliation with notify=true.
// Concurrent invocations are skipped while a previous run is active.
func (s *DailyScheduler) RunOnce(ctx context.Context) (retErr error) {
	if !s.running.CompareAndSwap(false, true) {
		s.logger.Warn("daily scheduler run skipped: previous run still active")
		return nil
	}
	defer s.running.Store(false)
	defer func() {
		if r := recover(); r != nil {
			s.logger.Error("daily scheduler panic recovered",
				"panic", r,
				"stack", string(debug.Stack()),
			)
			retErr = fmt.Errorf("daily scheduler panic: %v", r)
		}
	}()

	start := s.clk.Now()
	s.logger.Info("daily scheduler run started", "spec", s.spec)

	prevLastPage := -1
	totalPages := 0
	totalUpserted := 0

	for round := 0; round < maxSyncRounds; round++ {
		if err := ctx.Err(); err != nil {
			s.logger.Info("daily scheduler sync canceled", "round", round, "err", err)
			return err
		}

		res, err := s.syncer.RunRollingSync(ctx, domain.SyncOptions{})
		if err != nil {
			s.logger.Error("daily scheduler sync failed", "round", round, "err", err)
			return fmt.Errorf("rolling sync round %d: %w", round, err)
		}

		totalPages += res.PagesFetched
		totalUpserted += res.RecordsUpserted
		s.logger.Info("daily scheduler sync round completed",
			"round", round,
			"run_id", res.RunID,
			"last_page", res.LastPage,
			"total_page", res.TotalPageReported,
			"done", res.Done,
		)

		if res.Done {
			break
		}
		if round > 0 && res.LastPage <= prevLastPage {
			err := fmt.Errorf("rolling sync stalled at page %d (prev %d)", res.LastPage, prevLastPage)
			s.logger.Error("daily scheduler sync stalled", "err", err)
			return err
		}
		prevLastPage = res.LastPage
		if round == maxSyncRounds-1 {
			err := fmt.Errorf("rolling sync exceeded max rounds (%d)", maxSyncRounds)
			s.logger.Error("daily scheduler sync incomplete", "err", err)
			return err
		}
	}

	if err := ctx.Err(); err != nil {
		return err
	}

	reconRes, err := s.reconciler.RunDailyReconciliation(ctx, "", true)
	if err != nil {
		s.logger.Error("daily scheduler reconciliation failed", "err", err)
		return fmt.Errorf("daily reconciliation: %w", err)
	}

	s.logger.Info("daily scheduler run completed",
		"duration_ms", time.Since(start).Milliseconds(),
		"sync_pages", totalPages,
		"sync_upserted", totalUpserted,
		"recon_run_id", reconRes.RunID,
		"target_date", reconRes.TargetDate,
		"status", reconRes.Status,
		"discrepancies", reconRes.DiscrepanciesCount,
		"notified", reconRes.Notified,
	)
	return nil
}

// Start begins the background scheduling loop. Calling Start more than once is a no-op.
func (s *DailyScheduler) Start(ctx context.Context) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.started {
		return
	}

	schedCtx, cancel := context.WithCancel(ctx)
	doneCh := make(chan struct{})
	s.started = true
	s.cancel = cancel
	s.doneCh = doneCh

	go func() {
		defer close(doneCh)
		for {
			now := s.clk.Now()
			next := s.schedule.Next(now)
			if next.IsZero() {
				s.logger.Error("daily scheduler found no next run time", "spec", s.spec)
				return
			}
			delay := next.Sub(now)
			if delay < 0 {
				delay = 0
			}
			s.logger.Info("daily scheduler waiting for next run",
				"spec", s.spec,
				"next_run_wib", clock.FormatISOWIB(next),
			)

			timer := time.NewTimer(delay)
			select {
			case <-schedCtx.Done():
				if !timer.Stop() {
					select {
					case <-timer.C:
					default:
					}
				}
				s.logger.Info("daily scheduler stopped")
				return
			case <-timer.C:
				if err := s.RunOnce(schedCtx); err != nil && schedCtx.Err() == nil {
					s.logger.Error("daily scheduler run error", "err", err)
				}
			}
		}
	}()
}

// Stop cancels the scheduler loop and waits for any in-flight run to exit or ctx to expire.
func (s *DailyScheduler) Stop(ctx context.Context) error {
	s.mu.Lock()
	if !s.started {
		s.mu.Unlock()
		return nil
	}
	cancel := s.cancel
	doneCh := s.doneCh
	s.mu.Unlock()

	cancel()
	select {
	case <-doneCh:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}
