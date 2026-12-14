package collector

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"sort"
	"strings"
	"time"

	"github.com/HungNth/foss-tracker/internal/domain"
)

const starHistoryWeeksPerPage = 6

type restStarHistoryWeek struct {
	Week  int64  `json:"week"`
	Total int    `json:"total"`
	Days  [7]int `json:"days"`
}

func (c *Client) recordRESTRateLimit(remaining int, resetUnix int64) {
	c.rateMu.Lock()
	defer c.rateMu.Unlock()
	c.restRateRemaining = remaining
	if resetUnix > 0 {
		c.restRateReset = time.Unix(resetUnix, 0).UTC()
	} else {
		c.restRateReset = time.Time{}
	}
}

func (c *Client) isRESTRateLimited(now time.Time) bool {
	c.rateMu.Lock()
	defer c.rateMu.Unlock()
	if c.restRateRemaining < 0 || c.restRateRemaining > restRateLimitFloor {
		return false
	}
	if !c.restRateReset.IsZero() && !now.UTC().Before(c.restRateReset) {
		return false
	}
	return true
}

// FetchRepoStarHistory fetches daily star additions from GitHub's /stargazers/history endpoint.
func (c *Client) FetchRepoStarHistory(ctx context.Context, fullName string, now time.Time) ([]domain.StarGrowthDay, string, error) {
	if c.isRESTRateLimited(now) {
		return nil, "", ErrRateLimited
	}
	owner, repo, ok := strings.Cut(strings.TrimSpace(fullName), "/")
	if !ok || owner == "" || repo == "" || strings.Contains(repo, "/") {
		return nil, "", fmt.Errorf("invalid repository slug %q", fullName)
	}

	path := fmt.Sprintf("/repos/%s/%s/stargazers/history?per_page=%d", url.PathEscape(owner), url.PathEscape(repo), starHistoryWeeksPerPage)
	var weeks []restStarHistoryWeek
	if _, err := c.doREST(ctx, path, &weeks); err != nil {
		if errors.Is(err, ErrGistNotFound) {
			return nil, "", ErrRepoNotFound
		}
		return nil, "", err
	}

	todayUTC := now.UTC().Truncate(24 * time.Hour)
	todayStr := todayUTC.Format("2006-01-02")

	byDate := make(map[string]int, len(weeks)*7)
	for _, w := range weeks {
		if w.Week <= 0 {
			continue
		}
		weekStart := time.Unix(w.Week, 0).UTC().Truncate(24 * time.Hour)
		for i := 0; i < 7; i++ {
			day := weekStart.AddDate(0, 0, i)
			if day.After(todayUTC) {
				continue
			}
			byDate[day.Format("2006-01-02")] = w.Days[i]
		}
	}

	if len(byDate) == 0 {
		return nil, "", nil
	}

	dates := make([]string, 0, len(byDate))
	for d := range byDate {
		dates = append(dates, d)
	}
	sort.Strings(dates)

	days := make([]domain.StarGrowthDay, 0, len(dates))
	for _, d := range dates {
		days = append(days, domain.StarGrowthDay{
			Date:  d,
			Delta: byDate[d],
		})
	}

	// GitHub's UTC daily rollup lags behind the current in-progress UTC day (often reporting 0).
	if len(days) > 1 && days[len(days)-1].Date == todayStr && days[len(days)-1].Delta == 0 {
		days = days[:len(days)-1]
	}

	return days, days[len(days)-1].Date, nil
}
