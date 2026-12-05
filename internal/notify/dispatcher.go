package notify

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/HungNth/foss-tracker/internal/domain"
)

// DispatcherStore abstracts SQLite notification operations needed by the async dispatcher.
type DispatcherStore interface {
	ListNotificationChannels() ([]domain.NotificationChannel, error)
	IsNotificationSent(channelID, repoID int64, kind domain.UpdateKind, label string) (bool, error)
	MarkNotificationsSent(channelID int64, updates []domain.UpdateNotice, sentAt time.Time) error
	RecordNotificationDelivery(d domain.NotificationDelivery) error
}

// DispatcherOptions configures async batch pacing and retries.
type DispatcherOptions struct {
	ChatPace       time.Duration
	RetryBaseDelay time.Duration
	MaxRetries     int
	QueueSize      int
}

// Dispatcher processes UpdateNotices asynchronously with per-destination pacing and bounded retries.
type Dispatcher struct {
	store          DispatcherStore
	registry       *Registry
	chatPace       time.Duration
	retryBaseDelay time.Duration
	maxRetries     int
	now            func() time.Time

	queue    chan []domain.UpdateNotice
	started  atomic.Bool
	inFlight sync.WaitGroup
	stopCh   chan struct{}
	stopOnce sync.Once

	paceMu         sync.Mutex
	lastSentByChat map[string]time.Time
}

// NewDispatcher constructs an async Dispatcher backed by store and notifier registry.
func NewDispatcher(st DispatcherStore, reg *Registry, opts DispatcherOptions) *Dispatcher {
	chatPace := opts.ChatPace
	if chatPace < 0 {
		chatPace = 0
	}
	retryBase := opts.RetryBaseDelay
	if retryBase <= 0 {
		retryBase = 250 * time.Millisecond
	}
	maxRetries := opts.MaxRetries
	if maxRetries < 0 {
		maxRetries = 0
	} else if maxRetries == 0 {
		maxRetries = 2
	}
	qSize := opts.QueueSize
	if qSize <= 0 {
		qSize = 64
	}
	return &Dispatcher{
		store:          st,
		registry:       reg,
		chatPace:       chatPace,
		retryBaseDelay: retryBase,
		maxRetries:     maxRetries,
		now:            func() time.Time { return time.Now().UTC() },
		queue:          make(chan []domain.UpdateNotice, qSize),
		stopCh:         make(chan struct{}),
		lastSentByChat: make(map[string]time.Time),
	}
}

// DefaultChatPaceFromEnv returns 1s pacing in production or NOTIFY_PACE_MS when configured (e.g. "0" in E2E).
func DefaultChatPaceFromEnv(raw string) time.Duration {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return time.Second
	}
	ms, err := strconv.Atoi(trimmed)
	if err != nil || ms < 0 {
		return time.Second
	}
	return time.Duration(ms) * time.Millisecond
}

// Start runs the background delivery loop until ctx is canceled.
func (d *Dispatcher) Start(ctx context.Context) {
	if !d.started.CompareAndSwap(false, true) {
		return
	}
	go func() {
		defer d.stopOnce.Do(func() { close(d.stopCh) })
		for {
			select {
			case <-ctx.Done():
				return
			case batch := <-d.queue:
				d.processBatch(ctx, batch)
				d.inFlight.Done()
			}
		}
	}()
}

// Enqueue queues newly detected UpdateNotices for asynchronous delivery without blocking Sync Runs.
func (d *Dispatcher) Enqueue(updates []domain.UpdateNotice) {
	if d == nil || len(updates) == 0 || !d.started.Load() {
		return
	}
	copied := append([]domain.UpdateNotice(nil), updates...)
	d.inFlight.Add(1)
	select {
	case <-d.stopCh:
		d.inFlight.Done()
	case d.queue <- copied:
	default:
		d.inFlight.Done()
		log.Printf("warning: notification queue full, dropping %d update notice(s)", len(copied))
	}
}

// WaitIdle blocks until all currently queued and active notification batches complete or ctx expires.
func (d *Dispatcher) WaitIdle(ctx context.Context) error {
	done := make(chan struct{})
	go func() {
		d.inFlight.Wait()
		close(done)
	}()
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (d *Dispatcher) processBatch(ctx context.Context, updates []domain.UpdateNotice) {
	if len(updates) == 0 {
		return
	}
	channels, err := d.store.ListNotificationChannels()
	if err != nil {
		log.Printf("warning: load notification channels: %v", err)
		return
	}

	for _, ch := range channels {
		if ctx.Err() != nil {
			return
		}
		if !ch.Enabled {
			continue
		}
		notifier, ok := d.registry.Get(ch.Provider)
		if !ok {
			continue
		}

		matched := make([]domain.UpdateNotice, 0, len(updates))
		for _, ev := range updates {
			if !domain.ChannelMatchesRepo(ch, ev.Repo) {
				continue
			}
			alreadySent, err := d.store.IsNotificationSent(ch.ID, ev.Repo.ID, ev.Update.Kind, ev.Update.Label)
			if err != nil || alreadySent {
				continue
			}
			matched = append(matched, ev)
		}
		if len(matched) == 0 {
			continue
		}

		if ch.DeliveryMode == domain.DeliveryDigest || len(matched) > domain.AutoDigestThreshold {
			d.deliverDigest(ctx, notifier, ch, matched)
			continue
		}
		for _, ev := range matched {
			if ctx.Err() != nil {
				return
			}
			d.deliverInstant(ctx, notifier, ch, ev)
		}
	}
}

func (d *Dispatcher) deliverInstant(ctx context.Context, notifier Notifier, ch domain.NotificationChannel, ev domain.UpdateNotice) {
	err := d.sendWithRetry(ctx, notifier, ch, Message{
		Kind:        domain.DeliveryKindInstant,
		ChannelName: ch.Name,
		Updates:     []domain.UpdateNotice{ev},
	})
	repoID := ev.Repo.ID
	delivery := domain.NotificationDelivery{
		ChannelID:    ch.ID,
		RepoID:       &repoID,
		RepoFullName: ev.Repo.FullName,
		UpdateKind:   string(ev.Update.Kind),
		UpdateLabel:  ev.Update.Label,
		DeliveryKind: domain.DeliveryKindInstant,
		Status:       domain.DeliveryStatusSent,
		CreatedAt:    d.now(),
	}
	if err != nil {
		delivery.Status = domain.DeliveryStatusFailed
		delivery.ErrorMessage = SanitizeError(err)
		_ = d.store.RecordNotificationDelivery(delivery)
		return
	}
	_ = d.store.MarkNotificationsSent(ch.ID, []domain.UpdateNotice{ev}, d.now())
	_ = d.store.RecordNotificationDelivery(delivery)
}

func (d *Dispatcher) deliverDigest(ctx context.Context, notifier Notifier, ch domain.NotificationChannel, updates []domain.UpdateNotice) {
	err := d.sendWithRetry(ctx, notifier, ch, Message{
		Kind:        domain.DeliveryKindDigest,
		ChannelName: ch.Name,
		Updates:     updates,
	})
	delivery := domain.NotificationDelivery{
		ChannelID:    ch.ID,
		RepoFullName: fmt.Sprintf("%d updates", len(updates)),
		UpdateKind:   "digest",
		UpdateLabel:  fmt.Sprintf("%d updates", len(updates)),
		DeliveryKind: domain.DeliveryKindDigest,
		Status:       domain.DeliveryStatusSent,
		CreatedAt:    d.now(),
	}
	if len(updates) == 1 {
		repoID := updates[0].Repo.ID
		delivery.RepoID = &repoID
		delivery.RepoFullName = updates[0].Repo.FullName
		delivery.UpdateKind = string(updates[0].Update.Kind)
		delivery.UpdateLabel = updates[0].Update.Label
	}
	if err != nil {
		delivery.Status = domain.DeliveryStatusFailed
		delivery.ErrorMessage = SanitizeError(err)
		_ = d.store.RecordNotificationDelivery(delivery)
		return
	}
	_ = d.store.MarkNotificationsSent(ch.ID, updates, d.now())
	_ = d.store.RecordNotificationDelivery(delivery)
}

func (d *Dispatcher) sendWithRetry(ctx context.Context, notifier Notifier, ch domain.NotificationChannel, msg Message) error {
	paceKey := notifier.PaceKey(ch.ConfigJSON)

	var lastErr error
	for attempt := 0; attempt <= d.maxRetries; attempt++ {
		if err := d.waitChatPace(ctx, paceKey); err != nil {
			return err
		}
		err := notifier.Send(ctx, ch.ConfigJSON, msg)
		d.recordChatSent(paceKey)
		if err == nil {
			return nil
		}
		lastErr = err

		var dErr *DeliveryError
		if !errors.As(err, &dErr) || !dErr.Retryable || attempt == d.maxRetries {
			return err
		}

		wait := dErr.RetryAfter
		if wait <= 0 {
			wait = d.retryBaseDelay * time.Duration(attempt+1)
		}
		if err := sleepWithContext(ctx, wait); err != nil {
			return err
		}
	}
	return lastErr
}

func (d *Dispatcher) waitChatPace(ctx context.Context, chatKey string) error {
	if chatKey == "" || d.chatPace <= 0 {
		return nil
	}
	d.paceMu.Lock()
	last := d.lastSentByChat[chatKey]
	d.paceMu.Unlock()
	if last.IsZero() {
		return nil
	}
	if remaining := d.chatPace - time.Since(last); remaining > 0 {
		return sleepWithContext(ctx, remaining)
	}
	return nil
}

func (d *Dispatcher) recordChatSent(chatKey string) {
	if chatKey == "" || d.chatPace <= 0 {
		return
	}
	d.paceMu.Lock()
	d.lastSentByChat[chatKey] = time.Now()
	d.paceMu.Unlock()
}

func sleepWithContext(ctx context.Context, dur time.Duration) error {
	if dur <= 0 {
		return nil
	}
	t := time.NewTimer(dur)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}
