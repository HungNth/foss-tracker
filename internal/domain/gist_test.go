package domain

import "testing"

func TestParseGistRefAndLooksLikeGist(t *testing.T) {
	const id = "a1b2c3d4e5f60718293a4b5c6d7e8f90"
	cases := []struct {
		in       string
		wantGist bool
		wantErr  bool
		owner    string
	}{
		{"https://gist.github.com/alice/" + id, true, false, "alice"},
		{"https://gist.github.com/alice/" + id + "/revisions", true, false, "alice"},
		{"gist.github.com/alice/" + id + "#file-a", true, false, "alice"},
		{"alice/" + id, true, false, "alice"},
		{id, true, false, ""},
		{"https://gist.github.com/alice/12345678", true, false, "alice"},
		{"https://gist.github.com/" + id, true, false, ""},
		{"https://gist.github.com/alice/not-hex", true, true, ""},
		{"https://evil.example/gist.github.com/alice/" + id, true, true, ""},
		{"owner/repo", false, true, ""},
		{"cafe/deadbeef", false, false, "cafe"},
	}
	for _, c := range cases {
		if got := LooksLikeGist(c.in); got != c.wantGist {
			t.Errorf("LooksLikeGist(%q) = %v, want %v", c.in, got, c.wantGist)
		}
		ref, err := ParseGistRef(c.in)
		if (err != nil) != c.wantErr {
			t.Errorf("ParseGistRef(%q) err = %v, wantErr %v", c.in, err, c.wantErr)
			continue
		}
		if err == nil && (ref.Owner != c.owner || len(ref.ID) == 0) {
			t.Errorf("ParseGistRef(%q) = %+v, want owner %q", c.in, ref, c.owner)
		}
	}
}
