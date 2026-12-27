// Command server serves the player and local SQLite journal. Market data
// comes from either a mounted snapshot or the private streaming service.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
	_ "time/tzdata" // Keep session-aware chart aggregation portable in the minimal container.

	"market-replay/internal/bars"
	"market-replay/internal/config"
	"market-replay/internal/econ"
	"market-replay/internal/httpapi"
	"market-replay/internal/storage/sqlite"
	"market-replay/internal/stream"
	"market-replay/web"
)

type desktopReady struct {
	URL string `json:"url"`
}

const desktopReadyPrefix = "MARKET_REPLAY_DESKTOP_READY "

func main() {
	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("config: %v", err)
	}

	// Apply request and calendar limits before opening datasets or serving requests.
	econ.ApplyLimits(cfg.Limits.EconLineBytes)
	httpapi.ApplyLimits(httpapi.Limits{
		GzipMinBytes:                  cfg.Limits.GzipMinBytes,
		PreferencePayloadBytes:        cfg.Limits.PreferencePayloadBytes,
		DrawingTemplatePayloadBytes:   cfg.Limits.DrawingTemplatePayloadBytes,
		WorkspaceSnapshotPayloadBytes: cfg.Limits.WorkspaceSnapshotPayloadBytes,
		SimulationPayloadBytes:        cfg.Limits.SimulationPayloadBytes,
		MaxJournalTrades:              cfg.Limits.MaxJournalTrades,
	})

	// Startup is the one part of this process a user waits on with nothing
	// being served, and it is dominated by work whose cost scales with the
	// data on disk — so each phase reports its own duration. Without this the
	// only visible number is "the server took a while to come up", which is
	// exactly what let bar indexing quietly grow from 356 ms to 9 s as
	// datasets were added.
	boot := time.Now()
	phase := boot
	took := func(name string) {
		now := time.Now()
		log.Printf("startup: %s in %s", name, now.Sub(phase).Round(time.Millisecond))
		phase = now
	}

	// DBPath đã được giải quyết từ cấu hình local trước khi đổi nguồn market data.
	if window := os.Getenv("MARKET_REPLAY_UNIFIED_DIR"); window != "" {
		cfg.DataDir = window
	}
	var reg *bars.Registry
	var calendar *econ.Store
	var client *stream.Client
	if os.Getenv("MARKET_REPLAY_STREAM") == "1" {
		client, err = stream.Open()
		if err != nil {
			log.Fatalf("market stream: %v", err)
		}
		defer client.Close()
		cfg.DataDir = "private-stream"
	} else {
		reg, err = bars.NewRegistry(cfg.DataDir)
		if err != nil {
			log.Fatalf("bars: %v", err)
		}
		defer reg.Close()
		for _, warning := range reg.Warnings() {
			log.Printf("bars: %s", warning)
		}
		took("bars registry")
		calendar, err = econ.Open(cfg.DataDir)
		if err != nil {
			log.Fatalf("econ: %v", err)
		}
		took("economic calendar")
	}

	// Giành cổng trước khi mở hoặc migrate journal chung của hai chế độ.
	address := cfg.HTTPAddr
	if os.Getenv("MARKET_REPLAY_DESKTOP") == "1" {
		address = "127.0.0.1:0"
	}
	listener, err := net.Listen("tcp", address)
	if err != nil {
		log.Fatalf("http listen: %v", err)
	}

	store, err := sqlite.Open(cfg.DBPath)
	if err != nil {
		log.Fatalf("storage: %v", err)
	}
	defer store.Close()
	if err := store.Init(context.Background()); err != nil {
		log.Fatalf("storage init: %v", err)
	}
	took("sqlite open+migrate")

	srv := &httpapi.Server{
		Registry: reg, Store: store, Econ: calendar, DataDir: cfg.DataDir, DBPath: cfg.DBPath, WebFS: web.DistFS,
	}
	var handler http.Handler
	if client != nil {
		handler = streamingHandler(srv, client)
	} else {
		handler = srv.Handler()
	}
	httpServer := &http.Server{
		Addr:              cfg.HTTPAddr,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
	}

	backupCtx, stopBackups := context.WithCancel(context.Background())
	backupDone := make(chan struct{})
	go func() {
		defer close(backupDone)
		sqlite.AutoBackup(backupCtx, cfg.DBPath)
	}()
	go func() {
		log.Printf("market-replay listening on %s (data=%s) after %s",
			listener.Addr(), cfg.DataDir, time.Since(boot).Round(time.Millisecond))
		if err := httpServer.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("http server: %v", err)
		}
	}()
	if os.Getenv("MARKET_REPLAY_DESKTOP") == "1" {
		ready, err := json.Marshal(desktopReady{URL: "http://" + listener.Addr().String()})
		if err != nil {
			log.Fatalf("desktop ready: %v", err)
		}
		fmt.Printf("%s%s\n", desktopReadyPrefix, ready)
	}

	// SIGHUP triggers a zero-downtime data reload (docs §6.3): the owner
	// rsyncs new .bin files then signals the running process. A failed
	// reload logs every error and keeps serving whatever was already
	// loaded — it must never take the server down.
	hup := make(chan os.Signal, 1)
	signal.Notify(hup, syscall.SIGHUP)
	go func() {
		for range hup {
			if client != nil {
				log.Print("restart to change the pinned remote snapshot")
				continue
			}
			errs := reg.Reload()
			// The calendar reloads on the same signal: the pipeline appends
			// next week's releases alongside new bars, and a failure here
			// keeps the previously loaded calendar serving.
			if err := calendar.Reload(); err != nil {
				errs = append(errs, err)
			}
			for _, warning := range reg.Warnings() {
				log.Printf("reload: %s", warning)
			}
			if len(errs) == 0 {
				log.Printf("reload: ok")
				continue
			}
			for _, e := range errs {
				log.Printf("reload: %v", e)
			}
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop
	stopBackups()

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := httpServer.Shutdown(shutdownCtx); err != nil {
		log.Printf("shutdown: %v", err)
	}
	select {
	case <-backupDone:
	case <-shutdownCtx.Done():
		log.Print("automatic backup shutdown timed out")
	}
}
