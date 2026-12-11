package domain

import "testing"

func TestNormalizeHomepageURL(t *testing.T) {
	cases := []struct {
		raw     string
		want    string
		wantErr bool
	}{
		{raw: "", want: ""},
		{raw: "   ", want: ""},
		{raw: "mise.jdx.dev", want: "https://mise.jdx.dev"},
		{raw: "http://example.com/docs", want: "http://example.com/docs"},
		{raw: "https://example.com:8443/path?a=1", want: "https://example.com:8443/path?a=1"},
		{raw: "localhost:3000", want: "https://localhost:3000"},
		{raw: "http://localhost:8080/ui", want: "http://localhost:8080/ui"},
		{raw: "https://ex ample.com", wantErr: true},
		{raw: "javascript:alert(1)", wantErr: true},
		{raw: "data:text/html,hi", wantErr: true},
		{raw: "file:///etc/passwd", wantErr: true},
		{raw: "http:example.com", wantErr: true},
		{raw: ".", wantErr: true},
		{raw: "..", wantErr: true},
		{raw: ".com", wantErr: true},
		{raw: "example.", wantErr: true},
		{raw: "user@example.com", wantErr: true},
		{raw: "https://user:pass@example.com", wantErr: true},
	}

	for _, tc := range cases {
		got, err := NormalizeHomepageURL(tc.raw)
		if tc.wantErr {
			if err == nil {
				t.Errorf("NormalizeHomepageURL(%q) = %q, want error", tc.raw, got)
			}
			continue
		}
		if err != nil {
			t.Errorf("NormalizeHomepageURL(%q) unexpected error: %v", tc.raw, err)
			continue
		}
		if got != tc.want {
			t.Errorf("NormalizeHomepageURL(%q) = %q, want %q", tc.raw, got, tc.want)
		}
	}
}
