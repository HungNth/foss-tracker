package server

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/HungNth/foss-tracker/internal/apprelease"
	"github.com/HungNth/foss-tracker/internal/buildinfo"
	"github.com/HungNth/foss-tracker/internal/collector"
	"github.com/HungNth/foss-tracker/internal/domain"
	"github.com/HungNth/foss-tracker/internal/notify"
	"github.com/HungNth/foss-tracker/internal/store"
	"github.com/HungNth/foss-tracker/web"
)

// Config configures HTTP server behavior from environment variables.
type Config struct {
	Addr            string
	Version         string
	AuthToken       string
	CORSOrigins     []string
	OnConfigMutated func()
	TelegramBaseURL string
	NotifyRegistry  *notify.Registry
	AppRelease      *apprelease.Checker
}

// Server serves the JSON API and embedded Web Dashboard.
type Server struct {
	store          *store.Store
	syncer         *collector.Syncer
	notifyRegistry *notify.Registry
	appRelease     *apprelease.Checker
	version        string
	cfg            Config
	mux            *http.ServeMux
	now            func() time.Time
}

// New constructs a configured HTTP Server.
func New(st *store.Store, syncer *collector.Syncer, cfg Config) *Server {
	reg := cfg.NotifyRegistry
	if reg == nil {
		reg = notify.NewRegistry(notify.NewTelegramNotifier(cfg.TelegramBaseURL, nil))
	}
	version := strings.TrimSpace(cfg.Version)
	if version == "" {
		version = buildinfo.Version
	}
	s := &Server{
		store:          st,
		syncer:         syncer,
		notifyRegistry: reg,
		appRelease:     cfg.AppRelease,
		version:        version,
		cfg:            cfg,
		mux:            http.NewServeMux(),
		now:            func() time.Time { return time.Now().UTC() },
	}
	s.registerRoutes()
	return s
}

// Handler returns the root HTTP handler with middleware applied.
func (s *Server) Handler() http.Handler {
	return s.corsMiddleware(s.authMiddleware(s.mux))
}

func (s *Server) registerRoutes() {
	s.mux.HandleFunc("GET /api/health", s.handleHealth)
	s.mux.HandleFunc("GET /api/auth/status", s.handleAuthStatus)
	s.mux.HandleFunc("POST /api/auth/login", s.handleAuthLogin)
	s.mux.HandleFunc("POST /api/auth/logout", s.handleAuthLogout)
	s.mux.HandleFunc("GET /api/feed", s.handleGetFeed)
	s.mux.HandleFunc("POST /api/sync", s.handlePostSync)
	s.mux.HandleFunc("GET /api/sync/status", s.handleGetSyncStatus)
	s.mux.HandleFunc("GET /api/groups", s.handleListGroups)
	s.mux.HandleFunc("POST /api/groups", s.handleCreateGroup)
	s.mux.HandleFunc("PATCH /api/groups/{id}", s.handlePatchGroup)
	s.mux.HandleFunc("DELETE /api/groups/{id}", s.handleDeleteGroup)
	s.mux.HandleFunc("GET /api/repos/query", s.handleQueryRepos)
	s.mux.HandleFunc("POST /api/repos/bulk", s.handleBulkUpdateRepos)
	s.mux.HandleFunc("POST /api/repos", s.handleCreateRepo)
	s.mux.HandleFunc("PATCH /api/repos/{id}", s.handlePatchRepo)
	s.mux.HandleFunc("DELETE /api/repos/{id}", s.handleDeleteRepo)
	s.mux.HandleFunc("POST /api/repos/{id}/refresh", s.handleRefreshRepo)
	s.mux.HandleFunc("GET /api/repos/{id}/updates", s.handleGetRepoUpdates)
	s.mux.HandleFunc("GET /api/repos/{id}/star-growth", s.handleGetRepoStarGrowth)
	s.mux.HandleFunc("GET /api/repos/{id}/readme", s.handleGetRepoReadme)
	s.mux.HandleFunc("POST /api/repos/{id}/seen", s.handleMarkRepoSeen)
	s.mux.HandleFunc("POST /api/seen/bulk", s.handleBulkMarkSeen)
	s.mux.HandleFunc("POST /api/repos/{id}/exclude", s.handleExcludeRepo)
	s.mux.HandleFunc("GET /api/excluded", s.handleListExcluded)
	s.mux.HandleFunc("POST /api/excluded", s.handleAddExcluded)
	s.mux.HandleFunc("POST /api/excluded/restore", s.handleRestoreExcluded)
	s.mux.HandleFunc("DELETE /api/excluded", s.handleDeleteExcluded)
	s.mux.HandleFunc("GET /api/settings", s.handleGetSettings)
	s.mux.HandleFunc("PATCH /api/settings", s.handlePatchSettings)
	s.mux.HandleFunc("POST /api/config/import", s.handleConfigImport)
	s.mux.HandleFunc("GET /api/config/export", s.handleConfigExport)
	s.mux.HandleFunc("GET /api/notifications/repos", s.handleListNotificationRepos)
	s.mux.HandleFunc("GET /api/notifications/channels", s.handleListNotificationChannels)
	s.mux.HandleFunc("POST /api/notifications/channels", s.handleCreateNotificationChannel)
	s.mux.HandleFunc("PATCH /api/notifications/channels/{id}", s.handlePatchNotificationChannel)
	s.mux.HandleFunc("DELETE /api/notifications/channels/{id}", s.handleDeleteNotificationChannel)
	s.mux.HandleFunc("POST /api/notifications/test", s.handleTestNotificationChannel)
	s.mux.HandleFunc("GET /api/notifications/channels/{id}/deliveries", s.handleListNotificationDeliveries)
	mcpHandler := s.mcpHandler()
	s.mux.Handle("/mcp", mcpHandler)
	s.mux.Handle("/mcp/", mcpHandler)
	s.mux.Handle("/", s.spaHandler())
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{
		"status":  "ok",
		"version": s.version,
	})
}

func parseBoolParam(raw string) *bool {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "true", "1":
		b := true
		return &b
	case "false", "0":
		b := false
		return &b
	default:
		return nil
	}
}

func (s *Server) handleGetFeed(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	filter := domain.FeedFilter{
		Group:    strings.TrimSpace(q.Get("group")),
		Kind:     strings.TrimSpace(q.Get("kind")),
		ItemKind: strings.TrimSpace(q.Get("item_kind")),
		Status:   strings.TrimSpace(q.Get("status")),
		Archived: strings.TrimSpace(q.Get("archived")),
		Since:    strings.TrimSpace(q.Get("since")),
		Query:    strings.TrimSpace(q.Get("q")),
		Sort:     strings.TrimSpace(q.Get("sort")),
		Order:    strings.TrimSpace(q.Get("order")),
		Unread:   parseBoolParam(q.Get("unread")),
		Stale:    parseBoolParam(q.Get("stale")),
	}
	if p := strings.TrimSpace(q.Get("priority")); p != "" {
		if v, err := strconv.Atoi(p); err == nil && v >= 1 && v <= 3 {
			filter.Priority = v
		}
	}
	if pg := strings.TrimSpace(q.Get("page")); pg != "" {
		if v, err := strconv.Atoi(pg); err == nil && v > 0 {
			filter.Page = v
		}
	}
	if ps := strings.TrimSpace(q.Get("page_size")); ps != "" {
		if v, err := strconv.Atoi(ps); err == nil && v > 0 {
			filter.PageSize = v
		}
	}

	feed, etag, err := s.store.GetFeed(filter, s.now())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if s.appRelease != nil {
		snap := s.appRelease.Snapshot()
		feed.AppRelease = &snap
		if payload, mErr := json.Marshal(feed); mErr == nil {
			sum := sha256.Sum256(payload)
			etag = `"` + hex.EncodeToString(sum[:16]) + `"`
		}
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
	run, err := s.syncer.TriggerSync(r.Context(), "manual")
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if s.appRelease != nil {
		s.appRelease.TriggerRefresh(nil)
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
	case errors.Is(err, store.ErrOriginNotExcludable):
		writeError(w, http.StatusConflict, err.Error())
	case errors.Is(err, store.ErrConflict):
		writeError(w, http.StatusBadRequest, err.Error())
	default:
		writeError(w, http.StatusInternalServerError, err.Error())
	}
}

func (s *Server) notifyConfigMutated() {
	if s.cfg.OnConfigMutated != nil {
		s.cfg.OnConfigMutated()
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
	s.notifyConfigMutated()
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
	s.notifyConfigMutated()
	writeJSON(w, http.StatusCreated, map[string]string{"status": "excluded", "full_name": body.FullName})
}

func (s *Server) handleRestoreExcluded(w http.ResponseWriter, r *http.Request) {
	var body struct {
		FullName string `json:"full_name"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 64*1024)).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	fullName := strings.TrimSpace(body.FullName)
	if fullName == "" {
		writeError(w, http.StatusBadRequest, "full_name is required")
		return
	}
	repo, err := s.store.RestoreExcludedRepo(fullName)
	if err != nil {
		mapStoreError(w, err)
		return
	}
	s.notifyConfigMutated()

	if refreshed, err := s.syncer.RefreshRepo(r.Context(), repo.ID); err == nil {
		writeJSON(w, http.StatusOK, refreshed)
		return
	}
	latest, err := s.store.GetTrackedRepo(repo.ID)
	if err == nil {
		writeJSON(w, http.StatusOK, latest)
		return
	}
	writeJSON(w, http.StatusOK, repo)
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
	s.notifyConfigMutated()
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
	s.notifyConfigMutated()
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
	count, err := s.store.BulkMarkSeen(in, s.now())
	if err != nil {
		mapStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"marked_count": count})
}

func (s *Server) handleListGroups(w http.ResponseWriter, r *http.Request) {
	groups, err := s.store.ListGroups()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"groups": groups})
}

func (s *Server) handleCreateGroup(w http.ResponseWriter, r *http.Request) {
	var g domain.Group
	if err := json.NewDecoder(io.LimitReader(r.Body, 64*1024)).Decode(&g); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	created, err := s.store.CreateGroup(g)
	if err != nil {
		mapStoreError(w, err)
		return
	}
	s.notifyConfigMutated()
	writeJSON(w, http.StatusCreated, created)
}

func (s *Server) handlePatchGroup(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var body struct {
		Name        *string `json:"name"`
		Order       *int    `json:"order"`
		Color       *string `json:"color"`
		Description *string `json:"description"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 64*1024)).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	updated, err := s.store.UpdateGroup(id, body.Name, body.Order, body.Color, body.Description)
	if err != nil {
		mapStoreError(w, err)
		return
	}
	s.notifyConfigMutated()
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleDeleteGroup(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	reassignTo := strings.TrimSpace(r.URL.Query().Get("reassign_to"))
	if err := s.store.DeleteGroup(id, reassignTo); err != nil {
		mapStoreError(w, err)
		return
	}
	s.notifyConfigMutated()
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

func (s *Server) handleCreateRepo(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Repo               string           `json:"repo"`
		GroupID            string           `json:"group"`
		Priority           domain.Priority  `json:"priority"`
		TrackMode          domain.TrackMode `json:"track_mode"`
		IncludePrereleases bool             `json:"include_prereleases"`
		BranchOverride     string           `json:"branch_override"`
		UpdateCmd          string           `json:"update_cmd"`
		Note               string           `json:"note"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 64*1024)).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	kind, fullName := domain.ItemRepo, body.Repo
	if domain.LooksLikeGist(body.Repo) {
		ref, err := domain.ParseGistRef(body.Repo)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		fullName, err = s.syncer.ResolveGist(r.Context(), ref)
		switch {
		case errors.Is(err, collector.ErrGistNotFound):
			writeError(w, http.StatusNotFound, err.Error())
			return
		case err != nil:
			writeError(w, http.StatusBadGateway, err.Error())
			return
		}
		kind = domain.ItemGist
	}
	created, err := s.store.UpsertCustomRepo(store.CreateRepoInput{
		Kind:               kind,
		FullName:           fullName,
		GroupID:            body.GroupID,
		Priority:           body.Priority,
		TrackMode:          body.TrackMode,
		IncludePrereleases: body.IncludePrereleases,
		BranchOverride:     body.BranchOverride,
		UpdateCmd:          body.UpdateCmd,
		Note:               body.Note,
	})
	if err != nil {
		mapStoreError(w, err)
		return
	}
	s.notifyConfigMutated()
	writeJSON(w, http.StatusCreated, created)
}

func (s *Server) handlePatchRepo(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid repo id")
		return
	}
	var patch store.RepoPatchInput
	if err := json.NewDecoder(io.LimitReader(r.Body, 64*1024)).Decode(&patch); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	updated, err := s.store.PatchRepo(id, patch)
	if err != nil {
		mapStoreError(w, err)
		return
	}
	if patch.HasConfigFields() {
		s.notifyConfigMutated()
	}
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleDeleteRepo(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid repo id")
		return
	}
	if err := s.store.DeleteRepo(id); err != nil {
		mapStoreError(w, err)
		return
	}
	s.notifyConfigMutated()
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

func (s *Server) handleRefreshRepo(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid repo id")
		return
	}
	updated, err := s.syncer.RefreshRepo(r.Context(), id)
	if err != nil {
		mapStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleQueryRepos(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	filter := domain.RepoQueryFilter{
		Query:     strings.TrimSpace(q.Get("q")),
		Group:     strings.TrimSpace(q.Get("group")),
		Origin:    strings.TrimSpace(q.Get("origin")),
		Language:  strings.TrimSpace(q.Get("language")),
		Status:    strings.TrimSpace(q.Get("status")),
		ErrorKind: domain.ErrorKind(strings.TrimSpace(q.Get("error_kind"))),
		Archived:  strings.TrimSpace(q.Get("archived")),
		Sort:      strings.TrimSpace(q.Get("sort")),
		Order:     strings.TrimSpace(q.Get("order")),
	}
	if p := strings.TrimSpace(q.Get("priority")); p != "" {
		if v, err := strconv.Atoi(p); err == nil && v >= 1 && v <= 3 {
			filter.Priority = v
		}
	}
	if u := strings.TrimSpace(q.Get("unorganized")); u != "" {
		b := u == "true" || u == "1"
		filter.Unorganized = &b
	}
	if n := strings.TrimSpace(q.Get("has_note")); n != "" {
		b := n == "true" || n == "1"
		filter.HasNote = &b
	}
	if l := strings.TrimSpace(q.Get("limit")); l != "" {
		if v, err := strconv.Atoi(l); err == nil {
			filter.Limit = v
		}
	}
	if o := strings.TrimSpace(q.Get("offset")); o != "" {
		if v, err := strconv.Atoi(o); err == nil {
			filter.Offset = v
		}
	}

	res, err := s.store.QueryRepos(filter)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleBulkUpdateRepos(w http.ResponseWriter, r *http.Request) {
	var req domain.BulkUpdateRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 1024*1024)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	res, err := s.store.BulkUpdateRepos(req, s.now())
	if err != nil {
		mapStoreError(w, err)
		return
	}
	if len(res.Updated) > 0 {
		s.notifyConfigMutated()
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleGetRepoReadme(w http.ResponseWriter, r *http.Request) {
	ref := strings.TrimSpace(r.PathValue("id"))
	maxBytes := 0
	if mb := strings.TrimSpace(r.URL.Query().Get("max_bytes")); mb != "" {
		if v, err := strconv.Atoi(mb); err == nil {
			maxBytes = v
		}
	}
	readme, err := s.syncer.FetchRepoReadme(r.Context(), ref, maxBytes)
	if err != nil {
		mapStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, readme)
}

func (s *Server) handleConfigImport(w http.ResponseWriter, r *http.Request) {
	raw, err := io.ReadAll(io.LimitReader(r.Body, 4*1024*1024))
	if err != nil {
		writeError(w, http.StatusBadRequest, "read body failed")
		return
	}
	if err := s.store.ImportConfigYAML(raw, s.now()); err != nil {
		mapStoreError(w, err)
		return
	}
	s.syncer.NotifyScheduleChanged()
	s.notifyConfigMutated()
	writeJSON(w, http.StatusOK, map[string]string{"status": "imported"})
}

func (s *Server) handleConfigExport(w http.ResponseWriter, r *http.Request) {
	raw, err := s.store.ExportConfigYAML()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/yaml; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="config.yaml"`)
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(raw)
}
