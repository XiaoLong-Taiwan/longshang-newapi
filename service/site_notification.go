package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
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
	siteNotificationDispatch struct {
		sync.Mutex
		once      sync.Once
		queues    [siteNotificationMaxDestinations]chan siteNotificationJob
		ids       [siteNotificationMaxDestinations]string
		lastError [siteNotificationMaxDestinations]time.Time
	}
)

type SiteNotificationDestination struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Platform      string `json:"platform"`
	Enabled       bool   `json:"enabled"`
	Announcements bool   `json:"announcements"`
	RequestErrors bool   `json:"request_errors"`
	Secret        string `json:"secret,omitempty"`
	ChatID        string `json:"chat_id,omitempty"`
	HasSecret     bool   `json:"has_secret,omitempty"`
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

func SendSiteNotificationTest(ctx context.Context, id string) error {
	for _, destination := range SiteNotificationDestinations() {
		if destination.ID == id {
			return sendSiteNotification(ctx, destination, "Site notification test")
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

func sendSiteNotification(ctx context.Context, destination SiteNotificationDestination, text string) error {
	if validateSiteNotificationDestination(destination) != nil {
		return errors.New("Site notification delivery failed")
	}
	endpoint := destination.Secret
	var payload any
	if destination.Platform == "discord" {
		payload = struct {
			Content         string `json:"content"`
			AllowedMentions struct {
				Parse []string `json:"parse"`
			} `json:"allowed_mentions"`
		}{Content: truncateSiteNotification(text, 2000), AllowedMentions: struct {
			Parse []string `json:"parse"`
		}{Parse: []string{}}}
	} else {
		endpoint = "https://api.telegram.org/bot" + destination.Secret + "/sendMessage"
		payload = struct {
			ChatID string `json:"chat_id"`
			Text   string `json:"text"`
		}{ChatID: destination.ChatID, Text: truncateSiteNotification(text, 4096)}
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

type siteNotificationJob struct {
	id           string
	messages     []string
	requestError bool
}

func QueueSiteAnnouncements(texts []string) {
	var messages []string
	for _, text := range texts {
		if text = strings.TrimSpace(text); text != "" {
			messages = append(messages, truncateSiteNotification(text, 4096))
		}
	}
	if len(messages) > 0 {
		queueSiteNotification(messages, false)
	}
}

func QueueSiteRequestError(method, route, requestID string, status int) {
	// The caller supplies a route template, never a raw URL or request body.
	fields := []*string{&method, &route, &requestID}
	limits := []int{16, 200, 100}
	for i, field := range fields {
		*field = truncateSiteNotification(strings.Map(func(r rune) rune {
			if unicode.IsControl(r) {
				return -1
			}
			return r
		}, truncateSiteNotification(*field, limits[i])), limits[i])
	}
	text := fmt.Sprintf("Relay request error\nMethod: %s\nRoute: %s\nRequest ID: %s\nStatus: %d", method, route, requestID, status)
	queueSiteNotification([]string{text}, true)
}

func queueSiteNotification(messages []string, requestError bool) {
	destinations := SiteNotificationDestinations()
	if len(destinations) == 0 {
		return
	}
	siteNotificationDispatch.once.Do(func() {
		for i := range siteNotificationDispatch.queues {
			queue := make(chan siteNotificationJob, 8)
			siteNotificationDispatch.queues[i] = queue
			go runSiteNotificationWorker(queue)
		}
	})
	siteNotificationDispatch.Lock()
	defer siteNotificationDispatch.Unlock()
	active := make(map[string]bool, len(destinations))
	for _, destination := range destinations {
		active[destination.ID] = true
	}
	for i, id := range siteNotificationDispatch.ids {
		if !active[id] {
			siteNotificationDispatch.ids[i] = ""
			siteNotificationDispatch.lastError[i] = time.Time{}
		}
	}
	for _, destination := range destinations {
		i := 0
		for slot, id := range siteNotificationDispatch.ids {
			if id == destination.ID {
				i = slot
				break
			}
			if id == "" {
				i = slot
			}
		}
		siteNotificationDispatch.ids[i] = destination.ID
		if !destination.Enabled || (requestError && !destination.RequestErrors) || (!requestError && !destination.Announcements) {
			continue
		}
		now := time.Now()
		if requestError && now.Sub(siteNotificationDispatch.lastError[i]) < 30*time.Second {
			continue
		}
		select {
		case siteNotificationDispatch.queues[i] <- siteNotificationJob{id: destination.ID, messages: messages, requestError: requestError}:
			if requestError {
				siteNotificationDispatch.lastError[i] = now
			}
		default:
		}
	}
}

func runSiteNotificationWorker(queue <-chan siteNotificationJob) {
	for job := range queue {
		for _, destination := range SiteNotificationDestinations() {
			if destination.ID != job.id || !destination.Enabled || (job.requestError && !destination.RequestErrors) || (!job.requestError && !destination.Announcements) {
				continue
			}
			for _, text := range job.messages {
				if err := sendSiteNotification(context.Background(), destination, text); err != nil {
					common.SysError(common.LogText("Site notification delivery failed for destination %s", destination.ID))
				}
			}
			break
		}
	}
}
