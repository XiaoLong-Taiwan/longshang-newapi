package service

import (
	"errors"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
)

const (
	SiteNotificationKindAnnouncement = "announcement"
	SiteNotificationKindRequestError = "request_error"
	SiteNotificationKindTest         = "test"

	siteNotificationTitleLimit  = 256
	siteNotificationBodyLimit   = 4096
	siteNotificationMessageMax  = 16 * 1024
	siteNotificationEventPrefix = "\x1esite-notification:v1:"

	invalidSiteNotificationEventKind = "Invalid site notification test event"
)

var (
	siteNotificationPlaceholder    = regexp.MustCompile(`(?s)\{\{.*?(?:\}\}|$)`)
	siteNotificationVariableName   = regexp.MustCompile(`^[a-z_][a-z0-9_]*$`)
	siteNotificationDiscordLink    = regexp.MustCompile(`(?i)\]\s*\(|(?:https?|ftp)://|www\.`)
	siteNotificationDiscordMention = regexp.MustCompile(`(?i)<(?:[@#:/]|[a-z]+:)|@(?:everyone|here)\b`)
)

type SiteNotificationTemplate struct {
	Title string `json:"title,omitempty"`
	Body  string `json:"body,omitempty"`
}

type SiteNotificationEvent struct {
	Kind           string `json:"kind"`
	Content        string `json:"content,omitempty"`
	Method         string `json:"method,omitempty"`
	Route          string `json:"route,omitempty"`
	RequestID      string `json:"request_id,omitempty"`
	Status         int    `json:"status,omitempty"`
	ChannelID      int    `json:"channel_id,omitempty"`
	ChannelName    string `json:"channel_name,omitempty"`
	Upstream       string `json:"upstream,omitempty"`
	Model          string `json:"model,omitempty"`
	ErrorCode      string `json:"error_code,omitempty"`
	UpstreamStatus int    `json:"upstream_status,omitempty"`
	UpstreamType   string `json:"upstream_type,omitempty"`
	FromCommonLog  bool   `json:"from_common_log,omitempty"`
}

func validateSiteNotificationTemplates(templates map[string]SiteNotificationTemplate) error {
	if len(templates) > 3 {
		return errors.New("Invalid site notification template")
	}
	values := (SiteNotificationEvent{}).templateValues()
	for kind, template := range templates {
		switch kind {
		case SiteNotificationKindAnnouncement, SiteNotificationKindRequestError, SiteNotificationKindTest:
		default:
			return errors.New("Invalid site notification template")
		}
		if utf8.RuneCountInString(template.Title) > siteNotificationTitleLimit {
			return errors.New("Site notification template title is too long")
		}
		if utf8.RuneCountInString(template.Body) > siteNotificationBodyLimit {
			return errors.New("Site notification template body is too long")
		}
		for _, text := range []string{template.Title, template.Body} {
			for _, placeholder := range siteNotificationPlaceholder.FindAllString(text, -1) {
				key, closed := strings.CutSuffix(placeholder[2:], "}}")
				if !closed || !siteNotificationVariableName.MatchString(key) {
					return errors.New("Invalid site notification template")
				}
				if _, valid := values[key]; !valid {
					return errors.New("Unknown site notification template variable")
				}
			}
		}
	}
	return nil
}

func (event SiteNotificationEvent) templateValues() map[string]string {
	number := func(value int) string {
		if value == 0 {
			return ""
		}
		return strconv.Itoa(value)
	}
	return map[string]string{
		"content":         event.Content,
		"method":          event.Method,
		"route":           event.Route,
		"request_id":      event.RequestID,
		"status":          number(event.Status),
		"channel_id":      number(event.ChannelID),
		"channel_name":    event.ChannelName,
		"upstream":        event.Upstream,
		"upstream_status": number(event.UpstreamStatus),
		"upstream_type":   event.UpstreamType,
		"model":           event.Model,
		"error_code":      event.ErrorCode,
	}
}

func renderSiteNotification(destination SiteNotificationDestination, event SiteNotificationEvent) (title, body string) {
	title, body, _ = renderSiteNotificationTemplate(destination, event)
	return title, body
}

func renderSiteNotificationTemplate(destination SiteNotificationDestination, event SiteNotificationEvent) (title, body string, defaultBody bool) {
	event.Content = strings.ReplaceAll(event.Content, "@everyone", "@\u200beveryone")
	event.Content = strings.ReplaceAll(event.Content, "@here", "@\u200bhere")
	var defaults SiteNotificationTemplate
	switch event.Kind {
	case SiteNotificationKindAnnouncement:
		defaults = SiteNotificationTemplate{Title: "Site announcement", Body: "{{content}}"}
	case SiteNotificationKindRequestError:
		defaults = SiteNotificationTemplate{Title: "Relay request error", Body: `Method: {{method}}
Route: {{route}}
Request ID: {{request_id}}
Status: {{status}}
Channel ID: {{channel_id}}
Channel name: {{channel_name}}
Upstream: {{upstream}}
Upstream status: {{upstream_status}}
Upstream type: {{upstream_type}}
Model: {{model}}
Error code: {{error_code}}`}
		if event.Content != "" { // Previously queued request errors already contain the formatted body.
			defaults.Body = "{{content}}"
		}
	case SiteNotificationKindTest:
		defaults = SiteNotificationTemplate{Title: "Site notification test", Body: "{{content}}"}
	}
	values := event.templateValues()
	render := func(text string) string {
		return siteNotificationPlaceholder.ReplaceAllStringFunc(text, func(placeholder string) string {
			key, _ := strings.CutSuffix(placeholder[2:], "}}")
			return values[key]
		})
	}
	template := destination.Templates[event.Kind]
	title, body = render(template.Title), render(template.Body)
	if strings.TrimSpace(title) == "" {
		title = render(defaults.Title)
	}
	defaultBody = strings.TrimSpace(body) == ""
	if defaultBody {
		body = render(defaults.Body)
	}
	return title, body, defaultBody
}

type siteNotificationDiscordField struct {
	Name   string `json:"name"`
	Value  string `json:"value"`
	Inline bool   `json:"inline,omitempty"`
}

func siteNotificationDiscordErrorFields(event SiteNotificationEvent) []siteNotificationDiscordField {
	values := event.templateValues()
	var fields []siteNotificationDiscordField
	add := func(name, value string, inline bool) {
		if value = strings.TrimSpace(value); value != "" {
			fields = append(fields, siteNotificationDiscordField{Name: name, Value: escapeSiteNotificationDiscord(value), Inline: inline})
		}
	}
	add("Request", strings.TrimSpace(event.Method+" "+event.Route), false)
	add("Status", values["status"], true)
	add("Upstream status", values["upstream_status"], true)
	add("Error code", event.ErrorCode, true)
	add("Channel", strings.Join(nonemptySiteNotificationValues(event.ChannelName, values["channel_id"]), " · "), true)
	add("Upstream", event.Upstream, true)
	add("Upstream type", event.UpstreamType, true)
	add("Model", event.Model, false)
	add("Request ID", event.RequestID, false)
	return fields
}

func nonemptySiteNotificationValues(values ...string) []string {
	var result []string
	for _, value := range values {
		if value = strings.TrimSpace(value); value != "" {
			result = append(result, value)
		}
	}
	return result
}

func escapeSiteNotificationDiscord(text string) string {
	text = siteNotificationDiscordMention.ReplaceAllStringFunc(text, func(match string) string {
		return match[:1] + "\u200b" + match[1:]
	})
	return siteNotificationDiscordLink.ReplaceAllStringFunc(text, func(match string) string {
		// Break the syntax while preserving the visible text.
		return match[:1] + "\u200b" + match[1:]
	})
}

// boundSiteNotificationMetadata keeps the event limited to identifiers, display
// names, route templates and status codes from the caller's relay metadata.
func boundSiteNotificationMetadata(event SiteNotificationEvent) SiteNotificationEvent {
	field := func(value string, limit int, punctuation string) string {
		return strings.TrimSpace(strings.Map(func(r rune) rune {
			if unicode.IsLetter(r) || unicode.IsNumber(r) || unicode.IsMark(r) || strings.ContainsRune(punctuation, r) {
				return r
			}
			return -1
		}, truncateSiteNotification(value, limit)))
	}
	event.Method = field(event.Method, 16, "-_")
	// FullPath is a route template. Discard query/fragment suffixes if present.
	if end := strings.IndexAny(event.Route, "?#"); end >= 0 {
		event.Route = event.Route[:end]
	}
	event.Route = field(event.Route, 200, "/:.*_-{}")
	if !strings.HasPrefix(event.Route, "/") || strings.HasPrefix(event.Route, "//") {
		event.Route = ""
	}
	event.RequestID = field(event.RequestID, 100, "-_.:")
	event.ChannelName = field(event.ChannelName, 128, " -_.:/()+@#&[]!")
	event.Upstream = field(event.Upstream, 100, " -_.():+")
	event.Model = field(event.Model, 160, " -_.:/+@")
	event.ErrorCode = field(event.ErrorCode, 100, "-_.:")
	event.UpstreamType = field(event.UpstreamType, 100, " -_.:")
	event.ChannelID = max(0, event.ChannelID)
	if event.Status < 100 || event.Status > 599 {
		event.Status = 0
	}
	if event.UpstreamStatus < 100 || event.UpstreamStatus > 599 {
		event.UpstreamStatus = 0
	}
	return event
}

func encodeSiteNotificationEvent(event SiteNotificationEvent) string {
	event.Content = truncateSiteNotification(event.Content, siteNotificationBodyLimit)
	encoded, err := common.Marshal(event)
	if err == nil && len(siteNotificationEventPrefix)+len(encoded) > siteNotificationMessageMax {
		// JSON can use six bytes per UTF-16 unit for escaped characters.
		event.Content = truncateSiteNotification(event.Content, (siteNotificationMessageMax-len(siteNotificationEventPrefix)-64)/6)
		encoded, err = common.Marshal(event)
	}
	if err != nil || len(siteNotificationEventPrefix)+len(encoded) > siteNotificationMessageMax {
		return ""
	}
	return siteNotificationEventPrefix + string(encoded)
}

func decodeSiteNotificationEvent(message string, requestError bool) SiteNotificationEvent {
	kind := SiteNotificationKindAnnouncement
	if requestError {
		kind = SiteNotificationKindRequestError
	}
	if encoded, found := strings.CutPrefix(message, siteNotificationEventPrefix); found {
		var event SiteNotificationEvent
		if common.UnmarshalJsonStr(encoded, &event) == nil && event.Kind == kind {
			return event
		}
		if !requestError && common.UnmarshalJsonStr(encoded, &event) == nil && event.Kind == SiteNotificationKindTest {
			return event
		}
	}
	return SiteNotificationEvent{Kind: kind, Content: message}
}
