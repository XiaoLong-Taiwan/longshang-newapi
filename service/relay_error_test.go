package service

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/system_setting"

	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestShouldRetryRelayErrorHonorsChannelPinOnChannelError(t *testing.T) {
	err := types.NewError(errors.New("channel failed"), types.ErrorCodeChannelNoAvailableKey)
	for _, test := range []struct {
		name      string
		pin       *dto.ChannelPin
		wantRetry bool
	}{
		{name: "unrestricted channel error", wantRetry: true},
		{
			name: "single attempt pin suppresses channel error retry",
			pin: &dto.ChannelPin{
				ChannelId: 1, Source: dto.PinSourceToken, Rank: dto.PinRankToken, RetryMode: dto.PinRetrySingleAttempt,
			},
			wantRetry: false,
		},
		{
			name: "origin task pin permits retry on the same channel",
			pin: &dto.ChannelPin{
				ChannelId: 1, Source: dto.PinSourceOriginTask, Rank: dto.PinRankOriginTask, RetryMode: dto.PinRetrySameChannel,
			},
			wantRetry: true,
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			if test.pin != nil {
				GetChannelConstraints(c).AddPin(*test.pin)
			}
			assert.Equal(t, test.wantRetry, ShouldRetryRelayError(c, err, 1))
		})
	}
}

func TestProcessChannelErrorMasksDisableReasonAndNotification(t *testing.T) {
	previousDB, previousType := model.DB, common.MainDatabaseType()
	previousCache, previousRedis := common.MemoryCacheEnabled, common.RedisEnabled
	previousAutoDisable, previousErrorLog := common.AutomaticDisableChannelEnabled, constant.ErrorLogEnabled
	previousNotifyLimit := constant.NotifyLimitCount
	previousClient, previousWorker := httpClient, system_setting.WorkerUrl
	fetch := system_setting.GetFetchSetting()
	previousFetch := *fetch
	t.Cleanup(func() {
		model.DB = previousDB
		common.SetMainDatabaseType(previousType)
		common.MemoryCacheEnabled, common.RedisEnabled = previousCache, previousRedis
		common.AutomaticDisableChannelEnabled, constant.ErrorLogEnabled = previousAutoDisable, previousErrorLog
		constant.NotifyLimitCount = previousNotifyLimit
		httpClient, system_setting.WorkerUrl = previousClient, previousWorker
		*fetch = previousFetch
	})
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := database.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, database.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.User{}))
	model.DB = database
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	common.MemoryCacheEnabled, common.RedisEnabled = false, false
	common.AutomaticDisableChannelEnabled, constant.ErrorLogEnabled = true, false
	constant.NotifyLimitCount = 10
	channel := &model.Channel{Name: "relay-review", Key: "fixture-key", Type: 1, Status: common.ChannelStatusEnabled, Group: "default", Models: "test-model"}
	require.NoError(t, channel.Insert())
	notifications := make(chan []byte, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		notifications <- body
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(server.Close)
	httpClient, system_setting.WorkerUrl = server.Client(), ""
	fetch.EnableSSRFProtection = false
	settings, err := common.Marshal(kitdto.UserSetting{NotifyType: kitdto.NotifyTypeWebhook, WebhookUrl: server.URL})
	require.NoError(t, err)
	root := &model.User{Username: "notification-test-root", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Setting: string(settings)}
	require.NoError(t, database.Create(root).Error)
	notifyKey := fmt.Sprintf("%d:%s:%s", root.Id, formatNotifyType(channel.Id, common.ChannelStatusAutoDisabled), time.Now().Format("2006010215"))
	notifyLimitStore.Delete(notifyKey)
	t.Cleanup(func() { notifyLimitStore.Delete(notifyKey) })
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, "https://private.example.com")
	apiErr := types.NewErrorWithStatusCode(errors.New("upstream https://private.example.com/path?token=review-token api_key:review-secret"), types.ErrorCodeChannelNoAvailableKey, http.StatusUnauthorized)
	ProcessChannelError(c, types.ChannelError{ChannelId: channel.Id, ChannelName: channel.Name, AutoBan: true}, apiErr, nil)
	var notification WebhookPayload
	select {
	case payload := <-notifications:
		require.NoError(t, common.Unmarshal(payload, &notification))
	case <-time.After(5 * time.Second):
		t.Fatal("automatic channel-disable notification was not delivered")
	}
	loaded, err := model.GetChannelById(channel.Id, true)
	require.NoError(t, err)
	assert.Equal(t, common.ChannelStatusAutoDisabled, loaded.Status)
	wantReason := "status_code=401, upstream https://***.com/***?token=*** api_key:***"
	assert.Equal(t, wantReason, loaded.GetOtherInfo()["status_reason"])
	assert.Contains(t, notification.Content, wantReason)
	assert.NotContains(t, notification.Content, "review-token")
	assert.NotContains(t, notification.Content, "review-secret")
	assert.Equal(t, http.StatusUnauthorized, apiErr.StatusCode)
}

// Only addresses the admin configured are masked: a channel on the base URL
// new-api presets reaches a public official endpoint, and so do adaptors that
// build official endpoints themselves.
func TestUpstreamAddressesMaskOnlyConfiguredAddresses(t *testing.T) {
	for _, tc := range []struct {
		name        string
		channelType int
		baseURL     string
		origin      string
		proxyEnv    string
		message     string
		want        string
	}{
		{
			name:        "preset base URL stays readable",
			channelType: constant.ChannelTypeAnthropic,
			baseURL:     "https://api.anthropic.com",
			origin:      "https://api.anthropic.com",
			message:     "request to https://api.anthropic.com/v1/messages failed, see https://platform.claude.com/docs/en/build-with-claude/task-budgets",
			want:        "request to https://api.anthropic.com/v1/messages failed, see https://platform.claude.com/docs/en/build-with-claude/task-budgets",
		},
		{
			name:        "official endpoint built by the adaptor stays readable",
			channelType: constant.ChannelTypeVertexAi,
			origin:      "https://us-central1-aiplatform.googleapis.com",
			message:     "request to https://us-central1-aiplatform.googleapis.com/v1/projects failed",
			want:        "request to https://us-central1-aiplatform.googleapis.com/v1/projects failed",
		},
		{
			name:        "configured base URL is masked",
			channelType: constant.ChannelTypeOpenAI,
			baseURL:     "https://relay.private.example",
			origin:      "https://relay.private.example",
			message:     "request to https://relay.private.example/v1/chat/completions failed",
			want:        "request to https://***.example/***/***/*** failed",
		},
		{
			name:        "absolute Advanced Custom route is masked",
			channelType: constant.ChannelTypeAdvancedCustom,
			origin:      "https://route.private.example",
			message:     "dial tcp: lookup route.private.example: no such host",
			want:        "Network connection failed or server not responding",
		},
		{
			name:        "environment proxy is masked on a preset channel",
			channelType: constant.ChannelTypeAnthropic,
			baseURL:     "https://api.anthropic.com",
			proxyEnv:    "http://egress.private.invalid:8080",
			message:     "proxyconnect tcp: dial tcp: lookup egress.private.invalid: no such host",
			want:        "Network connection failed or server not responding",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("HTTPS_PROXY", tc.proxyEnv)
			t.Setenv("HTTP_PROXY", "")
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			common.SetContextKey(c, constant.ContextKeyChannelType, tc.channelType)
			common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, tc.baseURL)
			common.SetContextKey(c, constant.ContextKeyUpstreamRequestOrigin, tc.origin)
			apiErr := types.NewErrorWithStatusCode(errors.New(tc.message), types.ErrorCodeBadResponseStatusCode, http.StatusBadGateway)

			assert.Equal(t, tc.want, apiErr.ToOpenAIError(common.UpstreamAddresses(c)...).Message)
		})
	}
}

func TestDecideRelayRetryReasons(t *testing.T) {
	upstream := func(status int) *types.NewAPIError {
		return types.NewOpenAIError(errors.New("upstream"), types.ErrorCodeBadResponseStatusCode, status)
	}
	for _, tc := range []struct {
		name    string
		err     *types.NewAPIError
		retries int
		setup   func(*gin.Context)
		want    PolicyDecision
	}{
		{name: "retry status matched", err: upstream(http.StatusTooManyRequests), retries: 1, want: PolicyDecision{Action: "retry", Reason: "retry_status_matched", Source: "global"}},
		{name: "status outside retry rules", err: upstream(http.StatusBadRequest), retries: 1, want: PolicyDecision{Action: "stop", Reason: "status_not_retryable", Source: "global"}},
		{name: "attempt budget exhausted", err: upstream(http.StatusTooManyRequests), retries: 0, want: PolicyDecision{Action: "stop", Reason: "attempt_budget_exhausted", Source: "global"}},
		{name: "502 retries by default", err: upstream(http.StatusBadGateway), retries: 1, want: PolicyDecision{Action: "retry", Reason: "retry_status_matched", Source: "global"}},
		{name: "504 retries by default", err: upstream(http.StatusGatewayTimeout), retries: 1, want: PolicyDecision{Action: "retry", Reason: "retry_status_matched", Source: "global"}},
		{name: "524 retries by default", err: upstream(524), retries: 1, want: PolicyDecision{Action: "retry", Reason: "retry_status_matched", Source: "global"}},
		{name: "success status never retries", err: upstream(http.StatusOK), retries: 1, want: PolicyDecision{Action: "stop", Reason: "system_retry_exclusion", Source: "system"}},
		{name: "skip retry error", err: types.NewErrorWithStatusCode(errors.New("local"), types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry()), retries: 1, want: PolicyDecision{Action: "stop", Reason: "non_retryable_error", Source: "system"}},
		{name: "channel error retries without budget", err: types.NewError(errors.New("no key"), types.ErrorCodeChannelNoAvailableKey), retries: 0, want: PolicyDecision{Action: "retry", Reason: "channel_error", Source: "system"}},
		{name: "first response timeout continues to next channel", err: types.NewErrorWithStatusCode(errors.New("first response timeout"), types.ErrorCodeChannelResponseTimeExceeded, http.StatusGatewayTimeout), retries: 1, want: PolicyDecision{Action: "retry", Reason: "first_output_timeout_next_channel", Source: "system"}},
		{name: "first response timeout continues without retry budget", err: types.NewErrorWithStatusCode(errors.New("first response timeout"), types.ErrorCodeChannelResponseTimeExceeded, http.StatusGatewayTimeout), retries: 0, want: PolicyDecision{Action: "retry", Reason: "first_output_timeout_next_channel", Source: "system"}},
		{name: "first response timeout honors skip retry", err: types.NewErrorWithStatusCode(errors.New("first response timeout"), types.ErrorCodeChannelResponseTimeExceeded, http.StatusGatewayTimeout, types.ErrOptionWithSkipRetry()), retries: 1, want: PolicyDecision{Action: "stop", Reason: "non_retryable_error", Source: "system"}},
		{name: "first response timeout honors single attempt pin", err: types.NewErrorWithStatusCode(errors.New("first response timeout"), types.ErrorCodeChannelResponseTimeExceeded, http.StatusGatewayTimeout), retries: 1, setup: func(c *gin.Context) {
			GetChannelConstraints(c).AddPin(dto.ChannelPin{ChannelId: 1, Source: dto.PinSourceToken, Rank: dto.PinRankToken, RetryMode: dto.PinRetrySingleAttempt})
		}, want: PolicyDecision{Action: "stop", Reason: "pinned_channel", Source: "channel_constraint"}},
		{name: "first response timeout honors strict session", err: types.NewErrorWithStatusCode(errors.New("first response timeout"), types.ErrorCodeChannelResponseTimeExceeded, http.StatusGatewayTimeout), retries: 1, setup: func(c *gin.Context) {
			c.Set(ginKeyChannelAffinitySkipRetry, true)
			RequestPolicy(c).SessionModeSource = "global"
		}, want: PolicyDecision{Action: "stop", Reason: "strict_session", Source: "global"}},
		{name: "single attempt pin", err: upstream(http.StatusTooManyRequests), retries: 1, setup: func(c *gin.Context) {
			GetChannelConstraints(c).AddPin(dto.ChannelPin{ChannelId: 1, Source: dto.PinSourceToken, Rank: dto.PinRankToken, RetryMode: dto.PinRetrySingleAttempt})
		}, want: PolicyDecision{Action: "stop", Reason: "pinned_channel", Source: "channel_constraint"}},
		{name: "strict session", err: upstream(http.StatusTooManyRequests), retries: 1, setup: func(c *gin.Context) {
			c.Set(ginKeyChannelAffinitySkipRetry, true)
			RequestPolicy(c).SessionModeSource = "global"
		}, want: PolicyDecision{Action: "stop", Reason: "strict_session", Source: "global"}},
		{name: "upstream context canceled retries while client is connected", err: types.NewError(context.Canceled, types.ErrorCodeDoRequestFailed), retries: 1, want: PolicyDecision{Action: "retry", Reason: "upstream_request_canceled", Source: "transport"}},
		{name: "upstream cancellation honors regular retry budget", err: types.NewError(context.Canceled, types.ErrorCodeDoRequestFailed), retries: 0, want: PolicyDecision{Action: "stop", Reason: "attempt_budget_exhausted", Source: "global"}},
		{name: "client context canceled stops retry", err: types.NewError(context.Canceled, types.ErrorCodeDoRequestFailed), retries: 1, setup: func(c *gin.Context) {
			requestContext, cancel := context.WithCancel(context.Background())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil).WithContext(requestContext)
			cancel()
		}, want: PolicyDecision{Action: "stop", Reason: "client_canceled", Source: "client"}},
		{name: "nil error", retries: 1, want: PolicyDecision{Action: "stop", Reason: "request_completed", Source: "system"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			if tc.setup != nil {
				tc.setup(c)
			}
			decision := DecideRelayRetry(c, tc.err, tc.retries)
			assert.Equal(t, tc.want, decision)
			assert.Equal(t, tc.want.Action == "retry", ShouldRetryRelayError(c, tc.err, tc.retries))
		})
	}
}

func TestNonStreamPayloadErrorsMatchEventHandling(t *testing.T) {
	for _, input := range []string{
		`{"choices":[{"message":{"content":"ordinary output"}}]}`,
		`{"choices":[{"message":{"content":"response.failed"}}]}`,
		`{"error":null,"response":{"error":{"message":"nested","status":499}}}`,
		`{"\u0065rror":{"message":"escaped","type":"rate_limit_error"}}`,
		`{"type":"response.failed"}`,
		`{"type":"response.cancelled"}`,
		`{"type":"response.ca\u006ecelled"}`,
	} {
		want := relayPayloadError("", input)
		for _, got := range []*types.NewAPIError{HTTPRelayPayloadError("", input), HTTPRelayPayloadErrorBytes([]byte(input))} {
			if want == nil {
				require.Nil(t, got)
				continue
			}
			require.NotNil(t, got)
			assert.Equal(t, want.StatusCode, got.StatusCode)
			assert.Equal(t, want.Error(), got.Error())
		}
	}
}

func TestHTTPRelayPayloadError499(t *testing.T) {
	for _, tc := range []struct {
		payload string
		status  int
	}{
		{`{"error":{"message":"closed"},"status_code":499}`, 499},
		{`{"type":"response.failed","status":499,"response":{"error":{"code":504}}}`, http.StatusGatewayTimeout},
		{`{"status":499,"error":{"type":"invalid_request_error"}}`, http.StatusBadRequest},
		{`{"status":499,"error":null,"choices":[{"delta":{"content":"client_gone"}}]}`, 0},
	} {
		err := HTTPRelayPayloadError("", tc.payload)
		if tc.status == 0 {
			assert.Nil(t, err, tc.payload)
			continue
		}
		require.NotNil(t, err, tc.payload)
		assert.Equal(t, tc.status, err.StatusCode, tc.payload)
	}
}

func TestDecideStreamFailover(t *testing.T) {
	missing := types.NewErrorWithStatusCode(io.EOF, types.ErrorCodeFirstStreamOutputMissing, http.StatusBadGateway)
	timeout := types.NewErrorWithStatusCode(context.DeadlineExceeded, types.ErrorCodeChannelResponseTimeExceeded, http.StatusGatewayTimeout)
	upstreamCanceled := types.NewError(fmt.Errorf("sending upstream request: %w", context.Canceled), types.ErrorCodeDoRequestFailed)
	upstream := func(status int) *types.NewAPIError {
		return types.NewOpenAIError(errors.New("upstream failure"), types.ErrorCodeBadResponseStatusCode, status)
	}
	transient := PolicyDecision{Action: "retry", Reason: "transient_upstream_failure_next_channel", Source: "upstream"}
	for _, tc := range []struct {
		name  string
		err   *types.NewAPIError
		setup func(*gin.Context)
		want  PolicyDecision
	}{
		{name: "missing first output 502", err: missing, want: PolicyDecision{Action: "retry", Reason: "first_output_missing_next_channel", Source: "upstream"}},
		{name: "first output timeout 504", err: timeout, want: PolicyDecision{Action: "retry", Reason: "first_output_timeout_next_channel", Source: "system"}},
		{name: "upstream 429", err: upstream(http.StatusTooManyRequests), want: transient},
		{name: "local forbidden", err: types.NewErrorWithStatusCode(errors.New("access denied"), types.ErrorCodeAccessDenied, http.StatusForbidden)},
		{name: "local 499", err: types.NewErrorWithStatusCode(errors.New("client closed"), types.ErrorCodeDoRequestFailed, 499)},
		{name: "upstream 499 after downstream cancellation", err: RelayErrorHandler(context.Background(), &http.Response{StatusCode: 499, Body: http.NoBody}, false), setup: func(c *gin.Context) {
			ctx, cancel := context.WithCancel(c.Request.Context())
			c.Request = c.Request.WithContext(ctx)
			cancel()
		}},
		{name: "upstream 500", err: upstream(http.StatusInternalServerError), want: transient},
		{name: "upstream 503", err: upstream(http.StatusServiceUnavailable), want: transient},
		{name: "upstream request canceled while client connected", err: upstreamCanceled, want: PolicyDecision{Action: "retry", Reason: "upstream_request_canceled", Source: "transport"}},
		{name: "local conversion error with 502", err: types.NewErrorWithStatusCode(errors.New("request conversion failed"), types.ErrorCodeConvertRequestFailed, http.StatusBadGateway)},
		{name: "local cancellation", err: types.NewError(context.Canceled, types.ErrorCodeConvertRequestFailed)},
		{name: "skip retry blocks first output timeout", err: types.NewErrorWithStatusCode(context.DeadlineExceeded, types.ErrorCodeChannelResponseTimeExceeded, http.StatusGatewayTimeout, types.ErrOptionWithSkipRetry())},
		{name: "strict session blocks missing first output", err: missing, setup: func(c *gin.Context) {
			RequestPolicy(c).SessionMode = "strict"
		}},
		{name: "strict affinity blocks upstream 429", err: upstream(http.StatusTooManyRequests), setup: func(c *gin.Context) {
			c.Set(ginKeyChannelAffinitySkipRetry, true)
		}},
		{name: "single attempt pin blocks missing first output", err: missing, setup: func(c *gin.Context) {
			GetChannelConstraints(c).AddPin(dto.ChannelPin{ChannelId: 1, Source: dto.PinSourceToken, Rank: dto.PinRankToken, RetryMode: dto.PinRetrySingleAttempt})
		}},
		{name: "same channel pin blocks failover on timeout", err: timeout, setup: func(c *gin.Context) {
			GetChannelConstraints(c).AddPin(dto.ChannelPin{ChannelId: 1, Source: dto.PinSourceOriginTask, Rank: dto.PinRankOriginTask, RetryMode: dto.PinRetrySameChannel})
		}},
		{name: "client cancellation blocks upstream cancellation failover", err: upstreamCanceled, setup: func(c *gin.Context) {
			requestContext, cancel := context.WithCancel(c.Request.Context())
			c.Request = c.Request.WithContext(requestContext)
			cancel()
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
			if tc.setup != nil {
				tc.setup(c)
			}
			decision, failover := DecideStreamFailover(c, tc.err)
			assert.Equal(t, tc.want, decision)
			assert.Equal(t, tc.want.Action == "retry", failover)
		})
	}
}

func useGroupTrafficMonitor(t *testing.T) {
	t.Helper()
	originalDB, originalOptions := model.DB, common.OptionMap
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	model.DB, common.OptionMap = db, make(map[string]string)
	require.NoError(t, db.AutoMigrate(&model.Option{}, &model.Ability{}, &model.SystemTask{}))
	require.NoError(t, db.Create(&model.Ability{Group: "pool", Model: "idle-check", ChannelId: 1, Enabled: true}).Error)
	require.NoError(t, model.UpdateOption(model.GroupHealthOption, `[{"group":"pool","name":"Public","model":"idle-check"}]`))
	t.Cleanup(func() {
		require.NoError(t, model.UpdateOption(model.GroupHealthOption, "[]"))
		model.DB, common.OptionMap = originalDB, originalOptions
		require.NoError(t, sqlDB.Close())
	})
}

func TestGroupHealthTrafficWithoutRedis(t *testing.T) {
	useGroupTrafficMonitor(t)
	previous, cleanup, enabled := localTraffic.windows, localTraffic.lastCleanup, common.RedisEnabled
	localTraffic.windows, localTraffic.lastCleanup, common.RedisEnabled = make(map[GroupTrafficWindow]GroupHealthSample), 0, false
	t.Cleanup(func() {
		localTraffic.windows, localTraffic.lastCleanup, common.RedisEnabled = previous, cleanup, enabled
	})
	synctest.Test(t, func(t *testing.T) {
		const id = 913
		const name = "idle-check"
		ctx := t.Context()
		monitors := map[string]string{"pool": name}
		info := &relaycommon.RelayInfo{UsingGroup: "unmonitored", ChannelMeta: &relaycommon.ChannelMeta{ChannelId: id}}
		var traffic GroupTraffic
		traffic.Begin(ctx, info)
		traffic.Observe(ctx, info, nil)
		traffic.Finish()
		info.UsingGroup = "pool"
		info.IsChannelTest = true
		traffic.Begin(ctx, info)
		traffic.Observe(ctx, info, nil)
		traffic.Finish()
		info.IsChannelTest = false
		windows, err := RecentGroupTraffic(ctx, monitors, time.Now().Unix())
		require.NoError(t, err)
		require.Empty(t, windows)
		traffic.Begin(ctx, info)
		traffic.Observe(ctx, info, types.NewError(errors.New("bad input"), types.ErrorCodeInvalidRequest))
		traffic.Finish()
		// Long generations are activity, even across multiple check intervals.
		traffic.Begin(ctx, info)
		time.Sleep(6*time.Minute + time.Second)
		synctest.Wait()
		now := time.Now().Unix()
		windows, err = RecentGroupTraffic(ctx, monitors, now)
		require.NoError(t, err)
		var active bool
		for _, sample := range windows {
			active = active || sample.RecentlyUsed(now, time.Minute)
			assert.Zero(t, sample.Total)
			assert.Zero(t, sample.Timing.Count)
		}
		assert.True(t, active)
		traffic.Observe(ctx, info, nil)
		traffic.Finish()

		info.StreamStatus = relaycommon.NewStreamStatus()
		info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonTimeout, context.DeadlineExceeded)
		traffic.Begin(ctx, info)
		traffic.Observe(ctx, info, nil)
		traffic.Finish()
		info.StreamStatus = relaycommon.NewStreamStatus()
		info.StreamStatus.RequireTerminal()
		info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonDone, nil)
		traffic.Begin(ctx, info)
		traffic.Observe(ctx, info, nil)
		traffic.Finish()
		info.StreamStatus = relaycommon.NewStreamStatus()
		info.StreamStatus.MarkCancelled()
		traffic.Begin(ctx, info)
		traffic.Observe(ctx, info, nil)
		traffic.Finish()
		windows, err = RecentGroupTraffic(ctx, monitors, now)
		require.NoError(t, err)
		var total, passed int
		for _, sample := range windows {
			total += sample.Total
			passed += sample.Passed
			if sample.Total > 0 {
				assert.Equal(t, GroupHealthLatency{Count: 3, SumMS: 361000, MaxMS: 361000}, sample.Timing)
				assert.False(t, sample.OK)
				assert.True(t, sample.RecentlyUsed(now+59, time.Minute))
				assert.False(t, sample.RecentlyUsed(now+60, time.Minute))
				assert.True(t, sample.RecentlyUsed(now+299, 5*time.Minute))
				assert.False(t, sample.RecentlyUsed(now+300, 5*time.Minute))
			}
		}
		assert.Equal(t, 3, total)
		assert.Equal(t, 1, passed)
		windows, err = RecentGroupTraffic(ctx, map[string]string{"pool": "new-model"}, now)
		require.NoError(t, err)
		assert.Empty(t, windows)
		windows, err = RecentGroupTraffic(ctx, monitors, now+3599)
		require.NoError(t, err)
		total = 0
		for _, sample := range windows {
			total += sample.Total
			if sample.Total > 0 {
				assert.True(t, sample.RecentlyUsed(now+3599, time.Hour))
			}
		}
		assert.Equal(t, 3, total)
		windows, err = RecentGroupTraffic(ctx, monitors, now+7200)
		require.NoError(t, err)
		assert.Empty(t, windows)
	})
}

func TestGroupHealthTrafficDoesNotWaitForRedis(t *testing.T) {
	useGroupTrafficMonitor(t)
	synctest.Test(t, func(t *testing.T) {
		blocked := make(chan struct{})
		client := redis.NewClient(&redis.Options{
			MaxRetries: -1, IdleCheckFrequency: -1,
			Dialer: func(context.Context, string, string) (net.Conn, error) {
				<-blocked
				return nil, errors.New("monitor unavailable")
			},
		})
		previousClient, enabled := common.RDB, common.RedisEnabled
		previous, cleanup := localTraffic.windows, localTraffic.lastCleanup
		localTraffic.windows, localTraffic.lastCleanup = make(map[GroupTrafficWindow]GroupHealthSample), 0
		common.RDB, common.RedisEnabled = client, true
		t.Cleanup(func() {
			common.RDB, common.RedisEnabled = previousClient, enabled
			localTraffic.windows, localTraffic.lastCleanup = previous, cleanup
			require.NoError(t, client.Close())
		})

		info := &relaycommon.RelayInfo{UsingGroup: "pool", ChannelMeta: &relaycommon.ChannelMeta{ChannelId: 920}}
		returned := make(chan struct{})
		go func() {
			for range 2 {
				var traffic GroupTraffic
				traffic.Begin(t.Context(), info)
				traffic.Observe(t.Context(), info, nil)
				traffic.Finish()
			}
			close(returned)
		}()
		synctest.Wait()
		select {
		case <-returned:
		default:
			t.Error("group monitoring blocked the relay on Redis")
		}
		close(blocked)
		synctest.Wait()
		windows, err := RecentGroupTraffic(t.Context(), map[string]string{"pool": "idle-check"}, time.Now().Unix())
		require.Error(t, err)
		require.Len(t, windows, 1)
		for _, sample := range windows {
			assert.Equal(t, 2, sample.Total)
			assert.Equal(t, 2, sample.Passed)
		}
	})
}

func TestGroupHealthTrafficAcrossNodes(t *testing.T) {
	server := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: server.Addr(), MaxRetries: -1})
	previousClient, enabled := common.RDB, common.RedisEnabled
	previous, cleanup := localTraffic.windows, localTraffic.lastCleanup
	localTraffic.windows, localTraffic.lastCleanup = make(map[GroupTrafficWindow]GroupHealthSample), 0
	common.RDB, common.RedisEnabled = client, true
	t.Cleanup(func() {
		common.RDB, common.RedisEnabled = previousClient, enabled
		localTraffic.windows, localTraffic.lastCleanup = previous, cleanup
		require.NoError(t, client.Close())
	})

	ctx := t.Context()
	const id = 919
	const name = "shared"
	const now = int64(1800000100)
	remote := GroupHealthSample{Group: "pool", Model: name, At: now - 1, UsedAt: now - 1, Total: 2, Passed: 1, LatencyMS: common.GetPointer(int64(53))}
	key := remote.Window()
	// Two identical deliveries, then a late older update from the other node.
	for _, version := range []int{2, 2, 1} {
		remote.Total = version
		payload, err := common.Marshal(remote)
		require.NoError(t, err)
		require.NoError(t, recordTrafficScript.Run(ctx, client, []string{key.redisKey()}, "peer", version, payload, 900).Err())
	}
	lease, reason := AcquireHTTPRelayChannel(ctx, id, HTTPRelaySource("provider", name, "key"))
	require.NotNil(t, lease, reason)
	defer lease.Finish("neutral", time.Time{})
	recordGroupTraffic("pool", name, now, 17, perfmetrics.OutcomeSuccess)
	busy, err := HTTPRelayChannelBusy(ctx, id)
	require.NoError(t, err)
	assert.True(t, busy)

	lease.Finish("success", time.Time{})
	busy, err = HTTPRelayChannelBusy(ctx, id)
	require.NoError(t, err)
	assert.False(t, busy)
	require.Eventually(t, func() bool { return server.HGet(key.redisKey(), trafficSource) != "" }, 3*time.Second, 10*time.Millisecond)
	windows, err := RecentGroupTraffic(ctx, map[string]string{"pool": name}, now)
	require.NoError(t, err)
	require.Len(t, windows, 1)
	assert.Equal(t, 3, windows[key].Total)
	assert.Equal(t, 2, windows[key].Passed)
	assert.True(t, windows[key].OK)
	assert.Equal(t, common.GetPointer(int64(17)), windows[key].LatencyMS)
	assert.Equal(t, GroupHealthLatency{Count: 2, SumMS: 70, MaxMS: 53}, windows[key].Timing)

	recordGroupTraffic("pool", name, now, 25, perfmetrics.OutcomeFailure)
	require.Eventually(t, func() bool {
		data, err := client.HGet(ctx, key.redisKey(), trafficSource).Result()
		_, payload, ok := strings.Cut(data, ":")
		var sample GroupHealthSample
		return err == nil && ok && common.UnmarshalJsonStr(payload, &sample) == nil &&
			sample.Total == 2 && sample.Passed == 1 && !sample.OK && sample.LatencyMS != nil && *sample.LatencyMS == 25
	}, 3*time.Second, 10*time.Millisecond)
	remote.Total = 3
	remote.Timing = GroupHealthLatency{Count: 3, SumMS: 120053, MaxMS: 120000}
	payload, err := common.Marshal(remote)
	require.NoError(t, err)
	require.NoError(t, recordTrafficScript.Run(ctx, client, []string{key.redisKey()}, "peer", 3, payload, 900).Err())
	windows, err = RecentGroupTraffic(ctx, map[string]string{"pool": name}, now)
	require.NoError(t, err)
	assert.Equal(t, GroupHealthLatency{Count: 5, SumMS: 120095, MaxMS: 120000}, windows[key].Timing)
	assert.Equal(t, common.GetPointer(int64(25)), windows[key].LatencyMS)

	// A wrong-type monitor key must not suppress the independent release
	// or the provider cooldown.
	lease, reason = AcquireHTTPRelayChannel(ctx, id, HTTPRelaySource("provider", name, "key"))
	require.NotNil(t, lease, reason)
	defer lease.Finish("neutral", time.Time{})
	require.NoError(t, client.Set(ctx, key.redisKey(), "wrong type", time.Minute).Err())
	_, err = RecentGroupTraffic(ctx, map[string]string{"pool": name}, now)
	require.Error(t, err)
	retryAfter := time.Now().Add(time.Minute)
	assert.True(t, lease.Finish("failure", retryAfter).After(time.Now()))
	busy, err = HTTPRelayChannelBusy(ctx, id)
	require.NoError(t, err)
	assert.False(t, busy)
}

func TestStreamPolicyReportsActualTerminationSource(t *testing.T) {
	for _, test := range []struct {
		end            relaycommon.StreamEndReason
		outcome        relaycommon.ResponseOutcome
		reason, source string
	}{
		{relaycommon.StreamEndReasonTimeout, "", "stream_timeout", "transport"},
		{relaycommon.StreamEndReasonClientGone, "", "stream_client_disconnected", "client"},
		{relaycommon.StreamEndReasonScannerErr, "", "stream_transport_error", "transport"},
		{relaycommon.StreamEndReasonDone, relaycommon.ResponseOutcomeIncomplete, "stream_incomplete", "upstream"},
		{relaycommon.StreamEndReasonDone, relaycommon.ResponseOutcomeFailed, "stream_upstream_error", "upstream"},
	} {
		t.Run(test.reason, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			stream := relaycommon.NewStreamStatus()
			stream.SetEndReason(test.end, nil)
			if test.outcome == relaycommon.ResponseOutcomeIncomplete {
				stream.MarkIncomplete("max_output_tokens")
			}
			if test.outcome == relaycommon.ResponseOutcomeFailed {
				stream.MarkFailed("upstream_error", "", http.StatusBadGateway)
			}
			MarkRequestPolicySuccess(c, stream)
			events := RequestPolicy(c).Events()
			require.Len(t, events, 1)
			assert.Equal(t, PolicyDecision{Action: "stop", Reason: test.reason, Source: test.source}, events[0].Decision)
			assert.False(t, RequestPolicy(c).Successful)
		})
	}
}

func TestRequestPolicyEventsReachLogAdminInfo(t *testing.T) {
	previousAutoDisable := common.AutomaticDisableChannelEnabled
	common.AutomaticDisableChannelEnabled = true
	t.Cleanup(func() { common.AutomaticDisableChannelEnabled = previousAutoDisable })
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	c.Set("auto_ban", true)
	c.Set("channel_id", 7)
	state := RequestPolicy(c)
	state.BeginAttempt(&model.Channel{Id: 7}, "default")
	apiErr := types.NewOpenAIError(errors.New("invalid credential"), types.ErrorCodeBadResponseStatusCode, http.StatusUnauthorized)
	RecordPolicyFailure(c, 7, apiErr, DecideRelayRetry(c, apiErr, 0))

	failed := model.NewLogOther()
	AppendRelayLogAdminInfo(c, nil, failed)
	events, ok := failed.Snapshot()["admin_info"].(map[string]any)["request_policy"].([]PolicyEvent)
	require.True(t, ok, "a failed relay exposes its decision events to administrators")
	require.Len(t, events, 3)
	assert.Equal(t, PolicyDecision{Action: "attempt", Reason: "channel_selected", Source: "routing"}, events[0].Decision)
	assert.Equal(t, "default", events[0].Group)
	assert.Equal(t, PolicyDecision{Action: "failure", Reason: "upstream_failure", Source: "upstream"}, events[1].Decision)
	assert.Equal(t, http.StatusUnauthorized, events[1].Status)
	assert.Equal(t, PolicyDecision{Action: "stop", Reason: "attempt_budget_exhausted", Source: "global"}, events[2].Decision)
	assert.Equal(t, "channel_disable_requested", events[2].Health, "the health entry follows the automatic disable rules")
	common.SetContextKey(c, constant.ContextKeyChannelIsMultiKey, true)
	RecordPolicyFailure(c, 7, apiErr, DecideRelayRetry(c, apiErr, 0))
	assert.Equal(t, "key_disable_requested", state.Events()[4].Health)

	state.BeginAttempt(&model.Channel{Id: 8}, "default")
	c.Set("channel_id", 8)
	MarkRequestPolicySuccess(c, nil)
	MarkRequestPolicySuccess(c, nil)
	succeeded := model.NewLogOther()
	AppendRelayLogAdminInfo(c, nil, succeeded)
	events, ok = succeeded.Snapshot()["admin_info"].(map[string]any)["request_policy"].([]PolicyEvent)
	require.True(t, ok, "a successful relay exposes its decision events to administrators")
	require.Len(t, events, 7, "the outcome is recorded once")
	assert.Equal(t, PolicyDecision{Action: "success", Reason: "request_completed", Source: "upstream"}, events[6].Decision)
	assert.Equal(t, 8, events[6].ChannelID)
	assert.Equal(t, 2, events[6].Attempt)
	assert.True(t, state.Successful)

	untouched, _ := gin.CreateTestContext(httptest.NewRecorder())
	other := model.NewLogOther()
	AppendRelayLogAdminInfo(untouched, nil, other)
	assert.NotContains(t, other.Snapshot()["admin_info"], "request_policy", "requests without decisions do not carry an empty record")
}

// Automatic disabling only reacts to failures that say something about the
// channel. Errors new-api raised itself before or without an upstream answer
// never disable it, even when their text matches a disable keyword, while
// upstream credential failures and channel errors still do.
func TestShouldDisableChannelIgnoresLocalErrors(t *testing.T) {
	previousAutoDisable := common.AutomaticDisableChannelEnabled
	common.AutomaticDisableChannelEnabled = true
	t.Cleanup(func() { common.AutomaticDisableChannelEnabled = previousAutoDisable })
	upstreamKeyErr := types.WithOpenAIError(types.OpenAIError{Message: "Incorrect API key provided", Type: "invalid_request_error", Code: "invalid_api_key"}, http.StatusUnauthorized)
	for _, tc := range []struct {
		name        string
		err         *types.NewAPIError
		source      string
		wantDisable bool
		wantRetry   bool
	}{
		{name: "upstream invalid key", err: upstreamKeyErr, source: "upstream", wantDisable: true, wantRetry: true},
		{name: "upstream keyword in a 403 response", err: types.NewOpenAIError(errors.New("Permission denied"), types.ErrorCodeBadResponseStatusCode, http.StatusForbidden), source: "upstream", wantDisable: true, wantRetry: true},
		{name: "upstream keyword in an adaptor-parsed body", err: types.NewError(errors.New("Your credit balance is too low"), types.ErrorCodeBadResponseBody), source: "upstream", wantDisable: true, wantRetry: false},
		{name: "channel key error", err: types.NewError(errors.New("invalid auth"), types.ErrorCodeChannelInvalidKey), source: "channel", wantDisable: true, wantRetry: true},
		{name: "channel model mapping error", err: types.NewError(errors.New("bad mapping"), types.ErrorCodeChannelModelMappedError, types.ErrOptionWithSkipRetry()), source: "channel", wantDisable: true, wantRetry: true},
		{name: "local 401 from request conversion", err: types.NewErrorWithStatusCode(errors.New("bad image"), types.ErrorCodeConvertRequestFailed, http.StatusUnauthorized), source: "local", wantDisable: false, wantRetry: true},
		{name: "local error carrying a disable keyword from client input", err: types.NewError(errors.New("fetch https://x.invalid/Permission denied failed"), types.ErrorCodeConvertRequestFailed), source: "local", wantDisable: false, wantRetry: true},
		{name: "override condition type mismatch", err: types.NewErrorWithStatusCode(errors.New("comparison failed for path temperature"), types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry()), source: "local", wantDisable: false, wantRetry: false},
		{name: "local wrapper around an upstream key error", err: types.NewErrorWithStatusCode(upstreamKeyErr, types.ErrorCodeInvalidRequest, http.StatusUnauthorized), source: "upstream", wantDisable: true, wantRetry: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			assert.Equal(t, tc.source, RelayErrorSource(tc.err))
			assert.Equal(t, tc.wantDisable, ShouldDisableChannel(tc.err))
			assert.Equal(t, tc.wantRetry, DecideRelayRetry(c, tc.err, 1).Action == "retry")

			c.Set("auto_ban", true)
			RecordPolicyFailure(c, 7, tc.err, DecideRelayRetry(c, tc.err, 1))
			events := RequestPolicy(c).Events()
			require.Len(t, events, 2)
			assert.Equal(t, tc.source, events[0].ErrorSource)
			wantHealth := "unchanged"
			if tc.wantDisable {
				wantHealth = "channel_disable_requested"
			}
			assert.Equal(t, wantHealth, events[1].Health, "the logged health matches the disable decision")
		})
	}
}

func TestRelayResponseBodyPreservesRemainingBytesAndReadErrors(t *testing.T) {
	body := NewValidatedRelayBody([]byte("  {\"id\":9007199254740993}"))
	t.Cleanup(func() { require.NoError(t, body.Close()) })
	_, err := io.ReadFull(body, make([]byte, 2))
	require.NoError(t, err)
	data, err := ReadRelayResponseBody(body)
	require.NoError(t, err)
	assert.Equal(t, `{"id":9007199254740993}`, string(data))
	remaining, err := io.ReadAll(body)
	require.NoError(t, err)
	assert.Empty(t, remaining)

	reader, writer := io.Pipe()
	require.NoError(t, writer.CloseWithError(io.ErrUnexpectedEOF))
	_, err = ReadRelayResponseBody(reader)
	assert.ErrorIs(t, err, io.ErrUnexpectedEOF)
	require.NoError(t, reader.Close())
}
