package server

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"strings"
)

const sessionCookieName = "foss_tracker_session"

func (s *Server) sessionSignature() string {
	mac := hmac.New(sha256.New, []byte(s.cfg.AuthToken))
	_, _ = mac.Write([]byte("foss-tracker-session"))
	return hex.EncodeToString(mac.Sum(nil))
}

func constantTimeEqual(a, b string) bool {
	if len(a) == 0 || len(a) != len(b) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

func (s *Server) isAuthenticated(r *http.Request) bool {
	if s.cfg.AuthToken == "" {
		return true
	}
	if auth := strings.TrimSpace(r.Header.Get("Authorization")); strings.HasPrefix(auth, "Bearer ") {
		token := strings.TrimSpace(strings.TrimPrefix(auth, "Bearer "))
		if constantTimeEqual(token, s.cfg.AuthToken) {
			return true
		}
	}
	if cookie, err := r.Cookie(sessionCookieName); err == nil {
		if constantTimeEqual(cookie.Value, s.sessionSignature()) {
			return true
		}
	}
	return false
}

func (s *Server) authMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.cfg.AuthToken == "" {
			next.ServeHTTP(w, r)
			return
		}
		path := r.URL.Path
		isProtected := strings.HasPrefix(path, "/api/") || path == "/mcp" || strings.HasPrefix(path, "/mcp/")
		if !isProtected {
			next.ServeHTTP(w, r)
			return
		}
		switch path {
		case "/api/health", "/api/auth/status", "/api/auth/login", "/api/auth/logout":
			next.ServeHTTP(w, r)
			return
		}
		if !s.isAuthenticated(r) {
			writeError(w, http.StatusUnauthorized, "unauthorized")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) handleAuthStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]bool{
		"enabled":       s.cfg.AuthToken != "",
		"authenticated": s.isAuthenticated(r),
	})
}

func (s *Server) handleAuthLogin(w http.ResponseWriter, r *http.Request) {
	if s.cfg.AuthToken == "" {
		writeJSON(w, http.StatusOK, map[string]bool{"enabled": false, "authenticated": true})
		return
	}
	var body struct {
		Token string `json:"token"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	if !constantTimeEqual(strings.TrimSpace(body.Token), s.cfg.AuthToken) {
		writeError(w, http.StatusUnauthorized, "invalid token")
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    s.sessionSignature(),
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https"),
		MaxAge:   30 * 24 * 60 * 60,
	})
	writeJSON(w, http.StatusOK, map[string]bool{"enabled": true, "authenticated": true})
}

func (s *Server) handleAuthLogout(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
	writeJSON(w, http.StatusOK, map[string]bool{"enabled": s.cfg.AuthToken != "", "authenticated": false})
}

func (s *Server) corsMiddleware(next http.Handler) http.Handler {
	allowed := s.cfg.CORSOrigins
	if len(allowed) == 0 {
		allowed = []string{"chrome-extension://*", "moz-extension://*"}
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := strings.TrimSpace(r.Header.Get("Origin"))
		if origin != "" {
			if matched, explicit := matchCORSOrigin(origin, allowed); matched {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Set("Vary", "Origin")
				w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, If-None-Match")
				w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
				w.Header().Set("Access-Control-Expose-Headers", "ETag")
				if explicit {
					w.Header().Set("Access-Control-Allow-Credentials", "true")
				}
			}
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func matchCORSOrigin(origin string, allowed []string) (matched bool, explicit bool) {
	for _, pattern := range allowed {
		p := strings.TrimSpace(pattern)
		if p == "" {
			continue
		}
		if p == origin {
			return true, true
		}
		if strings.HasSuffix(p, "://*") {
			prefix := strings.TrimSuffix(p, "*")
			if strings.HasPrefix(origin, prefix) {
				return true, false
			}
		}
	}
	return false, false
}
