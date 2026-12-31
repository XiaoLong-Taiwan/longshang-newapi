package router

import (
	"cmp"
	"context"
	"fmt"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/go-redis/redis/v8"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/plugins"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestListModelsSupportsOpenAIAndGeminiAuthentication(t *testing.T) {
	setupRelayRouterTestDB(t)

	user := model.User{
		Username: "models-user",
		Status:   common.UserStatusEnabled,
		Group:    "default",
		Quota:    100,
	}
	require.NoError(t, model.DB.Create(&user).Error)
	require.NoError(t, model.DB.Create(&model.Token{
		UserId:         user.Id,
		Key:            "modelstestkey",
		Status:         common.TokenStatusEnabled,
		ExpiredTime:    -1,
		UnlimitedQuota: true,
	}).Error)

	engine := gin.New()
	SetRelayRouter(engine)

	tests := []struct {
		name           string
		path           string
		headerName     string
		expectedObject string
		expectedField  string
	}{
		{
			name:           "OpenAI bearer token",
			path:           "/v1/models",
			headerName:     "Authorization",
			expectedObject: "list",
			expectedField:  "data",
		},
		{
			name:          "Gemini API key header",
			path:          "/v1/models",
			headerName:    "x-goog-api-key",
			expectedField: "models",
		},
		{
			name:          "Gemini API key query",
			path:          "/v1/models?key=modelstestkey",
			expectedField: "models",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			request := httptest.NewRequest(http.MethodGet, test.path, nil)
			if test.headerName != "" {
				value := "modelstestkey"
				if test.headerName == "Authorization" {
					value = "Bearer " + value
				}
				request.Header.Set(test.headerName, value)
			}

			engine.ServeHTTP(recorder, request)

			require.Equal(t, http.StatusOK, recorder.Code)
			var payload map[string]any
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
			assert.Contains(t, payload, test.expectedField)
			assert.NotContains(t, payload, "error")
			if test.expectedObject != "" {
				assert.Equal(t, test.expectedObject, payload["object"])
			}
		})
	}
}

func TestGeminiRelayHandsLongRunningPredictionToPluginRoute(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, i18n.Init())
	user := model.User{Username: "veo-user", Status: common.UserStatusEnabled, Group: "default", Quota: 100}
	require.NoError(t, model.DB.Create(&user).Error)
	require.NoError(t, model.DB.Create(&model.Token{UserId: user.Id, Key: "veotestkey", Status: common.TokenStatusEnabled, ExpiredTime: -1, UnlimitedQuota: true}).Error)

	engine := gin.New()
	SetRelayRouter(engine)
	source, err := plugins.Source("google")
	require.NoError(t, err)
	registry := jsplugin.NewRegistry()
	_, err = registry.RegisterFactory(source, jsplugin.Options{Key: "google"})
	require.NoError(t, err)
	// The plugin route authenticates as in production, then names itself.
	handlers := func(generation *jsplugin.RoutingGeneration, group jsplugin.RouteGroup) []gin.HandlerFunc {
		production := productionPluginRouteHandlers(generation, group)
		return []gin.HandlerFunc{production[0], production[1], production[2], func(c *gin.Context) {
			c.String(http.StatusOK, "plugin %s for user %d", group.Bindings[0].Plugin.Meta.Key, c.GetInt("id"))
		}}
	}
	require.NoError(t, registry.SetGenerationPreparer(newPluginGenerationBuilder(engine.Routes(), nil, handlers).prepare))
	require.Empty(t, registry.RoutingErrors())
	previousRegistry := defaultPluginDispatcher.registry
	defaultPluginDispatcher.registry = registry
	t.Cleanup(func() { defaultPluginDispatcher.registry = previousRegistry })
	engine.NoRoute(defaultPluginDispatcher.dispatch)

	for _, testCase := range []struct {
		method   string
		path     string
		toPlugin bool
	}{
		{method: http.MethodPost, path: "/v1beta/models/veo-3.1-generate-preview:predictLongRunning", toPlugin: true},
		{method: http.MethodGet, path: "/v1beta/models/veo-3.1-generate-preview/operations/task_sample", toPlugin: true},
		{method: http.MethodPost, path: "/v1beta/models/gemini-2.5-flash:generateContent"},
	} {
		t.Run(testCase.path, func(t *testing.T) {
			request := httptest.NewRequest(testCase.method, testCase.path, strings.NewReader(`{}`))
			request.Header.Set("x-goog-api-key", "veotestkey")
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, request)

			if testCase.toPlugin {
				assert.Equal(t, fmt.Sprintf("plugin google for user %d", user.Id), recorder.Body.String())
				return
			}
			// The relay looks for a Gemini channel serving the model; there is none.
			assert.Equal(t, http.StatusNotFound, recorder.Code)
			assert.Contains(t, recorder.Body.String(), `"code":"model_not_found"`)
		})
	}
}

func setupRelayRouterTestDB(t *testing.T) {
	t.Helper()

	gin.SetMode(gin.TestMode)
	originalIsMasterNode := common.IsMasterNode
	originalRedisEnabled := common.RedisEnabled
	originalSQLitePath := common.SQLitePath
	originalMainDatabaseType := common.MainDatabaseType()
	originalLogDatabaseType := common.LogDatabaseType()
	originalSQLDSN, hadSQLDSN := os.LookupEnv("SQL_DSN")

	common.IsMasterNode = false
	common.RedisEnabled = false
	common.SQLitePath = fmt.Sprintf("file:%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	dsn := cmp.Or(os.Getenv("TEST_RELAY_DB_DSN"), "local")
	require.NoError(t, os.Setenv("SQL_DSN", dsn))
	require.NoError(t, model.InitDB())
	model.LOG_DB = model.DB
	t.Cleanup(func() {
		if sqlDB, err := model.DB.DB(); err == nil {
			_ = sqlDB.Close()
		}
		common.IsMasterNode = originalIsMasterNode
		common.RedisEnabled = originalRedisEnabled
		common.SQLitePath = originalSQLitePath
		common.SetDatabaseTypes(originalMainDatabaseType, originalLogDatabaseType)
		if hadSQLDSN {
			require.NoError(t, os.Setenv("SQL_DSN", originalSQLDSN))
		} else {
			require.NoError(t, os.Unsetenv("SQL_DSN"))
		}
	})
	if dsn != "local" {
		db := model.DB
		tables, err := db.Migrator().GetTables()
		require.NoError(t, err)
		require.Empty(t, tables, "TEST_RELAY_DB_DSN must name a disposable empty database")
		t.Cleanup(func() {
			require.NoError(t, db.Migrator().DropTable(&model.UserAccessToken{}, &model.SubscriptionPreConsumeRecord{},
				&model.UserSubscription{}, &model.QuotaData{}, &model.Task{}, &model.Option{}, &model.Log{},
				&model.AuditLog{}, &model.PerfMetric{}, &model.CasbinRule{}, &model.AuthzRole{},
				&model.Channel{}, &model.Ability{}, &model.Token{}, &model.User{}))
		})
	}
	require.NoError(t, model.DB.AutoMigrate(&model.User{}, &model.Token{}, &model.Ability{}))
}

func TestUtilityEndpointsAuthenticateAndUnsupportedRoutesDoNotRequireModel(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, i18n.Init())
	user := model.User{Username: "utility-user", Status: common.UserStatusEnabled, Group: "default", Quota: 100}
	require.NoError(t, model.DB.Create(&user).Error)
	require.NoError(t, model.DB.Create(&model.Token{UserId: user.Id, Key: "utilitytestkey", Status: common.TokenStatusEnabled, ExpiredTime: -1, UnlimitedQuota: true, ModelLimitsEnabled: true, ModelLimits: "allowed-model"}).Error)
	engine := gin.New()
	SetRelayRouter(engine)
	for _, tc := range []struct {
		path, method, body string
		authenticated      bool
		status             int
	}{
		{path: "/v1/files", method: http.MethodGet, status: http.StatusUnauthorized},
		{path: "/v1/files", method: http.MethodGet, authenticated: true, status: http.StatusNotImplemented},
		{path: "/v1/images/variations", method: http.MethodPost, body: "{}", authenticated: true, status: http.StatusNotImplemented},
		{path: "/v1/messages/count_tokens", method: http.MethodPost, body: "{\"model\":\"blocked-model\",\"messages\":[{\"role\":\"user\",\"content\":\"hello\"}]}", status: http.StatusUnauthorized},
		{path: "/v1/messages/count_tokens", method: http.MethodPost, body: "{\"model\":\"blocked-model\",\"messages\":[{\"role\":\"user\",\"content\":\"hello\"}]}", authenticated: true, status: http.StatusForbidden},
		{path: "/v1beta/models/blocked-model:countTokens", method: http.MethodPost, body: "{\"contents\":[{\"parts\":[{\"text\":\"hello\"}]}]}", authenticated: true, status: http.StatusForbidden},
	} {
		t.Run(tc.path+fmt.Sprint(tc.authenticated), func(t *testing.T) {
			request := httptest.NewRequest(tc.method, tc.path, strings.NewReader(tc.body))
			request.Header.Set("Content-Type", "application/json")
			if tc.authenticated {
				request.Header.Set("Authorization", "Bearer utilitytestkey")
			}
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, request)
			assert.Equal(t, tc.status, recorder.Code, recorder.Body.String())
			if tc.status == http.StatusNotImplemented {
				assert.Contains(t, recorder.Body.String(), "api_not_implemented")
				assert.Contains(t, recorder.Header().Get("Link"), "/api/capabilities")
			}
		})
	}
}

func TestRelayConsumeLogKeepsPrivateDetailsOutOfServerOutput(t *testing.T) {
	h := newRelayHarness(t)
	var output strings.Builder
	common.LogWriterMu.Lock()
	previous := gin.DefaultWriter
	gin.DefaultWriter = &output
	common.LogWriterMu.Unlock()
	t.Cleanup(func() {
		common.LogWriterMu.Lock()
		gin.DefaultWriter = previous
		common.LogWriterMu.Unlock()
	})

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Set(common.RequestIdKey, "consume-trace")
	other := model.NewLogOther()
	require.True(t, other.SetRoot("upstream_request_id", "private-upstream-detail"))
	model.RecordConsumeLog(c, h.userID, model.RecordConsumeLogParams{
		ChannelId: 12, Quota: 34, TokenName: "private-token-name", Other: other,
	})
	h.waitIdle(t)
	assert.Contains(t, output.String(), "consume-trace")
	assert.NotContains(t, output.String(), "private-upstream-detail")
	assert.NotContains(t, output.String(), "private-token-name")

	var logged model.Log
	require.NoError(t, model.LOG_DB.Where("request_id = ?", "consume-trace").Take(&logged).Error)
	assert.Equal(t, 34, logged.Quota)
	assert.Equal(t, "private-token-name", logged.TokenName)
	assert.Contains(t, logged.Other, "private-upstream-detail")
}

func TestHTTPRelayFailoverRoutes(t *testing.T) {
	for _, test := range []struct {
		name, route, body, upstreamPath, reply, result string
		channelType                                    int
	}{
		{"chat", "/v1/chat/completions", relayTestBody, "/v1/chat/completions", chatReply, "chatcmpl-1", constant.ChannelTypeOpenAI},
		{"responses", "/v1/responses", `{"model":"gpt-4o-mini","input":"hello"}`, "/v1/responses",
			`{"id":"resp_backup","object":"response","status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"backup"}]}],"usage":{"input_tokens":1000,"output_tokens":2000,"total_tokens":3000}}`, "resp_backup", constant.ChannelTypeOpenAI},
		{"messages", "/v1/messages", `{"model":"gpt-4o-mini","max_tokens":32,"messages":[{"role":"user","content":"hello"}]}`, "/v1/messages",
			`{"id":"msg_backup","type":"message","role":"assistant","model":"gpt-4o-mini","content":[{"type":"text","text":"backup"}],"stop_reason":"end_turn","usage":{"input_tokens":1000,"output_tokens":2000}}`, "msg_backup", constant.ChannelTypeAnthropic},
		{"gemini", "/v1beta/models/gpt-4o-mini:generateContent", `{"contents":[{"role":"user","parts":[{"text":"hello"}]}]}`, "/v1beta/models/gpt-4o-mini:generateContent",
			`{"candidates":[{"content":{"role":"model","parts":[{"text":"backup"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":1000,"candidatesTokenCount":2000,"totalTokenCount":3000}}`, "backup", constant.ChannelTypeGemini},
		{"embeddings", "/v1/embeddings", `{"model":"gpt-4o-mini","input":"hello"}`, "/v1/embeddings",
			`{"object":"list","data":[{"object":"embedding","index":0,"embedding":[0.5]}],"model":"gpt-4o-mini","usage":{"prompt_tokens":1000,"total_tokens":1000}}`, "embedding", constant.ChannelTypeOpenAI},
	} {
		t.Run(test.name, func(t *testing.T) {
			h := newRelayHarness(t)
			if test.name != "embeddings" {
				require.NoError(t, model.UpdateOptionsBulk(map[string]string{
					operation_setting.RelayFirstOutputPolicyKey: `{"enabled":true,"hedge_delay_seconds":0.1,"round_timeout_seconds":2,"retry_until_client_disconnect":false,"request_timeout_seconds":10}`,
				}))
				require.NoError(t, model.LoadOptionsFromDatabase())
				require.Equal(t, 0.1, operation_setting.CurrentRelayFirstOutputPolicy().HedgeDelaySeconds)
			}
			backup := newFakeUpstream(t)
			h.upstream.respond = respondWith(http.StatusTooManyRequests, "application/json", `{"error":{"message":"private-upstream-detail","code":"rate_limit_exceeded"}}`)
			backup.respond = respondWith(http.StatusOK, "application/json", test.reply)
			primaryChannel := h.newChannel(test.channelType, "primary-key")
			primaryChannel.Priority = common.GetPointer(int64(10))
			h.install(t, primaryChannel)
			backupChannel := h.newChannel(test.channelType, "backup-key")
			backupChannel.BaseURL = &backup.URL
			require.NoError(t, backupChannel.Insert())
			model.InitChannelCache()

			result := h.post(t, test.route, test.body)
			require.Equal(t, http.StatusOK, result.status, result.body)
			assert.Contains(t, result.body, test.result)
			assert.NotContains(t, result.body, "private-upstream-detail")
			assert.Equal(t, backupChannel.Id, result.log.ChannelId)
			assert.Positive(t, result.quota)
			require.Len(t, h.upstream.captured(), 1)
			requests := backup.captured()
			require.Len(t, requests, 1)
			assert.Equal(t, http.MethodPost, requests[0].Method)
			assert.Equal(t, test.upstreamPath, strings.SplitN(requests[0].URL, "?", 2)[0])
			assert.NotContains(t, requests[0].Header.Get("Authorization"), relayTestToken)
			assert.NotContains(t, requests[0].Header.Get("X-Api-Key"), relayTestToken)
			assert.NotContains(t, requests[0].Header.Get("X-Goog-Api-Key"), relayTestToken)
		})
	}
}

func TestHTTPRelayUpstream499(t *testing.T) {
	const geminiBody = `{"contents":[{"role":"user","parts":[{"text":"hello"}]}]}`
	const geminiFailure = `{"error":{"code":499,"status":"CANCELLED","message":"private-upstream-detail"}}`
	const geminiStream = "/v1beta/models/gpt-4o-mini:streamGenerateContent?alt=sse"
	const responsesStreamBody = `{"model":"gpt-4o-mini","input":"hello","stream":true}`
	chatStreamBody := strings.Replace(relayTestBody, `"max_tokens"`, `"stream":true,"max_tokens"`, 1)
	previousRetry := common.RetryTimes
	common.RetryTimes = 3
	t.Cleanup(func() { common.RetryTimes = previousRetry })

	for _, tc := range []struct {
		name, path, body string
		channel, status  int
		reply            string
		hedge            bool
	}{
		{"chat HTTP", "/v1/chat/completions", relayTestBody, constant.ChannelTypeOpenAI, 499,
			`{"error":{"message":"private-upstream-detail"}}`, false},
		{"chat JSON", "/v1/chat/completions", relayTestBody, constant.ChannelTypeOpenAI, http.StatusOK,
			`{"status":499,"error":{"message":"private-upstream-detail"}}`, true},
		{"chat stream rejected as JSON", "/v1/chat/completions", chatStreamBody, constant.ChannelTypeOpenAI, http.StatusOK,
			`{"status_code":499,"error":{"message":"private-upstream-detail"}}`, false},
		{"responses SSE", "/v1/responses", responsesStreamBody, constant.ChannelTypeOpenAI, http.StatusOK,
			`data: {"type":"error","error":{"status":499,"code":"client_gone","message":"private-upstream-detail"}}` + "\n\n", true},
		{"messages SSE", "/v1/messages", `{"model":"gpt-4o-mini","max_tokens":32,"stream":true,"messages":[{"role":"user","content":"hello"}]}`, constant.ChannelTypeAnthropic, http.StatusOK,
			`data: {"type":"error","status":499,"error":{"message":"private-upstream-detail"}}` + "\n\n", true},
		{"gemini JSON", "/v1beta/models/gpt-4o-mini:generateContent", geminiBody, constant.ChannelTypeGemini, http.StatusOK, geminiFailure, false},
		{"gemini embedding", "/v1beta/models/gpt-4o-mini:embedContent", `{"content":{"parts":[{"text":"hello"}]}}`, constant.ChannelTypeGemini, http.StatusOK, geminiFailure, false},
		{"gemini stream rejected as JSON", geminiStream, geminiBody, constant.ChannelTypeGemini, http.StatusOK, geminiFailure, false},
		{"gemini responses stream rejected as JSON", "/v1/responses", responsesStreamBody, constant.ChannelTypeGemini, http.StatusOK, geminiFailure, false},
		{"gemini SSE", geminiStream, geminiBody, constant.ChannelTypeGemini, http.StatusOK, "data: " + geminiFailure + "\n\n", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newRelayHarness(t)
			if tc.hedge {
				common.OptionMapRWMutex.Lock()
				common.OptionMap[operation_setting.RelayFirstOutputPolicyKey] = `{"enabled":true}`
				common.OptionMapRWMutex.Unlock()
			}
			h.install(t, h.newChannel(tc.channel, "primary-key"))
			contentType := "application/json"
			if strings.HasPrefix(tc.reply, "data:") {
				contentType = "text/event-stream"
			}
			h.upstream.respond = func(w http.ResponseWriter, attempt int, request capturedRequest) {
				if attempt > 1 {
					respondWith(http.StatusBadRequest, "application/json", `{"error":{"code":"invalid_request","message":"unexpected replay"}}`)(w, attempt, request)
					return
				}
				respondWith(tc.status, contentType, tc.reply)(w, attempt, request)
			}
			result := h.post(t, tc.path, tc.body)
			assert.Len(t, h.upstream.captured(), 1)
			assert.Equal(t, http.StatusServiceUnavailable, result.status, result.body)
			assert.NotContains(t, result.body, "private-upstream-detail")
			assert.Zero(t, result.quota)
		})
	}

	const partial = `data: {"candidates":[{"content":{"role":"model","parts":[{"text":"partial"}]}}],"usageMetadata":{"promptTokenCount":1000,"candidatesTokenCount":2000,"totalTokenCount":3000}}` + "\n\n"
	for _, tc := range []struct{ name, path, input string }{
		{"native", geminiStream, geminiBody},
		{"chat", "/v1/chat/completions", chatStreamBody},
		{"responses", "/v1/responses", responsesStreamBody},
	} {
		t.Run("Gemini failure after output/"+tc.name, func(t *testing.T) {
			h := newRelayHarness(t)
			h.install(t, h.newChannel(constant.ChannelTypeGemini, "primary-key"))
			h.upstream.respond = respondWith(http.StatusOK, "text/event-stream", partial+"data: "+geminiFailure+"\n\n")
			result := h.post(t, tc.path, tc.input)
			require.Equal(t, http.StatusOK, result.status, result.body)
			assert.Len(t, h.upstream.captured(), 1)
			assert.Equal(t, 1, strings.Count(result.body, "partial"), result.body)
			assert.NotContains(t, result.body, "private-upstream-detail")
			assert.Equal(t, 1, strings.Count(result.body, "first_stream_output_missing"), result.body)
			assert.NotContains(t, result.body, `"finish_reason":"stop"`)
			assert.NotContains(t, result.body, "response.completed")
			assert.Equal(t, 1000, result.log.PromptTokens)
			assert.Equal(t, 2000, result.log.CompletionTokens)
			assert.Positive(t, result.quota)
			assert.Equal(t, result.log.Quota, result.quota)
		})
	}
}

func TestHTTPRelayModelUnavailableTriesNextChannel(t *testing.T) {
	const unavailable = `{"error":{"message":"Model \"gpt-6-sol\" is not supported by any configured account in this group"}}`
	previousLog := constant.ErrorLogEnabled
	constant.ErrorLogEnabled = true
	t.Cleanup(func() { constant.ErrorLogEnabled = previousLog })
	for _, tc := range []struct {
		name                           string
		hedge, serialBackup, exhausted bool
	}{
		{name: "sequential"},
		{name: "first output", hedge: true},
		{name: "first output with serial backup", hedge: true, serialBackup: true},
		{name: "sequential all channels rejected the model", exhausted: true},
		{name: "all channels rejected the model", hedge: true, exhausted: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newRelayHarness(t)
			if tc.hedge {
				if tc.serialBackup {
					previous := common.RelayMaxUpstreamCalls
					common.RelayMaxUpstreamCalls = 1
					t.Cleanup(func() { common.RelayMaxUpstreamCalls = previous })
				}
				common.OptionMapRWMutex.Lock()
				common.OptionMap[operation_setting.RelayFirstOutputPolicyKey] = `{"enabled":true,"retry_until_client_disconnect":true}`
				common.OptionMapRWMutex.Unlock()
			}
			primary := h.newChannel(constant.ChannelTypeOpenAI, "primary-key")
			primary.Priority = common.GetPointer(int64(30))
			primary.ModelMapping = common.GetPointer(`{"gpt-4o-mini":"gpt-6-sol"}`)
			h.install(t, primary)
			h.upstream.respond = respondWith(http.StatusNotFound, "application/json", unavailable)

			backup := newFakeUpstream(t)
			second := h.newChannel(constant.ChannelTypeOpenAI, "second-key")
			second.BaseURL, second.Priority = &backup.URL, common.GetPointer(int64(20))
			if tc.serialBackup {
				second.Type = constant.ChannelTypeSiliconFlow
			} else {
				backup.respond = respondWith(http.StatusBadRequest, "application/json",
					`{"error":{"code":"invalid_request_error","message":"Model \"gpt-4o-mini\" is not supported by any configured account in this group"}}`)
			}
			require.NoError(t, second.Insert())
			last := newFakeUpstream(t)
			third := h.newChannel(constant.ChannelTypeOpenAI, "third-key")
			third.BaseURL = &last.URL
			if tc.exhausted {
				last.respond = respondWith(http.StatusBadRequest, "application/json",
					`{"error":{"code":"invalid_request_error","message":"Model not found: private-deployment"}}`)
			}
			require.NoError(t, third.Insert())
			model.InitChannelCache()

			result := h.post(t, "/v1/chat/completions", relayTestBody)
			assert.NotContains(t, result.body, "configured account")
			assert.NotContains(t, result.body, "private-deployment")
			require.Len(t, h.upstream.captured(), 1)
			assert.Contains(t, h.upstream.captured()[0].Body, `"model":"gpt-6-sol"`)
			require.Len(t, backup.captured(), 1)
			assert.Contains(t, backup.captured()[0].Body, `"model":"gpt-4o-mini"`)
			winner := third
			if tc.serialBackup {
				assert.Empty(t, last.captured())
				winner = second
			} else {
				assert.Len(t, last.captured(), 1)
				var failure model.Log
				require.NoError(t, model.LOG_DB.Where("type = ? AND channel_id = ?", model.LogTypeError, second.Id).First(&failure).Error)
				var details struct {
					Admin struct {
						Policy []service.PolicyEvent `json:"request_policy"`
					} `json:"admin_info"`
				}
				require.NoError(t, common.UnmarshalJsonStr(failure.Other, &details))
				require.NotEmpty(t, details.Admin.Policy)
				decision := details.Admin.Policy[len(details.Admin.Policy)-1]
				assert.Equal(t, 2, decision.Attempt)
				assert.Equal(t, "retry", decision.Decision.Action)
			}
			if tc.exhausted {
				assert.Equal(t, http.StatusServiceUnavailable, result.status, result.body)
				assert.Contains(t, result.body, "channel_candidates_exhausted")
				assert.Zero(t, result.quota)
				return
			}
			require.Equal(t, http.StatusOK, result.status, result.body)
			assert.Contains(t, result.body, "chatcmpl-1")
			assert.Equal(t, winner.Id, result.log.ChannelId)
			assert.Positive(t, result.quota)
			assert.Equal(t, result.log.Quota, result.quota)
		})
	}
}

func TestHTTPRelayFailoverDelivery(t *testing.T) {
	for _, test := range []struct {
		name, primaryBody string
		primaryStatus     int
		stream, failBoth  bool
		backupCalls       int
		clientError       string
	}{
		{name: "body reconstructed", primaryStatus: http.StatusServiceUnavailable, primaryBody: `{"error":{"message":"secret-upstream-detail"}}`, backupCalls: 1},
		{name: "upstream 499", primaryStatus: 499, primaryBody: `{"error":{"message":"secret-upstream-detail"}}`, backupCalls: 1},
		{name: "upstream 499 before stream output", primaryStatus: http.StatusOK, stream: true, primaryBody: "data: {\"status\":499,\"error\":{\"message\":\"secret-upstream-detail\"}}\n\n", backupCalls: 1},
		{name: "model unavailable before first output", primaryStatus: http.StatusOK, stream: true, primaryBody: "data: {\"error\":{\"type\":\"invalid_request_error\",\"message\":\"Model secret-upstream-detail is not supported by any configured account in this group\"}}\n\n", backupCalls: 1},
		{name: "JSON error in 200", primaryStatus: http.StatusOK, primaryBody: `{"error":{"type":"overloaded_error","message":"secret-upstream-detail"}}`, backupCalls: 1},
		{name: "empty JSON in 200", primaryStatus: http.StatusOK, primaryBody: `{}`, backupCalls: 1},
		{name: "all unavailable", primaryStatus: http.StatusServiceUnavailable, failBoth: true, backupCalls: 1},
		{name: "split error after SSE heartbeat", primaryStatus: http.StatusOK, stream: true, primaryBody: ": upstream keepalive\n\nevent: error\ndata: {\ndata: \"error\":{\"code\":\"overloaded_error\",\"message\":\"secret-upstream-detail\"}}\n\n", backupCalls: 1},
		{name: "metadata then EOF", primaryStatus: http.StatusOK, stream: true, primaryBody: ": tick\n\ndata: {\"choices\":[{\"delta\":{\"role\":\"assistant\",\"content\":\"\"}}]}\n\n", backupCalls: 1},
		{name: "tool arguments truncated", primaryStatus: http.StatusOK, stream: true,
			primaryBody: "data: {\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_unfinished\",\"type\":\"function\",\"function\":{\"name\":\"external_action\",\"arguments\":\"{\"}}]}}]}\n\n" +
				"data: {\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"tool_calls\"}]}\n\ndata: [DONE]\n\n", backupCalls: 1},
		{name: "already delivered before EOF", primaryStatus: http.StatusOK, stream: true, primaryBody: strings.Split(chatStream, "data: [DONE]")[0], backupCalls: 0},
		{name: "model unavailable in error type", primaryStatus: http.StatusBadRequest, primaryBody: `{"error":{"type":"model_not_found","message":"secret-upstream-detail"}}`, backupCalls: 1},
		{name: "policy failure", primaryStatus: http.StatusBadRequest, primaryBody: `{"error":{"code":"content_policy_violation","message":"secret-upstream-detail"}}`, clientError: "content_policy_violation"},
		{name: "invalid parameter", primaryStatus: http.StatusBadRequest, primaryBody: `{"error":{"code":"invalid_request_error","message":"temperature is not supported with this model"}}`, clientError: "invalid_request_error"},
	} {
		t.Run(test.name, func(t *testing.T) {
			h := newRelayHarness(t)
			backup := newFakeUpstream(t)
			primary := h.newChannel(constant.ChannelTypeOpenAI, "primary-key")
			primary.Priority = common.GetPointer(int64(10))
			primary.ModelMapping = common.GetPointer(`{"gpt-4o-mini":"primary-model"}`)
			primary.ParamOverride = common.GetPointer(`{"temperature":0.5}`)
			h.install(t, primary)
			secondary := h.newChannel(constant.ChannelTypeOpenAI, "backup-key")
			secondary.BaseURL = &backup.URL
			secondary.ModelMapping = common.GetPointer(`{"gpt-4o-mini":"backup-model"}`)
			require.NoError(t, secondary.Insert())
			model.InitChannelCache()
			contentType, input := "application/json", relayTestBody
			if test.stream {
				contentType = "text/event-stream"
				input = strings.Replace(input, `"max_tokens"`, `"stream":true,"max_tokens"`, 1)
			}
			h.upstream.respond = respondWith(test.primaryStatus, contentType, test.primaryBody)
			if test.failBoth {
				backup.respond = respondWith(http.StatusServiceUnavailable, "application/json", `{"error":{"message":"secret-upstream-detail"}}`)
			}

			result := h.post(t, "/v1/chat/completions", input)
			assert.NotContains(t, result.body, "secret-upstream-detail")
			assert.NotContains(t, result.body, "call_unfinished")
			assert.NotEmpty(t, result.header.Get(common.RequestIdKey))
			assert.Len(t, h.upstream.captured(), 1)
			assert.Len(t, backup.captured(), test.backupCalls)
			switch {
			case test.failBoth:
				assert.Equal(t, http.StatusServiceUnavailable, result.status)
				assert.Contains(t, result.body, "channel_candidates_exhausted")
				assert.Zero(t, result.quota)
			case test.clientError != "":
				assert.Equal(t, http.StatusBadRequest, result.status)
				assert.Contains(t, result.body, test.clientError)
				assert.Zero(t, result.quota)
			case test.backupCalls == 0:
				assert.Equal(t, http.StatusOK, result.status)
				assert.Contains(t, result.body, "first_stream_output_missing")
				assert.Positive(t, result.quota)
			default:
				require.Equal(t, http.StatusOK, result.status, result.body)
				assert.Contains(t, result.body, "chatcmpl-1")
				assert.Positive(t, result.quota)
				request := backup.captured()[0]
				assert.Equal(t, "Bearer backup-key", request.Header.Get("Authorization"))
				assert.Contains(t, request.Body, `"model":"backup-model"`)
				assert.Contains(t, request.Body, "hello there")
				assert.NotContains(t, request.Body, "temperature")
				assert.Contains(t, h.upstream.captured()[0].Body, `"temperature":0.5`)
			}
		})
	}
}

func TestHTTPRelayFailoverBudgets(t *testing.T) {
	t.Run("SSE heartbeat permits first output failover", func(t *testing.T) {
		h := newRelayHarness(t)
		settings := operation_setting.GetGeneralSetting()
		previous := *settings
		previousFirst := common.RelayFirstOutputTimeout
		settings.PingIntervalEnabled, settings.PingIntervalSeconds = true, 1
		common.RelayFirstOutputTimeout = 2
		t.Cleanup(func() {
			*settings = previous
			common.RelayFirstOutputTimeout = previousFirst
		})
		upstreamStopped := make(chan struct{})
		stop := make(chan struct{})
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_, _ = io.Copy(io.Discard, r.Body)
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = io.WriteString(w, ": upstream heartbeat\n\n")
			w.(http.Flusher).Flush()
			select {
			case <-r.Context().Done():
				close(upstreamStopped)
			case <-stop:
			}
		}))
		t.Cleanup(func() { close(stop); upstream.Close() })
		primary := h.newChannel(constant.ChannelTypeOpenAI, "primary-key")
		primary.BaseURL = &upstream.URL
		primary.Priority = common.GetPointer(int64(10))
		h.install(t, primary)
		require.NoError(t, h.newChannel(constant.ChannelTypeOpenAI, "backup-key").Insert())
		model.InitChannelCache()

		input := strings.Replace(relayTestBody, `"max_tokens"`, `"stream":true,"max_tokens"`, 1)
		out := h.post(t, "/v1/chat/completions", input)
		require.Equal(t, http.StatusOK, out.status, out.body)
		assert.Contains(t, out.body, ": PING")
		assert.Contains(t, out.body, "chatcmpl-1")
		assert.Contains(t, out.body, "[DONE]")
		require.Len(t, h.upstream.captured(), 1)
		select {
		case <-upstreamStopped:
		case <-time.After(3 * time.Second):
			t.Fatal("primary request was not canceled")
		}
	})

	t.Run("capacity and client cancellation release the primary", func(t *testing.T) {
		h := newRelayHarness(t)
		previousLimit := common.RelayChannelConcurrency
		common.RelayChannelConcurrency = 1
		t.Cleanup(func() { common.RelayChannelConcurrency = previousLimit })
		var upstreamCalls atomic.Int32
		upstreamStarted := make(chan struct{})
		upstreamStopped := make(chan struct{})
		stop := make(chan struct{})
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_, _ = io.Copy(io.Discard, r.Body)
			if upstreamCalls.Add(1) == 1 {
				close(upstreamStarted)
				select {
				case <-r.Context().Done():
					close(upstreamStopped)
				case <-stop:
				}
				return
			}
			writeChat(w, capturedRequest{})
		}))
		t.Cleanup(func() { close(stop); upstream.Close() })
		primary := h.newChannel(constant.ChannelTypeOpenAI, "primary-key")
		primary.BaseURL = &upstream.URL
		primary.Priority = common.GetPointer(int64(10))
		h.install(t, primary)
		backup := h.newChannel(constant.ChannelTypeOpenAI, "backup-key")
		require.NoError(t, backup.Insert())
		model.InitChannelCache()

		request := func(ctx context.Context) (*http.Response, error) {
			req, err := http.NewRequestWithContext(ctx, http.MethodPost, h.gateway.URL+"/v1/chat/completions", strings.NewReader(relayTestBody))
			if err != nil {
				return nil, err
			}
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Authorization", "Bearer "+relayTestToken)
			return http.DefaultClient.Do(req)
		}
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		firstDone := make(chan error, 1)
		go func() {
			res, err := request(ctx)
			if res != nil {
				_ = res.Body.Close()
			}
			firstDone <- err
		}()
		select {
		case <-upstreamStarted:
		case err := <-firstDone:
			t.Fatalf("primary returned before the concurrent request: %v", err)
		case <-time.After(3 * time.Second):
			t.Fatal("primary never received a request")
		}

		second, err := request(t.Context())
		require.NoError(t, err)
		_, err = io.Copy(io.Discard, second.Body)
		_ = second.Body.Close()
		require.NoError(t, err)
		require.Equal(t, http.StatusOK, second.StatusCode)
		require.Len(t, h.upstream.captured(), 1)
		require.Equal(t, int32(1), upstreamCalls.Load())
		cancel()
		select {
		case <-upstreamStopped:
		case <-time.After(3 * time.Second):
			t.Fatal("client cancellation did not stop the primary")
		}
		require.ErrorIs(t, <-firstDone, context.Canceled)
		h.waitIdle(t)

		var consumeLogs int64
		require.NoError(t, model.LOG_DB.Model(&model.Log{}).Where("type = ?", model.LogTypeConsume).Count(&consumeLogs).Error)
		assert.Equal(t, int64(1), consumeLogs)
		result := h.post(t, "/v1/chat/completions", relayTestBody)
		require.Equal(t, http.StatusOK, result.status, result.body)
		assert.Equal(t, primary.Id, result.log.ChannelId)
		assert.Equal(t, int32(2), upstreamCalls.Load())
	})

	t.Run("call cap and native response state", func(t *testing.T) {
		for _, bound := range []bool{false, true} {
			t.Run(fmt.Sprintf("bound=%v", bound), func(t *testing.T) {
				h := newRelayHarness(t)
				previous := common.RelayMaxUpstreamCalls
				if !bound {
					common.RelayMaxUpstreamCalls = 1
				}
				t.Cleanup(func() { common.RelayMaxUpstreamCalls = previous })
				backup := newFakeUpstream(t)
				primary := h.newChannel(constant.ChannelTypeOpenAI, "primary-key")
				primary.Priority = common.GetPointer(int64(10))
				h.install(t, primary)
				secondary := h.newChannel(constant.ChannelTypeOpenAI, "backup-key")
				secondary.BaseURL = &backup.URL
				require.NoError(t, secondary.Insert())
				model.InitChannelCache()
				h.upstream.respond = respondWith(http.StatusServiceUnavailable, "application/json", `{"error":{"message":"unavailable"}}`)
				var result relayOutcome
				if bound {
					result = h.post(t, "/v1/responses", `{"model":"gpt-4o-mini","input":"hello","previous_response_id":"resp_primary"}`)
				} else {
					result = h.post(t, "/v1/chat/completions", relayTestBody)
				}
				assert.Equal(t, http.StatusServiceUnavailable, result.status, result.body)
				assert.Zero(t, result.quota)
				assert.Len(t, h.upstream.captured(), 1)
				assert.Empty(t, backup.captured())
			})
		}
	})

	t.Run("total deadline cancels the active call", func(t *testing.T) {
		h := newRelayHarness(t)
		previous := common.RelayRequestTimeout
		common.RelayRequestTimeout = 1
		t.Cleanup(func() { common.RelayRequestTimeout = previous })
		stopped := make(chan struct{})
		stop := make(chan struct{})
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_, _ = io.Copy(io.Discard, r.Body)
			select {
			case <-r.Context().Done():
				close(stopped)
			case <-stop:
			}
		}))
		t.Cleanup(func() { close(stop); upstream.Close() })
		primary := h.newChannel(constant.ChannelTypeOpenAI, "primary-key")
		primary.Priority = common.GetPointer(int64(10))
		primary.BaseURL = &upstream.URL
		h.install(t, primary)
		require.NoError(t, h.newChannel(constant.ChannelTypeOpenAI, "backup-key").Insert())
		model.InitChannelCache()

		out := h.post(t, "/v1/chat/completions", relayTestBody)
		assert.Equal(t, http.StatusGatewayTimeout, out.status, out.body)
		assert.Zero(t, out.quota)
		assert.Empty(t, h.upstream.captured())
		select {
		case <-stopped:
		case <-time.After(3 * time.Second):
			t.Fatal("upstream call survived the relay deadline")
		}
	})
}

func TestHTTPRelayCapabilityAdmission(t *testing.T) {
	for _, tc := range []struct{ name, profile, body string }{
		{"tools", `{"tools":false}`, `{"model":"gpt-4o-mini","messages":[{"role":"user","content":"hi"}],"tools":[{"type":"function","function":{"name":"lookup","parameters":{"type":"object"}}}]}`},
		{"image", `{"input_modalities":["text"]}`, `{"model":"gpt-4o-mini","messages":[{"role":"user","content":[{"type":"text","text":"describe"},{"type":"image_url","image_url":{"url":"https://example.com/image.png"}}]}]}`},
		{"output limit", `{"max_output_tokens":1}`, relayTestBody},
		{"context limit", `{"max_context_tokens":1}`, relayTestBody},
		{"format", `{"formats":["claude"]}`, relayTestBody},
		{"structured output", `{"structured_output":false}`, `{"model":"gpt-4o-mini","messages":[{"role":"user","content":"hi"}],"response_format":{"type":"json_schema","json_schema":{"name":"answer","schema":{"type":"object"}}}}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newRelayHarness(t)
			primary := h.newChannel(constant.ChannelTypeOpenAI, "primary-key")
			primary.Priority = common.GetPointer(int64(10))
			primary.ModelMapping = common.GetPointer(`{"gpt-4o-mini":"intermediate","intermediate":"mapped-model"}`)
			h.install(t, primary)
			backup := newFakeUpstream(t)
			secondary := h.newChannel(constant.ChannelTypeOpenAI, "backup-key")
			secondary.BaseURL = &backup.URL
			require.NoError(t, secondary.Insert())
			model.InitChannelCache()
			require.NoError(t, service.ConfigureHTTPRelayCapabilities(fmt.Sprintf(`{"%d":{"mapped-model":%s}}`, primary.Id, tc.profile)))
			t.Cleanup(func() { require.NoError(t, service.ConfigureHTTPRelayCapabilities("")) })
			result := h.post(t, "/v1/chat/completions", tc.body)
			require.Equal(t, http.StatusOK, result.status, result.body)
			assert.Empty(t, h.upstream.captured())
			require.Len(t, backup.captured(), 1)
			assert.Equal(t, secondary.Id, result.log.ChannelId)
		})
	}
	t.Run("invalid configuration preserves last valid snapshot", func(t *testing.T) {
		require.NoError(t, service.ConfigureHTTPRelayCapabilities(`{"1":{"*":{"tools":false}}}`))
		t.Cleanup(func() { require.NoError(t, service.ConfigureHTTPRelayCapabilities("")) })
		for _, config := range []string{`{"1":{"*":{"typo":true}}}`, `{"1":{"*":{"tools":null}}}`, `{"1":{"*":{"max_context_tokens":-1}}}`, `{"1":{"*":{"formats":["unknown"]}}}`} {
			require.Error(t, service.ConfigureHTTPRelayCapabilities(config))
			assert.Equal(t, "channel_tools_unsupported", service.HTTPRelayCapabilityMismatch(1, "m", service.HTTPRelayRequirements{Tools: true}))
		}
	})
}

// This helper runs as a separate OS process, with its own DB and Go globals.
// Only the real Redis service and fake upstreams are shared between nodes.
func TestHTTPRelayNode(t *testing.T) {
	if os.Getenv("TEST_RELAY_NODE_FILE") == "" {
		t.Skip("subprocess helper")
	}
	h := newRelayHarness(t)
	primary := h.newChannel(constant.ChannelTypeOpenAI, "primary-key")
	primaryURL := os.Getenv("TEST_RELAY_NODE_PRIMARY")
	primary.BaseURL = &primaryURL
	primary.Priority = common.GetPointer(int64(10))
	h.install(t, primary)
	backup := h.newChannel(constant.ChannelTypeOpenAI, "backup-key")
	backupURL := os.Getenv("TEST_RELAY_NODE_BACKUP")
	backup.BaseURL = &backupURL
	require.NoError(t, backup.Insert())
	model.InitChannelCache()
	common.RelayChannelConcurrency = 1
	common.RelayCapacityLeaseSeconds = 3
	common.RelayRecoveryConcurrency = 1
	common.RelayMaxUpstreamCalls = 2
	common.RetryTimes = 0
	common.RedisEnabled = true
	common.RDB = redis.NewClient(&redis.Options{Addr: os.Getenv("TEST_RELAY_REDIS_ADDR"), MaxRetries: -1})
	defer common.RDB.Close()
	require.NoError(t, common.RDB.Ping(t.Context()).Err())
	require.NoError(t, os.WriteFile(os.Getenv("TEST_RELAY_NODE_FILE"), []byte(h.gateway.URL), 0600))
	<-t.Context().Done()
}

func startHTTPRelayNode(t *testing.T, primary, backup string) (string, *exec.Cmd) {
	t.Helper()
	executable, err := os.Executable()
	require.NoError(t, err)
	dir := t.TempDir()
	ready := filepath.Join(dir, "ready")
	log, err := os.Create(filepath.Join(dir, "node.log"))
	require.NoError(t, err)
	cmd := exec.Command(executable, "-test.run=^TestHTTPRelayNode$", "-test.timeout=90s")
	cmd.Env = append(os.Environ(), "TEST_RELAY_NODE_FILE="+ready, "TEST_RELAY_NODE_PRIMARY="+primary, "TEST_RELAY_NODE_BACKUP="+backup, "TEST_RELAY_DB_DSN=")
	cmd.Stdout, cmd.Stderr = log, log
	require.NoError(t, cmd.Start())
	t.Cleanup(func() { _ = cmd.Process.Kill(); _ = cmd.Wait(); _ = log.Close() })
	var url []byte
	require.Eventually(t, func() bool { url, err = os.ReadFile(ready); return err == nil }, 30*time.Second, 20*time.Millisecond)
	return string(url), cmd
}

func TestHTTPRelayCrossNodeRecovery(t *testing.T) {
	addr := os.Getenv("TEST_RELAY_REDIS_ADDR")
	if addr == "" {
		t.Skip("requires disposable Redis via TEST_RELAY_REDIS_ADDR")
	}
	client := redis.NewClient(&redis.Options{Addr: addr, MaxRetries: -1})
	defer client.Close()
	require.NoError(t, client.FlushDB(t.Context()).Err())
	defer client.FlushDB(context.Background())
	var mode atomic.Int32
	var calls atomic.Int32
	entered := make(chan struct{}, 8)
	release := make(chan struct{}, 8)
	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		calls.Add(1)
		if mode.Load() == 1 {
			w.Header().Set("Retry-After", "1")
			w.WriteHeader(503)
			_, _ = io.WriteString(w, `{"error":{"message":"private endpoint failure"}}`)
			return
		}
		if mode.Load() == 2 {
			entered <- struct{}{}
			select {
			case <-release:
			case <-r.Context().Done():
				return
			}
		}
		writeChat(w, capturedRequest{})
	}))
	t.Cleanup(primary.Close)
	backup := newFakeUpstream(t)
	nodeA, processA := startHTTPRelayNode(t, primary.URL, backup.URL)
	nodeB, _ := startHTTPRelayNode(t, primary.URL, backup.URL)
	send := func(ctx context.Context, node string) (int, string, error) {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, node+"/v1/chat/completions", strings.NewReader(relayTestBody))
		if err != nil {
			return 0, "", err
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+relayTestToken)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			return 0, "", err
		}
		defer res.Body.Close()
		body, err := io.ReadAll(res.Body)
		if err == nil {
			deadline := time.Now().Add(3 * time.Second)
			for client.ZCard(ctx, "relay:{http-relay}:channel:2").Val() > 0 && time.Now().Before(deadline) {
				select {
				case <-ctx.Done():
					return res.StatusCode, string(body), ctx.Err()
				case <-time.After(10 * time.Millisecond):
				}
			}
		}
		return res.StatusCode, string(body), err
	}
	// A holds its slot beyond one lease period. B must use backup while A renews.
	mode.Store(2)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	first := make(chan error, 1)
	go func() { _, _, err := send(ctx, nodeA); first <- err }()
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("primary not entered")
	}
	initialScores, err := client.ZRangeWithScores(t.Context(), "relay:{http-relay}:channel:1", 0, -1).Result()
	require.NoError(t, err)
	require.Len(t, initialScores, 1)
	require.Eventually(t, func() bool {
		scores, err := client.ZRangeWithScores(t.Context(), "relay:{http-relay}:channel:1", 0, -1).Result()
		return err == nil && len(scores) == 1 && scores[0].Score > initialScores[0].Score+2000
	}, 4*time.Second, 20*time.Millisecond, "active lease must be renewed")
	status, body, err := send(t.Context(), nodeB)
	require.NoError(t, err)
	require.Equal(t, 200, status, body)
	assert.Equal(t, int32(1), calls.Load())
	cancel()
	require.ErrorIs(t, <-first, context.Canceled)
	require.Eventually(t, func() bool { return client.ZCard(t.Context(), "relay:{http-relay}:channel:1").Val() == 0 }, 3*time.Second, 10*time.Millisecond)
	// Failure on A opens the same source circuit seen by B.
	mode.Store(1)
	status, body, err = send(t.Context(), nodeA)
	require.NoError(t, err)
	require.Equal(t, 200, status, body)
	before := calls.Load()
	status, body, err = send(t.Context(), nodeB)
	require.NoError(t, err)
	require.Equal(t, 200, status, body)
	assert.Equal(t, before, calls.Load())
	source := service.HTTPRelaySource(primary.URL, relayTestModel, "primary-key")
	health := fmt.Sprintf("relay:{http-relay}:source:%x", source)
	until, err := client.HGet(t.Context(), health, "until").Int64()
	require.NoError(t, err)
	require.Eventually(t, func() bool { return time.Now().UnixMilli() > until }, 3*time.Second, 10*time.Millisecond)
	// Only one node owns the half-open generation. Other requests use backup.
	mode.Store(2)
	recovered := make(chan error, 1)
	go func() {
		status, _, err := send(t.Context(), nodeA)
		if err == nil && status != 200 {
			err = fmt.Errorf("status %d", status)
		}
		recovered <- err
	}()
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("recovery not entered")
	}
	before = calls.Load()
	status, body, err = send(t.Context(), nodeB)
	require.NoError(t, err)
	require.Equal(t, 200, status, body)
	assert.Equal(t, before, calls.Load())
	release <- struct{}{}
	require.NoError(t, <-recovered)
	require.Eventually(t, func() bool { return client.Exists(t.Context(), health).Val() == 0 }, 3*time.Second, 10*time.Millisecond)
	mode.Store(0)
	status, body, err = send(t.Context(), nodeB)
	require.NoError(t, err)
	require.Equal(t, 200, status, body)
	assert.Equal(t, before+1, calls.Load())
	require.Eventually(t, func() bool { return client.ZCard(t.Context(), "relay:{http-relay}:channel:1").Val() == 0 }, 3*time.Second, 10*time.Millisecond)
	// Kill an actual node with an outstanding lease. Its reservation expires and
	// the surviving node can return to the primary without external cleanup.
	mode.Store(2)
	crashed := make(chan error, 1)
	go func() { _, _, err := send(t.Context(), nodeA); crashed <- err }()
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("crash request not entered")
	}
	require.NoError(t, processA.Process.Kill())
	require.Error(t, <-crashed)
	mode.Store(0)
	before = calls.Load()
	status, body, err = send(t.Context(), nodeB)
	require.NoError(t, err)
	require.Equal(t, 200, status, body)
	assert.Equal(t, before, calls.Load())
	require.Eventually(t, func() bool {
		scores, err := client.ZRangeWithScores(t.Context(), "relay:{http-relay}:channel:1", 0, -1).Result()
		return err == nil && (len(scores) == 0 || len(scores) == 1 && scores[0].Score <= float64(time.Now().UnixMilli()))
	}, 5*time.Second, 10*time.Millisecond)
	status, body, err = send(t.Context(), nodeB)
	require.NoError(t, err)
	require.Equal(t, 200, status, body)
	assert.Equal(t, before+1, calls.Load())
}

func TestHTTPRelayDistributedLeases(t *testing.T) {
	addr := os.Getenv("TEST_RELAY_REDIS_ADDR")
	if addr == "" {
		t.Skip("requires disposable Redis via TEST_RELAY_REDIS_ADDR")
	}
	previousRedis, previousClient := common.RedisEnabled, common.RDB
	previousCapacity, previousTTL, previousProbes := common.RelayChannelConcurrency, common.RelayCapacityLeaseSeconds, common.RelayRecoveryConcurrency
	client := redis.NewClient(&redis.Options{Addr: addr, MaxRetries: -1})
	common.RedisEnabled, common.RDB = true, client
	common.RelayChannelConcurrency, common.RelayCapacityLeaseSeconds, common.RelayRecoveryConcurrency = 2, 3, 1
	t.Cleanup(func() {
		_ = client.FlushDB(context.Background()).Err()
		_ = client.Close()
		common.RedisEnabled, common.RDB = previousRedis, previousClient
		common.RelayChannelConcurrency, common.RelayCapacityLeaseSeconds, common.RelayRecoveryConcurrency = previousCapacity, previousTTL, previousProbes
	})
	require.NoError(t, client.FlushDB(t.Context()).Err())
	firstSource := service.HTTPRelaySource("one", "model", "secret")
	secondSource := service.HTTPRelaySource("two", "model", "secret")
	acquire := func(id int, source [32]byte) *service.HTTPRelayLease {
		lease, reason := service.AcquireHTTPRelayChannel(t.Context(), id, source)
		require.NotNil(t, lease, reason)
		t.Cleanup(func() { lease.Finish("neutral", time.Time{}) })
		return lease
	}
	// Recovery stays closed while cold. Two sources becoming ready share one
	// global probe slot, and failed generations increase cooldown across nodes.
	for i, source := range [][32]byte{firstSource, secondSource} {
		lease := acquire(i+1, source)
		ready := lease.Finish("failure", time.Time{})
		assert.True(t, ready.After(time.Now()))
		denied, reason := service.AcquireHTTPRelayChannel(t.Context(), i+1, source)
		require.Nil(t, denied)
		assert.Equal(t, "channel_cooling_down", reason)
		require.NoError(t, client.HSet(t.Context(), fmt.Sprintf("relay:{http-relay}:source:%x", source), "until", 0).Err())
	}
	probe := acquire(1, firstSource)
	assert.True(t, probe.IsProbe())
	denied, reason := service.AcquireHTTPRelayChannel(t.Context(), 1, firstSource)
	require.Nil(t, denied)
	assert.Equal(t, "channel_recovery_in_progress", reason)
	denied, reason = service.AcquireHTTPRelayChannel(t.Context(), 2, secondSource)
	require.Nil(t, denied)
	assert.Equal(t, "channel_recovery_at_capacity", reason)
	probe.Finish("failure", time.Time{})
	health := fmt.Sprintf("relay:{http-relay}:source:%x", firstSource)
	assert.Equal(t, "2", client.HGet(t.Context(), health, "failures").Val())
	secondProbe := acquire(2, secondSource)
	secondProbe.Finish("neutral", time.Time{})
	assert.Equal(t, int64(1), client.Exists(t.Context(), fmt.Sprintf("relay:{http-relay}:source:%x", secondSource)).Val())
	secondProbe = acquire(2, secondSource)
	secondProbe.Finish("success", time.Time{})
	assert.Zero(t, client.Exists(t.Context(), fmt.Sprintf("relay:{http-relay}:source:%x", secondSource)).Val())
	// Lost ownership cancels the in-flight attempt. An old owner cannot close a
	// later circuit, even if it eventually reports success.
	require.NoError(t, client.HSet(t.Context(), health, "until", 0).Err())
	stale := acquire(1, firstSource)
	require.NoError(t, client.Del(t.Context(), "relay:{http-relay}:channel:1").Err())
	select {
	case <-stale.Context().Done():
	case <-time.After(2 * time.Second):
		t.Fatal("lost lease did not cancel generation")
	}
	require.NoError(t, client.HSet(t.Context(), health, "probe_until", 0).Err())
	require.NoError(t, client.Del(t.Context(), "relay:{http-relay}:probes").Err())
	current := acquire(1, firstSource)
	stale.Finish("success", time.Time{})
	assert.Equal(t, int64(1), client.Exists(t.Context(), health).Val())
	current.Finish("success", time.Time{})
	assert.Zero(t, client.Exists(t.Context(), health).Val())
	// A crashed owner leaves no permanent capacity reservation. Expiry prunes its
	// slot, independently of process cleanup or a successful Redis release.
	require.NoError(t, client.ZAdd(t.Context(), "relay:{http-relay}:channel:3", &redis.Z{Score: float64(time.Now().Add(-time.Second).UnixMilli()), Member: "crashed-node"}).Err())
	restored := acquire(3, secondSource)
	assert.Equal(t, int64(1), client.ZCard(t.Context(), "relay:{http-relay}:channel:3").Val())
	restored.Finish("neutral", time.Time{})
	// Configured coordination failure rejects admission with a stable reason.
	common.RDB = nil
	denied, reason = service.AcquireHTTPRelayChannel(t.Context(), 1, firstSource)
	require.Nil(t, denied)
	assert.Equal(t, "channel_coordination_unavailable", reason)
	common.RDB = client
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	denied, reason = service.AcquireHTTPRelayChannel(ctx, 1, firstSource)
	require.Nil(t, denied)
	assert.Equal(t, "request_context_done", reason)
	assert.Equal(t, "channel_format_unsupported", service.HTTPRelayChannelFormatMismatch(constant.ChannelTypeCodex, types.RelayFormatOpenAI))
	// A failure observed during a recovery generation survives its later success.
	ordinary := acquire(6, secondSource)
	failed := acquire(6, secondSource)
	failed.Finish("failure", time.Time{})
	secondHealth := fmt.Sprintf("relay:{http-relay}:source:%x", secondSource)
	require.NoError(t, client.HSet(t.Context(), secondHealth, "until", 0).Err())
	generation := acquire(7, secondSource)
	ordinary.Finish("failure", time.Time{})
	generation.Finish("success", time.Time{})
	assert.Equal(t, int64(1), client.Exists(t.Context(), secondHealth).Val())
	// A real connection failure cancels renewals and rejects fresh admission.
	disconnected := acquire(4, service.HTTPRelaySource("redis-disconnect", "model", "secret"))
	require.NoError(t, client.Close())
	select {
	case <-disconnected.Context().Done():
	case <-time.After(2 * time.Second):
		t.Fatal("Redis failure did not cancel generation")
	}
	denied, reason = service.AcquireHTTPRelayChannel(t.Context(), 5, secondSource)
	require.Nil(t, denied)
	assert.Equal(t, "channel_coordination_unavailable", reason)
}

func TestHTTPRelayFirstOutputRace(t *testing.T) {
	for _, test := range []struct {
		name                              string
		primaryWins, stream, cancelClient bool
	}{
		{name: "backup wins after heartbeat", stream: true},
		{name: "primary wins after backup starts", primaryWins: true, stream: true},
		{name: "nonstream backup wins"},
		{name: "client cancellation releases both leases", cancelClient: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			h := newRelayHarness(t)
			quotaSetting := operation_setting.GetQuotaSetting()
			previousTrust := quotaSetting.TrustQuotaUSD
			quotaSetting.TrustQuotaUSD = 0
			t.Cleanup(func() { quotaSetting.TrustQuotaUSD = previousTrust })
			common.OptionMapRWMutex.Lock()
			common.OptionMap[operation_setting.RelayFirstOutputPolicyKey] = `{"enabled":true,"hedge_delay_seconds":0.1,"round_timeout_seconds":4,"retry_until_client_disconnect":false,"request_timeout_seconds":10}`
			common.OptionMapRWMutex.Unlock()
			backupStarted, primaryStarted := make(chan struct{}), make(chan struct{})
			canceled := make(chan struct{}, 2)
			primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				close(primaryStarted)
				_, _ = io.Copy(io.Discard, r.Body)
				if test.stream {
					w.Header().Set("Content-Type", "text/event-stream")
					_, _ = io.WriteString(w, ": heartbeat\n\n")
					w.(http.Flusher).Flush()
				}
				if test.primaryWins {
					select {
					case <-backupStarted:
					case <-r.Context().Done():
						return
					}
					if test.stream {
						_, _ = io.WriteString(w, chatStream)
					} else {
						writeChat(w, capturedRequest{})
					}
					return
				}
				<-r.Context().Done()
				canceled <- struct{}{}
			}))
			t.Cleanup(primary.Close)
			backup := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				data, err := io.ReadAll(r.Body)
				assert.NoError(t, err)
				assert.Contains(t, string(data), "hello there")
				assert.Contains(t, string(data), `"model":"backup-model"`)
				assert.NotContains(t, string(data), "temperature")
				assert.Equal(t, "Bearer backup-key", r.Header.Get("Authorization"))
				select {
				case <-primaryStarted:
				case <-r.Context().Done():
					return
				}
				close(backupStarted)
				if test.primaryWins || test.cancelClient {
					<-r.Context().Done()
					canceled <- struct{}{}
					return
				}
				if test.stream {
					w.Header().Set("Content-Type", "text/event-stream")
					_, _ = io.WriteString(w, chatStream)
				} else {
					writeChat(w, capturedRequest{})
				}
			}))
			t.Cleanup(backup.Close)
			first := h.newChannel(constant.ChannelTypeOpenAI, "primary-key")
			first.BaseURL = &primary.URL
			first.Priority = common.GetPointer(int64(10))
			first.ParamOverride = common.GetPointer(`{"temperature":0.5}`)
			h.install(t, first)
			// A Responses-only adapter must not block a compatible chat backup.
			incompatible := h.newChannel(constant.ChannelTypeCodex, "incompatible-key")
			incompatible.Priority = common.GetPointer(int64(5))
			require.NoError(t, incompatible.Insert())
			second := h.newChannel(constant.ChannelTypeOpenAI, "backup-key")
			second.BaseURL = &backup.URL
			second.ModelMapping = common.GetPointer(`{"gpt-4o-mini":"backup-model"}`)
			require.NoError(t, second.Insert())
			model.InitChannelCache()
			input := relayTestBody
			if test.stream {
				input = strings.Replace(input, `"max_tokens"`, `"stream":true,"max_tokens"`, 1)
			}
			if test.cancelClient {
				var before model.Token
				require.NoError(t, model.DB.First(&before, h.tokenID).Error)
				previousCapacity := common.RelayChannelConcurrency
				common.RelayChannelConcurrency = 1
				t.Cleanup(func() { common.RelayChannelConcurrency = previousCapacity })
				ctx, cancel := context.WithCancel(t.Context())
				defer cancel()
				req, err := http.NewRequestWithContext(ctx, http.MethodPost, h.gateway.URL+"/v1/chat/completions", strings.NewReader(input))
				require.NoError(t, err)
				req.Header.Set("Content-Type", "application/json")
				req.Header.Set("Authorization", "Bearer "+relayTestToken)
				clientDone := make(chan error, 1)
				go func() {
					resp, err := http.DefaultClient.Do(req)
					if resp != nil {
						_ = resp.Body.Close()
					}
					clientDone <- err
				}()
				select {
				case <-backupStarted:
				case <-time.After(5 * time.Second):
					t.Fatal("the second upstream did not start")
				}
				cancel()
				require.ErrorIs(t, <-clientDone, context.Canceled)
				for range 2 {
					select {
					case <-canceled:
					case <-time.After(5 * time.Second):
						t.Fatal("upstream did not observe client cancellation")
					}
				}
				h.waitIdle(t)
				var after model.Token
				require.NoError(t, model.DB.First(&after, h.tokenID).Error)
				assert.Equal(t, before.RemainQuota, after.RemainQuota)
				for _, source := range []struct {
					id              int
					url, model, key string
				}{
					{first.Id, primary.URL, relayTestModel, "primary-key"},
					{second.Id, backup.URL, "backup-model", "backup-key"},
				} {
					lease, reason := service.AcquireHTTPRelayChannel(t.Context(), source.id, service.HTTPRelaySource(source.url, source.model, source.key))
					require.NotNil(t, lease, reason)
					lease.Finish("neutral", time.Time{})
				}
				return
			}
			out := h.post(t, "/v1/chat/completions", input)
			require.Equal(t, http.StatusOK, out.status, out.body)
			assert.Contains(t, out.body, "chatcmpl-1")
			assert.Positive(t, out.quota)
			expected := second.Id
			if test.primaryWins {
				expected = first.Id
			}
			assert.Equal(t, expected, out.log.ChannelId)
			select {
			case <-canceled:
			case <-time.After(time.Second):
				t.Fatal("losing upstream was not canceled")
			}
			var count int64
			require.NoError(t, model.LOG_DB.Model(&model.Log{}).Where("type = ?", model.LogTypeConsume).Count(&count).Error)
			assert.Equal(t, int64(1), count)
		})
	}
}

func TestHTTPRelayFirstOutputCycles(t *testing.T) {
	for _, recover := range []bool{true, false} {
		t.Run(fmt.Sprintf("recover=%v", recover), func(t *testing.T) {
			h := newRelayHarness(t)
			quotaSetting := operation_setting.GetQuotaSetting()
			previousTrust := quotaSetting.TrustQuotaUSD
			quotaSetting.TrustQuotaUSD = 0
			t.Cleanup(func() { quotaSetting.TrustQuotaUSD = previousTrust })
			common.OptionMapRWMutex.Lock()
			common.OptionMap[operation_setting.RelayFirstOutputPolicyKey] = `{"enabled":true,"hedge_delay_seconds":0.02,"round_timeout_seconds":0.06,"retry_until_client_disconnect":false,"request_timeout_seconds":3}`
			common.OptionMapRWMutex.Unlock()
			previous := common.RelayMaxUpstreamCalls
			common.RelayMaxUpstreamCalls = 1
			t.Cleanup(func() { common.RelayMaxUpstreamCalls = previous })
			var calls, active atomic.Int32
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				_, _ = io.Copy(io.Discard, r.Body)
				count := calls.Add(1)
				assert.Equal(t, int32(1), active.Add(1))
				defer active.Add(-1)
				if recover && count == 2 {
					writeChat(w, capturedRequest{})
					return
				}
				<-r.Context().Done()
			}))
			t.Cleanup(upstream.Close)
			channel := h.newChannel(constant.ChannelTypeOpenAI, "single-key")
			channel.BaseURL = &upstream.URL
			h.install(t, channel)
			out := h.post(t, "/v1/chat/completions", relayTestBody)
			assert.GreaterOrEqual(t, calls.Load(), int32(2))
			assert.Eventually(t, func() bool { return active.Load() == 0 }, time.Second, time.Millisecond)
			if recover {
				assert.Equal(t, http.StatusOK, out.status, out.body)
				assert.Positive(t, out.quota)
			} else {
				assert.Equal(t, http.StatusGatewayTimeout, out.status, out.body)
				assert.Zero(t, out.quota)
				assert.Contains(t, out.body, out.header.Get(common.RequestIdKey))
			}
		})
	}
}

func TestHTTPRelayRetries502UntilClientDisconnect(t *testing.T) {
	for _, channelType := range []int{constant.ChannelTypeOpenAI, constant.ChannelTypeAIProxy, constant.ChannelTypeNewAPI, constant.ChannelTypeSub2API} {
		for _, cancelClient := range []bool{false, true} {
			t.Run(fmt.Sprintf("type=%d/cancel=%v", channelType, cancelClient), func(t *testing.T) {
				h := newRelayHarness(t)
				quotaSetting := operation_setting.GetQuotaSetting()
				previousTrust := quotaSetting.TrustQuotaUSD
				quotaSetting.TrustQuotaUSD = 0
				t.Cleanup(func() { quotaSetting.TrustQuotaUSD = previousTrust })
				require.NoError(t, model.UpdateOptionsBulk(map[string]string{
					operation_setting.RelayFirstOutputPolicyKey: `{"enabled":true,"retry_until_client_disconnect":true,"hedge_delay_seconds":0.01,"round_timeout_seconds":2,"request_timeout_seconds":0.1}`,
				}))
				previousCalls := common.RelayMaxUpstreamCalls
				common.RelayMaxUpstreamCalls = 1
				t.Cleanup(func() { common.RelayMaxUpstreamCalls = previousCalls })
				started := time.Now()
				var calls atomic.Int32
				thirdStarted, canceled := make(chan struct{}), make(chan struct{})
				upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					body, err := io.ReadAll(r.Body)
					assert.NoError(t, err)
					assert.Equal(t, http.MethodPost, r.Method)
					assert.Equal(t, "/v1/chat/completions", r.URL.Path)
					assert.Equal(t, "Bearer retry-key", r.Header.Get("Authorization"))
					assert.Contains(t, string(body), "hello there")
					if calls.Add(1) < 3 {
						w.WriteHeader(http.StatusBadGateway)
						_, _ = io.WriteString(w, `{"error":{"message":"private-upstream-detail"}}`)
						return
					}
					assert.Greater(t, time.Since(started), 100*time.Millisecond)
					close(thirdStarted)
					if cancelClient {
						<-r.Context().Done()
						close(canceled)
						return
					}
					writeChat(w, capturedRequest{})
				}))
				t.Cleanup(upstream.Close)
				channel := h.newChannel(channelType, "retry-key")
				channel.BaseURL = &upstream.URL
				h.install(t, channel)
				var before model.Token
				require.NoError(t, model.DB.First(&before, h.tokenID).Error)
				if cancelClient {
					ctx, cancel := context.WithCancel(t.Context())
					defer cancel()
					req, err := http.NewRequestWithContext(ctx, http.MethodPost, h.gateway.URL+"/v1/chat/completions", strings.NewReader(relayTestBody))
					require.NoError(t, err)
					req.Header.Set("Content-Type", "application/json")
					req.Header.Set("Authorization", "Bearer "+relayTestToken)
					done := make(chan error, 1)
					go func() {
						resp, err := http.DefaultClient.Do(req)
						if resp != nil {
							_ = resp.Body.Close()
						}
						done <- err
					}()
					select {
					case <-thirdStarted:
					case <-time.After(10 * time.Second):
						t.Fatal("request did not retry past its configured deadline")
					}
					cancel()
					require.ErrorIs(t, <-done, context.Canceled)
					select {
					case <-canceled:
					case <-time.After(5 * time.Second):
						t.Fatal("upstream did not observe client cancellation")
					}
					h.waitIdle(t)
					var after model.Token
					require.NoError(t, model.DB.First(&after, h.tokenID).Error)
					assert.Equal(t, before.RemainQuota, after.RemainQuota)
					lease, reason := service.AcquireHTTPRelayChannel(t.Context(), channel.Id, service.HTTPRelaySource(upstream.URL, relayTestModel, "retry-key"))
					require.NotNil(t, lease, reason)
					lease.Finish("neutral", time.Time{})
				} else {
					out := h.post(t, "/v1/chat/completions", relayTestBody)
					require.Equal(t, http.StatusOK, out.status, out.body)
					assert.Contains(t, out.body, "chatcmpl-1")
					assert.NotContains(t, out.body, "private-upstream-detail")
					assert.Positive(t, out.quota)
				}
				assert.Equal(t, int32(3), calls.Load())
				var count int64
				require.NoError(t, model.LOG_DB.Model(&model.Log{}).Where("type = ?", model.LogTypeConsume).Count(&count).Error)
				expected := int64(1)
				if cancelClient {
					expected = 0
				}
				assert.Equal(t, expected, count)
			})
		}
	}
}

func TestParseRelayFirstOutputPolicy(t *testing.T) {
	cases := []struct {
		name, value string
		valid       bool
	}{
		{"defaults", "", true},
		{"valid", `{"enabled":true,"hedge_delay_seconds":15,"round_timeout_seconds":25,"retry_until_client_disconnect":false,"request_timeout_seconds":0}`, true},
		{"round not after hedge", `{"hedge_delay_seconds":25,"round_timeout_seconds":15}`, false},
		{"negative total", `{"hedge_delay_seconds":1,"round_timeout_seconds":2,"retry_until_client_disconnect":false,"request_timeout_seconds":-1}`, false},
		{"immediate backups", `{"hedge_delay_seconds":0,"max_parallel_attempts":4,"refill_on_failure":false,"cycle_delay_millis":25}`, true},
		{"too many concurrent attempts", `{"max_parallel_attempts":5}`, false},
		{"cycle delay too short", `{"cycle_delay_millis":0}`, false},
		{"malformed", `{"hedge_delay_seconds":`, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			policy, err := operation_setting.ParseRelayFirstOutputPolicy(tc.value)
			if tc.valid {
				require.NoError(t, err)
				assert.Positive(t, policy.RoundTimeoutSeconds)
				if tc.name == "defaults" || tc.name == "valid" {
					assert.Equal(t, tc.name == "defaults", policy.RetryUntilClientDisconnect)
					assert.Equal(t, 3, policy.MaxParallelAttempts)
					assert.True(t, policy.RefillOnFailure)
					assert.Equal(t, 50, policy.CycleDelayMillis)
				}
			} else {
				require.Error(t, err)
			}
		})
	}
}

func TestHTTPRelayFirstOutputVisitsRemainingChannelsBeforeRepeating(t *testing.T) {
	h := newRelayHarness(t)
	require.NoError(t, model.UpdateOptionsBulk(map[string]string{
		operation_setting.RelayFirstOutputPolicyKey: `{"enabled":true,"hedge_delay_seconds":0.5,"round_timeout_seconds":2,"retry_until_client_disconnect":false,"request_timeout_seconds":8}`,
	}))
	var trail []string
	var mu sync.Mutex
	for i, key := range []string{"first", "second", "third"} {
		upstream := newFakeUpstream(t)
		upstream.respond = func(w http.ResponseWriter, call int, _ capturedRequest) {
			mu.Lock()
			trail = append(trail, key)
			mu.Unlock()
			if key == "first" && call == 2 {
				writeChat(w, capturedRequest{})
				return
			}
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = io.WriteString(w, `{"error":{"code":"rate_limit_exceeded","message":"private detail"}}`)
		}
		channel := h.newChannel(constant.ChannelTypeOpenAI, key)
		channel.BaseURL = &upstream.URL
		channel.Priority = common.GetPointer(int64(3 - i))
		require.NoError(t, channel.Insert())
	}
	model.InitChannelCache()
	result := h.post(t, "/v1/chat/completions", relayTestBody)
	require.Equal(t, http.StatusOK, result.status, result.body)
	assert.Contains(t, result.body, "chatcmpl-1")
	mu.Lock()
	defer mu.Unlock()
	require.GreaterOrEqual(t, len(trail), 4)
	assert.Equal(t, []string{"first", "second", "third"}, trail[:3])
}

func TestHTTPRelayFirstOutputRefillsConcurrentAttempts(t *testing.T) {
	h := newRelayHarness(t)
	require.NoError(t, model.UpdateOptionsBulk(map[string]string{
		operation_setting.RelayFirstOutputPolicyKey: `{"enabled":true,"hedge_delay_seconds":0.1,"round_timeout_seconds":3,"retry_until_client_disconnect":false,"request_timeout_seconds":8,"max_parallel_attempts":3,"refill_on_failure":true}`,
	}))
	primaryStarted, backupStarted := make(chan struct{}), make(chan struct{})
	primaryCanceled, backupCanceled := make(chan struct{}), make(chan struct{})
	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		close(primaryStarted)
		<-r.Context().Done()
		close(primaryCanceled)
	}))
	t.Cleanup(primary.Close)
	slowBackup := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		close(backupStarted)
		<-r.Context().Done()
		close(backupCanceled)
	}))
	t.Cleanup(slowBackup.Close)
	failed := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		select {
		case <-backupStarted:
			w.WriteHeader(http.StatusBadGateway)
			_, _ = io.WriteString(w, "<html>upstream failure</html>")
		case <-r.Context().Done():
		}
	}))
	t.Cleanup(failed.Close)
	replacement := newFakeUpstream(t)
	replacement.respond = func(w http.ResponseWriter, _ int, request capturedRequest) {
		for _, done := range []chan struct{}{primaryCanceled, backupCanceled} {
			select {
			case <-done:
				t.Error("the pending candidate was canceled before a replacement started")
			default:
			}
		}
		select {
		case <-primaryStarted:
			writeChat(w, request)
		default:
			t.Error("the primary never reached the upstream")
		}
	}
	for index, endpoint := range []string{primary.URL, failed.URL, slowBackup.URL, replacement.URL} {
		channel := h.newChannel(constant.ChannelTypeOpenAI, "key-"+strconv.Itoa(index))
		channel.Priority = common.GetPointer(int64(4 - index))
		channel.BaseURL = &endpoint
		require.NoError(t, channel.Insert())
	}
	model.InitChannelCache()

	out := h.post(t, "/v1/chat/completions", relayTestBody)
	require.Equal(t, http.StatusOK, out.status, out.body)
	assert.Contains(t, out.body, "chatcmpl-1")
	assert.Len(t, replacement.captured(), 1)
	for _, done := range []chan struct{}{primaryCanceled, backupCanceled} {
		select {
		case <-done:
		case <-time.After(2 * time.Second):
			t.Fatal("the pending candidate did not observe cancellation")
		}
	}
}

func TestRelayTimingDeliveryAndCancellation(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		req := httptest.NewRequest(http.MethodPost, "/", nil)
		req, timing := service.WithRelayTiming(req, time.Now())
		time.Sleep(time.Millisecond)
		timing.AuthDone()
		time.Sleep(2 * time.Millisecond)
		req, call := timing.StartCall(req, 7)
		time.Sleep(3 * time.Millisecond)
		call.GotHeaders(&http.Response{StatusCode: 200, ProtoMajor: 2})
		timing.ObserveWrite([]byte(": PING\n\nevent: ping\ndata: {}\n\ndata: {\"type\":\"ping\"}\n\n"), true)
		assert.Zero(t, timing.FirstWrite)
		time.Sleep(4 * time.Millisecond)
		call.OutputReady()
		timing.HedgeWinnerSelected()
		time.Sleep(2 * time.Millisecond)
		timing.HedgeContendersStopped()
		time.Sleep(time.Millisecond)
		timing.HedgeWinnerPermitted()
		time.Sleep(2 * time.Millisecond)
		timing.ObserveWrite([]byte("event: message\ndata: hello\n\n"), true)
		time.Sleep(time.Millisecond)
		timing.ObserveWrite([]byte("data: [DONE]\n\n"), true)
		time.Sleep(6 * time.Millisecond)
		timing.SettlementDone()
		assert.Equal(t, int64(1000), timing.Authenticated)
		assert.Equal(t, int64(3000), call.Start)
		assert.Equal(t, int64(6000), call.Headers)
		assert.Equal(t, int64(10000), call.Ready)
		assert.Equal(t, int64(10000), timing.HedgeWinner)
		assert.Equal(t, int64(12000), timing.HedgeStopped)
		assert.Equal(t, int64(13000), timing.HedgePermit)
		assert.Equal(t, int64(15000), timing.FirstWrite)
		assert.Equal(t, int64(16000), timing.LastWrite)
		assert.Equal(t, int64(22000), timing.Settlement)
		ctx, cancel := context.WithCancel(req.Context())
		cancel()
		call.Failed(ctx, fmt.Errorf("sensitive upstream detail"))
		assert.Equal(t, "canceled", call.Failure)
	})
}

func TestRelayTimingSampling(t *testing.T) {
	for _, rate := range []string{"0", "100"} {
		t.Run(rate, func(t *testing.T) {
			t.Setenv("RELAY_TIMING_SAMPLE_PERCENT", rate)
			h := newRelayHarness(t)
			channel := h.install(t, h.newChannel(constant.ChannelTypeOpenAI, "private-channel-key"))
			log, err := os.CreateTemp(t.TempDir(), "log")
			require.NoError(t, err)
			common.LogWriterMu.Lock()
			previous := gin.DefaultWriter
			gin.DefaultWriter = log
			common.LogWriterMu.Unlock()
			t.Cleanup(func() {
				common.LogWriterMu.Lock()
				gin.DefaultWriter = previous
				common.LogWriterMu.Unlock()
				require.NoError(t, log.Close())
			})
			result := h.post(t, "/v1/chat/completions", strings.Replace(relayTestBody, "{", `{"stream":true,`, 1))
			require.Equal(t, http.StatusOK, result.status, result.body)
			data, err := os.ReadFile(log.Name())
			require.NoError(t, err)
			var lines []string
			for line := range strings.SplitSeq(string(data), "\n") {
				if strings.Contains(line, `"attempts":[`) {
					lines = append(lines, line)
				}
			}
			if rate == "0" {
				assert.Empty(t, lines)
				return
			}
			require.Len(t, lines, 1)
			line := lines[0]
			requestID := result.header.Get(common.RequestIdKey)
			require.NotEmpty(t, requestID)
			assert.Contains(t, line, requestID)
			for _, s := range []string{relayTestToken, "private-channel-key", "hello there", relayTestModel, h.upstream.URL} {
				assert.NotContains(t, line, s)
			}
			var report service.RelayTiming
			require.NoError(t, common.UnmarshalJsonStr(line[strings.IndexByte(line, '{'):], &report))
			require.Len(t, report.Attempts, 1)
			a := report.Attempts[0]
			assert.Equal(t, channel.Id, a.Channel)
			assert.Equal(t, http.StatusOK, a.Status)
			assert.Equal(t, 1, report.Calls)
			assert.Positive(t, report.Authenticated)
			assert.Positive(t, report.Selected)
			assert.Positive(t, report.Metered)
			assert.Positive(t, report.Prepared)
			assert.Positive(t, a.GetConn)
			assert.Positive(t, a.GotConn)
			assert.Positive(t, a.Sent)
			assert.Positive(t, a.FirstByte)
			assert.Positive(t, a.Headers)
			assert.Positive(t, a.Ready)
			assert.Positive(t, report.FirstWrite)
			assert.Positive(t, report.LastWrite)
			assert.Positive(t, report.Settlement)
			assert.Positive(t, report.Finished)
		})
	}
}
