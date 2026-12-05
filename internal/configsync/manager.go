package configsync

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/nth/github-foss-tracker/internal/store"
)

const (
	defaultPollInterval = time.Second
	defaultDebounce     = 300 * time.Millisecond
)

// Options configures live 2-way synchronization between SQLite and an external config.yaml file.
type Options struct {
	PollInterval time.Duration
	Debounce     time.Duration
	OnReload     func()
	Now          func() time.Time
}

// Manager coordinates startup bootstrap/reconcile, debounced host-file watching, and atomic write-back.
type Manager struct {
	store        *store.Store
	path         string
	pollInterval time.Duration
	debounce     time.Duration
	onReload     func()
	now          func() time.Time

	mu       sync.Mutex
	lastHash string
}

// New constructs a Manager for path; if path is empty, synchronization is disabled as a safe no-op.
func New(st *store.Store, path string, opts Options) *Manager {
	poll := opts.PollInterval
	if poll <= 0 {
		poll = defaultPollInterval
	}
	debounce := opts.Debounce
	if debounce <= 0 {
		debounce = defaultDebounce
	}
	nowFn := opts.Now
	if nowFn == nil {
		nowFn = func() time.Time { return time.Now().UTC() }
	}
	return &Manager{
		store:        st,
		path:         strings.TrimSpace(path),
		pollInterval: poll,
		debounce:     debounce,
		onReload:     opts.OnReload,
		now:          nowFn,
	}
}

// Init reconciles an existing external config.yaml into SQLite, or exports SQLite to config.yaml when missing.
func (m *Manager) Init() error {
	if m.path == "" {
		return nil
	}

	raw, err := os.ReadFile(m.path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			if syncErr := m.SyncToFile(); syncErr != nil {
				log.Printf("warning: export initial config %q: %v", m.path, syncErr)
			}
			return nil
		}
		log.Printf("warning: read startup config %q: %v", m.path, err)
		return nil
	}

	digest := hashBytes(raw)
	if strings.TrimSpace(string(raw)) == "" {
		m.mu.Lock()
		m.lastHash = digest
		m.mu.Unlock()
		log.Printf("warning: startup config %q is empty; keeping SQLite state", m.path)
		return nil
	}

	if err := m.store.ImportConfigYAML(raw, m.now()); err != nil {
		m.mu.Lock()
		m.lastHash = digest
		m.mu.Unlock()
		log.Printf("warning: invalid startup config %q (%v); keeping SQLite state", m.path, err)
		return nil
	}

	m.mu.Lock()
	m.lastHash = digest
	m.mu.Unlock()
	if m.onReload != nil {
		m.onReload()
	}
	return nil
}

// SyncToFile atomically exports the current SQLite configuration back to config.yaml, suppressing self-reload loops.
func (m *Manager) SyncToFile() error {
	if m.path == "" {
		return nil
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	raw, err := m.store.ExportConfigYAML()
	if err != nil {
		return err
	}
	digest := hashBytes(raw)

	if existing, err := os.ReadFile(m.path); err == nil && hashBytes(existing) == digest {
		m.lastHash = digest
		return nil
	}

	dir := filepath.Dir(m.path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}

	tmp, err := os.CreateTemp(dir, ".config-*.yaml.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpName)
		}
	}()

	if _, err := tmp.Write(raw); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Chmod(tmpName, 0o644); err != nil {
		return err
	}
	// Update lastHash prior to rename so a concurrent poll tick treats the new file as our own write.
	m.lastHash = digest
	if err := os.Rename(tmpName, m.path); err != nil {
		return err
	}
	cleanup = false
	return nil
}

// Start watches config.yaml on disk until ctx is cancelled, debouncing and reconciling host edits automatically.
func (m *Manager) Start(ctx context.Context) {
	if m.path == "" {
		return
	}
	go func() {
		ticker := time.NewTicker(m.pollInterval)
		defer ticker.Stop()

		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				m.checkAndReload(ctx)
			}
		}
	}()
}

func (m *Manager) checkAndReload(ctx context.Context) {
	raw, err := os.ReadFile(m.path)
	if err != nil {
		return
	}
	digest := hashBytes(raw)

	m.mu.Lock()
	same := digest == m.lastHash
	m.mu.Unlock()
	if same {
		return
	}

	// Debounce so editors performing multi-step write/truncate/rename finish before we parse.
	if !sleepContext(ctx, m.debounce) {
		return
	}

	m.mu.Lock()
	settledRaw, err := os.ReadFile(m.path)
	if err != nil {
		m.mu.Unlock()
		return
	}
	settledDigest := hashBytes(settledRaw)
	if settledDigest == m.lastHash {
		m.mu.Unlock()
		return
	}
	if strings.TrimSpace(string(settledRaw)) == "" {
		m.lastHash = settledDigest
		m.mu.Unlock()
		log.Printf("warning: external config %q is empty; keeping SQLite state", m.path)
		return
	}
	err = m.store.ImportConfigYAML(settledRaw, m.now())
	m.lastHash = settledDigest
	m.mu.Unlock()

	if err != nil {
		log.Printf("warning: invalid external config %q (%v); keeping SQLite state", m.path, err)
		return
	}
	if m.onReload != nil {
		m.onReload()
	}
}

func hashBytes(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func sleepContext(ctx context.Context, d time.Duration) bool {
	if d <= 0 {
		return ctx.Err() == nil
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}
