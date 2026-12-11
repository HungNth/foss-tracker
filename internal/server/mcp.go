package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/HungNth/foss-tracker/internal/domain"
	"github.com/HungNth/foss-tracker/internal/store"
)

const (
	defaultMCPSearchLimit = 25
	maxMCPBulkItems       = 50
)

func jsonToolResult(v any) (*mcp.CallToolResult, any, error) {
	raw, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return nil, nil, err
	}
	return &mcp.CallToolResult{
		Content: []mcp.Content{
			&mcp.TextContent{Text: string(raw)},
		},
	}, v, nil
}

func (s *Server) mcpHandler() http.Handler {
	mcpServer := mcp.NewServer(&mcp.Implementation{
		Name:    "foss-tracker",
		Version: "1.0.0",
	}, &mcp.ServerOptions{
		Instructions: "Query, inspect, and batch-curate Tracked Repos and Groups in FOSS Tracker.",
	})

	type emptyArgs struct{}

	mcp.AddTool(mcpServer, &mcp.Tool{
		Name:        "list_groups",
		Description: "List all ordered Groups with their ID, name, description, color, total_count, and unread_count.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, _ emptyArgs) (*mcp.CallToolResult, any, error) {
		st, err := s.store.GetCollectionStats()
		if err != nil {
			return nil, nil, err
		}
		return jsonToolResult(map[string]any{"groups": st.Groups})
	})

	type searchReposArgs struct {
		Query       string `json:"query,omitempty" jsonschema:"FTS5 / keyword query matching full_name, description, GitHub topics, and notes"`
		Group       string `json:"group,omitempty" jsonschema:"Filter by Group ID (e.g. 'stars', 'dev', 'ai')"`
		Priority    int    `json:"priority,omitempty" jsonschema:"Filter by Priority tier (1=P1, 2=P2, 3=P3)"`
		Origin      string `json:"origin,omitempty" jsonschema:"Filter by Repo Origin: custom, starred, or custom+starred"`
		Language    string `json:"language,omitempty" jsonschema:"Filter by primary programming language"`
		Status      string `json:"status,omitempty" jsonschema:"Filter by sync status: ok, error, or pending"`
		ErrorKind   string `json:"error_kind,omitempty" jsonschema:"Filter by Sync Error classification: not_found or fetch_error"`
		Archived    string `json:"archived,omitempty" jsonschema:"Archived filter: omit to hide archived stars, 'false' none archived, 'true' only archived, 'all' include all"`
		Unorganized *bool  `json:"unorganized,omitempty" jsonschema:"Set true to list only unorganized starred repos (origin == 'starred')"`
		HasNote     *bool  `json:"has_note,omitempty" jsonschema:"Filter by whether a personal note is present"`
		Sort        string `json:"sort,omitempty" jsonschema:"Sort order: priority (default), stars, updated, or name"`
		Order       string `json:"order,omitempty" jsonschema:"Sort direction: 'asc' or 'desc' (defaults to 'desc' for stars/updated and 'asc' for priority/name)"`
		Limit       int    `json:"limit,omitempty" jsonschema:"Page size (default 25, max 100)"`
		Offset      int    `json:"offset,omitempty" jsonschema:"Pagination offset (default 0)"`
	}
	mcp.AddTool(mcpServer, &mcp.Tool{
		Name:        "search_repos",
		Description: "Search and paginate Tracked Repos using SQLite FTS5 (full_name, description, topics, note) and facet filters, returning compact records.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, args searchReposArgs) (*mcp.CallToolResult, any, error) {
		limit := args.Limit
		if limit <= 0 {
			limit = defaultMCPSearchLimit
		}
		res, err := s.store.QueryRepos(domain.RepoQueryFilter{
			Query:       args.Query,
			Group:       args.Group,
			Priority:    args.Priority,
			Origin:      args.Origin,
			Language:    args.Language,
			Status:      args.Status,
			ErrorKind:   domain.ErrorKind(strings.TrimSpace(args.ErrorKind)),
			Archived:    args.Archived,
			Unorganized: args.Unorganized,
			HasNote:     args.HasNote,
			Sort:        args.Sort,
			Order:       args.Order,
			Limit:       limit,
			Offset:      args.Offset,
		})
		if err != nil {
			return nil, nil, err
		}
		return jsonToolResult(res)
	})

	type repoRefArgs struct {
		IDOrRepo string `json:"id_or_repo" jsonschema:"Numeric Tracked Repo ID or owner/name slug"`
	}
	mcp.AddTool(mcpServer, &mcp.Tool{
		Name:        "get_repo",
		Description: "Fetch full metadata and curation state for a single Tracked Repo by numeric ID or owner/name.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, args repoRefArgs) (*mcp.CallToolResult, any, error) {
		repo, err := s.store.GetTrackedRepoByRef(args.IDOrRepo)
		if err != nil {
			return nil, nil, err
		}
		return jsonToolResult(repo)
	})

	type repoReadmeArgs struct {
		IDOrRepo string `json:"id_or_repo" jsonschema:"Numeric Tracked Repo ID or owner/name slug"`
		MaxBytes int    `json:"max_bytes,omitempty" jsonschema:"Maximum UTF-8 bytes to return (default 4000, max 16000)"`
	}
	mcp.AddTool(mcpServer, &mcp.Tool{
		Name:        "get_repo_readme",
		Description: "Fetch a bounded UTF-8 slice of a repository's README on demand from GitHub (for sparse descriptions); not persisted in SQLite.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, args repoReadmeArgs) (*mcp.CallToolResult, any, error) {
		readme, err := s.syncer.FetchRepoReadme(ctx, args.IDOrRepo, args.MaxBytes)
		if err != nil {
			return nil, nil, err
		}
		return jsonToolResult(readme)
	})

	mcp.AddTool(mcpServer, &mcp.Tool{
		Name:        "get_repo_evidence",
		Description: fmt.Sprintf("Get deterministic local state and up to %d cached Updates (release/tag history) for a Tracked Repo with zero live GitHub API calls.", domain.MaxRepoUpdates),
	}, func(ctx context.Context, req *mcp.CallToolRequest, args repoRefArgs) (*mcp.CallToolResult, any, error) {
		ev, err := s.store.GetRepoEvidence(args.IDOrRepo)
		if err != nil {
			return nil, nil, err
		}
		return jsonToolResult(ev)
	})

	mcp.AddTool(mcpServer, &mcp.Tool{
		Name:        "stats",
		Description: "Return collection statistics: total, visible, organized vs unorganized counts, notes, archived, errors, Groups, top languages, and top topics.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, _ emptyArgs) (*mcp.CallToolResult, any, error) {
		st, err := s.store.GetCollectionStats()
		if err != nil {
			return nil, nil, err
		}
		return jsonToolResult(st)
	})

	type bulkUpdateArgs struct {
		Overwrite bool                  `json:"overwrite,omitempty" jsonschema:"Set true to modify already curated repos; defaults to false to protect manual edits"`
		Items     []domain.BulkRepoItem `json:"items" jsonschema:"Batch of up to 50 repository curation updates or exclusions"`
	}
	mcp.AddTool(mcpServer, &mcp.Tool{
		Name:        "bulk_update_repos",
		Description: "Batch-update up to 50 Tracked Repos (group, priority, track_mode, homepage_override, update_cmd, note, or exclude) in one atomic config.yaml sync. Skips manually curated repos unless overwrite=true.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, args bulkUpdateArgs) (*mcp.CallToolResult, any, error) {
		if len(args.Items) > maxMCPBulkItems {
			return nil, nil, fmt.Errorf("bulk_update_repos accepts at most %d items per call (got %d)", maxMCPBulkItems, len(args.Items))
		}
		res, err := s.store.BulkUpdateRepos(domain.BulkUpdateRequest{
			Overwrite: args.Overwrite,
			Items:     args.Items,
		}, s.now())
		if err != nil {
			return nil, nil, err
		}
		if len(res.Updated) > 0 {
			s.notifyConfigMutated()
		}
		return jsonToolResult(res)
	})

	type upsertGroupArgs struct {
		ID          string  `json:"id" jsonschema:"Group slug ID (e.g. 'ai', 'infra', 'cli')"`
		Name        string  `json:"name" jsonschema:"Human-readable Group name"`
		Order       *int    `json:"order,omitempty" jsonschema:"Sidebar sort order (lower appears first); preserved on update when omitted"`
		Color       *string `json:"color,omitempty" jsonschema:"Optional hex color (e.g. '#3b82f6'); preserved on update when omitted"`
		Description *string `json:"description,omitempty" jsonschema:"Optional short description; preserved on update when omitted"`
	}
	mcp.AddTool(mcpServer, &mcp.Tool{
		Name:        "upsert_group",
		Description: "Create or update a Group consistently with Web UI rules and sync the updated Groups list to config.yaml.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, args upsertGroupArgs) (*mcp.CallToolResult, any, error) {
		id := strings.TrimSpace(args.ID)
		name := strings.TrimSpace(args.Name)
		updated, err := s.store.UpdateGroup(id, &name, args.Order, args.Color, args.Description)
		if errors.Is(err, store.ErrNotFound) {
			g := domain.Group{
				ID:   id,
				Name: name,
			}
			if args.Order != nil {
				g.Order = *args.Order
			}
			if args.Color != nil {
				g.Color = strings.TrimSpace(*args.Color)
			}
			if args.Description != nil {
				g.Description = strings.TrimSpace(*args.Description)
			}
			updated, err = s.store.CreateGroup(g)
		}
		if err != nil {
			return nil, nil, err
		}
		s.notifyConfigMutated()
		return jsonToolResult(updated)
	})

	return mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server {
		return mcpServer
	}, nil)
}
