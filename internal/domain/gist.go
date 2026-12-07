package domain

import (
	"fmt"
	"net/url"
	"regexp"
	"strings"
	"time"
)

const (
	// GistHost is the public host serving gist pages.
	GistHost           = "gist.github.com"
	gistRevisionPrefix = 7
)

var (
	// gistIDPattern accepts only long hex IDs outside gist URLs so repository names are never mistaken for gists.
	gistIDPattern    = regexp.MustCompile(`^[0-9a-fA-F]{20,32}$`)
	gistURLIDPattern = regexp.MustCompile(`^[0-9a-fA-F]{1,32}$`)
	gistOwnerPattern = regexp.MustCompile(`^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$`)
)

// FetchedGist holds the GitHub snapshot of a single gist. Revisions is nil when
// the gist was unchanged since the last fetch and history was not requested.
type FetchedGist struct {
	FullName    string
	Description string
	HTMLURL     string
	PushedAt    string
	IsPublic    bool
	Files       []GistFile
	Revisions   []Update
}

// GistRef identifies a gist by owner (may be empty for a bare ID) and ID.
type GistRef struct {
	Owner string
	ID    string
}

// FullName returns the canonical `owner/<gist_id>` name; Owner must be set.
func (g GistRef) FullName() string { return g.Owner + "/" + g.ID }

// GistHTMLURL returns the public page of a gist.
func GistHTMLURL(fullName string) string { return "https://" + GistHost + "/" + fullName }

// GistIDOf returns the gist ID segment of an `owner/<gist_id>` name.
func GistIDOf(fullName string) string {
	_, id, _ := strings.Cut(fullName, "/")
	return id
}

// GistOwnerOf returns the owner segment of an `owner/<gist_id>` name.
func GistOwnerOf(fullName string) string {
	owner, _, _ := strings.Cut(fullName, "/")
	return owner
}

// KindOfSlug guesses the item kind of a full name that carries no stored kind.
func KindOfSlug(fullName string) ItemKind {
	if gistIDPattern.MatchString(GistIDOf(fullName)) {
		return ItemGist
	}
	return ItemRepo
}

// LooksLikeGist reports whether Add input denotes a gist rather than a repository.
func LooksLikeGist(input string) bool {
	in := strings.TrimSpace(input)
	if in == "" {
		return false
	}
	lower := strings.ToLower(in)
	if strings.Contains(lower, GistHost) {
		return true
	}
	if gistIDPattern.MatchString(in) {
		return true
	}
	owner, id, ok := strings.Cut(in, "/")
	return ok && owner != "" && gistIDPattern.MatchString(id)
}

// ParseGistRef extracts owner and ID from a gist URL, `<owner>/<id>`, or a bare ID.
func ParseGistRef(input string) (GistRef, error) {
	in := strings.TrimSpace(input)
	if in == "" {
		return GistRef{}, fmt.Errorf("gist reference is empty")
	}
	var segs []string
	switch {
	case strings.Contains(strings.ToLower(in), GistHost):
		raw := in
		if !strings.Contains(raw, "://") {
			raw = "https://" + raw
		}
		u, err := url.Parse(raw)
		if err != nil || !strings.EqualFold(u.Hostname(), GistHost) {
			return GistRef{}, fmt.Errorf("%q is not a gist.github.com URL", input)
		}
		segs = strings.FieldsFunc(u.Path, func(r rune) bool { return r == '/' })
		if len(segs) > 2 {
			segs = segs[:2]
		}
	default:
		segs = strings.Split(in, "/")
	}

	switch len(segs) {
	case 1:
		if !gistIDPattern.MatchString(segs[0]) {
			return GistRef{}, fmt.Errorf("%q is not a valid gist ID", input)
		}
		return GistRef{ID: strings.ToLower(segs[0])}, nil
	case 2:
		if !gistOwnerPattern.MatchString(segs[0]) || !gistURLIDPattern.MatchString(segs[1]) {
			return GistRef{}, fmt.Errorf("%q is not a valid gist reference", input)
		}
		return GistRef{Owner: segs[0], ID: strings.ToLower(segs[1])}, nil
	default:
		return GistRef{}, fmt.Errorf("%q is not a valid gist reference", input)
	}
}

// GistRevisionUpdate builds the commit-kind Update for one gist revision.
func GistRevisionUpdate(fullName, sha string, additions, deletions int, committedAt time.Time) Update {
	short := sha
	if len(short) > gistRevisionPrefix {
		short = short[:gistRevisionPrefix]
	}
	return Update{
		Kind:        KindCommit,
		Label:       short,
		Title:       fmt.Sprintf("Revision %s (+%d \u2212%d)", short, additions, deletions),
		PublishedAt: committedAt.UTC(),
		URL:         GistHTMLURL(fullName) + "/" + sha,
	}
}
