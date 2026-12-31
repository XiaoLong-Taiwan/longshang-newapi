package common

import (
	"bytes"
	"net/http"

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
	// Successful JSON without an error marker cannot have a translatable
	// field. Avoid validating and copying the entire generated response.
	if status < http.StatusBadRequest && !mayContainEventError(data) {
		return data
	}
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

// These are the only ways ClientErrorJSON can find an error at status 0.
// Escaped keys and values need the full JSON path checks as well. Matching
// inside generated text is harmless: it just takes the normal slow path.
func mayContainEventError(data []byte) bool {
	return bytes.Contains(data, []byte("error")) ||
		bytes.Contains(data, []byte("fail")) ||
		bytes.Contains(data, []byte(`"success"`)) ||
		bytes.Contains(data, []byte(`"status"`)) ||
		bytes.Contains(data, []byte(`\u`))
}

// ClientErrorEvents preserves the original buffer for normal stream writes.
// A write may contain multiple events, comments or a partial line.
func ClientErrorEvents(data []byte) []byte {
	if !mayContainEventError(data) {
		return data
	}
	var events []byte
	start, offset := 0, 0
	for line := range bytes.SplitAfterSeq(data, []byte{'\n'}) {
		if translated := clientErrorLine(line); !bytes.Equal(line, translated) {
			events = append(events, data[start:offset]...)
			events = append(events, translated...)
			start = offset + len(line)
		}
		offset += len(line)
	}
	if events == nil {
		return data
	}
	return append(events, data[start:]...)
}

func clientErrorLine(line []byte) []byte {
	payload, ok := bytes.CutPrefix(line, []byte("data:"))
	if !ok {
		return line
	}
	trimmed := bytes.TrimSpace(payload)
	translated := ClientErrorJSON(trimmed, 0)
	if bytes.Equal(translated, trimmed) {
		return line
	}
	start := len("data:") + bytes.Index(payload, trimmed)
	out := make([]byte, 0, len(line)-len(trimmed)+len(translated))
	out = append(out, line[:start]...)
	out = append(out, translated...)
	return append(out, line[start+len(trimmed):]...)
}

// ClientErrorEvent translates a complete SSE data frame at the final write.
func ClientErrorEvent(data string) string {
	if !mayContainEventError([]byte(data)) {
		return data
	}
	return string(clientErrorLine([]byte(data)))
}
