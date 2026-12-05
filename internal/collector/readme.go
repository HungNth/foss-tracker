package collector

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/nth/github-foss-tracker/internal/domain"
)

const (
	defaultReadmeMaxBytes = 4000
	maxReadmeBytesLimit   = 16000
)

// FetchRepoReadme retrieves the repository's default README on demand via GitHub GraphQL without persisting it.
func (c *Client) FetchRepoReadme(ctx context.Context, fullName string, maxBytes int) (domain.RepoReadmeResponse, error) {
	owner, name, ok := strings.Cut(strings.TrimSpace(fullName), "/")
	if !ok || strings.Contains(name, "/") || owner == "" || name == "" {
		return domain.RepoReadmeResponse{}, fmt.Errorf("invalid repository slug %q", fullName)
	}
	if maxBytes <= 0 {
		maxBytes = defaultReadmeMaxBytes
	}
	if maxBytes > maxReadmeBytesLimit {
		maxBytes = maxReadmeBytesLimit
	}

	const query = `
query RepoReadme($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    nameWithOwner
    r1: object(expression: "HEAD:README.md") { ... on Blob { text byteSize } }
    r2: object(expression: "HEAD:readme.md") { ... on Blob { text byteSize } }
    r3: object(expression: "HEAD:README.rst") { ... on Blob { text byteSize } }
    r4: object(expression: "HEAD:README.txt") { ... on Blob { text byteSize } }
    r5: object(expression: "HEAD:README") { ... on Blob { text byteSize } }
  }
}`
	resp, err := c.doGraphQLWithRetry(ctx, query, map[string]any{
		"owner": owner,
		"name":  name,
	})
	if err != nil {
		return domain.RepoReadmeResponse{}, err
	}
	if len(resp.Errors) > 0 && resp.Data["repository"] == nil {
		return domain.RepoReadmeResponse{}, fmt.Errorf("%s", resp.Errors[0].Message)
	}
	rawRepo, ok := resp.Data["repository"]
	if !ok || strings.TrimSpace(string(rawRepo)) == "null" {
		return domain.RepoReadmeResponse{}, fmt.Errorf("repository %q not found", fullName)
	}

	type blobNode struct {
		Text     string `json:"text"`
		ByteSize int    `json:"byteSize"`
	}
	var payload struct {
		NameWithOwner string    `json:"nameWithOwner"`
		R1            *blobNode `json:"r1"`
		R2            *blobNode `json:"r2"`
		R3            *blobNode `json:"r3"`
		R4            *blobNode `json:"r4"`
		R5            *blobNode `json:"r5"`
	}
	if err := json.Unmarshal(rawRepo, &payload); err != nil {
		return domain.RepoReadmeResponse{}, fmt.Errorf("decode readme: %w", err)
	}

	resolvedName := fullName
	if strings.TrimSpace(payload.NameWithOwner) != "" {
		resolvedName = payload.NameWithOwner
	}

	var chosen *blobNode
	for _, cand := range []*blobNode{payload.R1, payload.R2, payload.R3, payload.R4, payload.R5} {
		if cand != nil && cand.Text != "" {
			chosen = cand
			break
		}
	}
	if chosen == nil {
		return domain.RepoReadmeResponse{
			FullName:   resolvedName,
			Content:    "",
			Truncated:  false,
			ByteLength: 0,
		}, nil
	}

	content, truncated := truncateUTF8(chosen.Text, maxBytes)
	if chosen.ByteSize > len(content) {
		truncated = true
	}
	return domain.RepoReadmeResponse{
		FullName:   resolvedName,
		Content:    content,
		Truncated:  truncated,
		ByteLength: len(content),
	}, nil
}

func truncateUTF8(s string, maxBytes int) (string, bool) {
	if len(s) <= maxBytes {
		return s, false
	}
	cut := maxBytes
	for cut > 0 && !utf8.RuneStart(s[cut]) {
		cut--
	}
	return s[:cut], true
}
