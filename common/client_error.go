package common

import (
	"net/http"
	"strings"

	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
)

// TranslateClientError is installed by i18n. Only response presentation calls it.
// Routing, retry decisions, stored errors and logs keep their original diagnostics.
var TranslateClientError = func(message, code string, status int) string { return message }

// TranslateClientMessage renders a management API's existing message key.
var TranslateClientMessage = func(key string, params map[string]any) string { return "" }

// ClientErrorJSON translates error messages without re-encoding the response.
// Protocol fields, generated content, identifiers and numeric precision are preserved.
func ClientErrorJSON(data []byte, status int) []byte {
	if !gjson.ValidBytes(data) {
		return data
	}
	root := gjson.ParseBytes(data)
	if upstreamStatus := int(root.Get("status").Int()); status == 0 && upstreamStatus >= 400 && upstreamStatus <= 599 {
		status = upstreamStatus
	}
	paths := []string{"error", "response.error", "response.status_details.error", "fail_reason"}
	event := root.Get("type").Str
	success := root.Get("success")
	failed := status >= http.StatusBadRequest || success.Type == gjson.False
	switch event {
	case "error", "response.error", "response.failed":
		failed = true
	}
	if failed {
		paths = append(paths, "message", "detail", "description", "error_msg")
	}
	for _, path := range paths {
		value := root.Get(path)
		if !value.Exists() || value.Type == gjson.Null {
			continue
		}
		messagePath := path
		code := root.Get("code").String()
		if code == "" {
			code = event
		}
		if value.IsObject() {
			messagePath += ".message"
			code = value.Get("code").String()
			if code == "" {
				code = value.Get("type").Str
			}
			value = value.Get("message")
		}
		if value.Type != gjson.String || value.Str == "" {
			continue
		}
		translated := TranslateClientError(PublicErrorText(value.Str), code, status)
		if failed && path == "message" && root.Get("message_key").Type == gjson.String {
			params := make(map[string]any)
			root.Get("message_params").ForEach(func(key, value gjson.Result) bool {
				params[key.Str] = value.Value()
				return true
			})
			if localized := TranslateClientMessage(root.Get("message_key").Str, params); localized != "" {
				translated = localized
			}
		}
		if translated != value.Str {
			if updated, err := sjson.SetBytes(data, messagePath, translated); err == nil {
				data = updated
			}
		}
	}
	return data
}

// ClientErrorEvent translates a complete SSE data frame at the final write.
func ClientErrorEvent(data string) string {
	payload, ok := strings.CutPrefix(data, "data:")
	if !ok {
		return data
	}
	trimmed := strings.TrimSpace(payload)
	translated := ClientErrorJSON([]byte(trimmed), 0)
	if string(translated) == trimmed {
		return data
	}
	start := strings.Index(payload, trimmed)
	return "data:" + payload[:start] + string(translated) + payload[start+len(trimmed):]
}
