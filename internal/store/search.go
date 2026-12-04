package store

import (
	"strings"
	"unicode"
)

func (s *Store) searchRepoIDs(raw string) (map[int64]struct{}, error) {
	tokens := tokenizeSearchQuery(raw)
	matched := make(map[int64]struct{})
	if len(tokens) == 0 {
		// Fall back to simple LIKE on raw substring if query has only punctuation.
		like := "%" + strings.TrimSpace(raw) + "%"
		rows, err := s.db.Query(`
			SELECT id FROM tracked_repos
			WHERE full_name LIKE ? COLLATE NOCASE
			   OR description LIKE ? COLLATE NOCASE
			   OR note LIKE ? COLLATE NOCASE
		`, like, like, like)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var id int64
			if err := rows.Scan(&id); err != nil {
				return nil, err
			}
			matched[id] = struct{}{}
		}
		return matched, rows.Err()
	}

	parts := make([]string, len(tokens))
	for i, tok := range tokens {
		escaped := strings.ReplaceAll(tok, `"`, `""`)
		parts[i] = `"` + escaped + `"*`
	}
	ftsExpr := strings.Join(parts, " AND ")

	rows, err := s.db.Query(`
		SELECT rowid FROM tracked_repos_fts WHERE tracked_repos_fts MATCH ?
	`, ftsExpr)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		matched[id] = struct{}{}
	}
	return matched, rows.Err()
}

func tokenizeSearchQuery(q string) []string {
	var tokens []string
	var cur strings.Builder
	for _, r := range strings.TrimSpace(q) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' || r == '-' || r == '.' {
			cur.WriteRune(r)
		} else if cur.Len() > 0 {
			tokens = append(tokens, cur.String())
			cur.Reset()
		}
	}
	if cur.Len() > 0 {
		tokens = append(tokens, cur.String())
	}
	return tokens
}
