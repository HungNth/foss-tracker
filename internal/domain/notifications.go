package domain

import (
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// NotificationProvider identifies the outbound notification transport.
type NotificationProvider string

const (
	ProviderTelegram NotificationProvider = "telegram"
)

// NotificationDeliveryMode governs per-Update vs batched Digest delivery.
type NotificationDeliveryMode string

const (
	DeliveryInstant NotificationDeliveryMode = "instant"
	DeliveryDigest  NotificationDeliveryMode = "digest"
)

// NotificationScopeMode selects whether a channel matches all repos or filtered criteria.
type NotificationScopeMode string

const (
	ScopeAll      NotificationScopeMode = "all"
	ScopeFiltered NotificationScopeMode = "filtered"
)

// NotificationDeliveryKind classifies a recorded Notification Delivery attempt.
type NotificationDeliveryKind string

const (
	DeliveryKindInstant NotificationDeliveryKind = "instant"
	DeliveryKindDigest  NotificationDeliveryKind = "digest"
	DeliveryKindTest    NotificationDeliveryKind = "test"
)

// NotificationDeliveryStatus classifies the outcome of a Notification Delivery attempt.
type NotificationDeliveryStatus string

const (
	DeliveryStatusSent   NotificationDeliveryStatus = "sent"
	DeliveryStatusFailed NotificationDeliveryStatus = "failed"
)

// TelegramConfig stores Telegram Bot API destination and formatting options in SQLite.
type TelegramConfig struct {
	BotToken           string `json:"bot_token,omitempty"`
	ChatID             string `json:"chat_id"`
	MessageThreadID    *int64 `json:"message_thread_id,omitempty"`
	Silent             bool   `json:"silent,omitempty"`
	DisableLinkPreview bool   `json:"disable_link_preview"`
}

// TelegramConfigMasked represents a Telegram config safe for API responses (no plaintext bot_token).
type TelegramConfigMasked struct {
	BotTokenMasked     string `json:"bot_token_masked"`
	HasBotToken        bool   `json:"has_bot_token"`
	ChatID             string `json:"chat_id"`
	MessageThreadID    *int64 `json:"message_thread_id,omitempty"`
	Silent             bool   `json:"silent"`
	DisableLinkPreview bool   `json:"disable_link_preview"`
}

// NotificationChannel holds a persisted Notification Channel and its Notification Rule.
type NotificationChannel struct {
	ID             int64                    `json:"id"`
	Name           string                   `json:"name"`
	Provider       NotificationProvider     `json:"provider"`
	Enabled        bool                     `json:"enabled"`
	ConfigJSON     json.RawMessage          `json:"-"`
	DeliveryMode   NotificationDeliveryMode `json:"delivery_mode"`
	ScopeMode      NotificationScopeMode    `json:"scope_mode"`
	RuleGroups     []string                 `json:"rule_groups"`
	RulePriorities []Priority               `json:"rule_priorities"`
	RuleRepoIDs    []int64                  `json:"rule_repo_ids"`
	CreatedAt      time.Time                `json:"created_at"`
	UpdatedAt      time.Time                `json:"updated_at"`
}

// NotificationChannelView is the secret-safe API representation of a Notification Channel.
type NotificationChannelView struct {
	ID               int64                    `json:"id"`
	Name             string                   `json:"name"`
	Provider         NotificationProvider     `json:"provider"`
	Enabled          bool                     `json:"enabled"`
	Config           any                      `json:"config"`
	DeliveryMode     NotificationDeliveryMode `json:"delivery_mode"`
	ScopeMode        NotificationScopeMode    `json:"scope_mode"`
	RuleGroups       []string                 `json:"rule_groups"`
	RulePriorities   []Priority               `json:"rule_priorities"`
	RuleRepoIDs      []int64                  `json:"rule_repo_ids"`
	MatchedRepoCount int                      `json:"matched_repo_count"`
	LastStatus       string                   `json:"last_status,omitempty"`
	LastSentAt       *time.Time               `json:"last_sent_at,omitempty"`
	LastError        string                   `json:"last_error,omitempty"`
	CreatedAt        time.Time                `json:"created_at"`
	UpdatedAt        time.Time                `json:"updated_at"`
}

// NotificationChannelInput defines the payload for creating a Notification Channel.
type NotificationChannelInput struct {
	Name           string                   `json:"name"`
	Provider       NotificationProvider     `json:"provider"`
	Enabled        *bool                    `json:"enabled,omitempty"`
	Config         json.RawMessage          `json:"config"`
	DeliveryMode   NotificationDeliveryMode `json:"delivery_mode"`
	ScopeMode      NotificationScopeMode    `json:"scope_mode"`
	RuleGroups     []string                 `json:"rule_groups"`
	RulePriorities []Priority               `json:"rule_priorities"`
	RuleRepoIDs    []int64                  `json:"rule_repo_ids"`
}

// NotificationChannelPatch defines partial updates for an existing Notification Channel.
type NotificationChannelPatch struct {
	Name           *string                   `json:"name,omitempty"`
	Enabled        *bool                     `json:"enabled,omitempty"`
	Config         json.RawMessage           `json:"config,omitempty"`
	DeliveryMode   *NotificationDeliveryMode `json:"delivery_mode,omitempty"`
	ScopeMode      *NotificationScopeMode    `json:"scope_mode,omitempty"`
	RuleGroups     *[]string                 `json:"rule_groups,omitempty"`
	RulePriorities *[]Priority               `json:"rule_priorities,omitempty"`
	RuleRepoIDs    *[]int64                  `json:"rule_repo_ids,omitempty"`
}

// NotificationTestInput validates either a saved channel or an unsaved draft configuration.
type NotificationTestInput struct {
	ChannelID *int64               `json:"channel_id,omitempty"`
	Name      string               `json:"name,omitempty"`
	Provider  NotificationProvider `json:"provider,omitempty"`
	Config    json.RawMessage      `json:"config,omitempty"`
}

// NotificationTestResult reports the synchronous outcome of POST /api/notifications/test.
type NotificationTestResult struct {
	OK      bool   `json:"ok"`
	Message string `json:"message,omitempty"`
	Error   string `json:"error,omitempty"`
}

// NotificationDelivery records an individual Notification Delivery attempt.
type NotificationDelivery struct {
	ID           int64                      `json:"id"`
	ChannelID    int64                      `json:"channel_id"`
	RepoID       *int64                     `json:"repo_id,omitempty"`
	RepoFullName string                     `json:"repo_full_name,omitempty"`
	UpdateKind   string                     `json:"update_kind,omitempty"`
	UpdateLabel  string                     `json:"update_label,omitempty"`
	DeliveryKind NotificationDeliveryKind   `json:"delivery_kind"`
	Status       NotificationDeliveryStatus `json:"status"`
	ErrorMessage string                     `json:"error_message,omitempty"`
	CreatedAt    time.Time                  `json:"created_at"`
}

// NotificationsSummary provides lightweight notification health counts on GET /api/feed.
type NotificationsSummary struct {
	TotalChannels   int `json:"total_channels"`
	EnabledChannels int `json:"enabled_channels"`
	FailingChannels int `json:"failing_channels"`
}

// UpdateNotice represents a newly detected post-bootstrap Latest Update eligible for routing.
type UpdateNotice struct {
	Repo      TrackedRepo
	GroupName string
	Update    Update
}

var telegramUsernameRe = regexp.MustCompile(`^@[A-Za-z0-9_]{5,}$`)

// MaskSecret redacts a raw credential while preserving env:VAR_NAME indirection references.
func MaskSecret(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if strings.HasPrefix(trimmed, "env:") {
		return trimmed
	}
	runes := []rune(trimmed)
	if len(runes) <= 8 {
		return "••••"
	}
	return string(runes[:4]) + "…" + string(runes[len(runes)-4:])
}

// ValidateTelegramChatID validates user IDs, negative group/supergroup IDs, or @channel usernames.
func ValidateTelegramChatID(chatID string) error {
	trimmed := strings.TrimSpace(chatID)
	if trimmed == "" {
		return fmt.Errorf("chat_id is required")
	}
	if telegramUsernameRe.MatchString(trimmed) {
		return nil
	}
	id, err := strconv.ParseInt(trimmed, 10, 64)
	if err != nil || id == 0 {
		return fmt.Errorf("chat_id must be a numeric user/group/supergroup ID or @channel username")
	}
	return nil
}

// ChannelRuleMatchesRepo reports whether ch's rule matches repo (ignoring ch.Enabled for UI/API previews).
func ChannelRuleMatchesRepo(ch NotificationChannel, repo TrackedRepo) bool {
	if repo.NotificationsMuted || repo.Archived {
		return false
	}
	if ch.ScopeMode == ScopeAll {
		return true
	}
	if ch.ScopeMode != ScopeFiltered {
		return false
	}
	explicit := slices.Contains(ch.RuleRepoIDs, repo.ID)
	groupPrio := false
	if len(ch.RuleGroups) > 0 || len(ch.RulePriorities) > 0 {
		groupOK := len(ch.RuleGroups) == 0 || slices.Contains(ch.RuleGroups, repo.GroupID)
		prioOK := len(ch.RulePriorities) == 0 || slices.Contains(ch.RulePriorities, repo.Priority)
		groupPrio = groupOK && prioOK
	}
	return groupPrio || explicit
}

// ChannelMatchesRepo returns true iff ch is enabled and its rule matches repo for live dispatch.
func ChannelMatchesRepo(ch NotificationChannel, repo TrackedRepo) bool {
	return ch.Enabled && ChannelRuleMatchesRepo(ch, repo)
}
