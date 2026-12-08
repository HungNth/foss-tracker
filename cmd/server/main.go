package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/HungNth/foss-tracker/internal/apprelease"
	"github.com/HungNth/foss-tracker/internal/buildinfo"
	"github.com/HungNth/foss-tracker/internal/collector"
	"github.com/HungNth/foss-tracker/internal/configsync"
	"github.com/HungNth/foss-tracker/internal/notify"
	"github.com/HungNth/foss-tracker/internal/server"
	"github.com/HungNth/foss-tracker/internal/store"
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

	ghToken := strings.TrimSpace(os.Getenv("GITHUB_TOKEN"))
	ghEndpoint := strings.TrimSpace(os.Getenv("GITHUB_GRAPHQL_URL"))
	client := collector.NewClient(ghEndpoint, ghToken, nil)
	syncer := collector.NewSyncer(st, client)

	configPath := strings.TrimSpace(os.Getenv("CONFIG_PATH"))
	cfgSync := configsync.New(st, configPath, configsync.Options{
		OnReload: syncer.NotifyScheduleChanged,
	})
	if err := cfgSync.Init(); err != nil {
		log.Fatalf("init external config: %v", err)
	}

	tgBaseURL := strings.TrimSpace(os.Getenv("TELEGRAM_API_BASE_URL"))
	notifyRegistry := notify.NewRegistry(notify.NewTelegramNotifier(tgBaseURL, nil))
	dispatcher := notify.NewDispatcher(st, notifyRegistry, notify.DispatcherOptions{
		ChatPace: notify.DefaultChatPaceFromEnv(os.Getenv("NOTIFY_PACE_MS")),
	})

	appReleaseChecker := apprelease.New(apprelease.Options{
		CurrentVersion: buildinfo.Version,
		Repo:           strings.TrimSpace(os.Getenv("APP_UPDATE_REPO")),
		RESTBaseURL:    apprelease.RESTBaseURLFromGraphQL(ghEndpoint),
		Token:          ghToken,
		Enabled:        envBoolOrDefault("APP_UPDATE_CHECK", true),
	})

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	dispatcher.Start(ctx)
	syncer.SetOnUpdates(dispatcher.Enqueue)
	cfgSync.Start(ctx)
	appReleaseChecker.Start(ctx)
	syncer.StartScheduler(ctx)
	syncer.MaybeStartInitialSync(ctx)

	addr := envOrDefault("LISTEN_ADDR", ":8080")
	srv := server.New(st, syncer, server.Config{
		Addr:            addr,
		Version:         buildinfo.Version,
		AuthToken:       strings.TrimSpace(os.Getenv("AUTH_TOKEN")),
		CORSOrigins:     splitCSV(os.Getenv("CORS_ORIGINS")),
		TelegramBaseURL: tgBaseURL,
		NotifyRegistry:  notifyRegistry,
		AppRelease:      appReleaseChecker,
		OnConfigMutated: func() {
			if err := cfgSync.SyncToFile(); err != nil {
				log.Printf("warning: write config %q: %v", configPath, err)
			}
		},
	})

	httpServer := &http.Server{
		Addr:              addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	shutdownDone := make(chan struct{})
	go func() {
		defer close(shutdownDone)
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = httpServer.Shutdown(shutdownCtx)
		_ = dispatcher.WaitIdle(shutdownCtx)
	}()

	log.Printf("foss-tracker listening on %s", addr)
	if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("http server: %v", err)
	}
	<-shutdownDone
}

func envOrDefault(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func envBoolOrDefault(key string, fallback bool) bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(key))) {
	case "":
		return fallback
	case "false", "0", "no", "off":
		return false
	case "true", "1", "yes", "on":
		return true
	default:
		return fallback
	}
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
