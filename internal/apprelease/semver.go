package apprelease

import (
	"strconv"
	"strings"
)

// SemVer models a parsed `vMAJOR.MINOR.PATCH[-prerelease]` version tag.
type SemVer struct {
	Raw        string
	Major      int
	Minor      int
	Patch      int
	Prerelease string
}

// ParseSemVer parses a `v*` SemVer string (ignoring optional `+build` metadata).
func ParseSemVer(raw string) (SemVer, bool) {
	trimmed := strings.TrimSpace(raw)
	if !strings.HasPrefix(trimmed, "v") {
		return SemVer{}, false
	}
	body := trimmed[1:]
	if plus := strings.IndexByte(body, '+'); plus >= 0 {
		body = body[:plus]
	}
	core := body
	pre := ""
	if dash := strings.IndexByte(body, '-'); dash >= 0 {
		core = body[:dash]
		pre = body[dash+1:]
		if pre == "" {
			return SemVer{}, false
		}
		for _, id := range strings.Split(pre, ".") {
			if id == "" {
				return SemVer{}, false
			}
		}
	}

	parts := strings.Split(core, ".")
	if len(parts) != 3 {
		return SemVer{}, false
	}
	maj, ok1 := parseNonNegativeInt(parts[0])
	min, ok2 := parseNonNegativeInt(parts[1])
	pat, ok3 := parseNonNegativeInt(parts[2])
	if !ok1 || !ok2 || !ok3 {
		return SemVer{}, false
	}
	return SemVer{
		Raw:        trimmed,
		Major:      maj,
		Minor:      min,
		Patch:      pat,
		Prerelease: pre,
	}, true
}

func parseNonNegativeInt(s string) (int, bool) {
	if s == "" {
		return 0, false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return 0, false
		}
	}
	v, err := strconv.Atoi(s)
	if err != nil || v < 0 {
		return 0, false
	}
	return v, true
}

// CompareSemVer returns -1 if a < b, 0 if a == b, and +1 if a > b using SemVer 2.0.0 precedence.
func CompareSemVer(a, b SemVer) int {
	if a.Major != b.Major {
		return cmpInt(a.Major, b.Major)
	}
	if a.Minor != b.Minor {
		return cmpInt(a.Minor, b.Minor)
	}
	if a.Patch != b.Patch {
		return cmpInt(a.Patch, b.Patch)
	}
	return comparePrerelease(a.Prerelease, b.Prerelease)
}

func comparePrerelease(a, b string) int {
	if a == b {
		return 0
	}
	if a == "" {
		return 1
	}
	if b == "" {
		return -1
	}
	pa := strings.Split(a, ".")
	pb := strings.Split(b, ".")
	limit := min(len(pa), len(pb))
	for i := 0; i < limit; i++ {
		na, okA := parseNonNegativeInt(pa[i])
		nb, okB := parseNonNegativeInt(pb[i])
		switch {
		case okA && okB:
			if na != nb {
				return cmpInt(na, nb)
			}
		case okA && !okB:
			return -1
		case !okA && okB:
			return 1
		default:
			if pa[i] != pb[i] {
				if pa[i] < pb[i] {
					return -1
				}
				return 1
			}
		}
	}
	return cmpInt(len(pa), len(pb))
}

func cmpInt(a, b int) int {
	if a < b {
		return -1
	}
	if a > b {
		return 1
	}
	return 0
}

// IsCandidateAllowed reports whether candidate is eligible given the running build's stability.
func IsCandidateAllowed(current, candidate SemVer) bool {
	if current.Prerelease == "" && candidate.Prerelease != "" {
		return false
	}
	return true
}

// IsUpdateAvailable reports whether latestRaw is a valid newer eligible version than currentRaw.
func IsUpdateAvailable(currentRaw, latestRaw string) bool {
	cur, okCur := ParseSemVer(currentRaw)
	if !okCur {
		return false
	}
	lat, okLat := ParseSemVer(latestRaw)
	if !okLat {
		return false
	}
	return IsCandidateAllowed(cur, lat) && CompareSemVer(lat, cur) > 0
}
