package notify

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"net/http"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/HungNth/foss-tracker/internal/domain"
)

const (
	// DefaultTelegramAPIBaseURL is the production Telegram Bot API endpoint.
	DefaultTelegramAPIBaseURL = "https://api.telegram.org"

	telegramDigestSafeChunkRunes = 3500
	telegramSummaryMaxRunes      = 300
	telegramUpdateCmdMaxRunes    = 600
	telegramMaxRetryAfter        = 30 * time.Second
)

// TelegramNotifier implements Notifier for the Telegram Bot HTTP API.
type TelegramNotifier struct {
	BaseURL    string
	HTTPClient *http.Client
}

// NewTelegramNotifier constructs a TelegramNotifier targeting baseURL (defaults to DefaultTelegramAPIBaseURL).
func NewTelegramNotifier(baseURL string, client *http.Client) *TelegramNotifier {
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if base == "" {
		base = DefaultTelegramAPIBaseURL
	}
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	return &TelegramNotifier{
		BaseURL:    base,
		HTTPClient: client,
	}
}

// Provider returns the Telegram provider identifier.
func (t *TelegramNotifier) Provider() domain.NotificationProvider {
	return domain.ProviderTelegram
}

// ValidateConfig validates a raw JSON Telegram configuration block.
func (t *TelegramNotifier) ValidateConfig(raw []byte) error {
	var cfg domain.TelegramConfig
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return fmt.Errorf("invalid telegram config JSON: %w", err)
	}
	tok := strings.TrimSpace(cfg.BotToken)
	if tok == "" {
		return fmt.Errorf("bot_token is required")
	}
	if strings.HasPrefix(tok, "env:") && strings.TrimSpace(strings.TrimPrefix(tok, "env:")) == "" {
		return fmt.Errorf("bot_token env: variable name cannot be empty")
	}
	if err := domain.ValidateTelegramChatID(cfg.ChatID); err != nil {
		return err
	}
	if cfg.MessageThreadID != nil && *cfg.MessageThreadID <= 0 {
		return fmt.Errorf("message_thread_id must be a positive integer")
	}
	return nil
}

// MergeConfig merges incoming Telegram config over existing config, preserving blank bot_token.
func (t *TelegramNotifier) MergeConfig(existingRaw, incomingRaw []byte) (json.RawMessage, error) {
	var existing domain.TelegramConfig
	if len(existingRaw) > 0 {
		if err := json.Unmarshal(existingRaw, &existing); err != nil {
			return nil, err
		}
	}
	var incoming domain.TelegramConfig
	if err := json.Unmarshal(incomingRaw, &incoming); err != nil {
		return nil, fmt.Errorf("invalid telegram config JSON: %w", err)
	}
	if strings.TrimSpace(incoming.BotToken) == "" {
		incoming.BotToken = existing.BotToken
	}
	out, err := json.Marshal(incoming)
	if err != nil {
		return nil, err
	}
	return json.RawMessage(out), nil
}

// PaceKey returns a per-chat pacing key so Telegram rate limits are respected cleanly.
func (t *TelegramNotifier) PaceKey(raw []byte) string {
	var cfg domain.TelegramConfig
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return ""
	}
	if cid := strings.TrimSpace(cfg.ChatID); cid != "" {
		return string(domain.ProviderTelegram) + ":" + cid
	}
	return ""
}

// MaskConfig returns a secret-redacted representation of raw Telegram JSON config.
func (t *TelegramNotifier) MaskConfig(raw []byte) any {
	var cfg domain.TelegramConfig
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return domain.TelegramConfigMasked{}
	}
	return domain.TelegramConfigMasked{
		BotTokenMasked:     domain.MaskSecret(cfg.BotToken),
		HasBotToken:        strings.TrimSpace(cfg.BotToken) != "",
		ChatID:             cfg.ChatID,
		MessageThreadID:    cfg.MessageThreadID,
		Silent:             cfg.Silent,
		DisableLinkPreview: cfg.DisableLinkPreview,
	}
}

// SendTest dispatches a labeled test notification using rawConfig.
func (t *TelegramNotifier) SendTest(ctx context.Context, rawConfig []byte, channelName string) error {
	var cfg domain.TelegramConfig
	if err := json.Unmarshal(rawConfig, &cfg); err != nil {
		return &DeliveryError{Message: fmt.Sprintf("invalid telegram config: %v", err), Retryable: false}
	}
	name := strings.TrimSpace(channelName)
	if name == "" {
		name = "Telegram"
	}
	text := fmt.Sprintf(
		"<b>FOSS Tracker — Test Notification</b>\nChannel: <b>%s</b>\nTelegram configuration verified successfully.",
		html.EscapeString(name),
	)
	return t.sendHTML(ctx, cfg, text, "")
}

// Send formats and delivers either an Instant Update card or chunked Digest summary.
func (t *TelegramNotifier) Send(ctx context.Context, rawConfig []byte, msg Message) error {
	var cfg domain.TelegramConfig
	if err := json.Unmarshal(rawConfig, &cfg); err != nil {
		return &DeliveryError{Message: fmt.Sprintf("invalid telegram config: %v", err), Retryable: false}
	}
	if msg.Kind == domain.DeliveryKindTest {
		return t.SendTest(ctx, rawConfig, msg.ChannelName)
	}
	if len(msg.Updates) == 0 {
		return nil
	}
	if msg.Kind == domain.DeliveryKindInstant && len(msg.Updates) == 1 {
		ev := msg.Updates[0]
		text := FormatInstantHTML(ev)
		url := safeTelegramURL(ev.Update.URL, ev.Repo.HTMLURL)
		return t.sendHTML(ctx, cfg, text, url)
	}

	chunks := FormatDigestHTMLChunks(msg.Updates)
	for _, chunk := range chunks {
		if err := t.sendHTML(ctx, cfg, chunk, ""); err != nil {
			return err
		}
	}
	return nil
}

func (t *TelegramNotifier) sendHTML(ctx context.Context, cfg domain.TelegramConfig, text string, buttonURL string) error {
	token, err := ResolveSecret(cfg.BotToken)
	if err != nil {
		return err
	}

	payload := map[string]any{
		"chat_id":              strings.TrimSpace(cfg.ChatID),
		"text":                 text,
		"parse_mode":           "HTML",
		"disable_notification": cfg.Silent,
		"link_preview_options": map[string]bool{
			"is_disabled": cfg.DisableLinkPreview,
		},
	}
	if cfg.MessageThreadID != nil && *cfg.MessageThreadID > 0 {
		payload["message_thread_id"] = *cfg.MessageThreadID
	}
	if buttonURL != "" {
		payload["reply_markup"] = map[string]any{
			"inline_keyboard": [][]map[string]string{
				{
					{"text": "Open on GitHub", "url": buttonURL},
				},
			},
		}
	}

	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return &DeliveryError{Message: fmt.Sprintf("marshal telegram payload: %v", err), Retryable: false}
	}

	endpoint := fmt.Sprintf("%s/bot%s/sendMessage", t.BaseURL, token)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(bodyBytes))
	if err != nil {
		return &DeliveryError{Message: SanitizeError(err, token), Retryable: false}
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := t.HTTPClient.Do(req)
	if err != nil {
		return &DeliveryError{
			Message:   SanitizeError(err, token),
			Retryable: true,
		}
	}
	defer resp.Body.Close()

	respBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 64*1024))
	var tgResp struct {
		OK          bool   `json:"ok"`
		ErrorCode   int    `json:"error_code"`
		Description string `json:"description"`
		Parameters  struct {
			RetryAfter int `json:"retry_after"`
		} `json:"parameters"`
	}
	_ = json.Unmarshal(respBytes, &tgResp)

	if resp.StatusCode >= 200 && resp.StatusCode < 300 && (len(respBytes) == 0 || tgResp.OK) {
		return nil
	}

	code := resp.StatusCode
	if tgResp.ErrorCode != 0 {
		code = tgResp.ErrorCode
	}
	desc := strings.TrimSpace(tgResp.Description)
	if desc == "" {
		desc = http.StatusText(resp.StatusCode)
	}
	msg := SanitizeError(fmt.Errorf("Telegram API %d: %s", code, desc), token)

	var retryAfter time.Duration
	if tgResp.Parameters.RetryAfter > 0 {
		retryAfter = min(time.Duration(tgResp.Parameters.RetryAfter)*time.Second, telegramMaxRetryAfter)
	}
	retryable := code == http.StatusTooManyRequests || code >= 500
	return &DeliveryError{
		StatusCode: code,
		Message:    msg,
		RetryAfter: retryAfter,
		Retryable:  retryable,
	}
}

// FormatInstantHTML formats a single repository Update as valid escaped Telegram HTML <= 4096 runes.
func FormatInstantHTML(ev domain.UpdateNotice) string {
	var b strings.Builder
	kindLabel := formatUpdateKindLabel(ev.Update)
	linkText := "Open on GitHub"
	if ev.Repo.Kind == domain.ItemGist {
		kindLabel, linkText = "Gist revision", "Open gist"
	}
	fmt.Fprintf(
		&b,
		"[P%d] <b>%s</b> — <code>%s</code> (%s)",
		ev.Repo.Priority,
		html.EscapeString(truncateRunes(ev.Repo.FullName, 160)),
		html.EscapeString(truncateRunes(ev.Update.Label, 120)),
		html.EscapeString(kindLabel),
	)

	groupLabel := strings.TrimSpace(ev.GroupName)
	if groupLabel == "" {
		groupLabel = ev.Repo.GroupID
	}
	if groupLabel != "" {
		fmt.Fprintf(&b, "\nGroup: %s", html.EscapeString(truncateRunes(groupLabel, 100)))
	}

	summary := strings.TrimSpace(ev.Update.Summary)
	if summary == "" {
		summary = strings.TrimSpace(ev.Update.Title)
	}
	if summary != "" {
		fmt.Fprintf(&b, "\n\n%s", html.EscapeString(truncateRunes(summary, telegramSummaryMaxRunes)))
	}

	if cmd := strings.TrimSpace(ev.Repo.UpdateCmd); cmd != "" {
		fmt.Fprintf(&b, "\n\nUpdate:\n<pre><code>%s</code></pre>", html.EscapeString(truncateRunes(cmd, telegramUpdateCmdMaxRunes)))
	}

	if link := safeTelegramURL(ev.Update.URL, ev.Repo.HTMLURL); link != "" {
		fmt.Fprintf(&b, "\n\n<a href=\"%s\">%s</a>", html.EscapeString(link), linkText)
	}

	return b.String()
}

// FormatDigestHTMLChunks sorts Updates by Priority then recency and splits by whole lines cleanly below 4096 runes.
func FormatDigestHTMLChunks(updates []domain.UpdateNotice) []string {
	if len(updates) == 0 {
		return nil
	}
	sorted := append([]domain.UpdateNotice(nil), updates...)
	sort.SliceStable(sorted, func(i, j int) bool {
		if sorted[i].Repo.Priority != sorted[j].Repo.Priority {
			return sorted[i].Repo.Priority < sorted[j].Repo.Priority
		}
		if !sorted[i].Update.PublishedAt.Equal(sorted[j].Update.PublishedAt) {
			return sorted[i].Update.PublishedAt.After(sorted[j].Update.PublishedAt)
		}
		return strings.ToLower(sorted[i].Repo.FullName) < strings.ToLower(sorted[j].Repo.FullName)
	})

	lines := make([]string, 0, len(sorted))
	for _, ev := range sorted {
		groupLabel := strings.TrimSpace(ev.GroupName)
		if groupLabel == "" {
			groupLabel = ev.Repo.GroupID
		}
		link := safeTelegramURL(ev.Update.URL, ev.Repo.HTMLURL)
		name := html.EscapeString(truncateRunes(ev.Repo.FullName, 140))
		repoHTML := fmt.Sprintf("<b>%s</b>", name)
		if link != "" {
			repoHTML = fmt.Sprintf("<a href=\"%s\">%s</a>", html.EscapeString(link), name)
		}
		pre := ""
		if ev.Update.IsPrerelease {
			pre = " · Pre-release"
		}
		if ev.Repo.Kind == domain.ItemGist {
			pre = " · Gist revision"
		}
		line := fmt.Sprintf(
			"• [P%d] %s <code>%s</code> · %s%s",
			ev.Repo.Priority,
			repoHTML,
			html.EscapeString(truncateRunes(ev.Update.Label, 80)),
			html.EscapeString(truncateRunes(groupLabel, 80)),
			pre,
		)
		lines = append(lines, line)
	}

	headerBase := fmt.Sprintf("<b>FOSS Tracker — %d new updates</b>", len(sorted))
	var rawChunks [][]string
	var cur []string
	curRunes := utf8.RuneCountInString(headerBase) + 16

	for _, line := range lines {
		lineRunes := utf8.RuneCountInString(line) + 1
		if len(cur) > 0 && curRunes+lineRunes > telegramDigestSafeChunkRunes {
			rawChunks = append(rawChunks, cur)
			cur = nil
			curRunes = utf8.RuneCountInString(headerBase) + 16
		}
		cur = append(cur, line)
		curRunes += lineRunes
	}
	if len(cur) > 0 {
		rawChunks = append(rawChunks, cur)
	}

	out := make([]string, 0, len(rawChunks))
	total := len(rawChunks)
	for idx, chunkLines := range rawChunks {
		header := headerBase
		if total > 1 {
			header = fmt.Sprintf("<b>FOSS Tracker — %d new updates (%d/%d)</b>", len(sorted), idx+1, total)
		}
		out = append(out, header+"\n\n"+strings.Join(chunkLines, "\n"))
	}
	return out
}

func formatUpdateKindLabel(u domain.Update) string {
	var base string
	switch u.Kind {
	case domain.KindRelease:
		base = "Release"
	case domain.KindTag:
		base = "Tag"
	case domain.KindCommit:
		base = "Commit"
	default:
		base = "Update"
	}
	if u.IsPrerelease {
		return base + " · Pre-release"
	}
	return base
}

func safeTelegramURL(candidates ...string) string {
	for _, raw := range candidates {
		trimmed := strings.TrimSpace(raw)
		if strings.HasPrefix(trimmed, "https://") {
			return trimmed
		}
	}
	return ""
}

func truncateRunes(s string, maxRunes int) string {
	if maxRunes <= 0 || utf8.RuneCountInString(s) <= maxRunes {
		return s
	}
	runes := []rune(s)
	return strings.TrimSpace(string(runes[:maxRunes-1])) + "…"
}
