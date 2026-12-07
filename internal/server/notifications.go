package server

import (
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/HungNth/foss-tracker/internal/domain"
	"github.com/HungNth/foss-tracker/internal/notify"
	"github.com/HungNth/foss-tracker/internal/store"
)

func (s *Server) handleListNotificationRepos(w http.ResponseWriter, r *http.Request) {
	repos, err := s.store.ListNotificationRepoOptions()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"repos": repos})
}

func (s *Server) handleListNotificationChannels(w http.ResponseWriter, r *http.Request) {
	views, err := s.store.ListNotificationChannelViews(s.notifyRegistry)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"channels": views})
}

func (s *Server) handleCreateNotificationChannel(w http.ResponseWriter, r *http.Request) {
	var in domain.NotificationChannelInput
	if err := json.NewDecoder(io.LimitReader(r.Body, 128*1024)).Decode(&in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	created, err := s.store.CreateNotificationChannel(in, s.notifyRegistry, s.now())
	if err != nil {
		mapStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, created)
}

func (s *Server) handlePatchNotificationChannel(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid channel id")
		return
	}
	var patch domain.NotificationChannelPatch
	if err := json.NewDecoder(io.LimitReader(r.Body, 128*1024)).Decode(&patch); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	updated, err := s.store.UpdateNotificationChannel(id, patch, s.notifyRegistry, s.now())
	if err != nil {
		mapStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleDeleteNotificationChannel(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid channel id")
		return
	}
	if err := s.store.DeleteNotificationChannel(id); err != nil {
		mapStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

func (s *Server) handleTestNotificationChannel(w http.ResponseWriter, r *http.Request) {
	var in domain.NotificationTestInput
	if err := json.NewDecoder(io.LimitReader(r.Body, 128*1024)).Decode(&in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}

	provider := in.Provider
	channelName := strings.TrimSpace(in.Name)
	rawConfig := in.Config
	var savedChannelID *int64

	if in.ChannelID != nil && *in.ChannelID > 0 {
		ch, err := s.store.GetNotificationChannel(*in.ChannelID)
		if err != nil {
			mapStoreError(w, err)
			return
		}
		savedChannelID = &ch.ID
		provider = ch.Provider
		if channelName == "" {
			channelName = ch.Name
		}
		if store.HasNonNullJSON(in.Config) {
			notifierForMerge, ok := s.notifyRegistry.Get(ch.Provider)
			if !ok {
				writeError(w, http.StatusBadRequest, "unsupported notification provider")
				return
			}
			merged, err := notifierForMerge.MergeConfig(ch.ConfigJSON, in.Config)
			if err != nil {
				writeError(w, http.StatusBadRequest, err.Error())
				return
			}
			rawConfig = merged
		} else {
			rawConfig = ch.ConfigJSON
		}
	}

	notifier, ok := s.notifyRegistry.Get(provider)
	if !ok {
		writeError(w, http.StatusBadRequest, "unsupported notification provider")
		return
	}

	if err := notifier.ValidateConfig(rawConfig); err != nil {
		res := domain.NotificationTestResult{OK: false, Error: err.Error()}
		if savedChannelID != nil {
			_ = s.store.RecordNotificationDelivery(domain.NotificationDelivery{
				ChannelID:    *savedChannelID,
				DeliveryKind: domain.DeliveryKindTest,
				Status:       domain.DeliveryStatusFailed,
				ErrorMessage: res.Error,
				CreatedAt:    s.now(),
			})
		}
		writeJSON(w, http.StatusOK, res)
		return
	}

	if err := notifier.SendTest(r.Context(), rawConfig, channelName); err != nil {
		errMsg := notify.SanitizeError(err)
		if savedChannelID != nil {
			_ = s.store.RecordNotificationDelivery(domain.NotificationDelivery{
				ChannelID:    *savedChannelID,
				DeliveryKind: domain.DeliveryKindTest,
				Status:       domain.DeliveryStatusFailed,
				ErrorMessage: errMsg,
				CreatedAt:    s.now(),
			})
		}
		writeJSON(w, http.StatusOK, domain.NotificationTestResult{
			OK:    false,
			Error: errMsg,
		})
		return
	}

	if savedChannelID != nil {
		_ = s.store.RecordNotificationDelivery(domain.NotificationDelivery{
			ChannelID:    *savedChannelID,
			DeliveryKind: domain.DeliveryKindTest,
			Status:       domain.DeliveryStatusSent,
			CreatedAt:    s.now(),
		})
	}
	writeJSON(w, http.StatusOK, domain.NotificationTestResult{
		OK:      true,
		Message: "Test notification sent",
	})
}

func (s *Server) handleListNotificationDeliveries(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid channel id")
		return
	}
	deliveries, err := s.store.ListNotificationDeliveries(id)
	if err != nil {
		mapStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deliveries": deliveries})
}
