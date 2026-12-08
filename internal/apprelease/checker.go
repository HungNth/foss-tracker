package apprelease

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/HungNth/foss-tracker/internal/domain"
)

const (
	// DefaultRepo identifies the canonical upstream FOSS Tracker GitHub repository.
	DefaultRepo = "HungNth/foss-tracker"
	// DefaultRESTBaseURL is GitHub's REST API base URL.
	DefaultRESTBaseURL = "https://api.github.com"
	// DefaultCheckInterval sets how often the background checker polls GitHub.
	DefaultCheckInterval = 6 * time.Hour
	// DefaultManualCooldown throttles opportunistic checks triggered by manual Sync Runs.
	DefaultManualCooldown = 5 * time.Minute
)

var errNotFound = errors.New("not found")

// Options configures the App Release checker.
type Options struct {
	CurrentVersion string
	Repo           string
	RESTBaseURL    string
	Token          string
	Enabled        bool
	CheckInterval  time.Duration
	ManualCooldown time.Duration
	HTTPClient     *http.Client
	Now            func() time.Time
}

// Checker polls GitHub Releases/Tags for newer FOSS Tracker App Releases and caches the result.
type Checker struct {
	repo           string
	restBaseURL    string
	token          string
	enabled        bool
	checkInterval  time.Duration
	manualCooldown time.Duration
	httpClient     *http.Client
	now            func() time.Time

	mu          sync.RWMutex
	snapshot    domain.AppReleaseStatus
	baseCtx     context.Context
	lastAttempt time.Time
	inFlight    bool
}

// RESTBaseURLFromGraphQL derives the GitHub REST base URL from a GraphQL endpoint override.
func RESTBaseURLFromGraphQL(graphqlURL string) string {
	trimmed := strings.TrimRight(strings.TrimSpace(graphqlURL), "/")
	if trimmed == "" {
		return DefaultRESTBaseURL
	}
	trimmed = strings.TrimSuffix(trimmed, "/graphql")
	if trimmed == "" {
		return DefaultRESTBaseURL
	}
	return trimmed
}

// New constructs a Checker initialized with the server's running build version.
func New(opts Options) *Checker {
	cur := strings.TrimSpace(opts.CurrentVersion)
	if cur == "" {
		cur = "dev"
	}
	repo := strings.TrimSpace(opts.Repo)
	if repo == "" {
		repo = DefaultRepo
	}
	baseURL := strings.TrimRight(strings.TrimSpace(opts.RESTBaseURL), "/")
	if baseURL == "" {
		baseURL = DefaultRESTBaseURL
	}
	interval := opts.CheckInterval
	if interval <= 0 {
		interval = DefaultCheckInterval
	}
	cooldown := opts.ManualCooldown
	if cooldown <= 0 {
		cooldown = DefaultManualCooldown
	}
	hc := opts.HTTPClient
	if hc == nil {
		hc = &http.Client{Timeout: 15 * time.Second}
	}
	nowFn := opts.Now
	if nowFn == nil {
		nowFn = func() time.Time { return time.Now().UTC() }
	}
	return &Checker{
		repo:           repo,
		restBaseURL:    baseURL,
		token:          strings.TrimSpace(opts.Token),
		enabled:        opts.Enabled,
		checkInterval:  interval,
		manualCooldown: cooldown,
		httpClient:     hc,
		now:            nowFn,
		snapshot: domain.AppReleaseStatus{
			CurrentVersion: cur,
		},
	}
}

// Snapshot returns a thread-safe copy of the latest cached App Release status.
func (c *Checker) Snapshot() domain.AppReleaseStatus {
	c.mu.RLock()
	defer c.mu.RUnlock()
	out := c.snapshot
	if out.PublishedAt != nil {
		t := *out.PublishedAt
		out.PublishedAt = &t
	}
	if out.CheckedAt != nil {
		t := *out.CheckedAt
		out.CheckedAt = &t
	}
	return out
}

// Start runs a non-blocking initial check and schedules periodic background refreshes until ctx ends.
func (c *Checker) Start(ctx context.Context) {
	if !c.enabled {
		return
	}
	if ctx == nil {
		ctx = context.Background()
	}
	c.mu.Lock()
	c.baseCtx = ctx
	c.mu.Unlock()

	go func() {
		if err := c.CheckNow(ctx); err != nil && !errors.Is(err, context.Canceled) {
			log.Printf("app release check: %v", err)
		}
		ticker := time.NewTicker(c.checkInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if err := c.CheckNow(ctx); err != nil && !errors.Is(err, context.Canceled) {
					log.Printf("app release check: %v", err)
				}
			}
		}
	}()
}

func (c *Checker) tryBeginCheck(respectCooldown bool) (context.Context, bool) {
	if !c.enabled {
		return nil, false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.inFlight {
		return nil, false
	}
	if respectCooldown && !c.lastAttempt.IsZero() && c.now().Sub(c.lastAttempt) < c.manualCooldown {
		return nil, false
	}
	c.inFlight = true
	c.lastAttempt = c.now()
	return c.baseCtx, true
}

func (c *Checker) finishCheck() {
	c.mu.Lock()
	c.inFlight = false
	c.mu.Unlock()
}

// TriggerRefresh schedules an asynchronous App Release refresh if outside the manual cooldown window.
func (c *Checker) TriggerRefresh(ctx context.Context) bool {
	baseCtx, ok := c.tryBeginCheck(true)
	if !ok {
		return false
	}
	if ctx == nil {
		ctx = baseCtx
	}
	if ctx == nil {
		ctx = context.Background()
	}
	go func() {
		defer c.finishCheck()
		if err := c.performCheck(ctx); err != nil && !errors.Is(err, context.Canceled) {
			log.Printf("app release check: %v", err)
		}
	}()
	return true
}

// CheckNow executes a synchronous App Release check, preserving cached data if the check fails.
func (c *Checker) CheckNow(ctx context.Context) error {
	baseCtx, ok := c.tryBeginCheck(false)
	if !ok {
		return nil
	}
	defer c.finishCheck()
	if ctx == nil {
		ctx = baseCtx
	}
	if ctx == nil {
		ctx = context.Background()
	}
	return c.performCheck(ctx)
}

type releaseCandidate struct {
	version     SemVer
	url         string
	publishedAt *time.Time
}

func (c *Checker) performCheck(ctx context.Context) error {
	cand, found, err := c.fetchLatestCandidate(ctx)
	if err != nil {
		return err
	}
	checkedAt := c.now()
	c.mu.Lock()
	defer c.mu.Unlock()
	c.snapshot.CheckedAt = &checkedAt
	if !found {
		return nil
	}
	c.snapshot.LatestVersion = cand.version.Raw
	c.snapshot.ReleaseURL = cand.url
	c.snapshot.PublishedAt = cand.publishedAt
	c.snapshot.UpdateAvailable = IsUpdateAvailable(c.snapshot.CurrentVersion, cand.version.Raw)
	return nil
}

func (c *Checker) allowPrerelease() bool {
	cur, ok := ParseSemVer(c.snapshot.CurrentVersion)
	return ok && cur.Prerelease != ""
}

func (c *Checker) considerCandidate(
	best *releaseCandidate,
	rawTag string,
	isPrerelease bool,
	rawURL string,
	pubTime *time.Time,
	allowPre bool,
) *releaseCandidate {
	sv, ok := ParseSemVer(rawTag)
	if !ok {
		return best
	}
	if !allowPre && (isPrerelease || sv.Prerelease != "") {
		return best
	}
	if best != nil && CompareSemVer(sv, best.version) <= 0 {
		return best
	}
	u := strings.TrimSpace(rawURL)
	if u == "" {
		u = fmt.Sprintf("https://github.com/%s/releases/tag/%s", c.repo, sv.Raw)
	}
	var pubCopy *time.Time
	if pubTime != nil {
		t := pubTime.UTC()
		pubCopy = &t
	}
	return &releaseCandidate{version: sv, url: u, publishedAt: pubCopy}
}

func (c *Checker) fetchLatestCandidate(ctx context.Context) (releaseCandidate, bool, error) {
	const (
		perPage  = 100
		maxPages = 3
	)
	allowPre := c.allowPrerelease()

	type ghRelease struct {
		TagName     string     `json:"tag_name"`
		HTMLURL     string     `json:"html_url"`
		Draft       bool       `json:"draft"`
		Prerelease  bool       `json:"prerelease"`
		PublishedAt *time.Time `json:"published_at"`
		CreatedAt   *time.Time `json:"created_at"`
	}
	var bestRelease *releaseCandidate
	for page := 1; page <= maxPages; page++ {
		var releases []ghRelease
		err := c.getJSON(ctx, fmt.Sprintf("/repos/%s/releases?per_page=%d&page=%d", c.repo, perPage, page), &releases)
		if err != nil {
			if errors.Is(err, errNotFound) {
				break
			}
			return releaseCandidate{}, false, err
		}
		for _, rel := range releases {
			if rel.Draft {
				continue
			}
			pub := rel.PublishedAt
			if pub == nil {
				pub = rel.CreatedAt
			}
			bestRelease = c.considerCandidate(bestRelease, rel.TagName, rel.Prerelease, rel.HTMLURL, pub, allowPre)
		}
		if len(releases) < perPage || bestRelease != nil {
			break
		}
	}
	if bestRelease != nil {
		return *bestRelease, true, nil
	}

	var bestTag *releaseCandidate
	for page := 1; page <= maxPages; page++ {
		var tags []struct {
			Name string `json:"name"`
		}
		if err := c.getJSON(ctx, fmt.Sprintf("/repos/%s/tags?per_page=%d&page=%d", c.repo, perPage, page), &tags); err != nil {
			if errors.Is(err, errNotFound) {
				break
			}
			return releaseCandidate{}, false, err
		}
		for _, tg := range tags {
			bestTag = c.considerCandidate(bestTag, tg.Name, false, "", nil, allowPre)
		}
		if len(tags) < perPage {
			break
		}
	}
	if bestTag == nil {
		return releaseCandidate{}, false, nil
	}
	return *bestTag, true, nil
}

func (c *Checker) getJSON(ctx context.Context, path string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.restBaseURL+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "foss-tracker/"+c.snapshot.CurrentVersion)
	if c.token != "" {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2*1024*1024))
	if err != nil {
		return err
	}
	if resp.StatusCode == http.StatusNotFound {
		return errNotFound
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("github status %d", resp.StatusCode)
	}
	if err := json.Unmarshal(body, out); err != nil {
		return fmt.Errorf("decode response: %w", err)
	}
	return nil
}
