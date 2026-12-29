package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"
	_ "time/tzdata"

	"github.com/ezmeterai/tools-be/internal/config"
	"github.com/ezmeterai/tools-be/internal/integration/easywa"
	"github.com/ezmeterai/tools-be/internal/integration/flip"
	"github.com/ezmeterai/tools-be/internal/platform/clock"
	"github.com/ezmeterai/tools-be/internal/platform/mysql"
	"github.com/ezmeterai/tools-be/internal/repository/recon"
	"github.com/ezmeterai/tools-be/internal/repository/sys"
	"github.com/ezmeterai/tools-be/internal/scheduler"
	"github.com/ezmeterai/tools-be/internal/service"
	httptransport "github.com/ezmeterai/tools-be/internal/transport/http"
	"github.com/ezmeterai/tools-be/internal/transport/mcp"
)

type shutdownableServer interface {
	Shutdown(ctx context.Context) error
}

type stoppableScheduler interface {
	Stop(ctx context.Context) error
}

func gracefulShutdown(ctx context.Context, srv shutdownableServer, sched stoppableScheduler, logger *slog.Logger) error {
	var (
		wg       sync.WaitGroup
		httpErr  error
		schedErr error
	)
	if srv != nil {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := srv.Shutdown(ctx); err != nil {
				logger.Error("graceful shutdown failed", "err", err)
				httpErr = err
			}
		}()
	}
	if sched != nil {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := sched.Stop(ctx); err != nil {
				logger.Error("scheduler stop failed", "err", err)
				schedErr = err
			}
		}()
	}
	wg.Wait()
	return errors.Join(httpErr, schedErr)
}

func main() {
	if err := run(); err != nil {
		os.Exit(1)
	}
}

func run() error {
	envPath := flag.String("env", ".env", "path to optional .env file")
	transportFlag := flag.String("transport", "", "override TRANSPORT_MODE (http or stdio)")
	portFlag := flag.String("port", "", "override PORT for HTTP transport")
	flag.Parse()

	if err := config.LoadDotEnv(*envPath); err != nil {
		fmt.Fprintf(os.Stderr, "failed to load %s: %v\n", *envPath, err)
		return err
	}

	cfg, err := config.Load()
	if err != nil {
		fmt.Fprintf(os.Stderr, "failed to load config: %v\n", err)
		return err
	}
	if v := strings.TrimSpace(*transportFlag); v != "" {
		cfg.TransportMode = strings.ToLower(v)
	}
	if v := strings.TrimSpace(*portFlag); v != "" {
		cfg.Port = v
	}
	if err := cfg.Validate(); err != nil {
		fmt.Fprintf(os.Stderr, "invalid config: %v\n", err)
		return err
	}

	logOut := os.Stdout
	if cfg.TransportMode == "stdio" {
		logOut = os.Stderr
	}
	logger := slog.New(slog.NewJSONHandler(logOut, &slog.HandlerOptions{Level: slog.LevelInfo}))
	slog.SetDefault(logger)

	rootCtx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	pools, err := mysql.OpenDualPools(rootCtx, cfg)
	if err != nil {
		logger.Error("failed to open mysql dual pools", "err", err)
		return err
	}
	defer func() {
		if cErr := pools.Close(); cErr != nil {
			logger.Error("failed to close mysql pools", "err", cErr)
		}
	}()

	// Repositories
	flipPaymentRepo := recon.NewFlipPaymentRepository(pools.Recon)
	reconRepo := recon.NewReconciliationRepository(pools.Recon)
	syncRunRepo := recon.NewSyncRunRepository(pools.Recon)
	sysOrdersRepo := sys.NewOrdersRepository(pools.Sys)

	// Integrations
	flipClient := flip.NewClient(cfg, cfg)
	notifier := easywa.NewClient(cfg.DisableNotifications, cfg, logger)

	// Services
	clk := clock.RealClock{}
	settlementSvc := service.NewSettlementService(flipPaymentRepo, cfg.SettlementLateDays, clk)
	searchSvc := service.NewSearchService(flipPaymentRepo, sysOrdersRepo, flipClient)
	reconcileSvc := service.NewReconcileService(flipPaymentRepo, reconRepo, sysOrdersRepo, flipClient, notifier, clk)
	syncSvc := service.NewSyncService(flipPaymentRepo, syncRunRepo, flipClient, cfg, clk)

	// MCP Tool Registry & JSON-RPC 2.0 Dispatcher
	registry := mcp.NewToolRegistry(mcp.ToolDeps{
		Settlement: settlementSvc,
		Search:     searchSvc,
		Reconcile:  reconcileSvc,
		Sync:       syncSvc,
		ReconRepo:  reconRepo,
		Clock:      clk,
	})
	dispatcher := mcp.NewDispatcher(registry)

	if cfg.TransportMode == "stdio" {
		logger.Info("mcp-go starting in stdio transport mode", "tools", len(registry.ToolNames()))
		if err := mcp.ServeStdio(rootCtx, os.Stdin, os.Stdout, dispatcher); err != nil && !errors.Is(err, context.Canceled) {
			logger.Error("stdio transport error", "err", err)
			return err
		}
		logger.Info("mcp-go stdio shutdown complete")
		return nil
	}

	var sched *scheduler.DailyScheduler
	if cfg.EnableCron {
		var sErr error
		sched, sErr = scheduler.NewDailyScheduler(cfg.CronDailySpec, syncSvc, reconcileSvc, clk, logger)
		if sErr != nil {
			logger.Error("invalid cron schedule", "spec", cfg.CronDailySpec, "err", sErr)
			return sErr
		}
		sched.Start(rootCtx)
	} else {
		logger.Info("daily cron scheduler disabled via ENABLE_CRON=false")
	}

	handler := httptransport.NewHandler(cfg, dispatcher, registry.ToolNames(), pools.Ping, logger)
	srv := httptransport.NewServer(cfg, handler)

	errCh := make(chan error, 1)
	go func() {
		logger.Info("mcp-go server starting",
			"port", cfg.Port,
			"environment", cfg.Environment,
			"tools", len(registry.ToolNames()),
			"cron_enabled", cfg.EnableCron,
			"cron_spec", cfg.CronDailySpec,
		)
		if sErr := srv.ListenAndServe(); sErr != nil && !errors.Is(sErr, http.ErrServerClosed) {
			errCh <- sErr
		}
		close(errCh)
	}()

	var fatalErr error
	select {
	case <-rootCtx.Done():
		logger.Info("shutdown signal received")
	case sErr := <-errCh:
		if sErr != nil {
			logger.Error("http server error", "err", sErr)
			fatalErr = sErr
		}
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	var schedStopper stoppableScheduler
	if sched != nil {
		schedStopper = sched
	}
	shutdownErr := gracefulShutdown(shutdownCtx, srv, schedStopper, logger)
	if err := errors.Join(fatalErr, shutdownErr); err != nil {
		return err
	}
	logger.Info("mcp-go shutdown complete")
	return nil
}
