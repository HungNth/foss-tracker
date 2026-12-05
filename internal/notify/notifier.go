package notify

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"regexp"
	"strings"
	"time"

	"github.com/HungNth/foss-tracker/internal/domain"
)

// Message represents an outbound notification payload destined for a Notification Channel.
type Message struct {
	Kind        domain.NotificationDeliveryKind
	ChannelName string
	Updates     []domain.UpdateNotice
}

// Notifier defines the provider-agnostic contract implemented by each notification transport.
type Notifier interface {
	Provider() domain.NotificationProvider
	ValidateConfig(raw []byte) error
	MergeConfig(existing, incoming []byte) (json.RawMessage, error)
	MaskConfig(raw []byte) any
	PaceKey(raw []byte) string
	Send(ctx context.Context, rawConfig []byte, msg Message) error
	SendTest(ctx context.Context, rawConfig []byte, channelName string) error
}

// DeliveryError captures structured upstream transport failures for retry decisions and reporting.
type DeliveryError struct {
	StatusCode int
	Message    string
	RetryAfter time.Duration
	Retryable  bool
}

func (e *DeliveryError) Error() string {
	return e.Message
}

// Registry maps supported provider identifiers to Notifier implementations.
type Registry struct {
	providers map[domain.NotificationProvider]Notifier
}

// NewRegistry constructs a Registry from one or more Notifier implementations.
func NewRegistry(notifiers ...Notifier) *Registry {
	m := make(map[domain.NotificationProvider]Notifier, len(notifiers))
	for _, n := range notifiers {
		if n != nil {
			m[n.Provider()] = n
		}
	}
	return &Registry{providers: m}
}

// Get returns the Notifier registered for provider, if any.
func (r *Registry) Get(provider domain.NotificationProvider) (Notifier, bool) {
	if r == nil {
		return nil, false
	}
	n, ok := r.providers[provider]
	return n, ok
}

var botTokenPathRe = regexp.MustCompile(`/bot[^/\s"']+`)

// ResolveSecret resolves either a literal token or an env:VAR_NAME reference.
func ResolveSecret(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", &DeliveryError{Message: "bot_token is required", Retryable: false}
	}
	if strings.HasPrefix(trimmed, "env:") {
		envName := strings.TrimSpace(strings.TrimPrefix(trimmed, "env:"))
		if envName == "" {
			return "", &DeliveryError{Message: "env: variable name cannot be empty", Retryable: false}
		}
		val := strings.TrimSpace(os.Getenv(envName))
		if val == "" {
			return "", &DeliveryError{
				Message:   fmt.Sprintf("environment variable %q is unset or empty", envName),
				Retryable: false,
			}
		}
		return val, nil
	}
	return trimmed, nil
}

// SanitizeError removes secret tokens and Telegram bot URL segments from error messages.
func SanitizeError(err error, secrets ...string) string {
	if err == nil {
		return ""
	}
	msg := err.Error()
	msg = botTokenPathRe.ReplaceAllString(msg, "/bot<redacted>")
	for _, sec := range secrets {
		if sec != "" {
			msg = strings.ReplaceAll(msg, sec, "<redacted>")
		}
	}
	return msg
}
