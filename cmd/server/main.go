package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/nth/github-foss-tracker/internal/collector"
	"github.com/nth/github-foss-tracker/internal/domain"
	"github.com/nth/github-foss-tracker/internal/server"
	"github.com/nth/github-foss-tracker/internal/store"
)

func main() {
	dbPath := envOrDefault("DB_PATH", "/data/foss-tracker.db")
	if err := os.MkdirAll(filepath.Dir(dbPath), 0o755); err != nil {
		log.Fatalf("create db dir: %v", err)
	}

	st, err := store.Open(dbPath)
	if err != nil {
		log.Fatalf("open store: %v", err)
	}
	defer st.Close()

	if syncIntervalMin := parseSyncInterval(os.Getenv("SYNC_INTERVAL")); syncIntervalMin >= domain.MinSyncIntervalMinutes {
		if cur, err := st.GetSettings(); err == nil {
			cur.SyncIntervalMinutes = syncIntervalMin
			_, _ = st.UpdateSettings(cur)
		}
	}

	if seedPath := strings.TrimSpace(os.Getenv("CONFIG_SEED_PATH")); seedPath != "" {
		if count, err := st.CountTrackedRepos(); err == nil && count == 0 {
			if raw, err := os.ReadFile(seedPath); err == nil {
				if err := st.ImportConfigYAML(raw, time.Now().UTC()); err != nil {
					log.Printf("warning: import seed config %q: %v", seedPath, err)
				}
			}
		}
	}

	ghToken := strings.TrimSpace(os.Getenv("GITHUB_TOKEN"))
	ghEndpoint := strings.TrimSpace(os.Getenv("GITHUB_GRAPHQL_URL"))
	client := collector.NewClient(ghEndpoint, ghToken, nil)
	syncer := collector.NewSyncer(st, client)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	syncer.StartScheduler(ctx)
	syncer.MaybeStartInitialSync(ctx)

	addr := envOrDefault("LISTEN_ADDR", ":8080")
	srv := server.New(st, syncer, server.Config{
		Addr:        addr,
		AuthToken:   strings.TrimSpace(os.Getenv("AUTH_TOKEN")),
		CORSOrigins: splitCSV(os.Getenv("CORS_ORIGINS")),
	})

	httpServer := &http.Server{
		Addr:              addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = httpServer.Shutdown(shutdownCtx)
	}()

	log.Printf("github-foss-tracker listening on %s", addr)
	if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("http server: %v", err)
	}
}

func envOrDefault(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func splitCSV(raw string) []string {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	var out []string
	for _, part := range strings.Split(raw, ",") {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}

func parseSyncInterval(raw string) int {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0
	}
	if d, err := time.ParseDuration(raw); err == nil {
		return int(d.Minutes())
	}
	if m, err := strconv.Atoi(raw); err == nil {
		return m
	}
	return 0
}
