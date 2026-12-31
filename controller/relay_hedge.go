package controller

import (
	"context"
	"errors"
	"maps"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
)

// SDK transports and plugin plans own their response and retry lifecycles.
// Hedge only adapters whose shared sender can pause before response handling.
func relayHedgeChannel(channelType int) bool {
	apiType, _ := common.ChannelType2APIType(channelType)
	if slices.Contains([]int{constant.ChannelTypeTaskPlugin, constant.ChannelTypeCodex, constant.ChannelTypeVertexAi, constant.ChannelTypeAws,
		constant.ChannelTypeBaidu, constant.ChannelTypeZhipu, constant.ChannelTypeAli, constant.ChannelTypeTencent,
		constant.ChannelTypeCoze, constant.ChannelTypeJimeng, constant.ChannelTypeReplicate}, channelType) {
		return false
	}
	return slices.Contains([]int{
		constant.APITypeOpenAI, constant.APITypeAnthropic, constant.APITypeGemini,
		constant.APITypeOpenRouter, constant.APITypeXinference,
		constant.APITypeNewAPI, constant.APITypeSub2API, constant.APITypeAdvancedCustom,
		constant.APITypeDeepSeek, constant.APITypeXai, constant.APITypeMoonshot, constant.APITypeMistral,
	}, apiType)
}

func relayHedgeExclusion(c *gin.Context, info *relaycommon.RelayInfo, bound bool) string {
	if bound {
		return "source_bound"
	}
	if !relayHedgeChannel(common.GetContextKeyInt(c, constant.ContextKeyChannelType)) {
		return "first_output_channel_unsupported"
	}
	if _, exists := c.Get("request_plugin_plan"); exists {
		return "first_output_request_plugin_plan"
	}
	if _, pinned, _ := service.GetChannelConstraints(c).ResolvedPin(); pinned {
		return "pinned_channel"
	}
	if service.RequestPolicy(c).SessionMode == "strict" || service.ShouldSkipRetryAfterChannelAffinityFailure(c) {
		return "strict_session"
	}
	switch info.RelayMode {
	case relayconstant.RelayModeGemini:
		if strings.HasSuffix(c.Request.URL.Path, ":generateContent") || strings.HasSuffix(c.Request.URL.Path, ":streamGenerateContent") {
			return ""
		}
	case relayconstant.RelayModeChatCompletions, relayconstant.RelayModeCompletions, relayconstant.RelayModeResponses:
		return ""
	}
	if info.RelayFormat == types.RelayFormatClaude {
		return ""
	}
	return "first_output_relay_mode_unsupported"
}

type relayHedgeAttempt struct {
	c           *gin.Context
	info        *relaycommon.RelayInfo
	channel     *model.Channel
	source      [32]byte
	lease       *service.HTTPRelayLease
	budget      *service.HTTPRelayBudget
	cancel      context.CancelFunc
	permit      chan struct{}
	stopped     chan struct{} // no further access to shared request state
	done        chan struct{}
	err         *types.NewAPIError
	interrupted bool
	retryAfter  time.Time
}

type relayHedgeSelection struct {
	*relayHTTPSelection
	template         *gin.Context
	info             *relaycommon.RelayInfo
	initial          *model.Channel
	initialErr       *types.NewAPIError
	sequential       *model.Channel
	rejected         map[[32]byte]bool
	rejectedChannels map[int]bool
	lastRejection    *types.NewAPIError
	retryable        bool
}

func (selection *relayHedgeSelection) next(parallel bool) (*relayHedgeAttempt, *types.NewAPIError) {
	for range maxRelayCandidates {
		if err := selection.c.Request.Context().Err(); err != nil {
			return nil, types.NewError(err, types.ErrorCodeDoRequestFailed)
		}
		channel := selection.initial
		initial := channel != nil
		selection.initial = nil
		group := selection.info.UsingGroup
		if channel == nil {
			var err error
			channel, group, err = service.CacheGetRandomSatisfiedChannel(selection.retry)
			if err != nil || channel == nil {
				return nil, nil
			}
		}
		if selection.rejectedChannels[channel.Id] || service.HTTPRelayChannelFormatMismatch(channel.Type, selection.info.RelayFormat) != "" {
			selection.retry.ExcludedChannelIDs = append(selection.retry.ExcludedChannelIDs, channel.Id)
			continue
		}
		// A serial-only adapter cannot race an active writer. Leave it eligible
		// until the current round ends, before considering lower priorities.
		if !relayHedgeChannel(channel.Type) {
			if !parallel {
				selection.sequential = channel
			}
			return nil, nil
		}
		selection.retry.ExcludedChannelIDs = append(selection.retry.ExcludedChannelIDs, channel.Id)
		attemptContext := selection.template.Copy()
		attemptContext.Writer = &relayCandidateWriter{ResponseWriter: selection.c.Writer, headers: selection.headers.Clone()}
		attemptContext.Request = selection.c.Request.Clone(selection.c.Request.Context())
		common.SetContextKey(attemptContext, constant.ContextKeyResponseStreamStatus, (*relaycommon.StreamStatus)(nil))
		attemptContext.Set("http_relay_stream_error_pending", false)
		attemptContext.Set("http_response_event_sequence", 0)
		policy := service.RequestPolicy(selection.c)
		attemptContext.Set("request_policy_state", &service.RequestPolicyState{
			StartedAt: policy.StartedAt, SessionMode: policy.SessionMode, Attempts: selection.attempts,
		})
		setupErr := selection.initialErr
		if !initial {
			setupErr = middleware.SetupContextForSelectedChannel(attemptContext, channel, selection.info.OriginModelName)
		}
		if setupErr != nil {
			service.RecordPolicyFailure(attemptContext, channel.Id, setupErr, service.PolicyDecision{Action: "skip", Reason: "channel_setup_failed", Source: "channel"})
			continue
		}
		// Model mapping and admission need only the candidate's channel metadata.
		// InitChannelMeta must never reset the model on the shared request.
		info := selection.info.CloneHTTPAttempt(nil)
		info.UsingGroup = group
		if info.TokenGroup == "auto" {
			common.SetContextKey(attemptContext, constant.ContextKeyAutoGroup, group)
		}
		info.PriceData.GroupRatioInfo = helper.HandleGroupRatio(attemptContext, info)
		if info.TieredBillingSnapshot == nil && group != selection.info.UsingGroup && info.PriceData.GroupRatioInfo.GroupRatio > selection.info.PriceData.GroupRatioInfo.GroupRatio {
			continue
		}
		info.InitChannelMeta(attemptContext)
		if err := helper.ModelMappedHelper(attemptContext, info, nil); err != nil {
			continue
		}
		if service.HTTPRelayCapabilityMismatch(channel.Id, info.UpstreamModelName, selection.requirements) != "" {
			continue
		}
		source := service.HTTPRelaySource(strings.TrimRight(channel.GetBaseURL(), "/"), info.UpstreamModelName, info.ApiKey)
		if selection.sources[source] || selection.rejected[source] {
			continue
		}
		// Ingress runs before validation and requests with a plugin plan cannot
		// race. Each handler changes the model on its own top-level request and
		// deep-copies the nested input before conversion or any other edits.
		switch request := selection.info.Request.(type) {
		case *dto.GeneralOpenAIRequest:
			info.Request = common.GetPointer(*request)
		case *dto.OpenAIResponsesRequest:
			info.Request = common.GetPointer(*request)
		case *dto.ClaudeRequest:
			info.Request = common.GetPointer(*request)
		case *dto.GeminiChatRequest:
			info.Request = common.GetPointer(*request)
		default:
			parsed, err := helper.GetAndValidateRequest(attemptContext, selection.info.RelayFormat)
			if err != nil {
				return nil, types.NewErrorWithStatusCode(err, types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
			}
			info.Request = parsed
		}
		lease, unavailable := service.AcquireHTTPRelayChannel(selection.c.Request.Context(), channel.Id, source)
		if lease == nil {
			selection.retryable = true
			service.RequestPolicy(selection.c).AddEvent(service.PolicyEvent{ChannelID: channel.Id, Group: group, Decision: service.PolicyDecision{Action: "skip", Reason: unavailable, Source: "routing"}})
			continue
		}
		if billingErr := service.PrepareTieredBillingForSelectedGroup(attemptContext, info); billingErr != nil {
			lease.Finish("neutral", time.Time{})
			return nil, billingErr
		}
		if lease.IsProbe() {
			service.RequestPolicy(selection.c).AddEvent(service.PolicyEvent{ChannelID: channel.Id, Group: group, Decision: service.PolicyDecision{Action: "probe", Reason: "channel_recovery_generation", Source: "routing"}})
		}
		// A free initial group can acquire its single billing session on a paid fallback.
		selection.info.Billing = info.Billing
		selection.sources[source] = true
		ctx, cancel := context.WithCancel(lease.Context())
		ctx, budget := selection.budget.WithAttempt(ctx)
		body, err := selection.storage.NewReader()
		if err != nil {
			cancel()
			lease.Finish("neutral", time.Time{})
			return nil, types.NewError(err, types.ErrorCodeReadRequestBodyFailed)
		}
		attemptContext.Request = selection.c.Request.Clone(ctx)
		attemptContext.Request.Body = body
		info.RetryIndex = selection.attempts
		info.HTTPFallback = !initial
		info.DisablePing = true // only the logical request owns the waiting heartbeat
		selection.attempts++
		service.RequestPolicy(attemptContext).BeginAttempt(channel, group)
		service.AppendUsedChannel(selection.c, channel.Id)
		policy.Attempts = selection.attempts
		policy.AddEvent(service.PolicyEvent{Attempt: selection.attempts, ChannelID: channel.Id, Group: group, Decision: service.PolicyDecision{Action: "attempt", Reason: "first_output_race", Source: "routing"}})
		return &relayHedgeAttempt{c: attemptContext, info: info, channel: channel, source: source, lease: lease, budget: budget, cancel: cancel, permit: make(chan struct{}), stopped: make(chan struct{}), done: make(chan struct{})}, nil
	}
	return nil, nil
}

// Only temporary failures are candidates for recovery in a later pass.
func (selection *relayHedgeSelection) recordRetry(attempt *relayHedgeAttempt, transient bool) {
	if skipHTTPRelayRevisit(attempt.err) {
		if selection.rejectedChannels == nil {
			selection.rejectedChannels = make(map[int]bool)
		}
		selection.rejectedChannels[attempt.channel.Id] = true
	} else if transient {
		selection.retryable = true
		return
	}
	selection.rejected[attempt.source] = true
	selection.lastRejection = attempt.err
}

func (attempt *relayHedgeAttempt) run(ready chan<- *relayHedgeAttempt, finished chan<- *relayHedgeAttempt) {
	defer close(attempt.done)
	defer func() {
		// Capture this before the winner cancels even completed candidates.
		attempt.interrupted = attempt.c.Request.Context().Err() != nil
		finished <- attempt
	}()
	defer attempt.c.Request.Body.Close()
	defer func() { attempt.retryAfter = attempt.budget.FinishAttempt() }()
	// The request body reader and budget above belong to this attempt.
	// A winner can start while they close, but settlement still waits for done.
	defer close(attempt.stopped)
	defer func() {
		if recovered := recover(); recovered != nil {
			logger.LogError(attempt.c, "relay candidate panicked")
			attempt.err = types.NewError(errors.New("relay candidate panicked"), types.ErrorCodeBadResponse, types.ErrOptionWithSkipRetry())
		}
	}()
	handedOff := false
	ctx := service.WithHTTPRelayHandoff(attempt.c.Request.Context(), func(ctx context.Context) error {
		if handedOff {
			return ctx.Err()
		}
		select {
		case ready <- attempt:
		case <-ctx.Done():
			return ctx.Err()
		}
		select {
		case <-attempt.permit:
			handedOff = true
			return ctx.Err()
		case <-ctx.Done():
			return ctx.Err()
		}
	})
	attempt.c.Request = attempt.c.Request.WithContext(ctx)
	switch attempt.info.RelayFormat {
	case types.RelayFormatClaude:
		attempt.err = relay.ClaudeHelper(attempt.c, attempt.info)
	case types.RelayFormatGemini:
		attempt.err = geminiRelayHandler(attempt.c, attempt.info)
	default:
		attempt.err = relayHandler(attempt.c, attempt.info)
	}
	helper.FinishStreamAttempt(attempt.c)
	if attempt.err == nil && attempt.c.Writer.Size() < 0 {
		attempt.err = types.NewErrorWithStatusCode(errors.New("upstream completed without a deliverable response"), types.ErrorCodeEmptyResponse, http.StatusBadGateway)
	}
}

func (attempt *relayHedgeAttempt) observeTraffic(ctx context.Context, traffic *service.GroupTraffic, roundExpired bool) {
	// Canceled losers count as activity only. A real failure already waiting
	// in the finished queue still counts even if the winner is handled first.
	if !attempt.interrupted {
		traffic.Observe(ctx, attempt.info, attempt.err)
		return
	}
	if ctx.Err() == context.DeadlineExceeded || (roundExpired && ctx.Err() == nil) {
		timeout := types.NewErrorWithStatusCode(context.DeadlineExceeded, types.ErrorCodeChannelResponseTimeExceeded, http.StatusGatewayTimeout)
		traffic.Observe(ctx, attempt.info, timeout)
	}
}

func (selection *relayHedgeSelection) collectDiscarded(attempt *relayHedgeAttempt, roundExpired bool) {
	<-attempt.done
	attempt.observeTraffic(selection.c.Request.Context(), &selection.traffic, roundExpired)
	// A real upstream response can already be queued when the winner or
	// round timer is selected. Keep its exclusion if another round starts.
	if attempt.err == nil || !skipHTTPRelayRevisit(attempt.err) {
		return
	}
	// An embedded 499 is explicit even if the stream's HTTP status was
	// 200. A canceled attempt's local timeout is not a provider response.
	if !attempt.interrupted || attempt.err.UpstreamStatusCode >= 400 || attempt.err.StatusCode == 499 {
		selection.recordRetry(attempt, false)
	}
}

func (route *relayHTTPSelection) relayHTTPHedged(info *relaycommon.RelayInfo, pingInterval time.Duration, policy operation_setting.RelayFirstOutputPolicy) *types.NewAPIError {
	c := route.c
	template := c.Copy()
	if info.IsStream && !info.DisablePing {
		helper.StartStreamKeepAlive(c, pingInterval)
	}
	defer helper.StopStreamKeepAlive(c)
	primary, primaryErr := middleware.DistributedChannel(c)
	frozenInfo := info.CloneHTTPAttempt(info.Request)
	selection := &relayHedgeSelection{
		relayHTTPSelection: route, template: template, info: frozenInfo,
		initial: primary, initialErr: primaryErr, rejected: make(map[[32]byte]bool),
	}
	ready := make(chan *relayHedgeAttempt, policy.MaxParallelAttempts)
	finished := make(chan *relayHedgeAttempt, policy.MaxParallelAttempts)
	active := make(map[*relayHedgeAttempt]bool, policy.MaxParallelAttempts)
	start := func(attempt *relayHedgeAttempt) {
		active[attempt] = true
		selection.traffic.Begin(c.Request.Context(), attempt.info)
		go attempt.run(ready, finished)
	}
	fillBackups := func() *types.NewAPIError {
		for len(active) < policy.MaxParallelAttempts {
			backup, err := selection.next(true)
			info.Billing = frozenInfo.Billing
			if err != nil || backup == nil {
				return err
			}
			start(backup)
		}
		return nil
	}
	cycleDelay := time.Duration(policy.CycleDelayMillis) * time.Millisecond
	defer func() {
		for attempt := range active {
			attempt.cancel()
		}
		for attempt := range active {
			selection.collectDiscarded(attempt, false)
			attempt.lease.Finish("neutral", time.Time{})
		}
	}()
	for c.Request.Context().Err() == nil {
		first, err := selection.next(false)
		info.Billing = frozenInfo.Billing
		if err != nil {
			return err
		}
		if first == nil {
			if channel := selection.sequential; channel != nil {
				// No contender remains. Continue on the ordinary relay with the
				// same body, billing session, group, exclusions and call budget.
				helper.StopStreamKeepAlive(c)
				*info = *frozenInfo
				service.AdoptHTTPRelayWinner(info)
				maps.Copy(route.sources, selection.rejected)
				for id := range selection.rejectedChannels {
					if !slices.Contains(route.retry.ExcludedChannelIDs, id) {
						route.retry.ExcludedChannelIDs = append(route.retry.ExcludedChannelIDs, id)
					}
				}
				setupErr := middleware.SetupContextForSelectedChannel(c, channel, info.OriginModelName)
				return route.relayHTTPSequential(info, pingInterval, false, channel, setupErr)
			}
			if !selection.retryable {
				return httpRelayExhaustedError(selection.lastRejection)
			}
			if !waitForRelaySource(c.Request.Context(), time.Now().Add(cycleDelay)) {
				break
			}
			selection.retry.ExcludedChannelIDs = []int{}
			clear(selection.sources)
			selection.retryable = false
			continue
		}
		start(first)
		hedge := time.NewTimer(time.Duration(policy.HedgeDelaySeconds * float64(time.Second)))
		round := time.NewTimer(time.Duration(policy.RoundTimeoutSeconds * float64(time.Second)))
		backupsStarted := false
		racing := true
		for racing {
			select {
			case winner := <-ready:
				if !active[winner] {
					continue
				}
				var timing *service.RelayTiming
				if len(active) > 1 {
					timing = service.RelayTimingFromRequest(c.Request)
					timing.HedgeWinnerSelected()
				}
				hedge.Stop()
				round.Stop()
				for attempt := range active {
					if attempt != winner {
						attempt.cancel()
					}
				}
				for attempt := range active {
					if attempt != winner {
						<-attempt.stopped
					}
				}
				timing.HedgeContendersStopped()
				// No canceled candidate can submit another handoff now.
				for len(ready) > 0 {
					<-ready
				}
				helper.StopStreamKeepAlive(c)
				maps.Copy(c.Writer.Header(), winner.c.Writer.Header())
				winner.c.Writer = c.Writer
				winner.info.DisablePing = info.DisablePing
				winner.c.Set("use_channel", slices.Clone(c.GetStringSlice("use_channel")))
				for _, event := range service.RequestPolicy(winner.c).Events() {
					service.RequestPolicy(c).AddEvent(event)
				}
				winner.c.Set("request_policy_state", service.RequestPolicy(c))
				// A paid backup may have opened the shared session while a free
				// primary was still generating. Settle it using the winning group.
				winner.info.Billing = frozenInfo.Billing
				service.AdoptHTTPRelayWinner(winner.info)
				timing.HedgeWinnerPermitted()
				close(winner.permit)
				// Finish the private cleanup and record exclusions before retrying.
				// The finished queue holds one notification per active candidate.
				for attempt := range active {
					if attempt != winner {
						selection.collectDiscarded(attempt, false)
						attempt.lease.Finish("neutral", time.Time{})
						delete(active, attempt)
					}
				}
				<-winner.done
				winner.cancel()
				delete(active, winner)
				for len(finished) > 0 {
					<-finished
				}

				winner.observeTraffic(c.Request.Context(), &selection.traffic, false)
				if winner.err == nil {
					winner.err = helper.HTTPStreamFailure(winner.c, winner.info)
				}
				outcome := "success"
				if winner.err != nil {
					outcome = "failure"
				}
				if c.Request.Context().Err() != nil {
					outcome = "neutral"
				}
				winner.lease.Finish(outcome, winner.retryAfter)
				*info = *winner.info
				for key, value := range winner.c.Keys {
					if key != "request_policy_state" && key != "use_channel" {
						c.Set(key, value)
					}
				}
				frozenInfo.Billing = winner.info.Billing
				c.Writer = winner.c.Writer
				if winner.err == nil {
					service.MarkRequestPolicySuccess(c, info.StreamStatus)
					return nil
				}
				winner.err = service.NormalizeViolationFeeError(winner.err)
				decision, transient := classifyHTTPRelayFailure(winner.err)
				if decision.Action != "retry" || helper.StreamResponseStarted(c) {
					return winner.err
				}
				selection.recordRetry(winner, transient)
				if !c.Writer.Written() {
					clear(c.Writer.Header())
					maps.Copy(c.Writer.Header(), route.headers)
				}
				if info.IsStream && !info.DisablePing {
					helper.StartStreamKeepAlive(c, pingInterval)
				}
				racing = false
			case attempt := <-finished:
				<-attempt.done
				attempt.cancel()
				if !active[attempt] {
					continue
				}
				delete(active, attempt)
				if attempt.err == nil {
					attempt.err = types.NewErrorWithStatusCode(errors.New("upstream returned no response"), types.ErrorCodeEmptyResponse, http.StatusBadGateway)
				}
				attempt.observeTraffic(c.Request.Context(), &selection.traffic, false)
				attempt.err = service.NormalizeViolationFeeError(attempt.err)
				decision, transient := classifyHTTPRelayFailure(attempt.err)
				if attempt.lease.Context().Err() != nil && errors.Is(attempt.err, context.Canceled) {
					decision = service.PolicyDecision{Action: "retry", Reason: "channel_lease_lost", Source: "routing"}
					transient = false
				}
				outcome := "neutral"
				if transient {
					outcome = "failure"
				}
				if c.Request.Context().Err() != nil {
					attempt.lease.Finish("neutral", time.Time{})
					return types.NewError(c.Request.Context().Err(), types.ErrorCodeDoRequestFailed)
				}
				attempt.lease.Finish(outcome, attempt.retryAfter)
				service.RecordPolicyFailure(attempt.c, attempt.channel.Id, attempt.err, decision)
				if c.Request.Context().Err() == nil {
					processChannelError(attempt.c, *types.NewChannelError(attempt.channel.Id, attempt.channel.Type, attempt.channel.Name, attempt.channel.ChannelInfo.IsMultiKey, attempt.info.ApiKey, attempt.channel.GetAutoBan()), attempt.err, attempt.info)
				}
				for _, event := range service.RequestPolicy(attempt.c).Events() {
					service.RequestPolicy(c).AddEvent(event)
				}
				if decision.Action != "retry" {
					hedge.Stop()
					round.Stop()
					return attempt.err
				}
				if decision.Reason == "channel_lease_lost" {
					selection.retryable = true
				} else {
					selection.recordRetry(attempt, transient)
				}
				if len(active) == 0 {
					racing = false
				} else if backupsStarted && policy.RefillOnFailure {
					if err := fillBackups(); err != nil {
						round.Stop()
						return err
					}
				}
			case <-hedge.C:
				backupsStarted = true
				if err := fillBackups(); err != nil {
					round.Stop()
					return err
				}
			case <-round.C:
				selection.retryable = true
				timedOutAttempts := make([]*relayHedgeAttempt, 0, len(active))
				for attempt := range active {
					timedOutAttempts = append(timedOutAttempts, attempt)
					attempt.cancel()
				}
				for _, attempt := range timedOutAttempts {
					selection.collectDiscarded(attempt, true)
					outcome := "failure"
					if c.Request.Context().Err() != nil {
						outcome = "neutral"
					}
					attempt.lease.Finish(outcome, attempt.retryAfter)
					service.RequestPolicy(c).AddEvent(service.PolicyEvent{ChannelID: attempt.channel.Id, Decision: service.PolicyDecision{Action: "retry", Reason: "first_output_round_timeout", Source: "transport"}})
					delete(active, attempt)
				}
				for len(finished) > 0 {
					<-finished
				}
				for len(ready) > 0 {
					<-ready
				}
				racing = false
			case <-c.Request.Context().Done():
				hedge.Stop()
				round.Stop()
				return types.NewError(c.Request.Context().Err(), types.ErrorCodeDoRequestFailed)
			}
		}
		hedge.Stop()
		round.Stop()
	}
	return types.NewErrorWithStatusCode(errors.New("relay request deadline exceeded"), types.ErrorCodeChannelResponseTimeExceeded, http.StatusGatewayTimeout)
}

// A candidate cannot commit headers, heartbeat or output before its handoff.
// The winner receives the logical request writer before the handoff resumes.
type relayCandidateWriter struct {
	gin.ResponseWriter
	headers http.Header
}

func (w *relayCandidateWriter) Header() http.Header { return w.headers }
func (w *relayCandidateWriter) Write([]byte) (int, error) {
	return 0, errors.New("candidate response has not won the handoff")
}
func (w *relayCandidateWriter) WriteString(string) (int, error) {
	return 0, errors.New("candidate response has not won the handoff")
}
func (w *relayCandidateWriter) WriteHeader(int) {}
func (w *relayCandidateWriter) WriteHeaderNow() {}
func (w *relayCandidateWriter) Flush()          {}
func (w *relayCandidateWriter) Written() bool   { return false }
func (w *relayCandidateWriter) Status() int     { return http.StatusOK }
func (w *relayCandidateWriter) Size() int       { return -1 }
