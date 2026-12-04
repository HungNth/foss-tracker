package server

import (
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/nth/github-foss-tracker/internal/collector"
	"github.com/nth/github-foss-tracker/internal/domain"
	"github.com/nth/github-foss-tracker/internal/store"
	"github.com/nth/github-foss-tracker/web"
)

// Config configures HTTP server behavior from environment variables.
type Config struct {
	Addr        string
	AuthToken   string
	CORSOrigins []string
}

// Server serves the JSON API and embedded Web Dashboard.
type Server struct {
	store  *store.Store
	syncer *collector.Syncer
	cfg    Config
	mux    *http.ServeMux
	now    func() time.Time
}

// New constructs a configured HTTP Server.
func New(st *store.Store, syncer *collector.Syncer, cfg Config) *Server {
	s := &Server{
		store:  st,
		syncer: syncer,
		cfg:    cfg,
		mux:    http.NewServeMux(),
		now:    func() time.Time { return time.Now().UTC() },
	}
	s.registerRoutes()
	return s
}

// Handler returns the root HTTP handler with middleware applied.
func (s *Server) Handler() http.Handler {
	return s.mux
}

func (s *Server) registerRoutes() {
	s.mux.HandleFunc("GET /api/health", s.handleHealth)
	s.mux.HandleFunc("GET /api/feed", s.handleGetFeed)
	s.mux.HandleFunc("POST /api/sync", s.handlePostSync)
	s.mux.HandleFunc("GET /api/sync/status", s.handleGetSyncStatus)
	s.mux.HandleFunc("GET /api/repos/{id}/updates", s.handleGetRepoUpdates)
	s.mux.HandleFunc("POST /api/repos/{id}/seen", s.handleMarkRepoSeen)
	s.mux.HandleFunc("POST /api/seen/bulk", s.handleBulkMarkSeen)
	s.mux.HandleFunc("POST /api/repos/{id}/exclude", s.handleExcludeRepo)
	s.mux.HandleFunc("GET /api/excluded", s.handleListExcluded)
	s.mux.HandleFunc("POST /api/excluded", s.handleAddExcluded)
	s.mux.HandleFunc("DELETE /api/excluded", s.handleDeleteExcluded)
	s.mux.HandleFunc("DELETE /api/excluded/{owner}/{name}", s.handleDeleteExcludedPath)
	s.mux.HandleFunc("GET /api/settings", s.handleGetSettings)
	s.mux.HandleFunc("PATCH /api/settings", s.handlePatchSettings)
	s.mux.Handle("/", s.spaHandler())
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) handleGetFeed(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	filter := domain.FeedFilter{
		Group:    strings.TrimSpace(q.Get("group")),
		Kind:     strings.TrimSpace(q.Get("kind")),
		Archived: strings.TrimSpace(q.Get("archived")),
		Since:    strings.TrimSpace(q.Get("since")),
		Query:    strings.TrimSpace(q.Get("q")),
		Sort:     strings.TrimSpace(q.Get("sort")),
	}
	if p := strings.TrimSpace(q.Get("priority")); p != "" {
		if v, err := strconv.Atoi(p); err == nil && v >= 1 && v <= 3 {
			filter.Priority = v
		}
	}
	if u := strings.TrimSpace(q.Get("unread")); u != "" {
		b := u == "true" || u == "1"
		filter.Unread = &b
	}

	feed, etag, err := s.store.GetFeed(filter, s.now())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "no-cache")
	if match := r.Header.Get("If-None-Match"); match != "" && etagMatches(match, etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	writeJSON(w, http.StatusOK, feed)
}

func (s *Server) handlePostSync(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Get("async") == "true" {
		go func() {
			_, _ = s.syncer.TriggerSync(r.Context(), "manual")
		}()
		writeJSON(w, http.StatusAccepted, map[string]string{"status": "started"})
		return
	}
	run, err := s.syncer.TriggerSync(r.Context(), "manual")
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, run)
}

func (s *Server) handleGetSyncStatus(w http.ResponseWriter, r *http.Request) {
	run, err := s.store.LatestSyncRun()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if run == nil {
		writeJSON(w, http.StatusOK, map[string]any{"status": "idle"})
		return
	}
	writeJSON(w, http.StatusOK, run)
}

func (s *Server) spaHandler() http.Handler {
	sub, err := fs.Sub(web.Dist, "dist")
	if err != nil {
		return http.NotFoundHandler()
	}
	fileServer := http.FileServer(http.FS(sub))

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			writeError(w, http.StatusNotFound, "endpoint not found")
			return
		}
		path := strings.TrimPrefix(r.URL.Path, "/")
		if path != "" {
			if f, err := sub.Open(path); err == nil {
				_ = f.Close()
				fileServer.ServeHTTP(w, r)
				return
			}
		}
		data, err := fs.ReadFile(sub, "index.html")
		if err != nil {
			http.Error(w, "ui not built", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(data)
	})
}

func etagMatches(header, target string) bool {
	for _, part := range strings.Split(header, ",") {
		tag := strings.TrimSpace(part)
		tag = strings.TrimPrefix(tag, "W/")
		if tag == target || tag == "*" {
			return true
		}
	}
	return false
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func mapStoreError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, err.Error())
	case errors.Is(err, store.ErrConflict):
		writeError(w, http.StatusBadRequest, err.Error())
	default:
		writeError(w, http.StatusInternalServerError, err.Error())
	}
}

func (s *Server) handleExcludeRepo(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid repo id")
		return
	}
	var body struct {
		Reason string `json:"reason"`
	}
	_ = json.NewDecoder(io.LimitReader(r.Body, 64*1024)).Decode(&body)
	if err := s.store.ExcludeRepoByID(id, strings.TrimSpace(body.Reason), s.now()); err != nil {
		mapStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "excluded"})
}

func (s *Server) handleListExcluded(w http.ResponseWriter, r *http.Request) {
	list, err := s.store.ListExcludedRepos()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"excluded": list})
}

func (s *Server) handleAddExcluded(w http.ResponseWriter, r *http.Request) {
	var body struct {
		FullName string `json:"full_name"`
		Reason   string `json:"reason"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 64*1024)).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	if err := s.store.AddExcludedRepo(body.FullName, strings.TrimSpace(body.Reason), s.now()); err != nil {
		mapStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"status": "excluded", "full_name": body.FullName})
}

func (s *Server) handleDeleteExcluded(w http.ResponseWriter, r *http.Request) {
	fullName := strings.TrimSpace(r.URL.Query().Get("full_name"))
	if fullName == "" {
		writeError(w, http.StatusBadRequest, "full_name query parameter required")
		return
	}
	if err := s.store.RemoveExcludedRepo(fullName); err != nil {
		mapStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "removed"})
}

func (s *Server) handleDeleteExcludedPath(w http.ResponseWriter, r *http.Request) {
	fullName := r.PathValue("owner") + "/" + r.PathValue("name")
	if err := s.store.RemoveExcludedRepo(fullName); err != nil {
		mapStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "removed"})
}

func (s *Server) handleGetSettings(w http.ResponseWriter, r *http.Request) {
	settings, err := s.store.GetSettings()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, settings)
}

func (s *Server) handlePatchSettings(w http.ResponseWriter, r *http.Request) {
	cur, err := s.store.GetSettings()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	var patch struct {
		StarsEnabled        *bool            `json:"stars_enabled"`
		StarsDefaultGroup   *string          `json:"stars_default_group"`
		StarsDefaultPrio    *domain.Priority `json:"stars_default_priority"`
		ExcludePrivate      *bool            `json:"exclude_private"`
		SyncIntervalMinutes *int             `json:"sync_interval_minutes"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 64*1024)).Decode(&patch); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	if patch.StarsEnabled != nil {
		cur.StarsEnabled = *patch.StarsEnabled
	}
	if patch.StarsDefaultGroup != nil {
		cur.StarsDefaultGroup = *patch.StarsDefaultGroup
	}
	if patch.StarsDefaultPrio != nil {
		cur.StarsDefaultPrio = *patch.StarsDefaultPrio
	}
	if patch.ExcludePrivate != nil {
		cur.ExcludePrivate = *patch.ExcludePrivate
	}
	if patch.SyncIntervalMinutes != nil {
		cur.SyncIntervalMinutes = *patch.SyncIntervalMinutes
	}
	updated, err := s.store.UpdateSettings(cur)
	if err != nil {
		mapStoreError(w, err)
		return
	}
	s.syncer.NotifyScheduleChanged()
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleGetRepoUpdates(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid repo id")
		return
	}
	updates, err := s.store.GetRepoUpdates(id)
	if err != nil {
		mapStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"updates": updates})
}

func (s *Server) handleMarkRepoSeen(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid repo id")
		return
	}
	repo, err := s.store.MarkRepoSeen(id)
	if err != nil {
		mapStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, repo)
}

func (s *Server) handleBulkMarkSeen(w http.ResponseWriter, r *http.Request) {
	var in store.BulkSeenInput
	if err := json.NewDecoder(io.LimitReader(r.Body, 256*1024)).Decode(&in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	count, err := s.store.BulkMarkSeen(in)
	if err != nil {
		mapStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"marked_count": count})
}
