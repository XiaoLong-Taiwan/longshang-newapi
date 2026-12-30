package controller

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay"
	"github.com/QuantumNous/new-api/relay/channel"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/model_setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

type relayRoutingBody struct {
	common.BodyStorage
	reads, readers int
}

func (b *relayRoutingBody) Bytes() ([]byte, error) {
	b.reads++
	return b.BodyStorage.Bytes()
}

func (b *relayRoutingBody) NewReader() (io.ReadCloser, error) {
	b.readers++
	return b.BodyStorage.NewReader()
}

func TestHTTPRelayRequestRoutingAfterRewrite(t *testing.T) {
	previous := common.GetDiskCacheConfig()
	t.Cleanup(func() { common.SetDiskCacheConfig(previous) })
	for _, disk := range []bool{false, true} {
		common.SetDiskCacheConfig(common.DiskCacheConfig{Enabled: disk, MaxSizeMB: 16, Path: t.TempDir()})
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
		route := relayHTTPSelection{c: c}
		for _, tc := range []struct {
			format       types.RelayFormat
			body, header string
			want         service.HTTPRelayRequirements
		}{
			{types.RelayFormatOpenAIResponses, `{"input":[{"content":[{"type":"input_file","file_id":"file-1"}]}],"max_output_tokens":12}`, "",
				service.HTTPRelayRequirements{NativeState: true, OutputTokens: 12, InputModalities: map[string]bool{"text": true, "file": true}}},
			{types.RelayFormatOpenAI, `{"messages":[{"content":[{"type":"image_url"}]}],"tools":[{"type":"function","function":{"parameters":{"type":"audio"}}}],"max_completion_tokens":20,"max_tokens":10,"response_format":{"type":"json_object"}}`, "",
				service.HTTPRelayRequirements{Tools: true, StructuredOutput: true, OutputTokens: 20, InputModalities: map[string]bool{"text": true, "image": true}}},
			{types.RelayFormatOpenAIResponses, `{"input":"hi","convers\u0061tion":"turn","text":{"format":{"type":"json_schema"}}}`, "",
				service.HTTPRelayRequirements{NativeState: true, StructuredOutput: true}},
			{types.RelayFormatOpenAIResponses, `{"previous_response_id":null,"include":["reasoning.encrypted_content"]}`, "",
				service.HTTPRelayRequirements{NativeState: true}},
			{types.RelayFormatClaude, `{"messages":[{"content":[{"type":"redacted_thinking"}]}],"tools":[{"type":"custom"}]}`, "",
				service.HTTPRelayRequirements{NativeState: true, Tools: true}},
			{types.RelayFormatClaude, `{"tools":[{"type":"function"}]}`, "",
				service.HTTPRelayRequirements{NativeState: true, Tools: true}},
			{types.RelayFormatGemini, `{"tools":[{"functionDeclarations":[]}],"generation_config":{"response_mime_type":"application/json","max_output_tokens":9},"contents":[{"parts":[{"inlineData":{"mimeType":"audio/mp3"}}]}]}`, "",
				service.HTTPRelayRequirements{Tools: true, StructuredOutput: true, OutputTokens: 9, InputModalities: map[string]bool{"text": true, "audio": true}}},
			{types.RelayFormatGemini, `{"tools":[{"googleSearch":{}}]}`, "",
				service.HTTPRelayRequirements{NativeState: true, Tools: true, HostedTools: true}},
			{types.RelayFormatGemini, `{"contents":[{"parts":[{"thought_signature":"signature"}]}]}`, "",
				service.HTTPRelayRequirements{NativeState: true}},
			{types.RelayFormatOpenAI, `{"web_search_options":{}}`, "",
				service.HTTPRelayRequirements{NativeState: true, HostedTools: true}},
			{types.RelayFormatOpenAI, `{"messages":[]}`, "Idempotency-Key", service.HTTPRelayRequirements{NativeState: true}},
			{types.RelayFormatOpenAIResponses, `{"input":"hi"}`, "X-Codex-Turn-State", service.HTTPRelayRequirements{NativeState: true}},
			{types.RelayFormatOpenAIResponses, `{"input":"hi","background":false,"background":true}`, "", service.HTTPRelayRequirements{}},
		} {
			storage, err := common.CreateBodyStorage([]byte(tc.body))
			require.NoError(t, err)
			require.Equal(t, disk, storage.IsDisk())
			body := &relayRoutingBody{BodyStorage: storage}
			c.Set(common.KeyBodyStorage, body)
			c.Request.Header = http.Header{"Content-Type": {"application/json; charset=utf-8"}}
			if tc.header != "" {
				c.Request.Header.Set(tc.header, "turn")
			}
			info := &relaycommon.RelayInfo{RelayFormat: tc.format, IsStream: true}
			require.NoError(t, route.prepareRequest(info))
			require.NoError(t, route.prepareRequest(info))
			require.NoError(t, storage.Close())
			tc.want.Format, tc.want.Streaming = tc.format, true
			if tc.want.InputModalities == nil {
				tc.want.InputModalities = map[string]bool{"text": true}
			}
			assert.Equal(t, tc.want, route.requirements, "disk=%t body=%s", disk, tc.body)
			assert.Equal(t, 1, body.reads+body.readers)
			assert.Equal(t, disk, body.readers == 1)
		}
	}
}

func TestHTTPRelayHedgeReusesValidatedRequest(t *testing.T) {
	settings := model_setting.GetGlobalSettings()
	previousPassThrough, previousRedis := settings.PassThroughRequestEnabled, common.RedisEnabled
	settings.PassThroughRequestEnabled, common.RedisEnabled = false, false
	t.Cleanup(func() { settings.PassThroughRequestEnabled, common.RedisEnabled = previousPassThrough, previousRedis })
	const input = `{"model":"client","input":"original","max_output_tokens":16}`
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx, budget := service.WithHTTPRelayBudget(t.Context(), 3)
	c.Request = httptest.NewRequestWithContext(ctx, http.MethodPost, "/v1/responses", nil)
	c.Request.Header.Set("Content-Type", "application/json")
	common.SetContextKey(c, constant.ContextKeyOriginalModel, "client")
	common.SetContextKey(c, constant.ContextKeyUsingGroup, "default")
	common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeOpenAI)
	storage, err := common.CreateBodyStorage([]byte(input))
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, storage.Close()) })
	body := &relayRoutingBody{BodyStorage: storage}
	c.Set(common.KeyBodyStorage, body)
	original, err := helper.GetAndValidateResponsesRequest(c)
	require.NoError(t, err)
	selection := &relayHedgeSelection{
		relayHTTPSelection: &relayHTTPSelection{
			c: c, budget: budget, headers: make(http.Header), retry: &service.RetryParam{Ctx: c}, sources: make(map[[32]byte]bool),
		},
		template: c.Copy(), info: relaycommon.GenRelayInfoResponses(c, original),
	}
	require.NoError(t, selection.prepareRequest(selection.info))
	body.reads, body.readers = 0, 0
	var attempts []*relayHedgeAttempt
	for i, name := range []string{"primary", "backup", "third"} {
		selection.initial = &model.Channel{Id: 100 + i, Type: constant.ChannelTypeOpenAI}
		common.SetContextKey(selection.template, constant.ContextKeyChannelId, selection.initial.Id)
		selection.template.Set("model_mapping", `{"client":"`+name+`"}`)
		common.SetContextKey(selection.template, constant.ContextKeyChannelParamOverride, map[string]any{"input": name, "max_output_tokens": i})
		attempt, apiErr := selection.next(i != 0)
		require.Nil(t, apiErr)
		require.NotNil(t, attempt)
		t.Cleanup(func() {
			require.NoError(t, attempt.c.Request.Body.Close())
			attempt.cancel()
			attempt.lease.Finish("neutral", time.Time{})
		})
		attempts = append(attempts, attempt)
	}
	assert.Zero(t, body.reads)
	assert.Equal(t, len(attempts), body.readers, "one replay cursor and no additional decode per candidate")
	for i, attempt := range attempts {
		request := attempt.info.Request.(*dto.OpenAIResponsesRequest)
		name := attempt.info.UpstreamModelName
		_, outbound, closer, apiErr := relay.PrepareResponsesRequest(attempt.c, attempt.info, request)
		require.Nil(t, apiErr)
		t.Cleanup(func() { require.NoError(t, closer.Close()) })
		var sent dto.OpenAIResponsesRequest
		require.NoError(t, common.DecodeJson(outbound, &sent))
		assert.Equal(t, name, sent.Model)
		assert.JSONEq(t, strconv.Quote(name), string(sent.Input))
		require.NotNil(t, sent.MaxOutputTokens)
		assert.Equal(t, uint(i), *sent.MaxOutputTokens)
		replayed, err := io.ReadAll(attempt.c.Request.Body)
		require.NoError(t, err)
		assert.Equal(t, input, string(replayed))
		assert.Equal(t, "client", original.Model)
		assert.JSONEq(t, `"original"`, string(original.Input))
		assert.Equal(t, uint(16), *original.MaxOutputTokens)
	}
}

func TestRelayNotificationRequiresPersistedCommonLog(t *testing.T) {
	t.Setenv("SITE_NOTIFICATION_OUTBOX_PATH", filepath.Join(t.TempDir(), "outbox.sqlite"))
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := database.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, database.AutoMigrate(&model.User{}, &model.Log{}, &model.SiteNotificationDelivery{}, &model.SystemInstance{}))
	require.NoError(t, database.Exec(`CREATE TABLE site_notification_queue_locks (id integer PRIMARY KEY)`).Error)
	require.NoError(t, database.Exec(`CREATE TRIGGER reject_test_log BEFORE INSERT ON logs WHEN NEW.request_id = 'failed-insert' BEGIN SELECT RAISE(ABORT, 'test insert failure'); END`).Error)
	require.NoError(t, database.Create(&model.User{Id: 7, Username: "log-owner"}).Error)
	require.NoError(t, database.Create(&model.SystemInstance{NodeName: "master", LastSeenAt: time.Now().Unix(), Info: `{"role":{"is_master":true}}`}).Error)

	previousDB, previousLogDB := model.DB, model.LOG_DB
	previousRedis, previousMaster, previousErrorLogs := common.RedisEnabled, common.IsMasterNode, constant.ErrorLogEnabled
	common.OptionMapRWMutex.Lock()
	previousOptions := common.OptionMap
	common.OptionMap = map[string]string{service.SiteNotificationOptionKey: `[{"id":"alert-destination","platform":"discord","enabled":true,"request_errors":true}]`}
	common.OptionMapRWMutex.Unlock()
	model.DB, model.LOG_DB = database, database
	common.RedisEnabled, common.IsMasterNode = false, false
	t.Cleanup(func() {
		model.DB, model.LOG_DB = previousDB, previousLogDB
		common.RedisEnabled, common.IsMasterNode, constant.ErrorLogEnabled = previousRedis, previousMaster, previousErrorLogs
		common.OptionMapRWMutex.Lock()
		common.OptionMap = previousOptions
		common.OptionMapRWMutex.Unlock()
	})
	stop, err := service.StartSiteNotificationWorker()
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		stop(ctx)
	})
	require.NoError(t, err)

	router := gin.New()
	router.POST("/v1/models/:model", func(c *gin.Context) {
		c.Set("id", 7)
		common.SetContextKey(c, constant.ContextKeyChannelId, 42)
		common.SetContextKey(c, constant.ContextKeyChannelName, "configured channel")
		common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeOpenAI)
		common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, "https://unused.example")
		common.SetContextKey(c, constant.ContextKeyUpstreamRequestOrigin, "https://user:password@upstream.example:8443/private?key=secret")
		common.SetContextKey(c, constant.ContextKeyOriginalModel, "requested-model")
		common.SetContextKey(c, constant.ContextKeyUpstreamRequestModel, "mapped-model")
		common.SetContextKey(c, constant.ContextKeyUpstreamResponseStatus, http.StatusOK)
		apiErr := types.WithOpenAIError(types.OpenAIError{Message: "private body", Code: "secret-provider-code"}, http.StatusBadGateway)
		apiErr.UpstreamStatusCode = http.StatusTooManyRequests
		requestID := c.Param("model")
		switch requestID {
		case "mapped-401":
			service.ResetStatusCode(apiErr, `{"502":401}`)
		case "upstream-401":
			apiErr.StatusCode = http.StatusUnauthorized
			apiErr.UpstreamStatusCode = http.StatusUnauthorized
			service.ResetStatusCode(apiErr, `{"401":502}`)
		case "context-401":
			apiErr.UpstreamStatusCode = 0
			common.SetContextKey(c, constant.ContextKeyUpstreamResponseStatus, http.StatusUnauthorized)
		case "no-record":
			types.ErrOptionWithNoRecordErrorLog()(apiErr)
		case "generated":
			requestID = ""
		}
		c.Set(common.RequestIdKey, requestID)
		service.RecordRelayErrorLog(c, 42, apiErr, nil)
		if requestID == "retries" {
			service.RecordRelayErrorLog(c, 42, apiErr, nil)
		}
	})
	send := func(requestID string) {
		router.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/v1/models/"+requestID+"?secret=value", nil))
	}
	constant.ErrorLogEnabled = false
	send("disabled")
	constant.ErrorLogEnabled = true
	for _, requestID := range []string{"failed-insert", "mapped-401", "upstream-401", "context-401", "no-record", "generated", "retries"} {
		send(requestID)
	}

	var logs []model.Log
	require.NoError(t, database.Order("id").Find(&logs).Error)
	require.Len(t, logs, 6)
	assert.Equal(t, "mapped-401", logs[0].RequestId)
	assert.Equal(t, "upstream-401", logs[1].RequestId)
	assert.Equal(t, "context-401", logs[2].RequestId)
	generatedID := logs[3].RequestId
	require.NotEmpty(t, generatedID)
	assert.Equal(t, "retries", logs[4].RequestId)
	assert.Equal(t, "retries", logs[5].RequestId)

	var deliveries []model.SiteNotificationDelivery
	require.EventuallyWithT(t, func(c *assert.CollectT) {
		assert.NoError(c, database.Find(&deliveries).Error)
		assert.Len(c, deliveries, 3)
	}, 5*time.Second, 20*time.Millisecond)
	var requestIDs []string
	for _, delivery := range deliveries {
		assert.True(t, delivery.RequestError)
		assert.Equal(t, "alert-destination", delivery.DestinationID)
		_, payload, found := strings.Cut(delivery.Message, "{")
		require.True(t, found)
		var event service.SiteNotificationEvent
		require.NoError(t, common.UnmarshalJsonStr("{"+payload, &event))
		requestIDs = append(requestIDs, event.RequestID)
		assert.Equal(t, service.SiteNotificationEvent{
			Kind: service.SiteNotificationKindRequestError, Method: http.MethodPost, Route: "/v1/models/:model", RequestID: event.RequestID,
			Status: http.StatusBadGateway, ChannelID: 42, ChannelName: "configured channel", UpstreamType: constant.GetChannelTypeName(constant.ChannelTypeOpenAI),
			Upstream: "upstream.example", Model: "mapped-model", UpstreamStatus: http.StatusTooManyRequests,
			ErrorCode: string(types.ErrorCodeBadResponseStatusCode), FromCommonLog: true,
		}, event)
	}
	assert.ElementsMatch(t, []string{generatedID, "retries", "retries"}, requestIDs)
}

func TestRelayKeepAliveDuringImagePreparation(t *testing.T) {
	settings := operation_setting.GetGeneralSetting()
	previousEnabled, previousInterval := settings.PingIntervalEnabled, settings.PingIntervalSeconds
	previousCount, previousMedia := constant.CountToken, constant.GetMediaToken
	fetchSettings := system_setting.GetFetchSetting()
	previousFetchSettings := *fetchSettings
	fetchSettings.AllowPrivateIp = true
	fetchSettings.AllowedPorts = []string{"1-65535"}
	settings.PingIntervalEnabled, settings.PingIntervalSeconds = true, 1
	constant.CountToken, constant.GetMediaToken = true, true
	t.Cleanup(func() {
		settings.PingIntervalEnabled, settings.PingIntervalSeconds = previousEnabled, previousInterval
		constant.CountToken, constant.GetMediaToken = previousCount, previousMedia
		*fetchSettings = previousFetchSettings
	})
	service.InitHttpClient()

	imageRequested := make(chan struct{})
	releaseImage := make(chan struct{})
	var releaseOnce sync.Once
	imageServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(imageRequested)
		<-releaseImage
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer imageServer.Close()
	engine := gin.New()
	engine.POST("/v1/messages", func(c *gin.Context) {
		common.SetContextKey(c, constant.ContextKeyOriginalModel, "claude-sonnet-4-20250514")
		Relay(c, types.RelayFormatClaude)
	})
	gateway := httptest.NewServer(engine)
	defer gateway.Close()
	defer releaseOnce.Do(func() { close(releaseImage) })

	body := `{"model":"claude-sonnet-4-20250514","max_tokens":16,"stream":true,"messages":[{"role":"user","content":[{"type":"image","source":{"type":"url","url":"` + imageServer.URL + `"}}]}]}`
	client := &http.Client{Timeout: 4 * time.Second}
	response, err := client.Post(gateway.URL+"/v1/messages", "application/json", strings.NewReader(body))
	require.NoError(t, err, "the gateway must send keepalive while its image download is blocked")
	defer response.Body.Close()
	require.Equal(t, http.StatusOK, response.StatusCode)
	require.Equal(t, "text/event-stream", response.Header.Get("Content-Type"))
	reader := bufio.NewReader(response.Body)
	for range 2 {
		line, readErr := reader.ReadString('\n')
		require.NoError(t, readErr)
		require.Equal(t, ": PING\n", line)
		line, readErr = reader.ReadString('\n')
		require.NoError(t, readErr)
		require.Equal(t, "\n", line)
	}
	select {
	case <-imageRequested:
	default:
		t.Fatal("the request never reached image preparation")
	}
	releaseOnce.Do(func() { close(releaseImage) })
	remaining, err := io.ReadAll(reader)
	require.NoError(t, err)
	require.Contains(t, string(remaining), "event: error\n")
	require.Contains(t, string(remaining), `"type":"error"`)
	require.Contains(t, string(remaining), "data: ")
}

func TestRelayKeepAliveAcrossUpstreamRetries(t *testing.T) {
	settings := operation_setting.GetGeneralSetting()
	previousEnabled, previousInterval := settings.PingIntervalEnabled, settings.PingIntervalSeconds
	settings.PingIntervalEnabled, settings.PingIntervalSeconds = true, 1
	t.Cleanup(func() {
		settings.PingIntervalEnabled, settings.PingIntervalSeconds = previousEnabled, previousInterval
	})
	service.InitHttpClient()
	var attempts atomic.Int32
	retryStarted, release := make(chan struct{}), make(chan struct{})
	var releaseOnce sync.Once
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if attempts.Add(1) == 1 {
			w.WriteHeader(http.StatusTooManyRequests)
			return
		}
		close(retryStarted)
		select {
		case <-release:
			_, _ = io.WriteString(w, "data: ok\n\n")
		case <-r.Context().Done():
		}
	}))
	defer upstream.Close()
	engine := gin.New()
	engine.POST("/v1/messages", func(c *gin.Context) {
		stop := helper.StartStreamKeepAlive(c, 10*time.Millisecond)
		defer stop()
		if !assert.NoError(t, http.NewResponseController(c.Writer).SetWriteDeadline(time.Now().Add(5*time.Second))) {
			return
		}
		info := &relaycommon.RelayInfo{IsStream: true, ChannelMeta: &relaycommon.ChannelMeta{}}
		for range 2 {
			request, err := http.NewRequestWithContext(c.Request.Context(), http.MethodPost, upstream.URL, strings.NewReader("{}"))
			if !assert.NoError(t, err) {
				return
			}
			response, err := channel.DoRequest(c, request, info)
			if !assert.NoError(t, err) {
				return
			}
			if response.StatusCode == http.StatusTooManyRequests {
				response.Body.Close()
				continue
			}
			_, _ = io.Copy(c.Writer, response.Body)
			response.Body.Close()
		}
	})
	gateway := httptest.NewServer(engine)
	defer gateway.Close()
	defer releaseOnce.Do(func() { close(release) })
	client := &http.Client{Timeout: 4 * time.Second}
	response, err := client.Post(gateway.URL+"/v1/messages", "application/json", strings.NewReader("{}"))
	require.NoError(t, err)
	defer response.Body.Close()
	select {
	case <-retryStarted:
	case <-time.After(time.Second):
		t.Fatal("the upstream retry did not start")
	}
	reader := bufio.NewReader(response.Body)
	for range 2 {
		line, readErr := reader.ReadString('\n')
		require.NoError(t, readErr)
		require.Equal(t, ": PING\n", line)
		line, readErr = reader.ReadString('\n')
		require.NoError(t, readErr)
		require.Equal(t, "\n", line)
	}
	releaseOnce.Do(func() { close(release) })
	body, err := io.ReadAll(reader)
	require.NoError(t, err)
	require.Contains(t, string(body), "data: ok\n\n")
	require.Equal(t, int32(2), attempts.Load())
}

func TestRelayDoesNotWriteErrorAfterClientCancellation(t *testing.T) {
	requestContext, cancel := context.WithCancel(context.Background())
	cancel()
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", strings.NewReader(`{"model":"claude-sonnet-4-20250514","stream":true}`)).WithContext(requestContext)
	c.Request.Header.Set("Content-Type", "application/json")

	Relay(c, types.RelayFormatClaude)

	assert.False(t, recorder.Flushed)
	assert.Empty(t, recorder.Body.String())
}

func TestRelayKeepAlivePreservesValidationErrors(t *testing.T) {
	settings := operation_setting.GetGeneralSetting()
	previousEnabled := settings.PingIntervalEnabled
	settings.PingIntervalEnabled = true
	t.Cleanup(func() { settings.PingIntervalEnabled = previousEnabled })
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", strings.NewReader(`{"model":"claude-sonnet-4-20250514","stream":true}`))
	c.Request.Header.Set("Content-Type", "application/json")
	Relay(c, types.RelayFormatClaude)
	require.Equal(t, http.StatusBadRequest, recorder.Code)
	require.Contains(t, recorder.Header().Get("Content-Type"), "application/json")
	require.NotContains(t, recorder.Body.String(), ": PING")
}

func TestStreamKeepAlivePreservesFastHTTPFailures(t *testing.T) {
	settings := operation_setting.GetGeneralSetting()
	previousEnabled, previousInterval := settings.PingIntervalEnabled, settings.PingIntervalSeconds
	settings.PingIntervalEnabled, settings.PingIntervalSeconds = true, 60
	t.Cleanup(func() {
		settings.PingIntervalEnabled, settings.PingIntervalSeconds = previousEnabled, previousInterval
	})
	service.InitHttpClient()
	for _, status := range []int{http.StatusUnauthorized, http.StatusPaymentRequired, http.StatusForbidden, http.StatusTooManyRequests} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(status)
				_, _ = io.WriteString(w, `{"error":"request rejected"}`)
			}))
			defer upstream.Close()
			engine := gin.New()
			engine.POST("/v1/messages", func(c *gin.Context) {
				stop := helper.StartStreamKeepAlive(c, time.Minute)
				defer stop()
				request, err := http.NewRequestWithContext(c.Request.Context(), http.MethodPost, upstream.URL, strings.NewReader("{}"))
				if !assert.NoError(t, err) {
					return
				}
				info := &relaycommon.RelayInfo{IsStream: true, ChannelMeta: &relaycommon.ChannelMeta{}}
				response, err := channel.DoRequest(c, request, info)
				if !assert.NoError(t, err) {
					return
				}
				defer response.Body.Close()
				body, err := io.ReadAll(response.Body)
				if assert.NoError(t, err) {
					c.Header("Content-Type", "application/json")
					c.Data(response.StatusCode, "application/json", body)
				}
			})
			gateway := httptest.NewServer(engine)
			defer gateway.Close()
			client := &http.Client{Timeout: 4 * time.Second}
			response, err := client.Post(gateway.URL+"/v1/messages", "application/json", strings.NewReader("{}"))
			require.NoError(t, err)
			defer response.Body.Close()
			body, err := io.ReadAll(response.Body)
			require.NoError(t, err)
			require.Equal(t, status, response.StatusCode)
			require.Equal(t, "application/json", response.Header.Get("Content-Type"))
			require.JSONEq(t, `{"error":"request rejected"}`, string(body))
		})
	}
}

func TestRelayKeepAliveHonorsStreamSettings(t *testing.T) {
	settings := operation_setting.GetGeneralSetting()
	previousEnabled := settings.PingIntervalEnabled
	previousCount, previousMedia, previousNonStreamMedia := constant.CountToken, constant.GetMediaToken, constant.GetMediaTokenNotStream
	constant.CountToken, constant.GetMediaToken, constant.GetMediaTokenNotStream = true, true, true
	t.Cleanup(func() {
		settings.PingIntervalEnabled = previousEnabled
		constant.CountToken, constant.GetMediaToken, constant.GetMediaTokenNotStream = previousCount, previousMedia, previousNonStreamMedia
	})
	for _, test := range []struct {
		name    string
		enabled bool
		stream  bool
	}{
		{name: "ping disabled", enabled: false, stream: true},
		{name: "non-streaming", enabled: true, stream: false},
		{name: "fast streaming failure", enabled: true, stream: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			settings.PingIntervalEnabled = test.enabled
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			body := `{"model":"claude-sonnet-4-20250514","max_tokens":16,"stream":` + strconv.FormatBool(test.stream) + `,"messages":[{"role":"user","content":[{"type":"image","source":{"type":"base64","media_type":"image/png","data":"!"}}]}]}`
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", strings.NewReader(body))
			c.Request.Header.Set("Content-Type", "application/json")
			common.SetContextKey(c, constant.ContextKeyOriginalModel, "claude-sonnet-4-20250514")
			Relay(c, types.RelayFormatClaude)
			require.Equal(t, http.StatusInternalServerError, recorder.Code)
			require.Contains(t, recorder.Header().Get("Content-Type"), "application/json")
			require.NotContains(t, recorder.Body.String(), ": PING")
			var response map[string]any
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
			require.Equal(t, "error", response["type"])
		})
	}
}

func TestRelayStreamErrorAfterKeepAlive(t *testing.T) {
	for _, format := range []types.RelayFormat{types.RelayFormatClaude, types.RelayFormatOpenAI} {
		t.Run(string(format), func(t *testing.T) {
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Request = httptest.NewRequest(http.MethodPost, "/stream", nil)
			helper.SetEventStreamHeaders(c)
			require.NoError(t, helper.PingData(c))
			common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, "https://provider.example")
			common.SetContextKey(c, constant.ContextKeyUpstreamRequestOrigin, "https://provider.example")
			apiError := types.NewErrorWithStatusCode(errors.New("upstream rejected input at https://provider.example/v1/messages"), types.ErrorCodeBadResponseStatusCode, http.StatusBadRequest)
			helper.StreamErrorData(c, format, apiError)
			require.Equal(t, http.StatusOK, recorder.Code)
			require.Equal(t, "text/event-stream", recorder.Header().Get("Content-Type"))
			require.Contains(t, recorder.Body.String(), "upstream rejected input")
			require.NotContains(t, recorder.Body.String(), "provider.example")
			status, ok := common.GetContextKeyType[*relaycommon.StreamStatus](c, constant.ContextKeyResponseStreamStatus)
			require.True(t, ok)
			require.True(t, status.ResponseFailed(), "stream errors must not consume the successful-request rate limit")
			require.Equal(t, http.StatusBadRequest, status.OutcomeSnapshot().ErrorStatus)
			if format == types.RelayFormatClaude {
				require.Contains(t, recorder.Body.String(), "event: error\n")
			} else {
				require.Contains(t, recorder.Body.String(), "data: [DONE]")
			}
		})
	}
}

func TestStreamKeepAliveCancellation(t *testing.T) {
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	requestContext, cancel := context.WithCancel(context.Background())
	defer cancel()
	c.Request = httptest.NewRequest(http.MethodPost, "/stream", nil).WithContext(requestContext)
	stop := helper.StartStreamKeepAlive(c, time.Hour)
	cancel()
	stopped := make(chan struct{})
	go func() {
		stop()
		close(stopped)
	}()
	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("keepalive did not stop after client cancellation")
	}
	_, err := c.Writer.WriteString("data: done\n\n")
	require.NoError(t, err)
	require.True(t, strings.HasSuffix(recorder.Body.String(), "data: done\n\n"))
}
