package server_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/HungNth/foss-tracker/internal/collector"
	"github.com/HungNth/foss-tracker/internal/configsync"
	"github.com/HungNth/foss-tracker/internal/domain"
	"github.com/HungNth/foss-tracker/internal/server"
	"github.com/HungNth/foss-tracker/internal/store"
)

type bearerRoundTripper struct {
	token string
	base  http.RoundTripper
}

func (b *bearerRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	clone := req.Clone(req.Context())
	clone.Header.Set("Authorization", "Bearer "+b.token)
	rt := b.base
	if rt == nil {
		rt = http.DefaultTransport
	}
	return rt.RoundTrip(clone)
}

func callMCPToolJSON(t *testing.T, session *mcp.ClientSession, name string, args map[string]any, dst any) {
	t.Helper()
	res, err := session.CallTool(context.Background(), &mcp.CallToolParams{
		Name:      name,
		Arguments: args,
	})
	if err != nil {
		t.Fatalf("CallTool(%s) failed: %v", name, err)
	}
	if res.IsError {
		t.Fatalf("CallTool(%s) returned tool error: %+v", name, res.Content)
	}
	if len(res.Content) == 0 {
		t.Fatalf("CallTool(%s) returned empty content", name)
	}
	tc, ok := res.Content[0].(*mcp.TextContent)
	if !ok {
		t.Fatalf("CallTool(%s) first content is %T, expected *mcp.TextContent", name, res.Content[0])
	}
	if dst != nil {
		if err := json.Unmarshal([]byte(tc.Text), dst); err != nil {
			t.Fatalf("unmarshal CallTool(%s) text: %v\nbody: %s", name, err, tc.Text)
		}
	}
}

func TestMCP_StreamableHTTPAuthAndAllTools(t *testing.T) {
	now := time.Now().UTC()
	gh := newFakeGitHub()
	gh.stars = []fakeStar{
		{FullName: "caddyserver/caddy"},
		{FullName: "manual/keep"},
	}
	gh.repos["caddyserver/caddy"] = map[string]any{
		"nameWithOwner":    "caddyserver/caddy",
		"description":      "Fast multi-platform web server with automatic HTTPS",
		"url":              "https://github.com/caddyserver/caddy",
		"stargazerCount":   58000,
		"primaryLanguage":  map[string]any{"name": "Go"},
		"repositoryTopics": map[string]any{"nodes": []map[string]any{{"topic": map[string]any{"name": "reverse-proxy"}}, {"topic": map[string]any{"name": "http3"}}}},
		"releases": map[string]any{
			"nodes": []map[string]any{
				{"tagName": "v2.9.0", "name": "Caddy v2.9.0", "description": "HTTP/3 improvements", "publishedAt": now.Add(-2 * time.Hour).Format(time.RFC3339)},
			},
		},
	}
	gh.repos["manual/keep"] = map[string]any{
		"nameWithOwner":   "manual/keep",
		"description":     "Hand-curated tool",
		"url":             "https://github.com/manual/keep",
		"stargazerCount":  400,
		"primaryLanguage": map[string]any{"name": "Rust"},
	}
	gh.readmes["caddyserver/caddy"] = "# Caddy\n\nThe Ultimate Server with Automatic HTTPS.\n" + strings.Repeat("Details. ", 20)

	ghSrv := httptest.NewServer(gh)
	defer ghSrv.Close()

	tmpDir := t.TempDir()
	dbPath := filepath.Join(tmpDir, "mcp.db")
	cfgPath := filepath.Join(tmpDir, "config.yaml")

	st, err := store.Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	if _, err := st.UpsertCustomRepo(store.CreateRepoInput{
		FullName: "manual/keep",
		GroupID:  "stars",
		Priority: 1,
		Note:     "Manually curated",
	}); err != nil {
		t.Fatal(err)
	}

	client := collector.NewClient(ghSrv.URL, "ghp_tok", ghSrv.Client())
	syncer := collector.NewSyncer(st, client)
	mgr := configsync.New(st, cfgPath, configsync.Options{})
	if err := mgr.Init(); err != nil {
		t.Fatal(err)
	}

	var configWrites atomic.Int32
	srv := server.New(st, syncer, server.Config{
		AuthToken: "mcp-secret-token",
		OnConfigMutated: func() {
			configWrites.Add(1)
			_ = mgr.SyncToFile()
		},
	})
	apiSrv := httptest.NewServer(srv.Handler())
	defer apiSrv.Close()

	if _, err := syncer.TriggerSync(context.Background(), "manual"); err != nil {
		t.Fatal(err)
	}

	// 1. Unauthenticated HTTP request to /mcp must return 401 when AUTH_TOKEN is set.
	unauthReq, _ := http.NewRequest(http.MethodPost, apiSrv.URL+"/mcp", strings.NewReader(`{}`))
	unauthResp, err := http.DefaultClient.Do(unauthReq)
	if err != nil {
		t.Fatal(err)
	}
	unauthResp.Body.Close()
	if unauthResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on unauthenticated /mcp request, got %d", unauthResp.StatusCode)
	}

	// 2. Authorized real Go MCP Client connects over Streamable HTTP.
	mcpClient := mcp.NewClient(&mcp.Implementation{Name: "test-agent", Version: "1.0.0"}, nil)
	transport := &mcp.StreamableClientTransport{
		Endpoint: apiSrv.URL + "/mcp",
		HTTPClient: &http.Client{
			Transport: &bearerRoundTripper{token: "mcp-secret-token"},
		},
		DisableStandaloneSSE: true,
	}
	session, err := mcpClient.Connect(context.Background(), transport, nil)
	if err != nil {
		t.Fatalf("MCP client connect failed: %v", err)
	}
	defer session.Close()

	if gotName := session.InitializeResult().ServerInfo.Name; gotName != "foss-tracker" {
		t.Fatalf("expected MCP server name foss-tracker, got %q", gotName)
	}

	toolsRes, err := session.ListTools(context.Background(), nil)
	if err != nil {
		t.Fatalf("ListTools failed: %v", err)
	}
	var toolNames []string
	var evToolDesc string
	var searchToolSchema string
	for _, tool := range toolsRes.Tools {
		toolNames = append(toolNames, tool.Name)
		if tool.Name == "get_repo_evidence" {
			evToolDesc = tool.Description
		}
		if tool.Name == "search_repos" {
			rawSchema, _ := json.Marshal(tool.InputSchema)
			searchToolSchema = string(rawSchema)
		}
	}
	for _, prop := range []string{`"order"`, `"status"`, `"error_kind"`} {
		if !strings.Contains(searchToolSchema, prop) {
			t.Fatalf("expected search_repos input schema to expose %s property", prop)
		}
	}
	if !strings.Contains(evToolDesc, "up to 5 cached Updates") {
		t.Fatalf("expected get_repo_evidence description to mention up to 5 cached Updates, got %q", evToolDesc)
	}
	slices.Sort(toolNames)
	wantTools := []string{
		"bulk_update_repos",
		"get_repo",
		"get_repo_evidence",
		"get_repo_readme",
		"list_groups",
		"search_repos",
		"stats",
		"upsert_group",
	}
	if !slices.Equal(toolNames, wantTools) {
		t.Fatalf("tools = %v, want %v", toolNames, wantTools)
	}

	// Tool 1: list_groups
	var grpOut struct {
		Groups []domain.Group `json:"groups"`
	}
	callMCPToolJSON(t, session, "list_groups", map[string]any{}, &grpOut)
	if len(grpOut.Groups) != 1 || grpOut.Groups[0].ID != "stars" {
		t.Fatalf("unexpected list_groups output: %+v", grpOut)
	}

	// Tool 2: stats
	var statsOut domain.CollectionStats
	callMCPToolJSON(t, session, "stats", map[string]any{}, &statsOut)
	if statsOut.TotalRepos != 2 || statsOut.Unorganized != 1 || statsOut.OrganizedRepos != 1 {
		t.Fatalf("unexpected stats output: %+v", statsOut)
	}

	// Tool 3: upsert_group (create + partial update preserving omitted order/color/description)
	var upsertedGroup domain.Group
	callMCPToolJSON(t, session, "upsert_group", map[string]any{
		"id":          "proxy",
		"name":        "Reverse Proxies",
		"order":       2,
		"color":       "#10b981",
		"description": "Edge routers",
	}, &upsertedGroup)
	if upsertedGroup.ID != "proxy" || upsertedGroup.Name != "Reverse Proxies" || upsertedGroup.Order != 2 {
		t.Fatalf("unexpected upsert_group create output: %+v", upsertedGroup)
	}
	var updatedGroup domain.Group
	callMCPToolJSON(t, session, "upsert_group", map[string]any{
		"id":   "proxy",
		"name": "Reverse Proxies v2",
	}, &updatedGroup)
	if updatedGroup.Name != "Reverse Proxies v2" || updatedGroup.Order != 2 || updatedGroup.Color != "#10b981" || updatedGroup.Description != "Edge routers" {
		t.Fatalf("upsert_group wiped omitted fields: %+v", updatedGroup)
	}

	// Tool 4: search_repos (unorganized + topic FTS5)
	var searchOut domain.RepoQueryResponse
	unorg := true
	callMCPToolJSON(t, session, "search_repos", map[string]any{
		"query":       "reverse-proxy",
		"unorganized": unorg,
	}, &searchOut)
	if searchOut.Total != 1 || searchOut.Repos[0].FullName != "caddyserver/caddy" {
		t.Fatalf("unexpected search_repos output: %+v", searchOut)
	}

	// search_repos supports ascending and descending Star Count order
	var starsAsc, starsDesc domain.RepoQueryResponse
	callMCPToolJSON(t, session, "search_repos", map[string]any{
		"sort":  "stars",
		"order": "asc",
	}, &starsAsc)
	if starsAsc.Total != 2 || starsAsc.Repos[0].FullName != "manual/keep" || starsAsc.Repos[1].FullName != "caddyserver/caddy" {
		t.Fatalf("unexpected search_repos stars asc output: %+v", starsAsc.Repos)
	}
	callMCPToolJSON(t, session, "search_repos", map[string]any{
		"sort":  "stars",
		"order": "desc",
	}, &starsDesc)
	if starsDesc.Total != 2 || starsDesc.Repos[0].FullName != "caddyserver/caddy" || starsDesc.Repos[1].FullName != "manual/keep" {
		t.Fatalf("unexpected search_repos stars desc output: %+v", starsDesc.Repos)
	}

	// Tool 5: get_repo
	var singleRepo domain.TrackedRepo
	callMCPToolJSON(t, session, "get_repo", map[string]any{"id_or_repo": "caddyserver/caddy"}, &singleRepo)
	if singleRepo.FullName != "caddyserver/caddy" || len(singleRepo.Topics) != 2 {
		t.Fatalf("unexpected get_repo output: %+v", singleRepo)
	}

	// Tool 6: get_repo_readme
	var readmeOut domain.RepoReadmeResponse
	callMCPToolJSON(t, session, "get_repo_readme", map[string]any{
		"id_or_repo": "caddyserver/caddy",
		"max_bytes":  60,
	}, &readmeOut)
	if !readmeOut.Truncated || readmeOut.ByteLength > 60 || !strings.Contains(readmeOut.Content, "Caddy") {
		t.Fatalf("unexpected get_repo_readme output: %+v", readmeOut)
	}

	// Tool 7: get_repo_evidence (also verify cap at MaxRepoUpdates=5 when repo has >5 releases)
	var extraReleases []domain.Update
	baseTime := time.Now().UTC().Add(-1 * time.Hour)
	for i := 1; i <= 7; i++ {
		extraReleases = append(extraReleases, domain.Update{
			Kind:        domain.KindRelease,
			Label:       fmt.Sprintf("v2.9.%d", i),
			Title:       fmt.Sprintf("v2.9.%d", i),
			PublishedAt: baseTime.Add(time.Duration(i) * time.Minute),
			URL:         fmt.Sprintf("https://github.com/caddyserver/caddy/releases/tag/v2.9.%d", i),
		})
	}
	if _, err := st.ApplyRepoSnapshot(store.RepoSnapshotUpdate{
		RepoID:        singleRepo.ID,
		CanonicalName: "caddyserver/caddy",
		HTMLURL:       "https://github.com/caddyserver/caddy",
		Latest:        &extraReleases[6],
		History:       extraReleases,
		FetchedAt:     time.Now().UTC(),
	}); err != nil {
		t.Fatal(err)
	}
	var evOut domain.RepoEvidence
	callMCPToolJSON(t, session, "get_repo_evidence", map[string]any{"id_or_repo": "caddyserver/caddy"}, &evOut)
	if evOut.Repo.FullName != "caddyserver/caddy" || len(evOut.RecentUpdates) != domain.MaxRepoUpdates || evOut.RecentUpdates[0].Label != "v2.9.7" {
		t.Fatalf("unexpected get_repo_evidence output (want len=%d newest=v2.9.7): %+v", domain.MaxRepoUpdates, evOut)
	}

	// Tool 8: bulk_update_repos (protects manual/keep by default, updates caddyserver/caddy, coalesces 1 YAML write)
	configWrites.Store(0)
	var bulkOut domain.BulkUpdateResponse
	callMCPToolJSON(t, session, "bulk_update_repos", map[string]any{
		"items": []map[string]any{
			{"repo": "caddyserver/caddy", "group": "proxy", "priority": 1, "note": "Automatic HTTPS proxy"},
			{"repo": "manual/keep", "group": "proxy", "note": "Should be protected"},
		},
	}, &bulkOut)
	if len(bulkOut.Updated) != 1 || bulkOut.Updated[0] != "caddyserver/caddy" || len(bulkOut.Skipped) != 1 || bulkOut.Skipped[0].Repo != "manual/keep" {
		t.Fatalf("unexpected bulk_update_repos output: %+v", bulkOut)
	}
	if configWrites.Load() != 1 {
		t.Fatalf("expected 1 coalesced YAML write, got %d", configWrites.Load())
	}

	diskYAML, _ := os.ReadFile(cfgPath)
	if !strings.Contains(string(diskYAML), "id: proxy") || !strings.Contains(string(diskYAML), "caddyserver/caddy") {
		t.Fatalf("expected MCP updates synced to config.yaml:\n%s", string(diskYAML))
	}

	// Enforce 50-item MCP bulk limit.
	tooMany := make([]map[string]any, 51)
	for i := range tooMany {
		tooMany[i] = map[string]any{"repo": "caddyserver/caddy"}
	}
	limitRes, err := session.CallTool(context.Background(), &mcp.CallToolParams{
		Name:      "bulk_update_repos",
		Arguments: map[string]any{"items": tooMany},
	})
	if err == nil && (limitRes == nil || !limitRes.IsError) {
		t.Fatal("expected error when bulk_update_repos exceeds 50 items")
	}

	// Verify Sync Error filtering + timestamps via MCP search_repos and get_repo.
	tFail := time.Now().UTC().Add(3 * time.Hour).Truncate(time.Second)
	syncer.SetNow(func() time.Time { return tFail })
	gh.mu.Lock()
	delete(gh.repos, "caddyserver/caddy")
	gh.stars = nil
	gh.mu.Unlock()
	if _, err := syncer.TriggerSync(context.Background(), "scheduled"); err != nil {
		t.Fatal(err)
	}

	var errSearch domain.RepoQueryResponse
	callMCPToolJSON(t, session, "search_repos", map[string]any{
		"status":     "error",
		"error_kind": "not_found",
	}, &errSearch)
	if errSearch.Total != 1 || errSearch.Repos[0].FullName != "caddyserver/caddy" {
		t.Fatalf("expected caddyserver/caddy in MCP search_repos(status=error,error_kind=not_found), got %+v", errSearch)
	}
	cErr := errSearch.Repos[0]
	if cErr.ErrorKind != domain.ErrorKindNotFound || cErr.Error == "" || cErr.LastOKAt == nil || cErr.ErrorSince == nil || !cErr.ErrorSince.Equal(tFail) || cErr.LastFetchedAt == nil {
		t.Fatalf("unexpected MCP search_repos error payload: %+v", cErr)
	}

	var getErrRepo domain.TrackedRepo
	callMCPToolJSON(t, session, "get_repo", map[string]any{"id_or_repo": "caddyserver/caddy"}, &getErrRepo)
	if getErrRepo.ErrorKind != domain.ErrorKindNotFound || getErrRepo.LastOKAt == nil || getErrRepo.ErrorSince == nil || !getErrRepo.ErrorSince.Equal(tFail) {
		t.Fatalf("unexpected MCP get_repo error payload: %+v", getErrRepo)
	}
}
