package server_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/HungNth/foss-tracker/internal/collector"
	"github.com/HungNth/foss-tracker/internal/domain"
	"github.com/HungNth/foss-tracker/internal/notify"
	"github.com/HungNth/foss-tracker/internal/server"
	"github.com/HungNth/foss-tracker/internal/store"
)

type recordedTelegramCall struct {
	Path               string
	ChatID             string
	MessageThreadID    int64
	Text               string
	ParseMode          string
	DisableNotification bool
	DisableLinkPreview bool
	InlineButtonURL    string
}

type fakeTelegramHandler struct {
	mu          sync.Mutex
	calls       []recordedTelegramCall
	statusCode  int
	errorCode   int
	errorDesc   string
	retryAfter  int
	failNthOnce int
	attempt     int
}

func newFakeTelegram() *fakeTelegramHandler {
	return &fakeTelegramHandler{}
}

func (f *fakeTelegramHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	raw, _ := io.ReadAll(r.Body)
	var payload struct {
		ChatID              string `json:"chat_id"`
		MessageThreadID     int64  `json:"message_thread_id"`
		Text                string `json:"text"`
		ParseMode           string `json:"parse_mode"`
		DisableNotification bool   `json:"disable_notification"`
		LinkPreviewOptions  struct {
			IsDisabled bool `json:"is_disabled"`
		} `json:"link_preview_options"`
		ReplyMarkup struct {
			InlineKeyboard [][]struct {
				Text string `json:"text"`
				URL  string `json:"url"`
			} `json:"inline_keyboard"`
		} `json:"reply_markup"`
	}
	_ = json.Unmarshal(raw, &payload)

	var btnURL string
	if len(payload.ReplyMarkup.InlineKeyboard) > 0 && len(payload.ReplyMarkup.InlineKeyboard[0]) > 0 {
		btnURL = payload.ReplyMarkup.InlineKeyboard[0][0].URL
	}

	f.mu.Lock()
	f.calls = append(f.calls, recordedTelegramCall{
		Path:                r.URL.Path,
		ChatID:              payload.ChatID,
		MessageThreadID:     payload.MessageThreadID,
		Text:                payload.Text,
		ParseMode:           payload.ParseMode,
		DisableNotification: payload.DisableNotification,
		DisableLinkPreview:  payload.LinkPreviewOptions.IsDisabled,
		InlineButtonURL:     btnURL,
	})
	f.attempt++
	attempt := f.attempt
	failOnce := f.failNthOnce
	statusCode := f.statusCode
	errCode := f.errorCode
	errDesc := f.errorDesc
	retryAfter := f.retryAfter
	f.mu.Unlock()

	if failOnce > 0 && attempt == failOnce && statusCode >= 400 {
		writeTGError(w, statusCode, errCode, errDesc, retryAfter)
		return
	}
	if failOnce == 0 && statusCode >= 400 {
		writeTGError(w, statusCode, errCode, errDesc, retryAfter)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write([]byte(`{"ok":true,"result":{"message_id":101}}`))
}

func writeTGError(w http.ResponseWriter, status, code int, desc string, retryAfter int) {
	if code == 0 {
		code = status
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	resp := map[string]any{
		"ok":          false,
		"error_code":  code,
		"description": desc,
	}
	if retryAfter > 0 {
		resp["parameters"] = map[string]int{"retry_after": retryAfter}
	}
	_ = json.NewEncoder(w).Encode(resp)
}

func (f *fakeTelegramHandler) resetCalls() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = nil
}

func (f *fakeTelegramHandler) setError(status, code int, desc string, retryAfter, failNthOnce int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.statusCode = status
	f.errorCode = code
	f.errorDesc = desc
	f.retryAfter = retryAfter
	f.failNthOnce = failNthOnce
	f.attempt = 0
}

func (f *fakeTelegramHandler) getCalls() []recordedTelegramCall {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]recordedTelegramCall(nil), f.calls...)
}

func mustJSONRequest(t *testing.T, method, url string, body any, out any) int {
	t.Helper()
	var reader io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		reader = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, url, reader)
	if err != nil {
		t.Fatal(err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if out != nil {
		if err := json.NewDecoder(resp.Body).Decode(out); err != nil {
			t.Fatalf("decode response (%d): %v", resp.StatusCode, err)
		}
	}
	return resp.StatusCode
}

func TestNotificationsTicket01_CRUDMaskingLiveTestAndPruning(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "notify.db")
	st, err := store.Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })

	fakeGH := newFakeGitHub()
	ghSrv := httptest.NewServer(fakeGH)
	t.Cleanup(ghSrv.Close)

	fakeTG := newFakeTelegram()
	tgSrv := httptest.NewServer(fakeTG)
	t.Cleanup(tgSrv.Close)

	client := collector.NewClient(ghSrv.URL, "gh-tok", ghSrv.Client())
	syncer := collector.NewSyncer(st, client)
	srv := server.New(st, syncer, server.Config{TelegramBaseURL: tgSrv.URL})
	apiSrv := httptest.NewServer(srv.Handler())
	t.Cleanup(apiSrv.Close)

	t.Setenv("FOSS_TG_ENV_BOT", "99887766:ENV_SECRET_TOKEN_XYZ")

	// 1. Pre-save Send test for unsaved config (Forum Topic destination)
	var preTest domain.NotificationTestResult
	status := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/notifications/test", map[string]any{
		"name":     "AI Topic Draft",
		"provider": "telegram",
		"config": map[string]any{
			"bot_token":            "123456:SECRET_ALPHA_9999",
			"chat_id":              "-100222333444",
			"message_thread_id":    42,
			"silent":               true,
			"disable_link_preview": true,
		},
	}, &preTest)
	if status != http.StatusOK || !preTest.OK {
		t.Fatalf("expected pre-save Send test OK, got status=%d res=%+v", status, preTest)
	}
	calls := fakeTG.getCalls()
	if len(calls) != 1 || calls[0].ChatID != "-100222333444" || calls[0].MessageThreadID != 42 || !calls[0].DisableNotification || !calls[0].DisableLinkPreview {
		t.Fatalf("unexpected pre-save telegram call: %+v", calls)
	}

	// 2. Create multiple independent Telegram channels (Private DM + Topic + env:VAR Channel)
	var ch1, ch2, ch3 domain.NotificationChannelView
	if s := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/notifications/channels", map[string]any{
		"name":            "Personal P1 DM",
		"provider":        "telegram",
		"delivery_mode":   "instant",
		"scope_mode":      "filtered",
		"rule_priorities": []int{1},
		"config": map[string]any{
			"bot_token":            "11112222:TOPSECRET_TOKEN_ABCD",
			"chat_id":              "123456789",
			"disable_link_preview": true,
		},
	}, &ch1); s != http.StatusCreated {
		t.Fatalf("create ch1 failed: %d", s)
	}

	if s := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/notifications/channels", map[string]any{
		"name":          "Team Forum Topic",
		"provider":      "telegram",
		"delivery_mode": "digest",
		"scope_mode":    "filtered",
		"rule_groups":   []string{"stars"},
		"config": map[string]any{
			"bot_token":            "22223333:SECOND_SECRET_EFGH",
			"chat_id":              "-100555666777",
			"message_thread_id":    88,
			"disable_link_preview": true,
		},
	}, &ch2); s != http.StatusCreated {
		t.Fatalf("create ch2 failed: %d", s)
	}

	if s := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/notifications/channels", map[string]any{
		"name":          "Broadcast Env Bot",
		"provider":      "telegram",
		"delivery_mode": "instant",
		"scope_mode":    "all",
		"config": map[string]any{
			"bot_token":            "env:FOSS_TG_ENV_BOT",
			"chat_id":              "@foss_releases",
			"disable_link_preview": true,
		},
	}, &ch3); s != http.StatusCreated {
		t.Fatalf("create ch3 failed: %d", s)
	}

	// Verify masking + non-leakage on GET
	var listRes struct {
		Channels []domain.NotificationChannelView `json:"channels"`
	}
	if s := mustJSONRequest(t, http.MethodGet, apiSrv.URL+"/api/notifications/channels", nil, &listRes); s != http.StatusOK || len(listRes.Channels) != 3 {
		t.Fatalf("list channels failed: status=%d count=%d", s, len(listRes.Channels))
	}
	rawChannelsJSON, _ := json.Marshal(listRes)
	if strings.Contains(string(rawChannelsJSON), "TOPSECRET_TOKEN_ABCD") || strings.Contains(string(rawChannelsJSON), "ENV_SECRET_TOKEN_XYZ") {
		t.Fatalf("raw secret leaked in API response: %s", string(rawChannelsJSON))
	}
	cfg1Bytes, _ := json.Marshal(listRes.Channels[0].Config)
	if !strings.Contains(string(cfg1Bytes), "1111…ABCD") {
		t.Fatalf("expected masked bot token 1111…ABCD, got %s", string(cfg1Bytes))
	}
	cfg3Bytes, _ := json.Marshal(listRes.Channels[2].Config)
	if !strings.Contains(string(cfg3Bytes), "env:FOSS_TG_ENV_BOT") {
		t.Fatalf("expected env:FOSS_TG_ENV_BOT display preserved, got %s", string(cfg3Bytes))
	}

	// Verify exclusion from GET /api/config/export
	exportResp, err := http.Get(apiSrv.URL + "/api/config/export")
	if err != nil {
		t.Fatal(err)
	}
	exportBytes, _ := io.ReadAll(exportResp.Body)
	_ = exportResp.Body.Close()
	exportStr := string(exportBytes)
	if strings.Contains(exportStr, "TOPSECRET_TOKEN_ABCD") || strings.Contains(exportStr, "Personal P1 DM") || strings.Contains(exportStr, "notification_channels") {
		t.Fatalf("notifications leaked into config.yaml export:\n%s", exportStr)
	}

	// 3. Blank token on PATCH retains saved secret; saved Send test works via env: and stored token
	var patchedCh1 domain.NotificationChannelView
	if s := mustJSONRequest(t, http.MethodPatch, fmt.Sprintf("%s/api/notifications/channels/%d", apiSrv.URL, ch1.ID), map[string]any{
		"name": "Personal P1 DM Renamed",
		"config": map[string]any{
			"bot_token":            "",
			"chat_id":              "987654321",
			"disable_link_preview": false,
		},
	}, &patchedCh1); s != http.StatusOK || patchedCh1.Name != "Personal P1 DM Renamed" {
		t.Fatalf("patch channel failed: status=%d res=%+v", s, patchedCh1)
	}
	fakeTG.resetCalls()
	var savedTest domain.NotificationTestResult
	if s := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/notifications/test", map[string]any{
		"channel_id": ch1.ID,
	}, &savedTest); s != http.StatusOK || !savedTest.OK {
		t.Fatalf("saved channel test failed: status=%d res=%+v", s, savedTest)
	}
	if calls := fakeTG.getCalls(); len(calls) != 1 || !strings.Contains(calls[0].Path, "/bot11112222:TOPSECRET_TOKEN_ABCD/") || calls[0].ChatID != "987654321" {
		t.Fatalf("expected preserved token + updated chat_id in saved test call, got %+v", calls)
	}

	// Verify env: resolution via ch3
	fakeTG.resetCalls()
	var envTest domain.NotificationTestResult
	if s := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/notifications/test", map[string]any{
		"channel_id": ch3.ID,
	}, &envTest); s != http.StatusOK || !envTest.OK {
		t.Fatalf("env channel test failed: status=%d res=%+v", s, envTest)
	}
	if calls := fakeTG.getCalls(); len(calls) != 1 || !strings.Contains(calls[0].Path, "/bot99887766:ENV_SECRET_TOKEN_XYZ/") || calls[0].ChatID != "@foss_releases" {
		t.Fatalf("expected env-resolved token + @foss_releases, got %+v", calls)
	}

	// 4. Telegram 401 failure surfaces clean error without leaking token and updates notifications_summary.failing_channels
	fakeTG.setError(http.StatusUnauthorized, 401, "Unauthorized", 0, 0)
	var failTest domain.NotificationTestResult
	if s := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/notifications/test", map[string]any{
		"channel_id": ch1.ID,
	}, &failTest); s != http.StatusOK || failTest.OK || !strings.Contains(failTest.Error, "401") {
		t.Fatalf("expected failed test result with 401 error, got %+v", failTest)
	}
	if strings.Contains(failTest.Error, "TOPSECRET_TOKEN_ABCD") {
		t.Fatalf("token leaked in error message: %s", failTest.Error)
	}
	fakeTG.setError(0, 0, "", 0, 0)

	var feed domain.FeedResponse
	if s := mustJSONRequest(t, http.MethodGet, apiSrv.URL+"/api/feed", nil, &feed); s != http.StatusOK {
		t.Fatalf("get feed failed: %d", s)
	}
	if feed.NotificationsSummary.TotalChannels != 3 || feed.NotificationsSummary.EnabledChannels != 3 || feed.NotificationsSummary.FailingChannels != 1 {
		t.Fatalf("unexpected notifications_summary: %+v", feed.NotificationsSummary)
	}

	// 5. Verify 50-row delivery pruning on insert and DB reopen
	base := time.Now().UTC().Add(-2 * time.Hour)
	for i := 1; i <= 55; i++ {
		if err := st.RecordNotificationDelivery(domain.NotificationDelivery{
			ChannelID:    ch2.ID,
			DeliveryKind: domain.DeliveryKindTest,
			Status:       domain.DeliveryStatusSent,
			RepoFullName: fmt.Sprintf("owner/repo-%d", i),
			CreatedAt:    base.Add(time.Duration(i) * time.Minute),
		}); err != nil {
			t.Fatal(err)
		}
	}
	var delivRes struct {
		Deliveries []domain.NotificationDelivery `json:"deliveries"`
	}
	if s := mustJSONRequest(t, http.MethodGet, fmt.Sprintf("%s/api/notifications/channels/%d/deliveries", apiSrv.URL, ch2.ID), nil, &delivRes); s != http.StatusOK {
		t.Fatalf("get deliveries failed: %d", s)
	}
	if len(delivRes.Deliveries) != domain.MaxNotificationDeliveries || delivRes.Deliveries[0].RepoFullName != "owner/repo-55" {
		t.Fatalf("expected 50 pruned deliveries newest-first (owner/repo-55), got len=%d first=%+v", len(delivRes.Deliveries), delivRes.Deliveries[0])
	}

	// Close & reopen DB to verify restart migration preserves data and enforces 50-row prune
	_ = st.Close()
	st2, err := store.Open(dbPath)
	if err != nil {
		t.Fatalf("reopen store: %v", err)
	}
	defer st2.Close()
	afterReopen, err := st2.ListNotificationDeliveries(ch2.ID)
	if err != nil || len(afterReopen) != domain.MaxNotificationDeliveries {
		t.Fatalf("expected 50 deliveries after reopen, got len=%d err=%v", len(afterReopen), err)
	}
}

func makeFakeGHRepo(fullName, tag string, publishedAt time.Time, summary string, archived bool) map[string]any {
	return map[string]any{
		"nameWithOwner": fullName,
		"description":   "Repo " + fullName,
		"url":           "https://github.com/" + fullName,
		"stargazerCount": 100,
		"isArchived":    archived,
		"isPrivate":     false,
		"primaryLanguage": map[string]any{
			"name": "Go",
		},
		"releases": map[string]any{
			"nodes": []map[string]any{
				{
					"tagName":      tag,
					"name":         fullName + " " + tag,
					"description":  summary,
					"url":          fmt.Sprintf("https://github.com/%s/releases/tag/%s", fullName, tag),
					"isDraft":      false,
					"isPrerelease": false,
					"publishedAt":  publishedAt.UTC().Format(time.RFC3339),
					"createdAt":    publishedAt.UTC().Format(time.RFC3339),
				},
			},
		},
	}
}

func TestNotificationsTicket02_SyncRoutingAsyncDigestAndRetries(t *testing.T) {
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })

	// Create groups: core (P1/AI), tools (Dev)
	for _, g := range []domain.Group{
		{ID: "core", Name: "Core <Apps>", Order: 1, Color: "#ef4444"},
		{ID: "tools", Name: "Dev Tools", Order: 2, Color: "#3b82f6"},
	} {
		if _, err := st.CreateGroup(g); err != nil {
			t.Fatal(err)
		}
	}

	fakeGH := newFakeGitHub()
	ghSrv := httptest.NewServer(fakeGH)
	t.Cleanup(ghSrv.Close)

	fakeTG := newFakeTelegram()
	tgSrv := httptest.NewServer(fakeTG)
	t.Cleanup(tgSrv.Close)

	reg := notify.NewRegistry(notify.NewTelegramNotifier(tgSrv.URL, tgSrv.Client()))
	disp := notify.NewDispatcher(st, reg, notify.DispatcherOptions{
		ChatPace:       0,
		RetryBaseDelay: 10 * time.Millisecond,
		MaxRetries:     2,
	})
	dispCtx, cancelDisp := context.WithCancel(context.Background())
	t.Cleanup(cancelDisp)
	disp.Start(dispCtx)

	client := collector.NewClient(ghSrv.URL, "gh-tok", ghSrv.Client())
	syncer := collector.NewSyncer(st, client)
	syncer.SetOnUpdates(disp.Enqueue)
	srv := server.New(st, syncer, server.Config{
		TelegramBaseURL: tgSrv.URL,
		NotifyRegistry:  reg,
	})
	apiSrv := httptest.NewServer(srv.Handler())
	t.Cleanup(apiSrv.Close)

	// Seed 7 repos (6 active + 1 archived)
	createRepo := func(name, grp string, prio domain.Priority, updateCmd string) domain.TrackedRepo {
		var r domain.TrackedRepo
		if s := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/repos", map[string]any{
			"repo":       name,
			"group":      grp,
			"priority":   prio,
			"track_mode": "release",
			"update_cmd": updateCmd,
		}, &r); s != http.StatusCreated {
			t.Fatalf("create repo %s failed: %d", name, s)
		}
		return r
	}
	r1 := createRepo("org/p1-core", "core", 1, "winget upgrade org.p1 & <cmd>")
	r2 := createRepo("org/p2-core", "core", 2, "")
	r3 := createRepo("org/p1-tools", "tools", 1, "brew upgrade p1-tools")
	r4 := createRepo("org/p3-tools", "tools", 3, "")
	r5 := createRepo("org/p2-tools-a", "tools", 2, "")
	r6 := createRepo("org/p2-tools-b", "tools", 2, "")
	_ = createRepo("org/archived-core", "core", 1, "")

	t0 := time.Now().UTC().Add(-2 * time.Hour)
	fakeGH.repos[r1.FullName] = makeFakeGHRepo(r1.FullName, "v1.0.0", t0, "Initial release <script>bad</script> & details", false)
	fakeGH.repos[r2.FullName] = makeFakeGHRepo(r2.FullName, "v1.0.0", t0, "Initial", false)
	fakeGH.repos[r3.FullName] = makeFakeGHRepo(r3.FullName, "v1.0.0", t0, "Initial", false)
	fakeGH.repos[r4.FullName] = makeFakeGHRepo(r4.FullName, "v1.0.0", t0, "Initial", false)
	fakeGH.repos[r5.FullName] = makeFakeGHRepo(r5.FullName, "v1.0.0", t0, "Initial", false)
	fakeGH.repos[r6.FullName] = makeFakeGHRepo(r6.FullName, "v1.0.0", t0, "Initial", false)
	fakeGH.repos["org/archived-core"] = makeFakeGHRepo("org/archived-core", "v1.0.0", t0, "Archived", true)

	// Create 3 channels:
	// - chP1Core: Filtered Group="core" AND Priority=1 (plus explicit pin later)
	// - chAll: Scope="all", Instant (triggers auto-digest when >5 updates hit at once)
	// - chEmptyFiltered: Scope="filtered" with empty lists -> must match 0 repos
	makeChannel := func(body map[string]any) domain.NotificationChannelView {
		var ch domain.NotificationChannelView
		if s := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/notifications/channels", body, &ch); s != http.StatusCreated {
			t.Fatalf("create channel failed: %d", s)
		}
		return ch
	}
	chP1Core := makeChannel(map[string]any{
		"name":            "P1 Core Alerts",
		"provider":        "telegram",
		"delivery_mode":   "instant",
		"scope_mode":      "filtered",
		"rule_groups":     []string{"core"},
		"rule_priorities": []int{1},
		"config":          map[string]any{"bot_token": "tok-1:SECRET_ONE", "chat_id": "10001", "disable_link_preview": true},
	})
	_ = makeChannel(map[string]any{
		"name":          "All Updates",
		"provider":      "telegram",
		"delivery_mode": "instant",
		"scope_mode":    "all",
		"config":        map[string]any{"bot_token": "tok-2:SECRET_TWO", "chat_id": "-10020002", "disable_link_preview": true},
	})
	_ = makeChannel(map[string]any{
		"name":       "Empty Filtered",
		"provider":   "telegram",
		"scope_mode": "filtered",
		"config":     map[string]any{"bot_token": "tok-3:SECRET_THREE", "chat_id": "10003", "disable_link_preview": true},
	})

	// 1. Bootstrap sync: ZERO notifications sent
	var run1 domain.SyncRun
	if s := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/sync", nil, &run1); s != http.StatusOK || run1.Status != "ok" {
		t.Fatalf("bootstrap sync failed: %d %+v", s, run1)
	}
	if err := disp.WaitIdle(context.Background()); err != nil {
		t.Fatal(err)
	}
	if calls := fakeTG.getCalls(); len(calls) != 0 {
		t.Fatalf("expected zero notifications on bootstrap sync, got %d", len(calls))
	}

	// 2. Publish 1 new release on r1 + archived release on archived-core
	fakeTG.resetCalls()
	t1 := t0.Add(30 * time.Minute)
	fakeGH.repos[r1.FullName] = makeFakeGHRepo(r1.FullName, "v1.1.0", t1, "Highlights <script>xss</script> & faster builds", false)
	fakeGH.repos["org/archived-core"] = makeFakeGHRepo("org/archived-core", "v2.0.0", t1, "Should be ignored because archived", true)

	if s := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/sync", nil, &run1); s != http.StatusOK {
		t.Fatalf("sync 2 failed: %d", s)
	}
	if err := disp.WaitIdle(context.Background()); err != nil {
		t.Fatal(err)
	}
	calls := fakeTG.getCalls()
	if len(calls) != 2 {
		t.Fatalf("expected 2 instant calls (chP1Core + chAll), got %d: %+v", len(calls), calls)
	}
	for _, c := range calls {
		if strings.Contains(c.Text, "<script>") || !strings.Contains(c.Text, "Core &lt;Apps&gt;") || !strings.Contains(c.Text, "winget upgrade org.p1 &amp; &lt;cmd&gt;") {
			t.Fatalf("expected sanitized summary and HTML-escaped group/update_cmd in telegram message, got: %s", c.Text)
		}
		if c.InlineButtonURL != "https://github.com/org/p1-core/releases/tag/v1.1.0" {
			t.Fatalf("expected Open on GitHub inline button URL, got %q", c.InlineButtonURL)
		}
	}

	// 3. Repeat identical sync: ZERO duplicate calls (dedup)
	fakeTG.resetCalls()
	if s := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/sync", nil, &run1); s != http.StatusOK {
		t.Fatalf("repeat sync failed: %d", s)
	}
	if err := disp.WaitIdle(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(fakeTG.getCalls()) != 0 {
		t.Fatalf("expected zero duplicate calls on repeat sync, got %d", len(fakeTG.getCalls()))
	}

	// 4. Pin r4 explicitly to chP1Core & mute r2 via PATCH /api/repos/{id}
	var updatedR4, updatedR2 domain.TrackedRepo
	if s := mustJSONRequest(t, http.MethodPatch, fmt.Sprintf("%s/api/repos/%d", apiSrv.URL, r4.ID), map[string]any{
		"notification_channel_ids": []int64{chP1Core.ID},
	}, &updatedR4); s != http.StatusOK {
		t.Fatalf("pin r4 failed: %d", s)
	}
	if s := mustJSONRequest(t, http.MethodPatch, fmt.Sprintf("%s/api/repos/%d", apiSrv.URL, r2.ID), map[string]any{
		"notifications_muted": true,
	}, &updatedR2); s != http.StatusOK || !updatedR2.NotificationsMuted {
		t.Fatalf("mute r2 failed: status=%d repo=%+v", s, updatedR2)
	}

	// Verify single-repo Refresh triggers pinned chP1Core + chAll for r4
	fakeTG.resetCalls()
	fakeGH.repos[r4.FullName] = makeFakeGHRepo(r4.FullName, "v1.1.0", t1.Add(5*time.Minute), "Pinned release", false)
	var refreshedR4 domain.TrackedRepo
	if s := mustJSONRequest(t, http.MethodPost, fmt.Sprintf("%s/api/repos/%d/refresh", apiSrv.URL, r4.ID), nil, &refreshedR4); s != http.StatusOK {
		t.Fatalf("refresh r4 failed: %d", s)
	}
	if err := disp.WaitIdle(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got := fakeTG.getCalls(); len(got) != 2 {
		t.Fatalf("expected 2 calls for explicitly pinned r4 refresh (chP1Core OR match + chAll), got %d", len(got))
	}

	// Verify muted r2 stays silent on Refresh while its Unread status turns true
	fakeTG.resetCalls()
	fakeGH.repos[r2.FullName] = makeFakeGHRepo(r2.FullName, "v1.1.0", t1.Add(6*time.Minute), "Muted release", false)
	var refreshedR2 domain.TrackedRepo
	if s := mustJSONRequest(t, http.MethodPost, fmt.Sprintf("%s/api/repos/%d/refresh", apiSrv.URL, r2.ID), nil, &refreshedR2); s != http.StatusOK {
		t.Fatalf("refresh r2 failed: %d", s)
	}
	if err := disp.WaitIdle(context.Background()); err != nil {
		t.Fatal(err)
	}
	if !refreshedR2.Unread {
		t.Fatalf("expected muted repo to still become Unread on new release")
	}
	if got := fakeTG.getCalls(); len(got) != 0 {
		t.Fatalf("expected zero notifications for muted repo r2, got %d", len(got))
	}

	// 5. Auto-Digest (>5 updates hitting chAll in one sync batch) ordered P1 -> P2 -> P3
	fakeTG.resetCalls()
	t2 := t1.Add(20 * time.Minute)
	for _, r := range []domain.TrackedRepo{r1, r3, r4, r5, r6} {
		fakeGH.repos[r.FullName] = makeFakeGHRepo(r.FullName, "v2.0.0", t2, "Batch release", false)
	}
	// Also unmute or add 6th release via pinned/other active repo (create 1 more repo and bootstrap first, or make r2 unmuted!)
	// Unmuting r2 lets all 6 non-archived repos emit v2.0.0 together!
	if s := mustJSONRequest(t, http.MethodPatch, fmt.Sprintf("%s/api/repos/%d", apiSrv.URL, r2.ID), map[string]any{
		"notifications_muted": false,
	}, &updatedR2); s != http.StatusOK {
		t.Fatal(s)
	}
	fakeGH.repos[r2.FullName] = makeFakeGHRepo(r2.FullName, "v2.0.0", t2, "Batch release", false)

	if s := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/sync", nil, &run1); s != http.StatusOK {
		t.Fatalf("sync batch digest failed: %d", s)
	}
	if err := disp.WaitIdle(context.Background()); err != nil {
		t.Fatal(err)
	}
	batchCalls := fakeTG.getCalls()
	var chAllDigestCalls []recordedTelegramCall
	for _, c := range batchCalls {
		if c.ChatID == "-10020002" {
			chAllDigestCalls = append(chAllDigestCalls, c)
		}
	}
	if len(chAllDigestCalls) != 1 {
		t.Fatalf("expected 6 updates on chAll to collapse into 1 auto-digest call, got %d (total=%d)", len(chAllDigestCalls), len(batchCalls))
	}
	digestText := chAllDigestCalls[0].Text
	if !strings.Contains(digestText, "6 new updates") {
		t.Fatalf("expected digest header with 6 new updates, got: %s", digestText)
	}
	idxP1 := strings.Index(digestText, "[P1]")
	idxP2 := strings.Index(digestText, "[P2]")
	idxP3 := strings.Index(digestText, "[P3]")
	if idxP1 < 0 || idxP2 < 0 || idxP3 < 0 || !(idxP1 < idxP2 && idxP2 < idxP3) {
		t.Fatalf("expected priority ordering P1 < P2 < P3 in digest, got: %s", digestText)
	}

	// Verify 4096-rune multi-chunk splitting when digest exceeds limit and safe HTML capping for long update_cmd
	var hugeUpdates []domain.UpdateNotice
	for i := 0; i < 60; i++ {
		hugeUpdates = append(hugeUpdates, domain.UpdateNotice{
			Repo: domain.TrackedRepo{
				FullName: fmt.Sprintf("extremely-long-organization-name/awesome-tool-%02d", i),
				Priority: domain.PriorityMedium,
				GroupID:  "tools",
				HTMLURL:  fmt.Sprintf("https://github.com/org/awesome-tool-%02d", i),
			},
			GroupName: "Very Long Group Name For Split Test",
			Update: domain.Update{
				Kind:        domain.KindRelease,
				Label:       fmt.Sprintf("v2026.12.%d-release", i),
				PublishedAt: t2,
				URL:         fmt.Sprintf("https://github.com/org/awesome-tool-%02d/releases/tag/v1", i),
			},
		})
	}
	chunks := notify.FormatDigestHTMLChunks(hugeUpdates)
	if len(chunks) < 2 {
		t.Fatalf("expected huge digest to split into multiple chunks, got %d", len(chunks))
	}
	for i, ch := range chunks {
		if utf8.RuneCountInString(ch) > domain.TelegramMaxMessageRunes {
			t.Fatalf("chunk %d exceeds 4096 runes (%d)", i, utf8.RuneCountInString(ch))
		}
	}
	longHTML := notify.FormatInstantHTML(domain.UpdateNotice{
		Repo: domain.TrackedRepo{
			FullName:  "org/long-cmd",
			Priority:  domain.PriorityHigh,
			GroupID:   "core",
			UpdateCmd: strings.Repeat("brew upgrade --verbose ", 200),
			HTMLURL:   "https://github.com/org/long-cmd",
		},
		GroupName: "Core",
		Update: domain.Update{
			Kind:  domain.KindRelease,
			Label: "v1.0.0",
			URL:   "https://github.com/org/long-cmd/releases/tag/v1.0.0",
		},
	})
	if utf8.RuneCountInString(longHTML) > domain.TelegramMaxMessageRunes || !strings.Contains(longHTML, "</code></pre>") {
		t.Fatalf("expected bounded instant HTML with intact closing tags, got len=%d tail=%q", utf8.RuneCountInString(longHTML), longHTML[max(0, len(longHTML)-40):])
	}

	// 6. Retry policy: 429 Retry-After=1 retries and succeeds; 401 fails immediately with zero retries and does NOT fail SyncRun
	fakeTG.resetCalls()
	fakeTG.setError(http.StatusTooManyRequests, 429, "Too Many Requests", 1, 1)
	t3 := t2.Add(10 * time.Minute)
	fakeGH.repos[r1.FullName] = makeFakeGHRepo(r1.FullName, "v3.0.0", t3, "429 retry test", false)
	if s := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/sync", nil, &run1); s != http.StatusOK || run1.Status != "ok" {
		t.Fatalf("sync during 429 retry failed: %+v", run1)
	}
	if err := disp.WaitIdle(context.Background()); err != nil {
		t.Fatal(err)
	}
	if calls := fakeTG.getCalls(); len(calls) < 3 {
		t.Fatalf("expected initial failing 429 attempt + retry attempt + chAll = >=3 calls, got %d", len(calls))
	}

	// Persistent 401: zero retries (1 call per channel), SyncRun status remains "ok", failing_channels increases
	fakeTG.resetCalls()
	fakeTG.setError(http.StatusUnauthorized, 401, "Unauthorized", 0, 0)
	t4 := t3.Add(10 * time.Minute)
	fakeGH.repos[r1.FullName] = makeFakeGHRepo(r1.FullName, "v4.0.0", t4, "401 test", false)
	if s := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/sync", nil, &run1); s != http.StatusOK || run1.Status != "ok" {
		t.Fatalf("sync during Telegram 401 outage must still succeed: %+v", run1)
	}
	if err := disp.WaitIdle(context.Background()); err != nil {
		t.Fatal(err)
	}
	if calls := fakeTG.getCalls(); len(calls) != 2 {
		t.Fatalf("expected exactly 2 calls (zero retries on 401 across chP1Core + chAll), got %d", len(calls))
	}
	fakeTG.setError(0, 0, "", 0, 0)

	var feed domain.FeedResponse
	if s := mustJSONRequest(t, http.MethodGet, apiSrv.URL+"/api/feed", nil, &feed); s != http.StatusOK {
		t.Fatal(s)
	}
	if feed.NotificationsSummary.FailingChannels != 2 {
		t.Fatalf("expected failing_channels == 2 after 401 delivery failures, got %+v", feed.NotificationsSummary)
	}

	// 7. PATCH with "config": null preserves stored Telegram config safely
	var nullPatchRes domain.NotificationChannelView
	if s := mustJSONRequest(t, http.MethodPatch, fmt.Sprintf("%s/api/notifications/channels/%d", apiSrv.URL, chP1Core.ID), map[string]any{
		"name":   "P1 Core Null Safe",
		"config": nil,
	}, &nullPatchRes); s != http.StatusOK {
		t.Fatalf("patch with config:null failed: %d", s)
	}
	nullCfgBytes, _ := json.Marshal(nullPatchRes.Config)
	if !strings.Contains(string(nullCfgBytes), `"chat_id":"10001"`) {
		t.Fatalf("expected chat_id 10001 preserved on config:null patch, got %s", string(nullCfgBytes))
	}

	// 8. Deleting Group "core" automatically removes "core" from chP1Core.RuleGroups, and excluding a pinned starred repo cleans rule_repo_ids
	if s := mustJSONRequest(t, http.MethodDelete, apiSrv.URL+"/api/groups/core?reassign_to=tools", nil, nil); s != http.StatusOK {
		t.Fatalf("delete group core failed: %d", s)
	}
	if err := st.ReconcileStarredRepos([]store.StarredRepoInput{{FullName: "org/starred-pinned"}}, domain.Settings{
		StarsEnabled:      true,
		StarsDefaultGroup: "stars",
		StarsDefaultPrio:  domain.PriorityLow,
	}, nil, nil); err != nil {
		t.Fatal(err)
	}
	starredPinned, err := st.GetTrackedRepoByRef("org/starred-pinned")
	if err != nil {
		t.Fatal(err)
	}
	if s := mustJSONRequest(t, http.MethodPatch, fmt.Sprintf("%s/api/repos/%d", apiSrv.URL, starredPinned.ID), map[string]any{
		"notification_channel_ids": []int64{chP1Core.ID},
	}, nil); s != http.StatusOK {
		t.Fatalf("pin starred repo failed: %d", s)
	}
	if s := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/excluded", map[string]any{
		"full_name": "org/starred-pinned",
		"reason":    "exclude test",
	}, nil); s != http.StatusCreated {
		t.Fatalf("add excluded failed: %d", s)
	}
	var listAfterGroupDel struct {
		Channels []domain.NotificationChannelView `json:"channels"`
	}
	if s := mustJSONRequest(t, http.MethodGet, apiSrv.URL+"/api/notifications/channels", nil, &listAfterGroupDel); s != http.StatusOK {
		t.Fatal(s)
	}
	for _, ch := range listAfterGroupDel.Channels {
		if ch.ID != chP1Core.ID {
			continue
		}
		for _, g := range ch.RuleGroups {
			if g == "core" {
				t.Fatalf("expected deleted group 'core' stripped from rule_groups, still got %+v", ch.RuleGroups)
			}
		}
		for _, rid := range ch.RuleRepoIDs {
			if rid == starredPinned.ID {
				t.Fatalf("expected excluded starred repo %d stripped from rule_repo_ids, still got %+v", starredPinned.ID, ch.RuleRepoIDs)
			}
		}
	}
}

