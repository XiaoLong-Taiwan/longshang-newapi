package service

import (
	"bytes"
	"context"
	"errors"
	"html"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

const SiteNotificationOptionKey = "SiteNotificationSecret"

const siteNotificationMaxDestinations = 30

var (
	siteDiscordPath        = regexp.MustCompile(`^/api(?:/v[0-9]{1,2})?/webhooks/[0-9]{1,20}/[A-Za-z0-9_-]{20,200}$`)
	siteTelegramToken      = regexp.MustCompile(`^[0-9]{5,20}:[A-Za-z0-9_-]{35}$`)
	siteTelegramChat       = regexp.MustCompile(`^(?:-?[1-9][0-9]{0,19}|@[A-Za-z][A-Za-z0-9_]{4,31})$`)
	siteNotificationClient = &http.Client{
		Timeout:       10 * time.Second,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse },
	}
)

type SiteNotificationDestination struct {
	ID            string                              `json:"id"`
	Name          string                              `json:"name"`
	Platform      string                              `json:"platform"`
	Enabled       bool                                `json:"enabled"`
	Announcements bool                                `json:"announcements"`
	RequestErrors bool                                `json:"request_errors"`
	Secret        string                              `json:"secret,omitempty"`
	ChatID        string                              `json:"chat_id,omitempty"`
	HasSecret     bool                                `json:"has_secret,omitempty"`
	Templates     map[string]SiteNotificationTemplate `json:"templates,omitempty"`
}

// SiteNotificationDestinations returns an independent snapshot containing saved secrets.
func SiteNotificationDestinations() []SiteNotificationDestination {
	common.OptionMapRWMutex.RLock()
	raw := common.OptionMap[SiteNotificationOptionKey]
	common.OptionMapRWMutex.RUnlock()
	var destinations []SiteNotificationDestination
	if common.UnmarshalJsonStr(raw, &destinations) != nil || len(destinations) > siteNotificationMaxDestinations {
		return nil
	}
	return destinations
}

func PrepareSiteNotificationDestinations(input, current []SiteNotificationDestination) ([]SiteNotificationDestination, error) {
	if len(input) > siteNotificationMaxDestinations {
		return nil, errors.New("Too many site notification destinations")
	}
	stored := make(map[string]SiteNotificationDestination, len(current))
	for _, destination := range current {
		stored[destination.ID] = destination
	}
	seen := make(map[string]bool, len(input))
	prepared := make([]SiteNotificationDestination, 0, len(input))
	for _, destination := range input {
		destination.ID = strings.TrimSpace(destination.ID)
		destination.Name = strings.TrimSpace(destination.Name)
		destination.Platform = strings.TrimSpace(destination.Platform)
		destination.Secret = strings.TrimSpace(destination.Secret)
		destination.ChatID = strings.TrimSpace(destination.ChatID)
		if destination.ID == "" {
			destination.ID = common.GetUUID()
		} else if _, exists := stored[destination.ID]; !exists {
			return nil, errors.New("Unknown site notification destination")
		}
		if seen[destination.ID] {
			return nil, errors.New("Duplicate site notification destination ID")
		}
		seen[destination.ID] = true
		if destination.Name == "" || utf8.RuneCountInString(destination.Name) > 100 || len(destination.ID) > 100 {
			return nil, errors.New("Invalid site notification destination name or ID")
		}
		if destination.Secret == "" && stored[destination.ID].Platform == destination.Platform {
			destination.Secret = stored[destination.ID].Secret
		}
		if err := validateSiteNotificationDestination(destination); err != nil {
			return nil, err
		}
		if err := validateSiteNotificationTemplates(destination.Templates); err != nil {
			return nil, err
		}
		destination.HasSecret = destination.Secret != ""
		prepared = append(prepared, destination)
	}
	return prepared, nil
}

func validateSiteNotificationDestination(destination SiteNotificationDestination) error {
	switch destination.Platform {
	case "discord":
		u, err := url.Parse(destination.Secret)
		if err != nil || u.Scheme != "https" || u.Host != "discord.com" || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || u.RawPath != "" || !siteDiscordPath.MatchString(u.Path) || strings.Contains(destination.Secret, "#") {
			return errors.New("Invalid Discord webhook URL")
		}
		if destination.ChatID != "" {
			return errors.New("Discord destinations cannot have a chat ID")
		}
	case "telegram":
		if !siteTelegramToken.MatchString(destination.Secret) {
			return errors.New("Invalid Telegram bot token")
		}
		if !siteTelegramChat.MatchString(destination.ChatID) {
			return errors.New("Invalid Telegram chat ID")
		}
	default:
		return errors.New("Invalid site notification platform")
	}
	return nil
}

func SendSiteNotificationTest(ctx context.Context, id string, kinds ...string) error {
	kind := SiteNotificationKindTest
	if len(kinds) > 1 {
		return errors.New(invalidSiteNotificationEventKind)
	}
	if len(kinds) == 1 && kinds[0] != "" {
		kind = kinds[0]
	}
	event := SiteNotificationEvent{Kind: kind}
	switch kind {
	case SiteNotificationKindTest:
		event.Content = "This is a test notification."
	case SiteNotificationKindAnnouncement:
		event.Content = "This is a sample site announcement."
	case SiteNotificationKindRequestError:
		event.Method, event.Route, event.RequestID = "POST", "/v1/chat/completions", "example-request-id"
		event.Status, event.ChannelID, event.ChannelName = 502, 1, "Example channel"
		event.Upstream, event.UpstreamStatus, event.UpstreamType = "Example provider", 503, "server_error"
		event.Model, event.ErrorCode = "example-model", "upstream_error"
	default:
		return errors.New(invalidSiteNotificationEventKind)
	}
	for _, destination := range SiteNotificationDestinations() {
		if destination.ID == id {
			return sendSiteNotification(ctx, destination, event)
		}
	}
	return errors.New("Site notification destination not found")
}

// truncateSiteNotification counts UTF-16 units to also respect Discord's limit.
func truncateSiteNotification(text string, limit int) string {
	var result strings.Builder
	for _, character := range text {
		units := 1
		if character > 0xffff {
			units = 2
		}
		if limit < units {
			break
		}
		result.WriteRune(character)
		limit -= units
	}
	return result.String()
}

func sendSiteNotification(ctx context.Context, destination SiteNotificationDestination, event SiteNotificationEvent) error {
	if validateSiteNotificationDestination(destination) != nil {
		return errors.New("Site notification delivery failed")
	}
	title, text := renderSiteNotification(destination, event)
	endpoint := destination.Secret
	var payload any
	if destination.Platform == "discord" {
		type embed struct {
			Title       string `json:"title"`
			Description string `json:"description"`
		}
		type allowedMentions struct {
			Parse []string `json:"parse"`
		}
		payload = struct {
			Embeds          []embed         `json:"embeds"`
			AllowedMentions allowedMentions `json:"allowed_mentions"`
		}{
			Embeds: []embed{{
				Title:       truncateSiteNotification(escapeSiteNotificationDiscord(title), siteNotificationTitleLimit),
				Description: truncateSiteNotification(escapeSiteNotificationDiscord(text), siteNotificationBodyLimit),
			}},
			AllowedMentions: allowedMentions{Parse: []string{}},
		}
	} else {
		endpoint = "https://api.telegram.org/bot" + destination.Secret + "/sendMessage"
		title = truncateSiteNotification(title, siteNotificationTitleLimit)
		text = truncateSiteNotification(text, siteNotificationBodyLimit-len(utf16.Encode([]rune(title)))-2)
		payload = struct {
			ChatID                string `json:"chat_id"`
			Text                  string `json:"text"`
			ParseMode             string `json:"parse_mode"`
			DisableWebPagePreview bool   `json:"disable_web_page_preview"`
		}{
			ChatID:                destination.ChatID,
			Text:                  "<b>" + html.EscapeString(title) + "</b>\n\n" + html.EscapeString(text),
			ParseMode:             "HTML",
			DisableWebPagePreview: true,
		}
	}
	body, err := common.Marshal(payload)
	if err != nil {
		return errors.New("Site notification delivery failed")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return errors.New("Site notification delivery failed")
	}
	req.Header.Set("Content-Type", "application/json")
	response, err := siteNotificationClient.Do(req)
	if err != nil {
		return errors.New("Site notification delivery failed")
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return errors.New("Site notification delivery failed")
	}
	if destination.Platform == "telegram" {
		var result struct {
			OK bool `json:"ok"`
		}
		if common.DecodeJson(http.MaxBytesReader(nil, response.Body, 64*1024), &result) != nil || !result.OK {
			return errors.New("Site notification delivery failed")
		}
	}
	return nil
}

func (destination SiteNotificationDestination) accepts(requestError bool) bool {
	if requestError {
		return destination.Enabled && destination.RequestErrors
	}
	return destination.Enabled && destination.Announcements
}

func QueueSiteAnnouncements(texts []string) {
	var messages []string
	for _, text := range texts {
		if text = strings.TrimSpace(text); text != "" {
			if message := encodeSiteNotificationEvent(SiteNotificationEvent{Kind: SiteNotificationKindAnnouncement, Content: text}); message != "" {
				messages = append(messages, message)
			}
		}
	}
	if len(messages) > 0 {
		queueSiteNotification(messages, false)
	}
}

func QueueSiteRequestError(event SiteNotificationEvent) {
	event.Kind = SiteNotificationKindRequestError
	event.Content = ""
	if message := encodeSiteNotificationEvent(boundSiteNotificationMetadata(event)); message != "" {
		queueSiteNotification([]string{message}, true)
	}
}

func queueSiteNotification(messages []string, requestError bool) {
	dispatch := siteNotificationDispatch.Load()
	if dispatch == nil {
		return
	}
	destinations := SiteNotificationDestinations()
	if len(destinations) == 0 {
		return
	}
	now := time.Now()
	if requestError {
		dispatch.mu.Lock()
		defer dispatch.mu.Unlock()
		for id, last := range dispatch.lastError {
			if now.Sub(last) >= siteNotificationErrorWindow {
				delete(dispatch.lastError, id)
			}
		}
	}
	var deliveries []model.SiteNotificationDelivery
	for _, destination := range destinations {
		if !destination.accepts(requestError) || (requestError && now.Sub(dispatch.lastError[destination.ID]) < siteNotificationErrorWindow) {
			continue
		}
		for _, text := range messages {
			deliveries = append(deliveries, model.SiteNotificationDelivery{
				ID:            common.GetUUID(),
				DestinationID: destination.ID,
				Message:       text,
				RequestError:  requestError,
				CreatedAt:     now.Unix(),
			})
		}
	}
	if len(deliveries) == 0 {
		return
	}
	if !requestError {
		dispatch.mu.Lock()
		if dispatch.ingress == nil {
			dispatch.mu.Unlock()
			return
		}
		dispatch.writes.Add(1)
		dispatch.mu.Unlock()
		defer dispatch.writes.Done()
		dispatch.persist(deliveries)
		return
	}
	if dispatch.ingress == nil {
		return
	}
	select {
	case dispatch.ingress <- deliveries:
		for _, delivery := range deliveries {
			dispatch.lastError[delivery.DestinationID] = now
		}
	default:
		if time.Since(dispatch.lastOverflow) >= time.Minute {
			dispatch.lastOverflow = now
			common.SysError(common.LogText("site notification ingress is full; incoming request error deliveries were dropped"))
		}
	}
}
