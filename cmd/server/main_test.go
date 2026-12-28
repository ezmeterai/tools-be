package main

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"testing"
	"time"
)

type fakeShutdownServer struct {
	fn func(ctx context.Context) error
}

func (f fakeShutdownServer) Shutdown(ctx context.Context) error {
	return f.fn(ctx)
}

type fakeStoppableScheduler struct {
	fn func(ctx context.Context) error
}

func (f fakeStoppableScheduler) Stop(ctx context.Context) error {
	return f.fn(ctx)
}

func discardLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func TestGracefulShutdown_HTTPNotBlockedBySlowScheduler(t *testing.T) {
	httpDone := make(chan struct{}, 1)
	schedStarted := make(chan struct{}, 1)

	srv := fakeShutdownServer{fn: func(_ context.Context) error {
		httpDone <- struct{}{}
		return nil
	}}
	sched := fakeStoppableScheduler{fn: func(ctx context.Context) error {
		schedStarted <- struct{}{}
		<-ctx.Done()
		return ctx.Err()
	}}

	ctx, cancel := context.WithTimeout(context.Background(), 80*time.Millisecond)
	defer cancel()

	errCh := make(chan error, 1)
	go func() {
		errCh <- gracefulShutdown(ctx, srv, sched, discardLogger())
	}()

	select {
	case <-schedStarted:
	case <-time.After(time.Second):
		t.Fatal("scheduler Stop did not start")
	}

	select {
	case <-httpDone:
	case <-time.After(40 * time.Millisecond):
		t.Fatal("HTTP Shutdown was blocked by slow scheduler Stop")
	}

	err := <-errCh
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected context.DeadlineExceeded from slow scheduler, got %v", err)
	}
}

func TestGracefulShutdown_NilSchedulerAndJoinedErrors(t *testing.T) {
	t.Run("nil scheduler succeeds cleanly", func(t *testing.T) {
		srvCalled := false
		srv := fakeShutdownServer{fn: func(_ context.Context) error {
			srvCalled = true
			return nil
		}}

		if err := gracefulShutdown(context.Background(), srv, nil, discardLogger()); err != nil {
			t.Fatalf("expected nil error, got %v", err)
		}
		if !srvCalled {
			t.Fatal("expected HTTP Shutdown to be called")
		}
	})

	t.Run("joins errors from both HTTP server and scheduler", func(t *testing.T) {
		errHTTP := errors.New("http shutdown failed")
		errSched := errors.New("scheduler stop failed")

		srv := fakeShutdownServer{fn: func(_ context.Context) error { return errHTTP }}
		sched := fakeStoppableScheduler{fn: func(_ context.Context) error { return errSched }}

		err := gracefulShutdown(context.Background(), srv, sched, discardLogger())
		if !errors.Is(err, errHTTP) || !errors.Is(err, errSched) {
			t.Fatalf("expected joined error containing both %v and %v, got %v", errHTTP, errSched, err)
		}
	})
}
