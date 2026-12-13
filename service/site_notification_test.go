package service

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf16"

	"github.com/QuantumNous/new-api/common"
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
	// Hold jobs in bounded channels so overflow and throttling are deterministic.
	siteNotificationDispatch.once.Do(func() {
		for i := range siteNotificationDispatch.queues {
			siteNotificationDispatch.queues[i] = make(chan siteNotificationJob, 8)
		}
	})
	t.Cleanup(func() {
		for _, queue := range siteNotificationDispatch.queues {
			close(queue)
		}
		siteNotificationDispatch.once = sync.Once{}
		siteNotificationDispatch.ids = [siteNotificationMaxDestinations]string{}
		siteNotificationDispatch.lastError = [siteNotificationMaxDestinations]time.Time{}
	})
	destinations := []SiteNotificationDestination{
		{ID: "announcements", Enabled: true, Announcements: true},
		{ID: "errors", Enabled: true, RequestErrors: true},
		{ID: "disabled", Announcements: true, RequestErrors: true},
	}
	saveSiteTestDestinations(t, destinations)
	for range 10 {
		QueueSiteAnnouncements([]string{"first announcement", "second announcement"})
	}
	QueueSiteRequestError("POST\n", "/v1/:model", "request\n123", 502)
	QueueSiteRequestError("POST", "/v1/:model", "request456", 502)
	for i, id := range siteNotificationDispatch.ids {
		switch id {
		case "announcements":
			require.Len(t, siteNotificationDispatch.queues[i], 8)
			job := <-siteNotificationDispatch.queues[i]
			assert.Equal(t, []string{"first announcement", "second announcement"}, job.messages)
		case "errors":
			require.Len(t, siteNotificationDispatch.queues[i], 1)
			job := <-siteNotificationDispatch.queues[i]
			assert.Equal(t, []string{"Relay request error\nMethod: POST\nRoute: /v1/:model\nRequest ID: request123\nStatus: 502"}, job.messages)
			// Reordering saved destinations must preserve the destination cooldown.
			destinations[0], destinations[1] = destinations[1], destinations[0]
			saveSiteTestDestinations(t, destinations)
			QueueSiteRequestError("POST", "/v1/:model", "request789", 502)
			assert.Empty(t, siteNotificationDispatch.queues[i])
		case "disabled":
			assert.Empty(t, siteNotificationDispatch.queues[i])
		}
	}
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
	siteNotificationClient = &http.Client{Transport: siteTestTransport(func(request *http.Request) (*http.Response, error) {
		assert.Equal(t, http.MethodPost, request.Method)
		assert.Equal(t, "application/json", request.Header.Get("Content-Type"))
		require.NoError(t, common.DecodeJson(request.Body, &received))
		if request.URL.Host == "api.telegram.org" {
			assert.Equal(t, "/bot"+siteTestToken+"/sendMessage", request.URL.Path)
		} else {
			assert.Equal(t, "discord.com", request.URL.Host)
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`{"ok":true}`)), Header: make(http.Header)}, nil
	})}
	// Saved, disabled destinations must still be testable.
	require.NoError(t, SendSiteNotificationTest(context.Background(), "discord"))
	assert.Equal(t, "Site notification test", received["content"])
	assert.Empty(t, received["allowed_mentions"].(map[string]any)["parse"])
	require.NoError(t, SendSiteNotificationTest(context.Background(), "telegram"))
	assert.Equal(t, "@channel_name", received["chat_id"])
	require.EqualError(t, SendSiteNotificationTest(context.Background(), "missing"), "Site notification destination not found")

	for i, destination := range destinations {
		require.NoError(t, sendSiteNotification(context.Background(), destination, strings.Repeat("😀", 5000)))
		field, limit := "content", 2000
		if i == 1 {
			field, limit = "text", 4096
		}
		assert.Len(t, utf16.Encode([]rune(received[field].(string))), limit)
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
