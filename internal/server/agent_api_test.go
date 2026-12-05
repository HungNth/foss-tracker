package server_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/nth/github-foss-tracker/internal/collector"
	"github.com/nth/github-foss-tracker/internal/configsync"
	"github.com/nth/github-foss-tracker/internal/domain"
	"github.com/nth/github-foss-tracker/internal/server"
	"github.com/nth/github-foss-tracker/internal/store"
)

func TestAgentAPI_QueryPaginationBulkProtectionAndReadme(t *testing.T) {
	now := time.Now().UTC()
	gh := newFakeGitHub()
	gh.stars = []fakeStar{
		{FullName: "star/alpha"},
		{FullName: "star/beta"},
		{FullName: "star/gamma"},
		{FullName: "star/curated"},
	}
	gh.repos["star/alpha"] = map[string]any{
		"nameWithOwner": "star/alpha", "description": "Reverse proxy tool", "url": "https://github.com/star/alpha",
		"stargazerCount": 5000, "primaryLanguage": map[string]any{"name": "Go"},
		"repositoryTopics": map[string]any{"nodes": []map[string]any{{"topic": map[string]any{"name": "reverse-proxy"}}}},
		"releases":         map[string]any{"nodes": []map[string]any{{"tagName": "v1.0.0", "description": "LONG RELEASE BODY SHOULD NOT BE IN COMPACT QUERY", "publishedAt": now.Add(-1 * time.Hour).Format(time.RFC3339)}}},
	}
	gh.repos["star/beta"] = map[string]any{
		"nameWithOwner": "star/beta", "description": "Terminal file manager", "url": "https://github.com/star/beta",
		"stargazerCount": 3200, "primaryLanguage": map[string]any{"name": "Rust"},
		"repositoryTopics": map[string]any{"nodes": []map[string]any{{"topic": map[string]any{"name": "tui"}}}},
	}
	gh.repos["star/gamma"] = map[string]any{
		"nameWithOwner": "star/gamma", "description": "Noisy library", "url": "https://github.com/star/gamma",
		"stargazerCount": 100, "primaryLanguage": map[string]any{"name": "Python"},
	}
	gh.repos["star/curated"] = map[string]any{
		"nameWithOwner": "star/curated", "description": "Already curated star", "url": "https://github.com/star/curated",
		"stargazerCount": 800, "primaryLanguage": map[string]any{"name": "Go"},
	}

	// Long multi-byte UTF-8 README to test rune-safe truncation.
	longUTF8Readme := "# Tiêu đề tiếng Việt\n\n" + strings.Repeat("Phân tích kho mã nguồn mở rất nhanh và chính xác. ", 60)
	gh.readmes["star/alpha"] = longUTF8Readme

	ghSrv := httptest.NewServer(gh)
	defer ghSrv.Close()

	tmpDir := t.TempDir()
	dbPath := filepath.Join(tmpDir, "agent.db")
	cfgPath := filepath.Join(tmpDir, "config.yaml")

	st, err := store.Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	if err := st.UpsertGroup(domain.Group{ID: "net", Name: "Networking", Order: 1, Color: "#3b82f6"}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.UpsertCustomRepo(store.CreateRepoInput{
		FullName: "star/curated",
		GroupID:  "net",
		Priority: 1,
		Note:     "Hand-curated note",
	}); err != nil {
		t.Fatal(err)
	}

	client := collector.NewClient(ghSrv.URL, "ghp_tok", ghSrv.Client())
	syncer := collector.NewSyncer(st, client)
	mgr := configsync.New(st, cfgPath, configsync.Options{})
	if err := mgr.Init(); err != nil {
		t.Fatal(err)
	}

	var configWriteCalls atomic.Int32
	srv := server.New(st, syncer, server.Config{
		OnConfigMutated: func() {
			configWriteCalls.Add(1)
			if err := mgr.SyncToFile(); err != nil {
				t.Errorf("sync config: %v", err)
			}
		},
	})
	apiSrv := httptest.NewServer(srv.Handler())
	defer apiSrv.Close()

	if _, err := syncer.TriggerSync(context.Background(), "manual"); err != nil {
		t.Fatal(err)
	}

	// 1. Paginated query filtering unorganized repos sorted by stars.
	q1Resp, err := http.Get(apiSrv.URL + "/api/repos/query?unorganized=true&sort=stars&limit=2&offset=0")
	if err != nil {
		t.Fatal(err)
	}
	var page1 domain.RepoQueryResponse
	_ = json.NewDecoder(q1Resp.Body).Decode(&page1)
	q1Resp.Body.Close()
	if page1.Total != 3 || !page1.HasMore || len(page1.Repos) != 2 {
		t.Fatalf("unexpected page1: %+v", page1)
	}
	if page1.Repos[0].FullName != "star/alpha" || page1.Repos[1].FullName != "star/beta" {
		t.Fatalf("unexpected star sort order: %+v", page1.Repos)
	}

	// Page 2
	q2Resp, _ := http.Get(apiSrv.URL + "/api/repos/query?unorganized=true&sort=stars&limit=2&offset=2")
	var page2 domain.RepoQueryResponse
	_ = json.NewDecoder(q2Resp.Body).Decode(&page2)
	q2Resp.Body.Close()
	if page2.HasMore || len(page2.Repos) != 1 || page2.Repos[0].FullName != "star/gamma" {
		t.Fatalf("unexpected page2: %+v", page2)
	}

	// Topic search via /api/repos/query
	topicResp, _ := http.Get(apiSrv.URL + "/api/repos/query?q=reverse-proxy")
	var topicPage domain.RepoQueryResponse
	_ = json.NewDecoder(topicResp.Body).Decode(&topicPage)
	topicResp.Body.Close()
	if topicPage.Total != 1 || topicPage.Repos[0].FullName != "star/alpha" {
		t.Fatalf("expected star/alpha via topic search, got %+v", topicPage)
	}

	// 2. Bulk update with overwrite=false: curates alpha/beta, excludes gamma, skips star/curated, coalesces 1 YAML write.
	configWriteCalls.Store(0)
	bulkPayload := `{
		"overwrite": false,
		"items": [
			{"repo": "star/alpha", "group": "net", "priority": 1, "note": "Edge reverse proxy"},
			{"repo": "star/beta", "group": "net", "priority": 2, "note": "Fast Rust TUI", "update_cmd": "cargo install beta"},
			{"repo": "star/gamma", "exclude": true, "exclude_reason": "no longer needed"},
			{"repo": "star/curated", "group": "stars", "priority": 3, "note": "Should be skipped"},
			{"repo": "missing/repo", "group": "net"}
		]
	}`
	bResp, err := http.Post(apiSrv.URL+"/api/repos/bulk", "application/json", strings.NewReader(bulkPayload))
	if err != nil {
		t.Fatal(err)
	}
	var bulkOut domain.BulkUpdateResponse
	_ = json.NewDecoder(bResp.Body).Decode(&bulkOut)
	bResp.Body.Close()
	if bResp.StatusCode != http.StatusOK {
		t.Fatalf("bulk status = %d", bResp.StatusCode)
	}
	if len(bulkOut.Updated) != 3 || len(bulkOut.Skipped) != 1 || len(bulkOut.Errors) != 1 {
		t.Fatalf("unexpected bulk response: %+v", bulkOut)
	}
	if bulkOut.Skipped[0].Repo != "star/curated" {
		t.Fatalf("expected star/curated skipped, got %+v", bulkOut.Skipped)
	}
	if configWriteCalls.Load() != 1 {
		t.Fatalf("expected 1 coalesced config write for entire batch, got %d", configWriteCalls.Load())
	}

	diskYAML, err := os.ReadFile(cfgPath)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(diskYAML), "star/alpha") || !strings.Contains(string(diskYAML), "star/gamma") {
		t.Fatalf("expected bulk changes synced to config.yaml:\n%s", string(diskYAML))
	}

	// Overwrite=true updates manually curated repo.
	overPayload := `{"overwrite": true, "items": [{"repo": "star/curated", "priority": 2, "note": "Updated with overwrite"}]}`
	oResp, _ := http.Post(apiSrv.URL+"/api/repos/bulk", "application/json", bytes.NewBufferString(overPayload))
	var overOut domain.BulkUpdateResponse
	_ = json.NewDecoder(oResp.Body).Decode(&overOut)
	oResp.Body.Close()
	if len(overOut.Updated) != 1 || overOut.Updated[0] != "star/curated" {
		t.Fatalf("expected overwrite=true to update star/curated, got %+v", overOut)
	}

	// 3. On-demand README with UTF-8 safe truncation.
	alphaID := page1.Repos[0].ID
	rResp, err := http.Get(apiSrv.URL + "/api/repos/" + strconv.FormatInt(alphaID, 10) + "/readme?max_bytes=200")
	if err != nil {
		t.Fatal(err)
	}
	var readmeOut domain.RepoReadmeResponse
	_ = json.NewDecoder(rResp.Body).Decode(&readmeOut)
	rResp.Body.Close()
	if rResp.StatusCode != http.StatusOK || !readmeOut.Truncated || readmeOut.ByteLength > 200 || !utf8.ValidString(readmeOut.Content) {
		t.Fatalf("unexpected readme output: %+v (validUTF8=%v)", readmeOut, utf8.ValidString(readmeOut.Content))
	}

	// 4. Stats and deterministic cached Evidence (zero live GitHub calls during GetRepoEvidence).
	ghCountBefore := gh.requestCount.Load()
	stats, err := st.GetCollectionStats()
	if err != nil {
		t.Fatal(err)
	}
	if stats.TotalRepos != 3 || stats.OrganizedRepos != 3 || stats.Unorganized != 0 || stats.WithNotes != 3 {
		t.Fatalf("unexpected collection stats: %+v", stats)
	}
	ev, err := st.GetRepoEvidence("star/alpha")
	if err != nil {
		t.Fatal(err)
	}
	if ev.Repo.FullName != "star/alpha" || len(ev.RecentUpdates) != 1 || ev.RecentUpdates[0].Label != "v1.0.0" {
		t.Fatalf("unexpected repo evidence: %+v", ev)
	}
	if gh.requestCount.Load() != ghCountBefore {
		t.Fatal("GetRepoEvidence unexpectedly made outbound GitHub requests")
	}
}
