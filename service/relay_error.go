package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
)

// HTTPRelayPayloadErrorBytes checks a non-stream envelope. Escaped keys
// and event names must take the full path. Only build an owned string when
// the payload might carry an error that outlives the response buffer.
func HTTPRelayPayloadErrorBytes(data []byte) *types.NewAPIError {
	if !mayContainRelayError(data) {
		return nil
	}
	return relayPayloadError("", string(data))
}

func mayContainRelayError(data []byte) bool {
	return bytes.Contains(data, []byte("error")) || bytes.Contains(data, []byte("response.failed")) ||
		bytes.Contains(data, []byte("response.cancelled")) || bytes.Contains(data, []byte(`\u`))
}

// HTTPRelayPayloadError recognizes error envelopes carried inside a successful
// HTTP status. The adaptor still owns the successful response schema.
func HTTPRelayPayloadError(event, payload string) *types.NewAPIError {
	if event == "" && !mayContainRelayError([]byte(payload)) {
		return nil
	}
	return relayPayloadError(event, payload)
}

func relayPayloadError(event, payload string) *types.NewAPIError {
	chunk := gjson.Parse(payload)
	if kind := chunk.Get("type").Str; kind != "" {
		event = kind
	}
	value := chunk.Get("error")
	if nested := chunk.Get("response.error"); nested.Exists() {
		value = nested
	}
	if (!value.Exists() || value.Type == gjson.Null) && event != "error" && event != "response.error" && event != "response.failed" && event != "response.cancelled" {
		return nil
	}
	if !value.Exists() || value.Type == gjson.Null {
		value = chunk
	}
	code := value.Get("code").String()
	kind := value.Get("type").Str
	if code == "" {
		code = kind
	}
	status := http.StatusBadGateway
	// Some providers put the HTTP status beside the error object. Only
	// consult it for an error envelope, after the error's own numeric fields.
	for _, n := range [...]int64{
		value.Get("status").Int(), value.Get("code").Int(), value.Get("status_code").Int(),
		chunk.Get("status").Int(), chunk.Get("status_code").Int(),
	} {
		if n >= 400 && n <= 599 {
			status = int(n)
			break
		}
	}
	switch code {
	case "rate_limit_error", "rate_limit_exceeded", "RESOURCE_EXHAUSTED", "insufficient_quota":
		status = http.StatusTooManyRequests
	case "invalid_request_error", "INVALID_ARGUMENT", "context_length_exceeded", "content_policy_violation", "safety", "content_filter":
		status = http.StatusBadRequest
	case "overloaded_error", "UNAVAILABLE":
		status = http.StatusServiceUnavailable
	case "authentication_error", "invalid_api_key", "UNAUTHENTICATED":
		status = http.StatusUnauthorized
	case "permission_error", "PERMISSION_DENIED":
		status = http.StatusForbidden
	}
	message := value.Get("message").Str
	if message == "" {
		message = fmt.Sprintf("upstream returned a protocol error (%s)", event)
	}
	if code == "" {
		code = string(types.ErrorCodeBadResponseStatusCode)
	}
	return types.WithOpenAIError(types.OpenAIError{Message: message, Type: kind, Code: code}, status)
}

// IsHTTPRelayGatewayTimeout checks both sides of channel status mapping.
// A 504 on either side rules out revisiting that source during this request.
func IsHTTPRelayGatewayTimeout(err *types.NewAPIError) bool {
	return err != nil && (err.StatusCode == http.StatusGatewayTimeout || err.UpstreamStatusCode == http.StatusGatewayTimeout)
}

// IsUpstreamModelUnavailable distinguishes a provider's model catalog from
// invalid client input. Some gateways wrap a missing model in a generic 400.
func IsUpstreamModelUnavailable(err *types.NewAPIError) bool {
	if err == nil || RelayErrorSource(err) != "upstream" {
		return false
	}
	code := err.GetErrorCode()
	if detail, ok := err.RelayError.(types.OpenAIError); ok && (code == "" || code == "unknown_error") {
		// Some providers only set error.type, including on HTTP 400.
		code = types.ErrorCode(detail.Type)
	}
	switch code {
	case types.ErrorCodeModelNotFound, "model_not_supported", "unsupported_model", "model_unavailable", "model_not_available":
		return true
	case "", "error", "unknown_error", "upstream_error", "server_error", "not_found_error", "upstream_unavailable",
		"not_found", "bad_request", "invalid_request_error", "INVALID_ARGUMENT",
		types.ErrorCodeInvalidRequest, types.ErrorCodeBadResponseStatusCode, "400", "404":
		message := strings.ToLower(strings.TrimSpace(err.Error()))
		if strings.HasPrefix(message, "model not found") || strings.Contains(message, "no available channel for model") {
			return true
		}
		return strings.Contains(message, "model ") && (strings.Contains(message, "is not supported by any configured account") ||
			strings.Contains(message, "does not exist or you do not have access to it"))
	}
	return false
}

// NewChannelCandidatesExhaustedError omits provider details from the response.
func NewChannelCandidatesExhaustedError() *types.NewAPIError {
	return types.NewErrorWithStatusCode(errors.New("No eligible upstream channel could complete the request"),
		types.ErrorCodeChannelCandidatesExhausted, http.StatusServiceUnavailable, types.ErrOptionWithSkipRetry())
}

func IsFirstStreamOutputTimeout(err *types.NewAPIError) bool {
	if err == nil {
		return false
	}
	if err.GetErrorCode() == types.ErrorCodeChannelResponseTimeExceeded &&
		(IsHTTPRelayGatewayTimeout(err) || IsUpstreamFirstStreamTimeoutMessage(err.Error())) {
		return true
	}
	return err.UpstreamStatusCode >= 400 && IsUpstreamFirstStreamTimeoutMessage(err.Error())
}

// IsUpstreamFirstStreamTimeoutMessage matches a provider's first-token error.
func IsUpstreamFirstStreamTimeoutMessage(message string) bool {
	message = strings.ToLower(message)
	return strings.Contains(message, "no first token in 30s") ||
		strings.Contains(message, "no first token 30s") ||
		strings.Contains(message, "timed out waiting for first stream output")
}

// IsUpstreamStreamDisconnectCode matches transport failures reported by the provider.
func IsUpstreamStreamDisconnectCode(code string) bool {
	return strings.EqualFold(code, "scanner_error") || strings.EqualFold(code, "client_gone")
}

// IsUpstreamStreamDisconnectPayload reads provider error fields before any output is sent.
// Generated content is never searched for transport error names.
func IsUpstreamStreamDisconnectPayload(event, data string) bool {
	chunk := gjson.Parse(data)
	errorEvent := event == "error"
	if kind := chunk.Get("type").Str; kind != "" {
		event = kind
	}
	if IsUpstreamStreamDisconnectCode(event) {
		return true
	}
	for _, path := range []string{"error.code", "error.type", "response.error.code", "response.error.type"} {
		if IsUpstreamStreamDisconnectCode(chunk.Get(path).Str) {
			return true
		}
	}
	paths := []string{"error.message", "error", "error_msg", "response.error.message"}
	switch event {
	case "error", "response.error", "response.failed", "response.incomplete":
		errorEvent = true
	}
	if errorEvent {
		if IsUpstreamStreamDisconnectCode(chunk.Get("code").Str) {
			return true
		}
		paths = append(paths, "message")
	}
	for _, path := range paths {
		if IsUpstreamStreamDisconnectMessage(chunk.Get(path).Str) {
			return true
		}
	}
	if errorEvent {
		if chunk.Type == gjson.String {
			return IsUpstreamStreamDisconnectMessage(chunk.Str)
		}
		if !gjson.Valid(data) {
			return IsUpstreamStreamDisconnectMessage(data)
		}
	}
	return false
}

// IsUpstreamStreamDisconnectMessage matches complete error names in provider diagnostics.
func IsUpstreamStreamDisconnectMessage(message string) bool {
	for token := range strings.FieldsFuncSeq(message, func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r) && r != '_'
	}) {
		if IsUpstreamStreamDisconnectCode(token) {
			return true
		}
	}
	return false
}

// DecideStreamFailover 僅處理尚未寫出業務回應的串流請求。
func DecideStreamFailover(c *gin.Context, err *types.NewAPIError) (PolicyDecision, bool) {
	if err == nil || (c.Request != nil && c.Request.Context().Err() != nil) || types.IsSkipRetryError(err) ||
		ShouldSkipRetryAfterChannelAffinityFailure(c) || RequestPolicy(c).SessionMode == "strict" {
		return PolicyDecision{}, false
	}
	if _, pinned, _ := GetChannelConstraints(c).ResolvedPin(); pinned {
		return PolicyDecision{}, false
	}
	if IsUpstreamModelUnavailable(err) {
		return PolicyDecision{Action: "retry", Reason: "upstream_capability", Source: "upstream"}, true
	}
	if IsFirstStreamOutputTimeout(err) {
		return PolicyDecision{Action: "retry", Reason: "first_output_timeout_next_channel", Source: "system"}, true
	}
	if err.GetErrorCode() == types.ErrorCodeFirstStreamOutputMissing ||
		err.UpstreamStatusCode >= 400 && IsUpstreamStreamDisconnectCode(string(err.GetErrorCode())) {
		return PolicyDecision{Action: "retry", Reason: "first_output_missing_next_channel", Source: "upstream"}, true
	}
	if err.GetErrorCode() == types.ErrorCodeChannelNoAvailableKey {
		return PolicyDecision{Action: "retry", Reason: "channel_no_available_key", Source: "channel"}, true
	}
	if errors.Is(err, context.Canceled) && err.GetErrorCode() == types.ErrorCodeDoRequestFailed {
		return PolicyDecision{Action: "retry", Reason: "upstream_request_canceled", Source: "transport"}, true
	}
	if operation_setting.IsAlwaysSkipRetryCode(err.GetErrorCode()) {
		return PolicyDecision{}, false
	}
	switch err.UpstreamStatusCode {
	case http.StatusForbidden:
		return PolicyDecision{Action: "retry", Reason: "upstream_forbidden_next_channel", Source: "upstream"}, true
	case 499:
		return PolicyDecision{Action: "retry", Reason: "upstream_http_499_next_channel", Source: "upstream"}, true
	}
	source := RelayErrorSource(err)
	if source == "local" || !operation_setting.ShouldRetryByStatusCode(err.StatusCode) {
		return PolicyDecision{}, false
	}
	if err.StatusCode == http.StatusTooManyRequests || err.StatusCode >= 500 && err.StatusCode <= 599 {
		return PolicyDecision{Action: "retry", Reason: "transient_upstream_failure_next_channel", Source: source}, true
	}
	return PolicyDecision{}, false
}

// DecideRelayRetry records the retry decision for a relay attempt.
func DecideRelayRetry(c *gin.Context, err *types.NewAPIError, retryTimes int) PolicyDecision {
	if err == nil {
		return PolicyDecision{Action: "stop", Reason: "request_completed", Source: "system"}
	}
	if c.Request != nil && c.Request.Context().Err() != nil {
		return PolicyDecision{Action: "stop", Reason: "client_canceled", Source: "client"}
	}
	if ShouldSkipRetryAfterChannelAffinityFailure(c) || RequestPolicy(c).SessionMode == "strict" {
		source := RequestPolicy(c).SessionModeSource
		if source == "" {
			source = "session_rule"
		}
		return PolicyDecision{Action: "stop", Reason: "strict_session", Source: source}
	}
	if GetChannelConstraints(c).SuppressesRetry() {
		return PolicyDecision{Action: "stop", Reason: "pinned_channel", Source: "channel_constraint"}
	}
	firstOutputTimeout := IsFirstStreamOutputTimeout(err)
	if types.IsChannelError(err) && !firstOutputTimeout {
		return PolicyDecision{Action: "retry", Reason: "channel_error", Source: "system"}
	}
	if types.IsSkipRetryError(err) {
		return PolicyDecision{Action: "stop", Reason: "non_retryable_error", Source: "system"}
	}
	if firstOutputTimeout {
		return PolicyDecision{Action: "retry", Reason: "first_output_timeout_next_channel", Source: "system"}
	}
	if errors.Is(err, context.Canceled) && retryTimes > 0 {
		return PolicyDecision{Action: "retry", Reason: "upstream_request_canceled", Source: "transport"}
	}
	if retryTimes <= 0 {
		return PolicyDecision{Action: "stop", Reason: "attempt_budget_exhausted", Source: "global"}
	}
	code := err.StatusCode
	if code >= 200 && code < 300 {
		return PolicyDecision{Action: "stop", Reason: "system_retry_exclusion", Source: "system"}
	}
	if code < 100 || code > 599 {
		return PolicyDecision{Action: "retry", Reason: "unrecognized_status", Source: "system"}
	}
	if operation_setting.IsAlwaysSkipRetryCode(err.GetErrorCode()) || operation_setting.IsAlwaysSkipRetryStatusCode(code) {
		return PolicyDecision{Action: "stop", Reason: "system_retry_exclusion", Source: "system"}
	}
	if operation_setting.ShouldRetryByStatusCode(code) {
		return PolicyDecision{Action: "retry", Reason: "retry_status_matched", Source: "global"}
	}
	return PolicyDecision{Action: "stop", Reason: "status_not_retryable", Source: "global"}
}

func ShouldRetryRelayError(c *gin.Context, openaiErr *types.NewAPIError, retryTimes int) bool {
	return DecideRelayRetry(c, openaiErr, retryTimes).Action == "retry"
}

func ProcessChannelError(c *gin.Context, channelError types.ChannelError, err *types.NewAPIError, relayInfo *relaycommon.RelayInfo) {
	if err == nil {
		return
	}
	upstreamURLs := common.UpstreamAddresses(c)
	logger.LogError(c, common.LogText("channel error (channel #%d, status code: %d): %s", channelError.ChannelId, err.StatusCode, common.LocalLogPreview(err.MaskSensitiveErrorWithStatusCode(upstreamURLs...))))
	if ShouldDisableChannel(err) && channelError.AutoBan {
		reason := err.MaskSensitiveErrorWithStatusCode(upstreamURLs...)
		gopool.Go(func() {
			DisableChannel(channelError, reason)
		})
	}

	RecordRelayErrorLog(c, channelError.ChannelId, err, relayInfo)
}

// RecordRelayErrorLog writes the error log of a failed relay request when
// error logs are on, and always for a stream the upstream ended without
// output. channelId is 0 for a request that reached no channel.
func RecordRelayErrorLog(c *gin.Context, channelId int, err *types.NewAPIError, relayInfo *relaycommon.RelayInfo) {
	// A stream the upstream ended without output leaves no consume log once
	// it is refunded, so it is logged even with error logs off.
	emptyFailure := relayInfo != nil && relayInfo.StreamStatus.EndedWithoutEvent()
	if (!constant.ErrorLogEnabled && !emptyFailure) || !types.IsRecordErrorLog(err) {
		return
	}
	userId := c.GetInt("id")
	tokenName := c.GetString("token_name")
	modelName := c.GetString("original_model")
	tokenId := c.GetInt("token_id")
	userGroup := c.GetString("group")
	other := model.NewLogOther()
	if c.Request != nil && c.Request.URL != nil {
		other.SetPublic("request_path", c.Request.URL.Path)
	}
	other.SetPublic("error_type", err.GetErrorType())
	other.SetPublic("error_code", err.GetErrorCode())
	other.SetPublic("status_code", err.StatusCode)
	if err.UpstreamStatusCode != 0 {
		other.SetAdmin("upstream_status_code", err.UpstreamStatusCode)
	}
	if emptyFailure {
		other.SetPublic("empty_failure", true)
	}
	AppendRelayLogAdminInfo(c, relayInfo, other)
	appendStreamStatus(relayInfo, other)
	if relayInfo != nil && relayInfo.IsStream && relayInfo.HasSendResponse() {
		other.SetPublic("frt", float64(relayInfo.FirstResponseTime.UnixMilli()-relayInfo.StartTime.UnixMilli()))
	}
	appendRequestPluginRecord(relayInfo, other)
	AppendResponseModelLogInfo(relayInfo, other)
	AppendTaskPluginContextAuditInfo(c, other)
	startTime := common.GetContextKeyTime(c, constant.ContextKeyRequestStartTime)
	if startTime.IsZero() {
		startTime = time.Now()
	}
	useTimeSeconds := int(time.Since(startTime).Seconds())
	log := model.RecordErrorLog(c, userId, channelId, modelName, tokenName, err.MaskSensitiveErrorWithStatusCode(common.UpstreamAddresses(c)...), tokenId, useTimeSeconds, common.GetContextKeyBool(c, constant.ContextKeyIsStream), userGroup, other)
	queueRelayLogNotification(c, log, relayInfo, err)
}
