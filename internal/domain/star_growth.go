package domain

import (
	"math"
	"sort"
	"time"
)

// StarGrowthSource identifies the data source backing a StarGrowthResponse.
type StarGrowthSource string

const (
	StarGrowthSourceLocalSnapshots      StarGrowthSource = "local_snapshots"
	StarGrowthSourceGitHubHistory       StarGrowthSource = "github_history"
	StarGrowthSourceGitHubHistoryCached StarGrowthSource = "github_history_cached"
	StarGrowthSourceUnavailable         StarGrowthSource = "unavailable"
)

// StarSnapshot is a point-in-time Star Count observation for a Tracked Repo.
type StarSnapshot struct {
	CapturedAt time.Time
	Stars      int
}

// StarGrowthWindow represents Star Count change over a single trailing window.
type StarGrowthWindow struct {
	Delta      *int       `json:"delta"`
	Percent    *float64   `json:"percent"`
	BaselineAt *time.Time `json:"baseline_at,omitempty"`
}

// StarGrowthWindows holds the three standard trailing growth windows.
type StarGrowthWindows struct {
	D1  StarGrowthWindow `json:"d1"`
	D7  StarGrowthWindow `json:"d7"`
	D30 StarGrowthWindow `json:"d30"`
}

// StarGrowthDay represents a single UTC day's star delta for sparkline rendering.
type StarGrowthDay struct {
	Date  string `json:"date"`
	Delta int    `json:"delta"`
}

// StarGrowthResponse is the JSON payload returned by GET /api/repos/{id}/star-growth.
type StarGrowthResponse struct {
	RepoID             int64             `json:"repo_id"`
	CurrentStars       int               `json:"current_stars"`
	Source             StarGrowthSource  `json:"source"`
	FetchedAt          *time.Time        `json:"fetched_at,omitempty"`
	AsOfDate           string            `json:"as_of_date,omitempty"`
	EarliestSnapshotAt *time.Time        `json:"earliest_snapshot_at,omitempty"`
	Windows            StarGrowthWindows `json:"windows"`
	DailySeries        []StarGrowthDay   `json:"daily_series"`
}

// ComputeLocalStarGrowth computes Star Growth windows and daily series from local Star Snapshots.
// It reports whether all three windows are covered (graduated) and how many windows had valid baselines.
func ComputeLocalStarGrowth(repoID int64, currentStars int, snapshots []StarSnapshot, now time.Time) (resp StarGrowthResponse, graduated bool, coveredCount int) {
	nowUTC := now.UTC()
	resp = StarGrowthResponse{
		RepoID:       repoID,
		CurrentStars: currentStars,
		Source:       StarGrowthSourceUnavailable,
		DailySeries:  []StarGrowthDay{},
	}
	if len(snapshots) == 0 {
		return resp, false, 0
	}

	sorted := make([]StarSnapshot, len(snapshots))
	copy(sorted, snapshots)
	sort.Slice(sorted, func(i, j int) bool {
		return sorted[i].CapturedAt.Before(sorted[j].CapturedAt)
	})

	earliest := sorted[0].CapturedAt.UTC()
	resp.EarliestSnapshotAt = &earliest

	resp.Windows.D1 = matchLocalWindow(currentStars, sorted, nowUTC, 24*time.Hour, 18*time.Hour, 36*time.Hour)
	resp.Windows.D7 = matchLocalWindow(currentStars, sorted, nowUTC, 7*24*time.Hour, 6*24*time.Hour, 9*24*time.Hour)
	resp.Windows.D30 = matchLocalWindow(currentStars, sorted, nowUTC, 30*24*time.Hour, 28*24*time.Hour, 35*24*time.Hour)

	for _, w := range []StarGrowthWindow{resp.Windows.D1, resp.Windows.D7, resp.Windows.D30} {
		if w.Delta != nil {
			coveredCount++
		}
	}
	graduated = coveredCount == 3
	if coveredCount > 0 {
		resp.Source = StarGrowthSourceLocalSnapshots
	}

	resp.DailySeries = buildLocalDailySeries(sorted, nowUTC)
	return resp, graduated, coveredCount
}

func matchLocalWindow(currentStars int, sorted []StarSnapshot, nowUTC time.Time, targetAge, minAge, maxAge time.Duration) StarGrowthWindow {
	targetTime := nowUTC.Add(-targetAge)
	var best *StarSnapshot
	var bestDiff time.Duration

	for i := range sorted {
		snap := &sorted[i]
		age := nowUTC.Sub(snap.CapturedAt.UTC())
		if age < minAge || age > maxAge {
			continue
		}
		diff := snap.CapturedAt.UTC().Sub(targetTime)
		if diff < 0 {
			diff = -diff
		}
		if best == nil || diff < bestDiff {
			best = snap
			bestDiff = diff
		}
	}
	if best == nil {
		return StarGrowthWindow{}
	}

	delta := currentStars - best.Stars
	baselineAt := best.CapturedAt.UTC()
	w := StarGrowthWindow{
		Delta:      &delta,
		BaselineAt: &baselineAt,
	}
	if best.Stars > 0 {
		pct := roundTenths((float64(delta) / float64(best.Stars)) * 100.0)
		w.Percent = &pct
	}
	return w
}

func buildLocalDailySeries(sorted []StarSnapshot, nowUTC time.Time) []StarGrowthDay {
	todayUTC := nowUTC.Truncate(24 * time.Hour)
	cutoffDay := todayUTC.AddDate(0, 0, -30).Format("2006-01-02")
	todayStr := todayUTC.Format("2006-01-02")

	type dayReading struct {
		date  string
		stars int
	}
	byDay := make(map[string]int, 32)
	dayOrder := make([]string, 0, 32)

	for _, snap := range sorted {
		day := snap.CapturedAt.UTC().Format("2006-01-02")
		if day < cutoffDay || day > todayStr {
			continue
		}
		if _, seen := byDay[day]; !seen {
			dayOrder = append(dayOrder, day)
		}
		byDay[day] = snap.Stars
	}

	if len(dayOrder) < 2 {
		return []StarGrowthDay{}
	}
	sort.Strings(dayOrder)

	readings := make([]dayReading, len(dayOrder))
	for i, d := range dayOrder {
		readings[i] = dayReading{date: d, stars: byDay[d]}
	}

	series := make([]StarGrowthDay, 0, len(readings)-1)
	for i := 1; i < len(readings); i++ {
		series = append(series, StarGrowthDay{
			Date:  readings[i].date,
			Delta: readings[i].stars - readings[i-1].stars,
		})
	}
	if len(series) > 30 {
		series = series[len(series)-30:]
	}
	return series
}

// ComputeGitHubStarGrowth computes Star Growth windows and daily series from chronological GitHub daily additions.
func ComputeGitHubStarGrowth(repoID int64, currentStars int, days []StarGrowthDay, asOfDate string, fetchedAt time.Time, source StarGrowthSource) StarGrowthResponse {
	fetchedUTC := fetchedAt.UTC()
	resp := StarGrowthResponse{
		RepoID:       repoID,
		CurrentStars: currentStars,
		Source:       source,
		FetchedAt:    &fetchedUTC,
		AsOfDate:     asOfDate,
		DailySeries:  []StarGrowthDay{},
	}
	if len(days) == 0 {
		resp.Source = StarGrowthSourceUnavailable
		resp.FetchedAt = nil
		resp.AsOfDate = ""
		return resp
	}

	resp.Windows.D1 = buildGitHubWindow(currentStars, days, 1)
	resp.Windows.D7 = buildGitHubWindow(currentStars, days, min(7, len(days)))
	resp.Windows.D30 = buildGitHubWindow(currentStars, days, min(30, len(days)))

	start := max(0, len(days)-30)
	resp.DailySeries = make([]StarGrowthDay, len(days)-start)
	copy(resp.DailySeries, days[start:])
	return resp
}

func buildGitHubWindow(currentStars int, days []StarGrowthDay, count int) StarGrowthWindow {
	if count <= 0 || len(days) == 0 {
		return StarGrowthWindow{}
	}
	start := max(0, len(days)-count)
	delta := 0
	for _, d := range days[start:] {
		delta += d.Delta
	}
	w := StarGrowthWindow{
		Delta: &delta,
	}
	inferredBaseline := currentStars - delta
	if inferredBaseline > 0 {
		pct := roundTenths((float64(delta) / float64(inferredBaseline)) * 100.0)
		w.Percent = &pct
	}
	return w
}

func roundTenths(v float64) float64 {
	return math.Round(v*10) / 10
}
