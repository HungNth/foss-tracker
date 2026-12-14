package server

import (
	"net/http"
	"strconv"
	"strings"
)

func (s *Server) handleGetRepoStarGrowth(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid repo id")
		return
	}
	forceParam := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("force")))
	force := forceParam == "1" || forceParam == "true"

	growth, err := s.syncer.GetRepoStarGrowth(r.Context(), id, force)
	if err != nil {
		mapStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, growth)
}
