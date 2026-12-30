package controller

import (
	"context"
	"errors"
	"maps"
	"mime"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	taskdto "github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relay/requestplugin"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
)

const maxRelayCandidates = 64

var relayRetryWaiters = make(chan struct{}, 64)

// Selection and traffic accounting belong to the entire request, even when
// an adapter can only run alone after the first-output race.
type relayHTTPSelection struct {
	c            *gin.Context
	budget       *service.HTTPRelayBudget
	storage      common.BodyStorage
	headers      http.Header
	requirements service.HTTPRelayRequirements
	traffic      service.GroupTraffic
	retry        *service.RetryParam
	sources      map[[32]byte]bool
	attempts     int
}

func (route *relayHTTPSelection) relayHTTP(info *relaycommon.RelayInfo, pingInterval time.Duration, policy operation_setting.RelayFirstOutputPolicy) *types.NewAPIError {
	c := route.c
	if err := route.prepareRequest(info); err != nil {
		return types.NewErrorWithStatusCode(err, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
	}
	bound := route.requirements.NativeState
	// The deadline decision may have inspected the body before pre-consumption.
	route.requirements.InputTokens = int64(info.GetEstimatePromptTokens())
	if service.HTTPRelayNeedsContextEstimate() && !constant.CountToken && info.Request != nil {
		tokens, err := service.CountRequestToken(c, info.Request.GetTokenCountMeta(), info)
		if err != nil {
			return types.NewError(err, types.ErrorCodeCountTokenFailed, types.ErrOptionWithSkipRetry())
		}
		route.requirements.InputTokens = int64(tokens)
	}
	reason := "first_output_policy_disabled"
	if policy.Enabled {
		reason = relayHedgeExclusion(c, info, bound)
	}
	helper.StopStreamKeepAlive(c)
	route.headers = c.Writer.Header().Clone()
	route.retry = &service.RetryParam{Ctx: c, TokenGroup: info.TokenGroup, ModelName: info.OriginModelName,
		RequestPath: common.NormalizeRelayPath(c.Request.URL.Path), ExcludedChannelIDs: make([]int, 0, maxRelayCandidates)}
	route.sources = make(map[[32]byte]bool)
	defer route.traffic.Finish()
	if reason == "" {
		return route.relayHTTPHedged(info, pingInterval, policy)
	}
	service.RequestPolicy(c).AddEvent(service.PolicyEvent{
		Decision: service.PolicyDecision{Action: "skip", Reason: reason, Source: "routing"},
	})
	channel, setupErr := middleware.DistributedChannel(c)
	return route.relayHTTPSequential(info, pingInterval, bound, channel, setupErr)
}

func (route *relayHTTPSelection) relayHTTPSequential(info *relaycommon.RelayInfo, pingInterval time.Duration, bound bool, channel *model.Channel, setupErr *types.NewAPIError) *types.NewAPIError {
	c, retry := route.c, route.retry
	baseRequest := c.Request
	baseContext := baseRequest.Context()
	initialStream := info.IsStream
	initialPrice := info.PriceData
	initialGroup := info.UsingGroup
	initialRatios := initialPrice.OtherRatios()
	initialImageCount, initialClamp := info.BillingImageCount, info.QuotaClamp

	pin, pinned, _ := service.GetChannelConstraints(c).ResolvedPin()
	strict := pinned || bound || service.RequestPolicy(c).SessionMode == "strict" || service.ShouldSkipRetryAfterChannelAffinityFailure(c)
	var lastErr *types.NewAPIError
	var revisit *model.Channel
	var revisitGroup string
	var revisitAt time.Time
	var revisitSource [32]byte
	revisitDifferentKey := false
	revisited := false
	group := info.UsingGroup
	if auto := common.GetContextKeyString(c, constant.ContextKeyAutoGroup); auto != "" {
		group = auto
	}
	for selection := 0; selection < maxRelayCandidates && route.budget.CanAttempt(route.attempts); selection++ {
		if baseContext.Err() != nil {
			return types.NewError(baseContext.Err(), types.ErrorCodeDoRequestFailed)
		}
		mayRepeatSource := false
		if selection > 0 || channel == nil {
			channel, setupErr = nil, nil
			if !strict {
				var lookupErr error
				channel, group, lookupErr = service.CacheGetRandomSatisfiedChannel(retry)
				if lookupErr != nil {
					logger.LogError(c, "HTTP relay channel lookup failed")
					break
				}
			}
			if channel == nil {
				if revisit == nil || revisited || !waitForRelaySource(baseContext, revisitAt) {
					break
				}
				current, err := model.CacheGetChannel(revisit.Id)
				if err != nil || current == nil || current.Status != common.ChannelStatusEnabled {
					break
				}
				channel, group, revisited = current, revisitGroup, true
				mayRepeatSource = !revisitDifferentKey
				if retry.TokenGroup == "auto" {
					common.SetContextKey(c, constant.ContextKeyAutoGroup, group)
				}
			}
			setupErr = middleware.SetupContextForSelectedChannel(c, channel, info.OriginModelName)
		}

		retry.ExcludedChannelIDs = append(retry.ExcludedChannelIDs, channel.Id)
		if setupErr != nil {
			lastErr = setupErr
			decision := service.PolicyDecision{Action: "skip", Reason: "channel_setup_failed", Source: "channel"}
			service.RecordPolicyFailure(c, channel.Id, setupErr, decision)
			processChannelError(c, *types.NewChannelError(channel.Id, channel.Type, channel.Name, channel.ChannelInfo.IsMultiKey, "", channel.GetAutoBan()), setupErr, nil)
			if strict {
				break
			}
			continue
		}
		info.UsingGroup = group
		groupRatio := helper.HandleGroupRatio(c, info)
		if info.TieredBillingSnapshot == nil && group != initialGroup && groupRatio.GroupRatio > initialPrice.GroupRatioInfo.GroupRatio {
			service.RequestPolicy(c).AddEvent(service.PolicyEvent{ChannelID: channel.Id,
				Decision: service.PolicyDecision{Action: "skip", Reason: "higher_legacy_group_price", Source: "billing"}})
			continue
		}
		key := common.GetContextKeyString(c, constant.ContextKeyChannelKey)
		info.InitChannelMeta(c)
		if err := helper.ModelMappedHelper(c, info, nil); err != nil {
			service.RequestPolicy(c).AddEvent(service.PolicyEvent{ChannelID: channel.Id,
				Decision: service.PolicyDecision{Action: "skip", Reason: "channel_model_mapping_invalid", Source: "channel"}})
			continue
		}
		mappedModel := info.UpstreamModelName
		if reason := service.HTTPRelayChannelFormatMismatch(channel.Type, info.RelayFormat); reason != "" {
			service.RequestPolicy(c).AddEvent(service.PolicyEvent{ChannelID: channel.Id,
				Decision: service.PolicyDecision{Action: "skip", Reason: reason, Source: "channel"}})
			continue
		}
		if reason := service.HTTPRelayCapabilityMismatch(channel.Id, mappedModel, route.requirements); reason != "" {
			service.RequestPolicy(c).AddEvent(service.PolicyEvent{ChannelID: channel.Id,
				Decision: service.PolicyDecision{Action: "skip", Reason: reason, Source: "channel"}})
			continue
		}
		source := service.HTTPRelaySource(strings.TrimRight(channel.GetBaseURL(), "/"), mappedModel, key)
		// A rotating key can point the revisited channel at a different
		// source that has already failed on another channel.
		if route.sources[source] && !(mayRepeatSource && source == revisitSource) {
			service.RequestPolicy(c).AddEvent(service.PolicyEvent{ChannelID: channel.Id,
				Decision: service.PolicyDecision{Action: "skip", Reason: "duplicate_upstream", Source: "routing"}})
			continue
		}
		lease, unavailable := service.AcquireHTTPRelayChannel(baseContext, channel.Id, source)
		if lease == nil {
			service.RequestPolicy(c).AddEvent(service.PolicyEvent{ChannelID: channel.Id,
				Decision: service.PolicyDecision{Action: "skip", Reason: unavailable, Source: "routing"}})
			continue
		}
		defer lease.Finish("neutral", time.Time{})
		if lease.IsProbe() {
			service.RequestPolicy(c).AddEvent(service.PolicyEvent{ChannelID: channel.Id,
				Decision: service.PolicyDecision{Action: "probe", Reason: "channel_recovery_generation", Source: "routing"}})
		}

		attempted := false
		newAPIError, retryAfter := func() (resultErr *types.NewAPIError, ready time.Time) {
			attemptContext := lease.Context()
			cancel := func() {}
			if !initialStream && common.RelayAttemptTimeout > 0 {
				attemptContext, cancel = context.WithTimeout(attemptContext, time.Duration(common.RelayAttemptTimeout)*time.Second)
			}
			defer cancel()
			defer func() {
				c.Request = baseRequest
			}()

			body, err := route.storage.NewReader()
			if err != nil {
				return types.NewErrorWithStatusCode(err, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry()), time.Time{}
			}
			defer body.Close()
			c.Request = baseRequest.Clone(attemptContext)
			c.Request.Body = body

			info.ResetHTTPAttempt(initialStream, route.attempts)
			info.HTTPFallback = len(retry.ExcludedChannelIDs) > 1 || route.attempts > 0
			common.SetContextKey(c, constant.ContextKeyResponseStreamStatus, (*relaycommon.StreamStatus)(nil))
			c.Set("http_relay_stream_error_pending", false)
			c.Set("http_response_event_sequence", 0)
			info.LastError = lastErr
			info.PriceData = initialPrice
			info.PriceData.ReplaceOtherRatios(initialRatios)
			info.BillingImageCount, info.QuotaClamp = initialImageCount, initialClamp
			info.UsingGroup = group
			info.PriceData.GroupRatioInfo = groupRatio
			if billingErr := service.PrepareTieredBillingForSelectedGroup(c, info); billingErr != nil {
				return billingErr, time.Time{}
			}
			service.RequestPolicy(c).BeginAttempt(channel, info.UsingGroup)
			service.AppendUsedChannel(c, channel.Id)
			route.attempts++
			route.sources[source] = true

			if initialStream && !info.DisablePing {
				helper.StartStreamKeepAlive(c, pingInterval)
			}
			finishReply := requestplugin.Reply(c, info.RelayFormat, info)
			defer func() {
				helper.FinishStreamAttempt(c)
				if replyErr := finishReply(); replyErr != nil {
					resultErr = replyErr
				}
				helper.StopStreamKeepAlive(c)
			}()
			defer func() { ready = route.budget.FinishAttempt() }()

			route.traffic.Begin(baseContext, info)
			attempted = true
			var apiErr *types.NewAPIError
			switch info.RelayFormat {
			case types.RelayFormatClaude:
				apiErr = relay.ClaudeHelper(c, info)
			case types.RelayFormatGemini:
				apiErr = geminiRelayHandler(c, info)
			default:
				apiErr = relayHandler(c, info)
			}
			if apiErr != nil && attemptContext.Err() == context.DeadlineExceeded && baseContext.Err() == nil {
				apiErr = types.NewErrorWithStatusCode(context.DeadlineExceeded, types.ErrorCodeDoRequestFailed, http.StatusGatewayTimeout)
			}
			return apiErr, time.Time{}
		}()
		// Inspect the original upstream/stream outcome before retry handling
		// replaces it with a public error or resets the channel metadata.
		if attempted {
			route.traffic.Observe(baseContext, info, newAPIError)
		}
		if newAPIError == nil {
			if err := helper.HTTPStreamFailure(c, info); err != nil {
				// The adaptor settled a partially delivered stream using the
				// observed usage. Refund is a no-op for the settled session.
				if baseContext.Err() == nil {
					lease.Finish("failure", retryAfter)
				} else {
					lease.Finish("neutral", time.Time{})
				}
				info.LastError = err
				decision := service.PolicyDecision{Action: "stop", Reason: "stream_incomplete", Source: "upstream"}
				service.RecordPolicyFailure(c, channel.Id, err, decision)
				return err
			}
			lease.Finish("success", time.Time{})
			service.MarkRequestPolicySuccess(c, info.StreamStatus)
			info.LastError = nil
			return nil
		}

		lastErr = service.NormalizeViolationFeeError(newAPIError)
		info.LastError = lastErr
		decision, transient := classifyHTTPRelayFailure(lastErr)
		started := helper.StreamResponseStarted(c)
		switch {
		case baseContext.Err() != nil:
			decision = service.PolicyDecision{Action: "stop", Reason: "request_context_done", Source: "system"}
		case started:
			decision = service.PolicyDecision{Action: "stop", Reason: "response_committed", Source: "system"}
		case strict && !(pinned && !bound && pin.RetryMode == taskdto.PinRetrySameChannel && transient && common.RetryTimes > 0 && !revisited):
			decision = service.PolicyDecision{Action: "stop", Reason: "source_bound", Source: "routing"}
		}
		if transient && baseContext.Err() == nil {
			retryAfter = lease.Finish("failure", retryAfter)
		}
		keyFailure := decision.Reason == "upstream_credential_rejected"
		if decision.Action == "retry" && !revisited && keyFailure && channel.ChannelInfo.IsMultiKey {
			revisit, revisitGroup, revisitAt, revisitDifferentKey = channel, group, time.Time{}, true
		} else if decision.Action == "retry" && transient && !skipHTTPRelayRevisit(lastErr) && !revisited && common.RetryTimes > 0 && !revisitDifferentKey {
			revisit, revisitGroup, revisitAt, revisitSource = channel, group, retryAfter, source
		}
		lease.Finish("neutral", time.Time{})
		service.RecordPolicyFailure(c, channel.Id, lastErr, decision)
		if baseContext.Err() == nil {
			processChannelError(c, *types.NewChannelError(channel.Id, channel.Type, channel.Name, channel.ChannelInfo.IsMultiKey, key, channel.GetAutoBan()), lastErr, info)
		}
		if decision.Action != "retry" {
			return lastErr
		}
		// Stop writers tied to this attempt before touching headers. A
		// previously flushed heartbeat still owns the committed headers.
		if !c.Writer.Written() {
			headers := c.Writer.Header()
			clear(headers)
			maps.Copy(headers, route.headers)
		}
	}

	return httpRelayExhaustedError(lastErr)
}

func httpRelayExhaustedError(lastErr *types.NewAPIError) *types.NewAPIError {
	if errors.Is(lastErr, service.ErrHTTPRelayResponseLimit) {
		return types.NewErrorWithStatusCode(errors.New("The upstream response exceeded the relay buffer limit"),
			"relay_response_too_large", http.StatusBadGateway)
	}
	if service.IsHTTPRelayGatewayTimeout(lastErr) {
		return lastErr
	}
	if lastErr != nil && lastErr.StatusCode == http.StatusBadRequest &&
		!service.IsFirstStreamOutputTimeout(lastErr) && !service.IsUpstreamModelUnavailable(lastErr) {
		return lastErr
	}
	return service.NewChannelCandidatesExhaustedError()
}

func httpRelayFailureStatus(err *types.NewAPIError) int {
	if err.UpstreamStatusCode >= 300 {
		return err.UpstreamStatusCode
	}
	if err.StatusCode >= 300 {
		return err.StatusCode
	}
	// Some adaptors surface a structured failure carried by HTTP 200.
	return http.StatusBadGateway
}

// A later pass must not replay these failures on the same channel, even
// with a different key.
func skipHTTPRelayRevisit(err *types.NewAPIError) bool {
	return service.IsHTTPRelayGatewayTimeout(err) || httpRelayFailureStatus(err) == 499 || service.IsUpstreamModelUnavailable(err)
}

// classifyHTTPRelayFailure uses protocol codes before HTTP status, and never
// delegates user/policy errors to the provider retry status configuration.
func classifyHTTPRelayFailure(err *types.NewAPIError) (service.PolicyDecision, bool) {
	source := service.RelayErrorSource(err)
	stop := service.PolicyDecision{Action: "stop", Reason: "non_retryable_error", Source: source}
	var loss *types.ConversionLossError
	if errors.As(err, &loss) || err.GetErrorCode() == types.ErrorCodeChannelModelMappedError {
		return service.PolicyDecision{Action: "retry", Reason: "channel_incompatible", Source: "channel"}, false
	}
	if service.IsUpstreamModelUnavailable(err) {
		if types.IsSkipRetryError(err) {
			return stop, false
		}
		return service.PolicyDecision{Action: "retry", Reason: "upstream_capability", Source: source}, false
	}
	switch err.GetErrorCode() {
	case "content_policy_violation", "content_filter", "prompt_blocked", "safety", "responsible_ai_policy_violation",
		"invalid_request", "invalid_request_error", "INVALID_ARGUMENT", "missing_required_parameter", "invalid_value", "invalid_json":
		return stop, false
	case "context_length_exceeded", "unsupported_value", "unsupported_parameter", "unsupported_tool":
		if source != "local" {
			return service.PolicyDecision{Action: "retry", Reason: "upstream_capability", Source: source}, false
		}
	}
	if err.GetErrorCode() == types.ErrorCodeInvalidApiType || err.GetErrorCode() == "unsupported_operation" {
		return service.PolicyDecision{Action: "retry", Reason: "channel_incompatible", Source: "channel"}, false
	}
	if errors.Is(err, service.ErrPluginCredentialNeedsLogin) {
		return service.PolicyDecision{Action: "retry", Reason: "upstream_credential_rejected", Source: "channel"}, false
	}
	if types.IsSkipRetryError(err) || source == "local" {
		return stop, false
	}
	if service.IsFirstStreamOutputTimeout(err) || err.GetErrorCode() == types.ErrorCodeFirstStreamOutputMissing {
		return service.PolicyDecision{Action: "retry", Reason: "first_output_failed", Source: source}, true
	}
	status := httpRelayFailureStatus(err)
	switch status {
	case 499:
		if err.UpstreamStatusCode != 499 && source != "upstream" {
			return stop, false
		}
	case http.StatusForbidden:
		// A bare 403 can be a provider policy decision. A credential-specific
		// code gives routing enough information to use another credential.
		switch err.GetErrorCode() {
		case "invalid_api_key", "authentication_error", "permission_error", "PERMISSION_DENIED", "account_deactivated":
			if operation_setting.ShouldRetryByStatusCode(status) {
				return service.PolicyDecision{Action: "retry", Reason: "upstream_credential_rejected", Source: source}, false
			}
		}
	case http.StatusUnauthorized, http.StatusPaymentRequired:
		if operation_setting.ShouldRetryByStatusCode(status) {
			return service.PolicyDecision{Action: "retry", Reason: "upstream_credential_rejected", Source: source}, false
		}
	case http.StatusNotFound:
		if operation_setting.ShouldRetryByStatusCode(status) {
			return service.PolicyDecision{Action: "retry", Reason: "upstream_unavailable", Source: source}, false
		}
	case http.StatusRequestTimeout:
		return service.PolicyDecision{Action: "retry", Reason: "upstream_timeout", Source: source}, true
	}
	if operation_setting.ShouldRetryByStatusCode(status) && (status == http.StatusTooManyRequests || status == 499 || status >= 500 && status <= 599) {
		return service.PolicyDecision{Action: "retry", Reason: "transient_upstream_failure", Source: source}, true
	}
	return stop, false
}

func waitForRelaySource(ctx context.Context, ready time.Time) bool {
	wait := time.Until(ready)
	if wait <= 0 {
		return ctx.Err() == nil
	}
	if deadline, ok := ctx.Deadline(); wait > 2*time.Second || ok && !ready.Before(deadline) {
		return false
	}
	select {
	case relayRetryWaiters <- struct{}{}:
		defer func() { <-relayRetryWaiters }()
	default:
		return false
	}
	timer := time.NewTimer(wait)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

func publicHTTPRelayError(err *types.NewAPIError) *types.NewAPIError {
	if service.IsUpstreamModelUnavailable(err) {
		return service.NewChannelCandidatesExhaustedError()
	}
	source := service.RelayErrorSource(err)
	if source == "local" {
		if err.StatusCode >= 500 && err.GetErrorCode() != types.ErrorCodeChannelCandidatesExhausted &&
			err.GetErrorCode() != "relay_response_too_large" && err.GetErrorCode() != types.ErrorCodeChannelResponseTimeExceeded {
			return types.NewErrorWithStatusCode(errors.New("The gateway could not process the request"), err.GetErrorCode(), err.StatusCode)
		}
		return err
	}
	status := err.StatusCode
	var code types.ErrorCode
	var message string
	switch err.GetErrorCode() {
	case "context_length_exceeded", "unsupported_value", "unsupported_parameter", "unsupported_tool",
		"invalid_request", "invalid_request_error", "INVALID_ARGUMENT", "missing_required_parameter", "invalid_value", "invalid_json",
		"content_policy_violation", "content_filter", "prompt_blocked", "safety", "responsible_ai_policy_violation":
		code, message = err.GetErrorCode(), "The upstream rejected this request"
		// A provider's 499 is not evidence that our client disconnected.
		// Keep the explicit request error and its usual public status.
		if status < 400 || status == 499 || status >= 500 {
			status = http.StatusBadRequest
		}
	case types.ErrorCodeFirstStreamOutputMissing:
		status, code, message = http.StatusBadGateway, err.GetErrorCode(), "The upstream stream did not complete"
	default:
		switch status {
		case http.StatusBadRequest, http.StatusUnprocessableEntity, http.StatusRequestEntityTooLarge:
			code, message = types.ErrorCodeInvalidRequest, "The upstream rejected this request"
		case http.StatusRequestTimeout, http.StatusGatewayTimeout:
			status, code, message = http.StatusGatewayTimeout, types.ErrorCodeChannelResponseTimeExceeded, "The upstream request timed out"
		default:
			return service.NewChannelCandidatesExhaustedError()
		}
	}
	return types.NewErrorWithStatusCode(errors.New(message), code, status)
}

// prepareRequest shares the source-binding and capability checks between the
// deadline decision and channel selection. BodyStorage is immutable; a rewrite
// installs a new storage. Do not retain JSON values beyond this inspection.
func (route *relayHTTPSelection) prepareRequest(info *relaycommon.RelayInfo) error {
	storage, err := common.GetBodyStorage(route.c)
	if err != nil {
		return err
	}
	if storage == route.storage {
		return nil
	}
	route.storage = storage
	header := route.c.Request.Header
	mediaType, _, _ := mime.ParseMediaType(header.Get("Content-Type"))
	route.requirements = service.HTTPRelayRequirements{
		Format: info.RelayFormat, Streaming: info.IsStream, InputModalities: map[string]bool{"text": true},
		NativeState: mediaType != "application/json" || header.Get("X-Codex-Turn-State") != "" || header.Get("Idempotency-Key") != "",
	}

	keys := [...]string{"messages", "input", "contents", "tools", "functions", "response_format", "text",
		"generationConfig", "generation_config", "max_tokens", "max_completion_tokens", "max_output_tokens", "max_tokens_to_sample",
		"web_search_options", "previous_response_id", "conversation", "background", "include", "cachedContent", "cached_content"}
	if storage.IsDisk() || mediaType != "application/json" {
		// Use the bounded reader for large files. Non-JSON forms are always
		// source-bound and retain their existing capability inspection.
		fields, err := common.ReadBodyJSONFields(storage, keys[:]...)
		if err != nil {
			route.requirements.NativeState = true
			return nil
		}
		for i, field := range fields {
			if field.Exists() {
				inspectRelayField(&route.requirements, keys[i], field)
			}
		}
		return nil
	}

	data, err := storage.Bytes()
	if err != nil {
		route.requirements.NativeState = true
		return nil
	}
	// The request has already passed JSON validation. Borrow the immutable
	// input during one top-level walk and preserve first-match semantics.
	var seen [len(keys)]bool
	ojson.GetBytesNoCopy(data, "@this").ForEach(func(key, value ojson.Result) bool {
		if i := slices.Index(keys[:], key.Str); i >= 0 && !seen[i] {
			seen[i] = true
			inspectRelayField(&route.requirements, key.Str, value)
		}
		return true
	})
	return nil
}

func inspectRelayField(req *service.HTTPRelayRequirements, key string, value ojson.Result) {
	switch key {
	case "previous_response_id", "conversation", "web_search_options", "cachedContent", "cached_content":
		if value.Exists() && value.Type != ojson.Null && value.Raw != `""` {
			req.NativeState = true
		}
		if key == "web_search_options" && value.IsObject() {
			req.HostedTools = true
		}
	case "background":
		req.NativeState = req.NativeState || value.Bool()
	case "include":
		req.NativeState = req.NativeState || strings.Contains(value.Raw, "reasoning.encrypted_content")
	case "functions":
		req.Tools = req.Tools || len(value.Array()) > 0
	case "tools":
		for _, tool := range value.Array() {
			req.Tools = true
			typ := tool.Get("type").Str
			hosted := typ != "" && typ != "function" && typ != "custom"
			req.HostedTools = req.HostedTools || hosted
			switch req.Format {
			case types.RelayFormatGemini:
				if !tool.IsObject() {
					req.NativeState = true
				}
				tool.ForEach(func(name, _ ojson.Result) bool {
					if name.Str != "functionDeclarations" && name.Str != "function_declarations" {
						req.HostedTools, req.NativeState = true, true
						return false
					}
					return true
				})
			case types.RelayFormatClaude:
				req.NativeState = req.NativeState || typ != "" && typ != "custom"
			default:
				req.NativeState = req.NativeState || hosted
			}
		}
	case "response_format":
		typ := value.Get("type").Str
		req.StructuredOutput = req.StructuredOutput || typ != "" && typ != "text"
	case "text":
		req.StructuredOutput = req.StructuredOutput || value.Get("format.type").Str == "json_schema"
	case "max_tokens", "max_completion_tokens", "max_output_tokens", "max_tokens_to_sample":
		req.OutputTokens = max(req.OutputTokens, value.Int())
	case "generationConfig", "generation_config":
		req.OutputTokens = max(req.OutputTokens, value.Get("maxOutputTokens").Int(), value.Get("max_output_tokens").Int())
		req.StructuredOutput = req.StructuredOutput || value.Get("responseSchema").Exists() || value.Get("response_schema").Exists() ||
			strings.Contains(value.Get("responseMimeType").Str, "json") || strings.Contains(value.Get("response_mime_type").Str, "json")
	case "input", "messages", "contents":
		inspectRelayInput(value, req.InputModalities)
		if req.NativeState {
			return
		}
		for _, item := range value.Array() {
			if key == "contents" {
				for _, part := range item.Get("parts").Array() {
					if part.Get("thoughtSignature").Exists() || part.Get("thought_signature").Exists() ||
						part.Get("fileData").Exists() || part.Get("file_data").Exists() {
						req.NativeState = true
						return
					}
				}
				continue
			}
			if item.Get("encrypted_content").Exists() || item.Get("type").Str == "item_reference" ||
				item.Get("file_id").Exists() || item.Get("audio.id").Exists() {
				req.NativeState = true
				return
			}
			for _, part := range item.Get("content").Array() {
				if part.Get("encrypted_content").Exists() || part.Get("type").Str == "redacted_thinking" ||
					part.Get("signature").Exists() || part.Get("file_id").Exists() {
					req.NativeState = true
					return
				}
			}
		}
	}
}

func inspectRelayInput(value ojson.Result, modalities map[string]bool) {
	if !value.IsArray() && !value.IsObject() {
		return
	}
	typ := value.Get("type").Str
	switch typ {
	case "image", "image_url", "input_image":
		modalities["image"] = true
	case "audio", "input_audio":
		modalities["audio"] = true
	case "video", "video_url", "input_video":
		modalities["video"] = true
	case "file", "input_file", "document":
		modalities["file"] = true
	}
	mimeType := value.Get("mimeType").Str
	if mimeType == "" {
		mimeType = value.Get("mime_type").Str
	}
	if mimeType != "" {
		modality, _, _ := strings.Cut(mimeType, "/")
		switch modality {
		case "image", "audio", "video":
			modalities[modality] = true
		default:
			modalities["file"] = true
		}
	}
	value.ForEach(func(key, child ojson.Result) bool {
		// Restrict traversal to protocol content containers. Tool schemas and JSON
		// text can contain arbitrary keys resembling modality descriptions.
		if value.IsArray() || key.Str == "content" || key.Str == "parts" || key.Str == "inlineData" || key.Str == "inline_data" || key.Str == "fileData" || key.Str == "file_data" {
			inspectRelayInput(child, modalities)
		}
		return true
	})
}
