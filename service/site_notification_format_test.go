package service

import (
	"slices"
	"strings"
	"testing"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSiteNotificationDiscordDefaultRequestError(t *testing.T) {
	event := SiteNotificationEvent{
		Kind: SiteNotificationKindRequestError, Method: "POST", Route: "/v1/chat/completions",
		Status: 502, UpstreamStatus: 503, ErrorCode: "upstream_error",
		ChannelID: 42, ChannelName: "Example @everyone", Model: "example-model", RequestID: "req-123",
	}
	destination := SiteNotificationDestination{Platform: "discord", Templates: map[string]SiteNotificationTemplate{
		SiteNotificationKindRequestError: {Title: "Error {{status}}", Body: "{{upstream_type}}"},
	}}
	payloads := slices.Collect(renderSiteNotificationPayloads(destination, event))
	require.Len(t, payloads, 1)
	payload := payloads[0].(siteNotificationDiscordPayload)
	require.Len(t, payload.Embeds, 1)
	embed := payload.Embeds[0]
	assert.Equal(t, "Error 502", embed.Title)
	assert.Empty(t, embed.Description)
	assert.NotZero(t, embed.Color)
	assert.Equal(t, []siteNotificationDiscordField{
		{Name: "請求", Value: "POST /v1/chat/completions"},
		{Name: "狀態碼", Value: "502", Inline: true},
		{Name: "上游狀態碼", Value: "503", Inline: true},
		{Name: "錯誤代碼", Value: "upstream_error", Inline: true},
		{Name: "渠道", Value: "Example @\u200beveryone · 42", Inline: true},
		{Name: "模型", Value: "example-model"},
		{Name: "請求 ID", Value: "req-123"},
	}, embed.Fields)

	destination.Templates[SiteNotificationKindRequestError] = SiteNotificationTemplate{Body: "{{method}} on {{route}}"}
	payloads = slices.Collect(renderSiteNotificationPayloads(destination, event))
	embed = payloads[0].(siteNotificationDiscordPayload).Embeds[0]
	assert.Empty(t, embed.Fields)
	assert.Equal(t, "POST on /v1/chat/completions", embed.Description)

	destination.Templates = nil
	event.Content = "Legacy relay error body"
	payloads = slices.Collect(renderSiteNotificationPayloads(destination, event))
	embed = payloads[0].(siteNotificationDiscordPayload).Embeds[0]
	assert.Empty(t, embed.Fields)
	assert.Equal(t, event.Content, embed.Description)
}

func TestSiteNotificationDiscordPlainTextRequestError(t *testing.T) {
	useEmbeds := false
	destination := SiteNotificationDestination{Platform: "discord", UseEmbeds: &useEmbeds}
	event := SiteNotificationEvent{
		Kind: SiteNotificationKindRequestError, Method: "POST", Route: "/v1/chat/completions",
		Status: 502, UpstreamStatus: 503, ErrorCode: "upstream_error", RequestID: "req-123",
	}
	payloads := slices.Collect(renderSiteNotificationPayloads(destination, event))
	require.Len(t, payloads, 1)
	payload := payloads[0].(siteNotificationDiscordPayload)
	assert.Empty(t, payload.Embeds)
	assert.Equal(t, []string{}, payload.AllowedMentions.Parse)
	assert.Equal(t, "API 請求錯誤 · 請求: POST /v1/chat/completions · 狀態碼: 502 · 上游狀態碼: 503 · 錯誤代碼: upstream_error · 請求 ID: req-123", payload.Content)
}

func TestSiteNotificationDiscordPlainTextSplitsLongNotices(t *testing.T) {
	useEmbeds := false
	destination := SiteNotificationDestination{Platform: "discord", UseEmbeds: &useEmbeds}
	event := SiteNotificationEvent{Kind: SiteNotificationKindAnnouncement, Content: strings.Repeat("a", 2100)}
	payloads := slices.Collect(renderSiteNotificationPayloads(destination, event))
	require.Len(t, payloads, 2)
	var content strings.Builder
	for _, raw := range payloads {
		payload := raw.(siteNotificationDiscordPayload)
		assert.Empty(t, payload.Embeds)
		assert.LessOrEqual(t, len(utf16.Encode([]rune(payload.Content))), 2000)
		content.WriteString(payload.Content)
	}
	assert.Equal(t, "站點公告 · "+event.Content, content.String())
}

func TestSiteNotificationDiscordPayloadLimits(t *testing.T) {
	for _, tc := range []struct {
		name         string
		title        string
		body         string
		wantRequests int
	}{
		{"multiple embeds", "Announcement", strings.Repeat("😀", 2500), 1},
		{"request length limit", "Announcement", strings.Repeat("😀<", 4000), 3},
		{"embed count limit", strings.Repeat("😀a", 900), strings.Repeat("界<&😀", 1000), 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			destination := SiteNotificationDestination{Platform: "discord", Templates: map[string]SiteNotificationTemplate{
				SiteNotificationKindAnnouncement: {Title: "{{content}}", Body: "{{model}}"},
			}}
			event := SiteNotificationEvent{Kind: SiteNotificationKindAnnouncement, Content: tc.title, Model: tc.body}
			payloads := slices.Collect(renderSiteNotificationPayloads(destination, event))
			require.Len(t, payloads, tc.wantRequests)
			var title, body strings.Builder
			for _, raw := range payloads {
				payload := raw.(siteNotificationDiscordPayload)
				assert.Equal(t, []string{}, payload.AllowedMentions.Parse)
				require.NotEmpty(t, payload.Embeds)
				assert.LessOrEqual(t, len(payload.Embeds), 10)
				units := 0
				for _, embed := range payload.Embeds {
					assert.True(t, utf8.ValidString(embed.Title) && utf8.ValidString(embed.Description))
					titleUnits := len(utf16.Encode([]rune(embed.Title)))
					bodyUnits := len(utf16.Encode([]rune(embed.Description)))
					assert.LessOrEqual(t, titleUnits, siteNotificationTitleLimit)
					assert.LessOrEqual(t, bodyUnits, siteNotificationBodyLimit)
					units += titleUnits + bodyUnits
					title.WriteString(embed.Title)
					body.WriteString(embed.Description)
				}
				assert.LessOrEqual(t, units, 6000)
			}
			assert.Equal(t, tc.title, title.String())
			assert.Equal(t, tc.body, body.String())
		})
	}
}
