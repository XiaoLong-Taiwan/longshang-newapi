package service

import (
	"context"
	"errors"
	"html"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const siteTestWebhook = "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz_ABCDEFGHIJKLMNOPQRSTUVWXYZ-1234567890"
const siteTestToken = "123456789:" + "abcdefghijklmnopqrstuvwxyz123456789"

func saveSiteTestDestinations(t *testing.T, destinations []SiteNotificationDestination) {
	t.Helper()
	body, err := common.Marshal(destinations)
	require.NoError(t, err)
	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	previous, existed := common.OptionMap[SiteNotificationOptionKey]
	common.OptionMap[SiteNotificationOptionKey] = string(body)
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		defer common.OptionMapRWMutex.Unlock()
		if existed {
			common.OptionMap[SiteNotificationOptionKey] = previous
		} else {
			delete(common.OptionMap, SiteNotificationOptionKey)
		}
	})
}

func TestSiteNotificationPrepare(t *testing.T) {
	current := []SiteNotificationDestination{{ID: "saved", Name: "Discord", Platform: "discord", Secret: siteTestWebhook}}
	prepared, err := PrepareSiteNotificationDestinations([]SiteNotificationDestination{{ID: " saved ", Name: " Renamed ", Platform: "discord"}}, current)
	require.NoError(t, err)
	assert.Equal(t, "Renamed", prepared[0].Name)
	assert.Equal(t, siteTestWebhook, prepared[0].Secret)
	assert.True(t, prepared[0].HasSecret)
	assert.Equal(t, "Discord", current[0].Name)

	created, err := PrepareSiteNotificationDestinations([]SiteNotificationDestination{{Name: "Telegram", Platform: "telegram", Secret: siteTestToken, ChatID: "-100123456789"}}, nil)
	require.NoError(t, err)
	require.Len(t, created, 1)
	assert.NotEmpty(t, created[0].ID)

	for _, tc := range []struct {
		name  string
		input []SiteNotificationDestination
		want  string
	}{
		{"unknown", []SiteNotificationDestination{{ID: "unknown"}}, "Unknown site notification destination"},
		{"duplicate", []SiteNotificationDestination{current[0], current[0]}, "Duplicate site notification destination ID"},
		{"platform change", []SiteNotificationDestination{{ID: "saved", Name: "Telegram", Platform: "telegram", ChatID: "12345"}}, "Invalid Telegram bot token"},
		{"limit", make([]SiteNotificationDestination, 31), "Too many site notification destinations"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := PrepareSiteNotificationDestinations(tc.input, current)
			require.EqualError(t, err, tc.want)
		})
	}

	for _, webhook := range []string{
		strings.Replace(siteTestWebhook, "https:", "http:", 1),
		strings.Replace(siteTestWebhook, "discord.com", "discord.com.evil.test", 1),
		strings.Replace(siteTestWebhook, "discord.com", "user@discord.com", 1),
		strings.Replace(siteTestWebhook, "discord.com", "discord.com:443", 1),
		siteTestWebhook + "?wait=true", siteTestWebhook + "#fragment",
		siteTestWebhook + "/../messages", strings.Replace(siteTestWebhook, "/api/", "/%61pi/", 1),
	} {
		_, err := PrepareSiteNotificationDestinations([]SiteNotificationDestination{{Name: "Discord", Platform: "discord", Secret: webhook}}, nil)
		require.EqualError(t, err, "Invalid Discord webhook URL")
	}
	for _, chat := range []string{"0", "123/../sendMessage", "@bad", "123\n456"} {
		_, err := PrepareSiteNotificationDestinations([]SiteNotificationDestination{{Name: "Telegram", Platform: "telegram", Secret: siteTestToken, ChatID: chat}}, nil)
		require.EqualError(t, err, "Invalid Telegram chat ID")
	}
}

type siteTestTransport func(*http.Request) (*http.Response, error)

func (transport siteTestTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	return transport(request)
}

func TestSiteNotificationQueue(t *testing.T) {
	const burst = 256
	outbox, err := openSiteNotificationOutbox(t.Context(), filepath.Join(t.TempDir(), "outbox.sqlite3"), burst+3)
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, outbox.db.Close()) })
	dispatch := &siteNotificationDispatcher{
		outbox:  outbox,
		ingress: make(chan []model.SiteNotificationDelivery, siteNotificationIngressSize),
		wake:    make(chan struct{}, 1),
	}
	previous := siteNotificationDispatch.Swap(dispatch)
	t.Cleanup(func() { siteNotificationDispatch.Store(previous) })
	destinations := []SiteNotificationDestination{
		{ID: "announcements", Enabled: true, Announcements: true, Secret: siteTestWebhook},
		{ID: "errors", Enabled: true, RequestErrors: true, Secret: siteTestToken},
		{ID: "disabled", Announcements: true, RequestErrors: true},
	}
	saveSiteTestDestinations(t, destinations)
	QueueSiteAnnouncements([]string{" first announcement ", "", "second announcement"})
	announcements, err := outbox.pending(t.Context())
	require.NoError(t, err)
	require.Len(t, announcements, 2)
	assert.Equal(t, SiteNotificationEvent{Kind: SiteNotificationKindAnnouncement, Content: "first announcement"}, decodeSiteNotificationEvent(announcements[0].Message, false))
	assert.Equal(t, SiteNotificationEvent{Kind: SiteNotificationKindAnnouncement, Content: "second announcement"}, decodeSiteNotificationEvent(announcements[1].Message, false))
	assert.True(t, strings.HasPrefix(announcements[0].Message, siteNotificationEventPrefix))
	assert.NotEqual(t, announcements[0].ID, announcements[1].ID)
	for _, announcement := range announcements {
		assert.Equal(t, "announcements", announcement.DestinationID)
		assert.False(t, announcement.RequestError)
	}

	queueSiteRequestError(SiteNotificationEvent{
		Kind: SiteNotificationKindTest, Content: "private upstream response", Method: "POST\n", Route: "/v1/:model?api_key=private",
		RequestID: "request\n123", Status: 502, ChannelID: 7, ChannelName: "Primary channel", Upstream: "Provider",
		UpstreamStatus: 503, UpstreamType: "server_error", Model: "example-model", ErrorCode: "upstream_error",
	})
	require.Len(t, dispatch.ingress, 1)
	batch := <-dispatch.ingress
	require.Len(t, batch, 1)
	assert.Equal(t, "errors", batch[0].DestinationID)
	assert.True(t, batch[0].RequestError)
	assert.Equal(t, SiteNotificationEvent{
		Kind: SiteNotificationKindRequestError, Method: "POST", Route: "/v1/:model", RequestID: "request123", Status: 502,
		ChannelID: 7, ChannelName: "Primary channel", Upstream: "Provider", UpstreamStatus: 503,
		UpstreamType: "server_error", Model: "example-model", ErrorCode: "upstream_error", FromCommonLog: true,
	}, decodeSiteNotificationEvent(batch[0].Message, true))
	assert.NotContains(t, batch[0].Message, "private")

	queueSiteRequestError(SiteNotificationEvent{RequestID: "unauthorized", Status: http.StatusUnauthorized})
	queueSiteRequestError(SiteNotificationEvent{RequestID: "mapped unauthorized", Status: http.StatusBadGateway, UpstreamStatus: http.StatusUnauthorized})
	assert.Empty(t, dispatch.ingress)

	// A burst of identical events must reach the durable queue as separate rows.
	destinations[0], destinations[1] = destinations[1], destinations[0]
	saveSiteTestDestinations(t, destinations)
	dispatch.ingress <- batch
	for range burst {
		queueSiteRequestError(SiteNotificationEvent{Method: "POST", Route: "/v1/:model", RequestID: "request456", Status: 502, UpstreamStatus: http.StatusServiceUnavailable})
	}
	require.Len(t, dispatch.ingress, burst+1)
	close(dispatch.ingress)
	dispatch.spoolRequestErrors(dispatch.ingress)
	seen := make(map[string]bool)
	for {
		count, err := outbox.replay(t.Context(), func(_ context.Context, deliveries []model.SiteNotificationDelivery) error {
			for _, delivery := range deliveries {
				if delivery.RequestError {
					assert.Equal(t, "errors", delivery.DestinationID)
					assert.False(t, seen[delivery.ID])
					seen[delivery.ID] = true
				}
			}
			return nil
		})
		require.NoError(t, err)
		if count == 0 {
			break
		}
	}
	assert.Len(t, seen, burst+1)
}

func TestSiteNotificationOutboxReplay(t *testing.T) {
	path := filepath.Join(t.TempDir(), "outbox?.sqlite3")
	ctx := t.Context()
	outbox, err := openSiteNotificationOutbox(ctx, path, 2)
	require.NoError(t, err)
	info, err := os.Stat(path)
	require.NoError(t, err)
	assert.Equal(t, os.FileMode(0o600), info.Mode().Perm())

	now := time.Now().Unix()
	rows := []model.SiteNotificationDelivery{
		{ID: "first", DestinationID: "discord", Message: "announcement", CreatedAt: now - 1},
		{ID: "second", DestinationID: "telegram", Message: "relay error", RequestError: true, CreatedAt: now},
	}
	require.NoError(t, outbox.append(ctx, rows))
	overflow := []model.SiteNotificationDelivery{{ID: "overflow", CreatedAt: now}}
	require.ErrorIs(t, outbox.append(ctx, overflow), errSiteNotificationOutboxFull)
	uploadErr := errors.New("shared DB unavailable")
	_, err = outbox.replay(ctx, func(_ context.Context, deliveries []model.SiteNotificationDelivery) error {
		assert.Equal(t, rows, deliveries)
		return uploadErr
	})
	require.ErrorIs(t, err, uploadErr)
	require.NoError(t, outbox.db.Close())

	outbox, err = openSiteNotificationOutbox(ctx, path, 2)
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, outbox.db.Close()) })
	canceledCtx, cancel := context.WithCancel(ctx)
	_, err = outbox.replay(canceledCtx, func(_ context.Context, deliveries []model.SiteNotificationDelivery) error {
		assert.Equal(t, rows, deliveries)
		cancel() // The shared commit succeeded, but the local acknowledgement did not.
		return nil
	})
	cancel()
	require.ErrorIs(t, err, context.Canceled)
	count, err := outbox.replay(ctx, func(_ context.Context, deliveries []model.SiteNotificationDelivery) error {
		assert.Equal(t, rows, deliveries)
		return nil
	})
	require.NoError(t, err)
	assert.Equal(t, len(rows), count)
	pending, err := outbox.pending(ctx)
	require.NoError(t, err)
	assert.Empty(t, pending)
	require.NoError(t, outbox.append(ctx, rows))

	// Aging one row releases a slot even if shared SQL is unavailable.
	cutoff := time.Now().Add(-siteNotificationOutboxTTL).Unix()
	_, err = outbox.db.ExecContext(ctx, "UPDATE pending_site_notifications SET created_at = ? WHERE id = ?", cutoff, rows[0].ID)
	require.NoError(t, err)
	require.NoError(t, outbox.append(ctx, overflow))
	pending, err = outbox.pending(ctx)
	require.NoError(t, err)
	assert.Equal(t, []model.SiteNotificationDelivery{rows[1], overflow[0]}, pending)

	_, err = outbox.db.ExecContext(ctx, "UPDATE pending_site_notifications SET created_at = ?", cutoff)
	require.NoError(t, err)
	count, err = outbox.replay(ctx, func(context.Context, []model.SiteNotificationDelivery) error {
		t.Error("expired deliveries were uploaded")
		return nil
	})
	require.NoError(t, err)
	assert.Zero(t, count)
	pending, err = outbox.pending(ctx)
	require.NoError(t, err)
	assert.Empty(t, pending)
}

func TestSiteNotificationSharedDelivery(t *testing.T) {
	ctx := t.Context()
	db := model.DB // The service TestMain fixture uses a dedicated SQLite database.
	tables := []any{&model.SiteNotificationDelivery{}, &model.SystemInstance{}, &model.Option{}}
	require.NoError(t, db.AutoMigrate(tables...))
	// The model's private queue lock only needs its singleton primary key here.
	require.NoError(t, db.Exec("CREATE TABLE site_notification_queue_locks (id INTEGER PRIMARY KEY)").Error)
	t.Cleanup(func() {
		require.NoError(t, db.Migrator().DropTable("site_notification_queue_locks"))
		require.NoError(t, db.Migrator().DropTable(tables...))
	})

	destinations := []SiteNotificationDestination{{ID: "discord", Platform: "discord", Secret: siteTestWebhook, Enabled: true, Announcements: true}}
	body, err := common.Marshal(destinations)
	require.NoError(t, err)
	require.NoError(t, db.Create(&model.Option{Key: SiteNotificationOptionKey, Value: string(body)}).Error)
	messages := make(chan string, 8)
	var rejectSecondPart bool
	previousClient := siteNotificationClient
	siteNotificationClient = &http.Client{Transport: siteTestTransport(func(request *http.Request) (*http.Response, error) {
		var payload struct {
			Embeds []struct {
				Title       string `json:"title"`
				Description string `json:"description"`
			} `json:"embeds"`
		}
		if err := common.DecodeJson(request.Body, &payload); err != nil {
			return nil, err
		}
		var description strings.Builder
		for _, embed := range payload.Embeds {
			description.WriteString(embed.Description)
		}
		messages <- description.String()
		if rejectSecondPart && len(messages) == 2 {
			return &http.Response{StatusCode: http.StatusTooManyRequests, Body: http.NoBody}, nil
		}
		return &http.Response{StatusCode: http.StatusNoContent, Body: http.NoBody}, nil
	})}
	t.Cleanup(func() { siteNotificationClient = previousClient })

	outbox, err := openSiteNotificationOutbox(ctx, filepath.Join(t.TempDir(), "outbox.sqlite3"), 10)
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, outbox.db.Close()) })
	now := time.Now().Unix()
	masterInfo := map[string]any{"role": map[string]bool{"is_master": true}}
	setHeartbeat := func(lastSeen int64) {
		t.Helper()
		require.NoError(t, model.UpsertSystemInstance("site-test-master", masterInfo, now, lastSeen))
	}
	checkBatch := func(isMaster bool, expectedCount int) {
		t.Helper()
		count, err := deliverSiteNotificationBatch(ctx, isMaster)
		require.NoError(t, err)
		require.Equal(t, expectedCount, count)
	}
	delivery := model.SiteNotificationDelivery{ID: "first", DestinationID: "discord", Message: "while master is offline", CreatedAt: now}
	require.NoError(t, outbox.append(ctx, []model.SiteNotificationDelivery{delivery}))
	setHeartbeat(now - model.SystemInstanceStaleAfterSeconds - 1)
	checkBatch(false, 0) // Local-only rows must never be sent.
	assert.Empty(t, messages)

	// A failed heartbeat lookup must leave shared work unclaimed.
	count, err := outbox.replay(ctx, model.EnqueueSiteNotificationDeliveries)
	require.NoError(t, err)
	assert.Equal(t, 1, count)
	require.NoError(t, db.Migrator().DropTable(&model.SystemInstance{}))
	count, err = deliverSiteNotificationBatch(ctx, false)
	require.Error(t, err)
	assert.Zero(t, count)
	var first model.SiteNotificationDelivery
	require.NoError(t, db.Take(&first, "id = ?", delivery.ID).Error)
	assert.Zero(t, first.Attempts)
	assert.Empty(t, messages)
	require.NoError(t, db.AutoMigrate(&model.SystemInstance{}))
	setHeartbeat(now - model.SystemInstanceStaleAfterSeconds - 1)
	checkBatch(false, 1)
	require.Len(t, messages, 1)
	assert.Equal(t, delivery.Message, <-messages)

	// Replay the finished ID alongside a new row after the master recovers.
	next := model.SiteNotificationDelivery{ID: "second", DestinationID: "discord", Message: encodeSiteNotificationEvent(SiteNotificationEvent{Kind: SiteNotificationKindAnnouncement, Content: "after master recovery"}), CreatedAt: now}
	require.NoError(t, outbox.append(ctx, []model.SiteNotificationDelivery{delivery, next}))
	count, err = outbox.replay(ctx, model.EnqueueSiteNotificationDeliveries)
	require.NoError(t, err)
	assert.Equal(t, 2, count)
	setHeartbeat(time.Now().Unix())
	checkBatch(false, 0)
	assert.Empty(t, messages)
	checkBatch(true, 1)
	require.Len(t, messages, 1)
	assert.Equal(t, "after master recovery", <-messages)
	checkBatch(true, 0)
	assert.Empty(t, messages)

	// Upgrade-era request-error rows without a common-log source are retired.
	destinations[0].RequestErrors = true
	body, err = common.Marshal(destinations)
	require.NoError(t, err)
	require.NoError(t, db.Model(&model.Option{}).Where("key = ?", SiteNotificationOptionKey).Update("value", string(body)).Error)
	legacyError := model.SiteNotificationDelivery{ID: "legacy-error", DestinationID: "discord", Message: "Relay request error\nMethod: POST\nStatus: 502", RequestError: true, CreatedAt: now}
	require.NoError(t, outbox.append(ctx, []model.SiteNotificationDelivery{legacyError}))
	count, err = outbox.replay(ctx, model.EnqueueSiteNotificationDeliveries)
	require.NoError(t, err)
	assert.Equal(t, 1, count)
	checkBatch(true, 1)
	assert.Empty(t, messages)
	var finished model.SiteNotificationDelivery
	require.NoError(t, db.Take(&finished, "id = ?", legacyError.ID).Error)
	assert.NotZero(t, finished.FinishedAt)

	previousID := legacyError.ID
	for _, test := range []struct {
		id    string
		event SiteNotificationEvent
	}{
		{"old-structured", SiteNotificationEvent{Status: http.StatusBadGateway}},
		{"queued-unauthorized", SiteNotificationEvent{FromCommonLog: true, Status: http.StatusUnauthorized}},
		{"queued-mapped-unauthorized", SiteNotificationEvent{FromCommonLog: true, Status: http.StatusBadGateway, UpstreamStatus: http.StatusUnauthorized}},
	} {
		test.event.Kind = SiteNotificationKindRequestError
		delivery := model.SiteNotificationDelivery{
			ID: test.id, DestinationID: "discord", RequestError: true, CreatedAt: now,
			Message: encodeSiteNotificationEvent(test.event),
		}
		require.NoError(t, model.EnqueueSiteNotificationDeliveries(ctx, []model.SiteNotificationDelivery{delivery}))
		checkBatch(true, 0) // A prior request-error claim still enforces the shared cooldown.
		require.NoError(t, db.Model(&model.SiteNotificationDelivery{}).Where("id = ?", previousID).Update("claimed_at", now-31).Error)
		checkBatch(true, 1)
		assert.Empty(t, messages)
		var finished model.SiteNotificationDelivery
		require.NoError(t, db.Take(&finished, "id = ?", delivery.ID).Error)
		assert.NotZero(t, finished.FinishedAt)
		assert.Empty(t, finished.Message)
		previousID = delivery.ID
	}

	valid := model.SiteNotificationDelivery{
		ID: "queued-common-log", DestinationID: "discord", RequestError: true, CreatedAt: now,
		Message: encodeSiteNotificationEvent(SiteNotificationEvent{Kind: SiteNotificationKindRequestError, FromCommonLog: true, Status: http.StatusBadGateway}),
	}
	require.NoError(t, model.EnqueueSiteNotificationDeliveries(ctx, []model.SiteNotificationDelivery{valid}))
	require.NoError(t, db.Model(&model.SiteNotificationDelivery{}).Where("id = ?", previousID).Update("claimed_at", now-31).Error)
	checkBatch(true, 1)
	require.Len(t, messages, 1)
	<-messages

	// A failed later Discord part leaves the row retryable. The retry attempts all parts.
	destinations[0].Templates = map[string]SiteNotificationTemplate{
		SiteNotificationKindAnnouncement: {Body: "{{content}}{{content}}"},
	}
	body, err = common.Marshal(destinations)
	require.NoError(t, err)
	require.NoError(t, db.Model(&model.Option{}).Where("key = ?", SiteNotificationOptionKey).Update("value", string(body)).Error)
	content := strings.Repeat("abc", 1200)
	multipart := model.SiteNotificationDelivery{
		ID: "multipart", DestinationID: "discord", CreatedAt: now,
		Message: encodeSiteNotificationEvent(SiteNotificationEvent{Kind: SiteNotificationKindAnnouncement, Content: content}),
	}
	require.NoError(t, model.EnqueueSiteNotificationDeliveries(ctx, []model.SiteNotificationDelivery{multipart}))
	rejectSecondPart = true
	checkBatch(true, 1)
	require.Len(t, messages, 2)
	firstPart, secondPart := <-messages, <-messages
	assert.Equal(t, content+content, firstPart+secondPart)
	var retryDelivery model.SiteNotificationDelivery
	require.NoError(t, db.Take(&retryDelivery, "id = ?", multipart.ID).Error)
	assert.Zero(t, retryDelivery.FinishedAt)
	assert.Equal(t, multipart.Message, retryDelivery.Message)
	require.NoError(t, db.Model(&model.SiteNotificationDelivery{}).Where("id = ?", multipart.ID).Update("available_at", now).Error)
	rejectSecondPart = false
	checkBatch(true, 1)
	require.Len(t, messages, 2)
	assert.Equal(t, firstPart, <-messages)
	assert.Equal(t, secondPart, <-messages)
	require.NoError(t, db.Take(&retryDelivery, "id = ?", multipart.ID).Error)
	assert.NotZero(t, retryDelivery.FinishedAt)
}

func TestSiteNotificationDelivery(t *testing.T) {
	previous := siteNotificationClient
	t.Cleanup(func() { siteNotificationClient = previous })
	destinations := []SiteNotificationDestination{
		{ID: "discord", Platform: "discord", Secret: siteTestWebhook},
		{ID: "telegram", Platform: "telegram", Secret: siteTestToken, ChatID: "@channel_name"},
	}
	saveSiteTestDestinations(t, destinations)
	snapshot := SiteNotificationDestinations()
	snapshot[0].Secret = "changed"
	assert.Equal(t, siteTestWebhook, SiteNotificationDestinations()[0].Secret)

	var received map[string]any
	var discordDescriptions strings.Builder
	siteNotificationClient = &http.Client{Transport: siteTestTransport(func(request *http.Request) (*http.Response, error) {
		assert.Equal(t, http.MethodPost, request.Method)
		assert.Equal(t, "application/json", request.Header.Get("Content-Type"))
		require.NoError(t, common.DecodeJson(request.Body, &received))
		if request.URL.Host == "api.telegram.org" {
			assert.Equal(t, "/bot"+siteTestToken+"/sendMessage", request.URL.Path)
		} else {
			assert.Equal(t, "discord.com", request.URL.Host)
			for _, raw := range received["embeds"].([]any) {
				if description, ok := raw.(map[string]any)["description"].(string); ok {
					discordDescriptions.WriteString(description)
				}
			}
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`{"ok":true}`)), Header: make(http.Header)}, nil
	})}
	// Saved, disabled destinations must still be testable.
	require.NoError(t, SendSiteNotificationTest(context.Background(), "discord"))
	embeds := received["embeds"].([]any)
	require.Len(t, embeds, 1)
	assert.Equal(t, "Site notification test", embeds[0].(map[string]any)["title"])
	assert.Equal(t, "This is a test notification.", embeds[0].(map[string]any)["description"])
	assert.NotContains(t, received, "content")
	assert.Empty(t, received["allowed_mentions"].(map[string]any)["parse"])
	require.NoError(t, SendSiteNotificationTest(context.Background(), "telegram"))
	assert.Equal(t, "@channel_name", received["chat_id"])
	assert.Equal(t, "HTML", received["parse_mode"])
	assert.Equal(t, true, received["disable_web_page_preview"])
	assert.Equal(t, "<b>Site notification test</b>\n\nThis is a test notification.", received["text"])
	require.EqualError(t, SendSiteNotificationTest(context.Background(), "missing"), "Site notification destination not found")

	discordDescriptions.Reset()
	for _, destination := range destinations {
		content := strings.Repeat("😀", 5000)
		require.NoError(t, sendSiteNotification(context.Background(), destination, SiteNotificationEvent{Kind: SiteNotificationKindAnnouncement, Content: content}))
		if destination.Platform == "discord" {
			assert.Equal(t, content, discordDescriptions.String())
		} else {
			text := html.UnescapeString(strings.ReplaceAll(strings.ReplaceAll(received["text"].(string), "<b>", ""), "</b>", ""))
			assert.LessOrEqual(t, len(utf16.Encode([]rune(text))), siteNotificationBodyLimit)
			assert.GreaterOrEqual(t, len(utf16.Encode([]rune(text))), siteNotificationBodyLimit-1)
		}
	}

	for _, response := range []struct {
		status int
		body   string
	}{
		{302, "secret"}, {429, "secret"}, {200, `{"ok":false,"description":"secret"}`}, {200, "invalid secret"},
	} {
		siteNotificationClient.Transport = siteTestTransport(func(*http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: response.status, Body: io.NopCloser(strings.NewReader(response.body))}, nil
		})
		require.EqualError(t, SendSiteNotificationTest(context.Background(), "telegram"), "Site notification delivery failed")
	}
	siteNotificationClient.Transport = siteTestTransport(func(*http.Request) (*http.Response, error) { return nil, errors.New(siteTestToken) })
	require.EqualError(t, SendSiteNotificationTest(context.Background(), "telegram"), "Site notification delivery failed")
	assert.Equal(t, 10_000_000_000, int(previous.Timeout))
	assert.ErrorIs(t, previous.CheckRedirect(nil, nil), http.ErrUseLastResponse)
}

func TestSiteNotificationTemplates(t *testing.T) {
	event := SiteNotificationEvent{Kind: SiteNotificationKindAnnouncement, Content: "Published {{status}}"}
	first := SiteNotificationDestination{Templates: map[string]SiteNotificationTemplate{
		SiteNotificationKindAnnouncement: {Title: "First", Body: "A {{content}}"},
	}}
	second := SiteNotificationDestination{Templates: map[string]SiteNotificationTemplate{
		SiteNotificationKindAnnouncement: {Title: "Second", Body: "B {{content}}"},
	}}
	title, body := renderSiteNotification(first, event)
	assert.Equal(t, "First", title)
	assert.Equal(t, "A Published {{status}}", body)
	title, body = renderSiteNotification(second, event)
	assert.Equal(t, "Second", title)
	assert.Equal(t, "B Published {{status}}", body)

	for _, template := range []SiteNotificationTemplate{{}, {Title: " \n", Body: "{{request_id}}"}} {
		destination := SiteNotificationDestination{Templates: map[string]SiteNotificationTemplate{SiteNotificationKindAnnouncement: template}}
		title, body = renderSiteNotification(destination, event)
		assert.Equal(t, "Site announcement", title)
		assert.Equal(t, event.Content, body)
	}
	title, body = renderSiteNotification(SiteNotificationDestination{}, SiteNotificationEvent{Kind: SiteNotificationKindRequestError, Method: "POST", Route: "/v1/chat/completions", Status: 502})
	assert.Equal(t, "Relay request error", title)
	assert.Contains(t, body, "Method: POST\nRoute: /v1/chat/completions")
	assert.Contains(t, body, "Status: 502")

	for _, tc := range []struct {
		name     string
		kind     string
		template SiteNotificationTemplate
		want     string
	}{
		{"unknown variable", SiteNotificationKindTest, SiteNotificationTemplate{Title: "{{secret}}"}, "Unknown site notification template variable"},
		{"unknown body variable", SiteNotificationKindTest, SiteNotificationTemplate{Body: "{{unknown}}"}, "Unknown site notification template variable"},
		{"unterminated", SiteNotificationKindTest, SiteNotificationTemplate{Body: "{{content"}, "Invalid site notification template"},
		{"nested", SiteNotificationKindTest, SiteNotificationTemplate{Body: "{{{{content}}}}"}, "Invalid site notification template"},
		{"invalid kind", "other", SiteNotificationTemplate{}, "Invalid site notification template"},
		{"long title", SiteNotificationKindTest, SiteNotificationTemplate{Title: strings.Repeat("😀", 257)}, "Site notification template title is too long"},
		{"long body", SiteNotificationKindTest, SiteNotificationTemplate{Body: strings.Repeat("界", 4097)}, "Site notification template body is too long"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := PrepareSiteNotificationDestinations([]SiteNotificationDestination{{Name: "Discord", Platform: "discord", Secret: siteTestWebhook, Templates: map[string]SiteNotificationTemplate{tc.kind: tc.template}}}, nil)
			require.EqualError(t, err, tc.want)
		})
	}
	require.NoError(t, validateSiteNotificationTemplates(map[string]SiteNotificationTemplate{
		SiteNotificationKindTest:         {Title: strings.Repeat("😀", 256), Body: strings.Repeat("界", 4096)},
		SiteNotificationKindRequestError: {Body: "{{content}}{{method}}{{route}}{{request_id}}{{status}}{{channel_id}}{{channel_name}}{{upstream}}{{upstream_status}}{{upstream_type}}{{model}}{{error_code}}"},
	}))
}

func TestSiteNotificationEventEncoding(t *testing.T) {
	for _, content := range []string{strings.Repeat("😀界", 100_000), strings.Repeat("<>&\x00", 100_000)} {
		event := SiteNotificationEvent{Kind: SiteNotificationKindAnnouncement, Content: content}
		encoded := encodeSiteNotificationEvent(event)
		require.NotEmpty(t, encoded)
		assert.LessOrEqual(t, len(encoded), siteNotificationMessageMax)
		decoded := decodeSiteNotificationEvent(encoded, false)
		assert.Equal(t, event.Kind, decoded.Kind)
		assert.True(t, utf8.ValidString(decoded.Content))
		assert.True(t, strings.HasPrefix(content, decoded.Content))
		assert.LessOrEqual(t, len(utf16.Encode([]rune(decoded.Content))), siteNotificationBodyLimit)
	}
	for _, requestError := range []bool{false, true} {
		legacy := "legacy plaintext <b>message</b>"
		event := decodeSiteNotificationEvent(legacy, requestError)
		title, body := renderSiteNotification(SiteNotificationDestination{}, event)
		assert.NotEmpty(t, title)
		assert.Equal(t, legacy, body)
	}
	for _, message := range []string{siteNotificationEventPrefix + "broken", encodeSiteNotificationEvent(SiteNotificationEvent{Kind: SiteNotificationKindRequestError, Method: "POST"})} {
		assert.Equal(t, SiteNotificationEvent{Kind: SiteNotificationKindAnnouncement, Content: message}, decodeSiteNotificationEvent(message, false))
	}
}

func TestSiteNotificationEscapingAndUnicode(t *testing.T) {
	previous := siteNotificationClient
	t.Cleanup(func() { siteNotificationClient = previous })
	var payload map[string]any
	siteNotificationClient = &http.Client{Transport: siteTestTransport(func(request *http.Request) (*http.Response, error) {
		require.NoError(t, common.DecodeJson(request.Body, &payload))
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`{"ok":true}`))}, nil
	})}
	injection := `<b>unsafe</b> & <a href="https://evil.test">link</a> @everyone <@123> [click](https://evil.test)`
	for _, platform := range []string{"discord", "telegram"} {
		t.Run(platform, func(t *testing.T) {
			destination := SiteNotificationDestination{Platform: platform, Secret: siteTestWebhook}
			if platform == "telegram" {
				destination.Secret, destination.ChatID = siteTestToken, "12345"
			}
			destination.Templates = map[string]SiteNotificationTemplate{SiteNotificationKindAnnouncement: {Title: "{{content}}", Body: "{{content}}"}}
			require.NoError(t, sendSiteNotification(t.Context(), destination, SiteNotificationEvent{Kind: SiteNotificationKindAnnouncement, Content: injection}))
			if platform == "telegram" {
				escapedTelegram := strings.ReplaceAll(injection, "@everyone", "@\u200beveryone")
				escapedTelegram = strings.ReplaceAll(escapedTelegram, "@here", "@\u200bhere")
				assert.Equal(t, "<b>"+html.EscapeString(escapedTelegram)+"</b>\n\n"+html.EscapeString(escapedTelegram), payload["text"])
			} else {
				embed := payload["embeds"].([]any)[0].(map[string]any)
				for _, field := range []string{"title", "description"} {
					text := embed[field].(string)
					assert.NotContains(t, text, "@everyone")
					assert.NotContains(t, text, "<@123>")
					assert.NotContains(t, text, "](https://")
					assert.NotContains(t, text, "https://")
				}
				assert.Empty(t, payload["allowed_mentions"].(map[string]any)["parse"])
			}
			if platform == "telegram" {
				require.NoError(t, sendSiteNotification(t.Context(), destination, SiteNotificationEvent{Kind: SiteNotificationKindAnnouncement, Content: strings.Repeat("😀<&", 100_000)}))
				text := payload["text"].(string)
				text = strings.TrimPrefix(text, "<b>")
				text = strings.Replace(text, "</b>\n\n", "\n\n", 1)
				assert.Len(t, utf16.Encode([]rune(html.UnescapeString(text))), siteNotificationBodyLimit)
			}
		})
	}
}

func TestSiteNotificationTestEvents(t *testing.T) {
	previous := siteNotificationClient
	t.Cleanup(func() { siteNotificationClient = previous })
	destination := SiteNotificationDestination{ID: "disabled", Platform: "discord", Secret: siteTestWebhook, Templates: map[string]SiteNotificationTemplate{
		SiteNotificationKindTest:         {Title: "Test", Body: "{{content}}"},
		SiteNotificationKindAnnouncement: {Title: "Announcement", Body: "{{content}}"},
		SiteNotificationKindRequestError: {Title: "Error {{status}}", Body: "{{method}} {{route}} {{request_id}} {{channel_id}} {{channel_name}} {{upstream}} {{upstream_status}} {{upstream_type}} {{model}} {{error_code}}"},
	}}
	saveSiteTestDestinations(t, []SiteNotificationDestination{destination})
	var receivedTitle, receivedBody string
	calls := 0
	siteNotificationClient = &http.Client{Transport: siteTestTransport(func(request *http.Request) (*http.Response, error) {
		var payload struct {
			Embeds []struct {
				Title       string
				Description string
			}
		}
		require.NoError(t, common.DecodeJson(request.Body, &payload))
		require.Len(t, payload.Embeds, 1)
		receivedTitle, receivedBody = payload.Embeds[0].Title, payload.Embeds[0].Description
		calls++
		return &http.Response{StatusCode: http.StatusNoContent, Body: http.NoBody}, nil
	})}
	for _, tc := range []struct{ kind, title, body string }{
		{"", "Test", "This is a test notification."},
		{SiteNotificationKindTest, "Test", "This is a test notification."},
		{SiteNotificationKindAnnouncement, "Announcement", "This is a sample site announcement."},
		{SiteNotificationKindRequestError, "Error 502", "POST /v1/chat/completions example-request-id 1 Example channel Example provider 503 server_error example-model upstream_error"},
	} {
		require.NoError(t, SendSiteNotificationTest(t.Context(), destination.ID, tc.kind))
		assert.Equal(t, tc.title, receivedTitle)
		assert.Equal(t, tc.body, receivedBody)
	}
	assert.Equal(t, 4, calls)
	require.EqualError(t, SendSiteNotificationTest(t.Context(), destination.ID, "invalid"), "Invalid site notification test event")
	require.EqualError(t, SendSiteNotificationTest(t.Context(), destination.ID, "test", "announcement"), "Invalid site notification test event")
	assert.Equal(t, 4, calls)
}
