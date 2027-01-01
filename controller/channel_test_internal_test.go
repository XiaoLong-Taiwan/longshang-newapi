package controller

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	relaytypes "github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/types"
	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestGetChannelDefaultBaseURLsUsesBuiltInDefaults(t *testing.T) {
	originalBaseURLs := constant.ChannelBaseURLs
	constant.ChannelBaseURLs = append([]string(nil), originalBaseURLs...)
	constant.ChannelBaseURLs[constant.ChannelTypeDeepSeek] = "https://deepseek.server.example"
	t.Cleanup(func() {
		constant.ChannelBaseURLs = originalBaseURLs
	})

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/channel/default_base_urls", nil)
	GetChannelDefaultBaseURLs(c)

	require.Equal(t, http.StatusOK, recorder.Code)
	var response struct {
		Success bool           `json:"success"`
		Data    map[int]string `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	require.True(t, response.Success)
	assert.Equal(t, "https://deepseek.server.example", response.Data[constant.ChannelTypeDeepSeek])
	assert.Equal(t, "https://api.openai.com", response.Data[constant.ChannelTypeOpenAI])
	assert.NotContains(t, response.Data, constant.ChannelTypeAzure)
	assert.NotContains(t, response.Data, constant.ChannelTypeNewAPI)
	assert.NotContains(t, response.Data, constant.ChannelTypeTaskPlugin)
}

func TestValidateChannelProxy(t *testing.T) {
	tests := []struct {
		name    string
		proxy   string
		wantErr bool
	}{
		{name: "empty"},
		{name: "http", proxy: "http://proxy.example:8080"},
		{name: "https", proxy: "https://proxy.example:8443"},
		{name: "socks5", proxy: "socks5://proxy.example"},
		{name: "socks5h", proxy: "socks5h://proxy.example:1080/"},
		{name: "unsupported", proxy: "ftp://proxy.example", wantErr: true},
		{name: "path", proxy: "socks5://proxy.example:1080/path", wantErr: true},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			setting, err := common.Marshal(dto.ChannelSettings{Proxy: test.proxy})
			require.NoError(t, err)
			channel := &model.Channel{
				Type:    constant.ChannelTypeOpenAI,
				Setting: common.GetPointer(string(setting)),
			}

			err = validateChannel(channel, false)

			if test.wantErr {
				require.ErrorContains(t, err, "invalid channel proxy")
				return
			}
			require.NoError(t, err)
		})
	}
}

func TestValidateChannelRequiresNewAPIBaseURL(t *testing.T) {
	tests := []struct {
		name    string
		baseURL *string
		wantErr bool
	}{
		{name: "missing", wantErr: true},
		{name: "blank", baseURL: common.GetPointer("  "), wantErr: true},
		{name: "configured", baseURL: common.GetPointer("https://new-api.example")},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			channel := &model.Channel{
				Type:    constant.ChannelTypeNewAPI,
				BaseURL: test.baseURL,
			}

			err := validateChannel(channel, false)

			if test.wantErr {
				require.ErrorContains(t, err, "New API channel base URL cannot be empty")
				return
			}
			require.NoError(t, err)
		})
	}
}

func TestNewAPIChannelRegistration(t *testing.T) {
	apiType, ok := common.ChannelType2APIType(constant.ChannelTypeNewAPI)

	require.True(t, ok)
	assert.Equal(t, constant.APITypeNewAPI, apiType)
	assert.Equal(t, "New API", constant.GetChannelTypeName(constant.ChannelTypeNewAPI))
	require.Greater(t, len(constant.ChannelBaseURLs), constant.ChannelTypeNewAPI)
	assert.Empty(t, constant.ChannelBaseURLs[constant.ChannelTypeNewAPI])
}

func TestResponsesCompactChannelSupport(t *testing.T) {
	tests := []struct {
		name        string
		channelType int
		apiType     int
		want        bool
	}{
		{name: "OpenAI", channelType: constant.ChannelTypeOpenAI, apiType: constant.APITypeOpenAI, want: true},
		{name: "Azure", channelType: constant.ChannelTypeAzure, apiType: constant.APITypeOpenAI, want: true},
		{name: "Codex", channelType: constant.ChannelTypeCodex, apiType: constant.APITypeCodex, want: true},
		{name: "Advanced Custom", channelType: constant.ChannelTypeAdvancedCustom, apiType: constant.APITypeAdvancedCustom, want: true},
		{name: "Sub2API", channelType: constant.ChannelTypeSub2API, apiType: constant.APITypeSub2API, want: true},
		{name: "New API", channelType: constant.ChannelTypeNewAPI, apiType: constant.APITypeNewAPI, want: true},
		{name: "Anthropic", channelType: constant.ChannelTypeAnthropic, apiType: constant.APITypeAnthropic, want: false},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			assert.Equal(t, test.want, common.SupportsResponsesCompact(test.channelType, test.apiType))
		})
	}
}

func TestMultiprotocolGatewayEndpointTypes(t *testing.T) {
	want := []constant.EndpointType{
		constant.EndpointTypeOpenAI,
		constant.EndpointTypeOpenAIResponse,
		constant.EndpointTypeOpenAIResponseCompact,
		constant.EndpointTypeAnthropic,
		constant.EndpointTypeGemini,
		constant.EndpointTypeOpenAIAlphaSearch,
	}

	assert.Equal(t, want, common.GetEndpointTypesByChannelType(constant.ChannelTypeNewAPI, "gpt-5"))
	assert.Equal(t, want, common.GetEndpointTypesByChannelType(constant.ChannelTypeSub2API, "gpt-5"))
}

func TestCopyChannelRejectsInvalidLegacyProxySettings(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	settingBytes, err := common.Marshal(dto.ChannelSettings{
		Proxy: "socks5://proxy.example/legacy-path",
	})
	require.NoError(t, err)
	setting := string(settingBytes)
	origin := &model.Channel{
		Type:    constant.ChannelTypeOpenAI,
		Name:    "legacy proxy channel",
		Key:     "test-key",
		Models:  "gpt-test",
		Group:   "default",
		Setting: &setting,
	}
	require.NoError(t, db.Create(origin).Error)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Params = gin.Params{{Key: "id", Value: fmt.Sprintf("%d", origin.Id)}}
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/channel/copy", nil)

	CopyChannel(ctx)

	assert.Contains(t, recorder.Body.String(), "invalid channel settings")
	var channelCount int64
	require.NoError(t, db.Model(&model.Channel{}).Count(&channelCount).Error)
	assert.Equal(t, int64(1), channelCount)
}

func TestDeleteChannelResetsProxyCacheWhenPreReadFails(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Log{}, &model.AuditLog{}))
	service.ResetProxyClientCache()
	t.Cleanup(service.ResetProxyClientCache)

	proxyURL := "http://proxy.example:8080"
	beforeDelete, err := service.GetHttpClientWithProxy(proxyURL)
	require.NoError(t, err)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Params = gin.Params{{Key: "id", Value: "999999"}}
	ctx.Request = httptest.NewRequest(http.MethodDelete, "/api/channel/999999", nil)

	DeleteChannel(ctx)

	assert.Contains(t, recorder.Body.String(), `"success":true`)
	afterDelete, err := service.GetHttpClientWithProxy(proxyURL)
	require.NoError(t, err)
	assert.NotSame(t, beforeDelete, afterDelete)
}

func TestDeleteChannelBatchReportsAndAuditsActualDeletedCount(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Log{}, &model.AuditLog{}))
	channel := &model.Channel{Name: "existing", Key: "test-key"}
	require.NoError(t, db.Create(channel).Error)

	requestBody, err := common.Marshal(ChannelBatch{Ids: []int{channel.Id, 999999}})
	require.NoError(t, err)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodDelete, "/api/channel/batch", bytes.NewReader(requestBody))
	ctx.Request.Header.Set("Content-Type", "application/json")

	DeleteChannelBatch(ctx)

	var response struct {
		Success bool  `json:"success"`
		Data    int64 `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	assert.True(t, response.Success)
	assert.Equal(t, int64(1), response.Data)

	var auditLog model.AuditLog
	require.NoError(t, db.Order("id desc").First(&auditLog).Error)
	var auditData struct {
		Operation struct {
			Params map[string]any `json:"params"`
		} `json:"op"`
	}
	encodedAudit, err := common.Marshal(auditLog.Other)
	require.NoError(t, err)
	require.NoError(t, common.Unmarshal(encodedAudit, &auditData))
	assert.Equal(t, float64(1), auditData.Operation.Params["count"])
}

func TestSettleTestQuotaUsesTieredBilling(t *testing.T) {
	info := &relaycommon.RelayInfo{
		TieredBillingSnapshot: &billingexpr.BillingSnapshot{
			BillingMode:   "tiered_expr",
			ExprString:    `param("stream") == true ? tier("stream", p * 3) : tier("base", p * 2)`,
			ExprHash:      billingexpr.ExprHashString(`param("stream") == true ? tier("stream", p * 3) : tier("base", p * 2)`),
			GroupRatio:    1,
			EstimatedTier: "stream",
			QuotaPerUnit:  common.QuotaPerUnit,
			ExprVersion:   1,
		},
		BillingRequestInput: &billingexpr.RequestInput{
			Body: []byte(`{"stream":true}`),
		},
	}

	quota, result := settleTestQuota(info, types.PriceData{
		ModelRatio:      1,
		CompletionRatio: 2,
	}, &dto.Usage{
		PromptTokens: 1000,
	})

	require.Equal(t, 1500, quota)
	require.NotNil(t, result)
	require.Equal(t, "stream", result.MatchedTier)
}

func TestBuildTestLogOtherInjectsTieredInfo(t *testing.T) {
	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())

	info := &relaycommon.RelayInfo{
		TieredBillingSnapshot: &billingexpr.BillingSnapshot{
			BillingMode: "tiered_expr",
			ExprString:  `tier("base", p * 2)`,
		},
		ChannelMeta: &relaycommon.ChannelMeta{},
	}
	priceData := types.PriceData{
		GroupRatioInfo: types.GroupRatioInfo{GroupRatio: 1},
	}
	usage := &dto.Usage{
		PromptTokensDetails: dto.InputTokenDetails{
			CachedTokens: 12,
		},
	}

	requestRules := []billingexpr.RequestRuleTrace{{
		Cond:       `param("service_tier") == "fast"`,
		Multiplier: 2,
		Matched:    true,
	}}
	other := buildTestLogOther(ctx, info, priceData, usage, &billingexpr.TieredResult{
		MatchedTier:  "base",
		RequestRules: requestRules,
	})

	fields := other.Snapshot()
	require.Equal(t, "tiered_expr", fields["billing_mode"])
	require.Equal(t, "base", fields["matched_tier"])
	require.Equal(t, requestRules, fields["request_rules"])
	require.NotEmpty(t, fields["expr_b64"])
}

func TestResolveChannelTestUserIDUsesRequestUser(t *testing.T) {
	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Set("id", 2)

	userID, err := resolveChannelTestUserID(ctx)

	require.NoError(t, err)
	require.Equal(t, 2, userID)
}

func TestSelectChannelsForAutomaticTestPassiveRecoveryOnlyUsesAutoDisabled(t *testing.T) {
	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled},
		{Id: 2, Status: common.ChannelStatusAutoDisabled},
		{Id: 3, Status: common.ChannelStatusManuallyDisabled},
	}

	selected := selectChannelsForAutomaticTest(channels, operation_setting.ChannelTestModePassiveRecovery)

	require.Len(t, selected, 1)
	require.Equal(t, 2, selected[0].Id)
}

func TestSelectChannelsForAutomaticTestScheduledSkipsManualDisabled(t *testing.T) {
	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled},
		{Id: 2, Status: common.ChannelStatusAutoDisabled},
		{Id: 3, Status: common.ChannelStatusManuallyDisabled},
	}

	selected := selectChannelsForAutomaticTest(channels, operation_setting.ChannelTestModeScheduledAll)

	require.Len(t, selected, 2)
	require.Equal(t, 1, selected[0].Id)
	require.Equal(t, 2, selected[1].Id)
}

func TestSelectChannelsForAutomaticTestAutoBanOnlyUsesEligibleChannels(t *testing.T) {
	autoBanEnabled := 1
	autoBanDisabled := 0
	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled, AutoBan: &autoBanEnabled},
		{Id: 2, Status: common.ChannelStatusEnabled, AutoBan: &autoBanDisabled},
		{Id: 3, Status: common.ChannelStatusAutoDisabled, AutoBan: &autoBanEnabled},
		{Id: 4, Status: common.ChannelStatusManuallyDisabled, AutoBan: &autoBanEnabled},
		{Id: 5, Status: common.ChannelStatusEnabled},
	}

	selected := selectChannelsForAutomaticTest(channels, operation_setting.ChannelTestModeAutoBanOnly)

	require.Len(t, selected, 2)
	require.Equal(t, 1, selected[0].Id)
	require.Equal(t, 3, selected[1].Id)
}

func TestRunChannelTestWorkersHonorsConfiguredConcurrency(t *testing.T) {
	originalInterval := common.RequestInterval
	common.RequestInterval = 0
	t.Cleanup(func() { common.RequestInterval = originalInterval })

	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled},
		{Id: 2, Status: common.ChannelStatusEnabled},
		{Id: 3, Status: common.ChannelStatusEnabled},
		{Id: 4, Status: common.ChannelStatusEnabled},
	}
	started := make(chan struct{}, len(channels))
	release := make(chan struct{})
	var active atomic.Int32
	var maxActive atomic.Int32
	progress := make([]int, 0, len(channels)+1)
	summaryResult := make(chan channelTestSummary, 1)

	go func() {
		summaryResult <- runHealthWorkers(
			context.Background(),
			channels,
			2,
			func(_ context.Context, _ *model.Channel) channelTestSummary {
				current := active.Add(1)
				defer active.Add(-1)
				for {
					observed := maxActive.Load()
					if current <= observed || maxActive.CompareAndSwap(observed, current) {
						break
					}
				}
				started <- struct{}{}
				<-release
				return channelTestSummary{Tested: 1, Succeeded: 1}
			},
			func(processed, _ int) {
				progress = append(progress, processed)
			},
		)
	}()

	<-started
	<-started
	select {
	case <-started:
		t.Fatal("started more channel tests than the configured concurrency")
	default:
	}
	close(release)

	summary := <-summaryResult

	assert.Equal(t, int32(2), maxActive.Load())
	assert.Equal(t, channelTestSummary{Tested: 4, Succeeded: 4}, summary)
	assert.Equal(t, []int{0, 1, 2, 3, 4}, progress)
}

func TestRunChannelTestWorkersStopsAfterCancellation(t *testing.T) {
	originalInterval := common.RequestInterval
	common.RequestInterval = 0
	t.Cleanup(func() { common.RequestInterval = originalInterval })

	ctx, cancel := context.WithCancel(context.Background())
	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled},
		{Id: 2, Status: common.ChannelStatusEnabled},
		{Id: 3, Status: common.ChannelStatusEnabled},
		{Id: 4, Status: common.ChannelStatusEnabled},
	}
	started := make(chan struct{}, len(channels))
	progress := make([]int, 0, 1)
	summaryResult := make(chan channelTestSummary, 1)

	go func() {
		summaryResult <- runHealthWorkers(
			ctx,
			channels,
			2,
			func(ctx context.Context, _ *model.Channel) channelTestSummary {
				started <- struct{}{}
				<-ctx.Done()
				return channelTestSummary{Tested: 1, Succeeded: 1}
			},
			func(processed, _ int) {
				progress = append(progress, processed)
			},
		)
	}()

	<-started
	<-started
	cancel()

	summary := <-summaryResult

	select {
	case <-started:
		t.Fatal("started another channel test after cancellation")
	default:
	}
	assert.Equal(t, channelTestSummary{Tested: 2, Succeeded: 2}, summary)
	assert.Equal(t, []int{0}, progress)
}

func TestTestAllChannelsRejectsExistingActiveTask(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SystemTask{}, &model.SystemTaskLock{}))

	existing, err := model.CreateSystemTask(model.SystemTaskTypeChannelTest, nil, nil)
	require.NoError(t, err)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/channel/test", nil)

	TestAllChannels(ctx)

	require.Equal(t, http.StatusConflict, recorder.Code)
	require.Contains(t, recorder.Body.String(), existing.TaskID)
	require.Contains(t, recorder.Body.String(), "A channel test task is already running or queued")
}

func useGroupMonitors(t *testing.T, monitors []model.GroupHealthMonitor) {
	t.Helper()
	require.NoError(t, model.DB.AutoMigrate(&model.Option{}, &model.SystemTask{}))
	previous := model.CurrentRequestPolicy().Options[model.GroupHealthOption]
	if previous == "" {
		previous = "[]"
	}
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	data, err := common.Marshal(monitors)
	require.NoError(t, err)
	require.NoError(t, model.UpdateRequestPolicyOptions(map[string]string{model.GroupHealthOption: string(data)}))
	before := common.MemoryCacheEnabled
	common.MemoryCacheEnabled = false
	t.Cleanup(func() {
		common.MemoryCacheEnabled = before
		require.NoError(t, model.UpdateRequestPolicyOptions(map[string]string{model.GroupHealthOption: previous}))
	})
}

func TestPublicGroupHealthSelection(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	const group = "routing-private"
	for _, ch := range []model.Channel{
		{Id: 1, Group: group, Models: "selected", Priority: common.GetPointer(int64(5)), Status: common.ChannelStatusEnabled},
		{Id: 2, Group: group, Models: "selected", Priority: common.GetPointer(int64(10)), Status: common.ChannelStatusManuallyDisabled},
		{Id: 3, Group: "other", Models: "selected", Priority: common.GetPointer(int64(12)), Status: common.ChannelStatusEnabled},
		{Id: 4, Group: group, Models: "selected", Priority: common.GetPointer(int64(2)), Status: common.ChannelStatusEnabled},
	} {
		require.NoError(t, db.Create(&ch).Error)
		require.NoError(t, ch.AddAbilities(nil))
	}
	monitors := []model.GroupHealthMonitor{{Group: group, Model: "selected", Name: "Public"}}
	useGroupMonitors(t, monitors)
	var calls []int
	probe := func(ctx context.Context, ch *model.Channel, options channelTestOptions) testResult {
		calls = append(calls, ch.Id)
		assert.Equal(t, group, options.group)
		assert.Equal(t, "selected", options.model)
		_, hasDeadline := ctx.Deadline()
		assert.True(t, hasDeadline)
		if ch.Id == 1 {
			return testResult{context: &gin.Context{}, newAPIError: relaytypes.WithOpenAIError(relaytypes.OpenAIError{Message: "upstream timeout"}, 504)}
		}
		return testResult{context: &gin.Context{}}
	}
	policy := model.CurrentRequestPolicy()
	results := checkGroupHealth(t.Context(), policy, 0, probe)
	require.Len(t, results, 1)
	assert.Equal(t, []int{1, 4}, calls)
	assert.True(t, results[0].OK)
	assert.Equal(t, group, results[0].Group)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	assert.Empty(t, checkGroupHealth(ctx, policy, 0, probe))
	assert.Len(t, calls, 2)
	require.NoError(t, db.Model(&model.Ability{}).Where(map[string]any{"group": group}).Update("enabled", false).Error)
	results = checkGroupHealth(t.Context(), policy, 0, probe)
	require.Len(t, results, 1)
	assert.False(t, results[0].OK)
	assert.Nil(t, results[0].LatencyMS, "no route did not produce a timed request")
	assert.Len(t, calls, 2)
}

func TestPublicGroupHealthRetries(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	const group = "single-channel"
	ch := &model.Channel{Group: group, Models: "selected", Status: common.ChannelStatusEnabled}
	require.NoError(t, db.Create(ch).Error)
	require.NoError(t, ch.AddAbilities(nil))
	monitor := model.GroupHealthMonitor{Group: group, Model: "selected", Name: "Public"}
	useGroupMonitors(t, []model.GroupHealthMonitor{monitor})
	synctest.Test(t, func(t *testing.T) {
		failure := testResult{context: &gin.Context{}, newAPIError: relaytypes.WithOpenAIError(relaytypes.OpenAIError{Message: "upstream timeout"}, http.StatusGatewayTimeout)}
		var calls []time.Duration
		start := time.Now()
		probe := func(_ context.Context, channel *model.Channel, _ channelTestOptions) testResult {
			assert.Equal(t, ch.Id, channel.Id)
			calls = append(calls, time.Since(start))
			if len(calls) == 3 {
				return testResult{context: &gin.Context{}}
			}
			return failure
		}
		schedule := model.GroupHealthSchedule{Interval: 5 * time.Minute, RetryInterval: time.Minute}
		item, observed := probeGroup(t.Context(), monitor, schedule, probe)
		require.True(t, observed)
		assert.False(t, item.OK)
		assert.Equal(t, common.GetPointer(int64(0)), item.LatencyMS)
		assert.Equal(t, []time.Duration{0}, calls)

		schedule.RetryCount = 2
		calls = nil
		item, observed = probeGroup(t.Context(), monitor, schedule, probe)
		require.True(t, observed)
		assert.True(t, item.OK)
		assert.Equal(t, common.GetPointer((2 * time.Minute).Milliseconds()), item.LatencyMS)
		assert.Equal(t, []time.Duration{0, time.Minute, 2 * time.Minute}, calls)

		ctx, cancel := context.WithTimeout(t.Context(), time.Second)
		defer cancel()
		calls = nil
		_, observed = probeGroup(ctx, monitor, schedule, probe)
		assert.False(t, observed)
		assert.Len(t, calls, 1)
	})
}

func TestPublicGroupHealthScheduledChecks(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SystemTask{}, &model.SystemTaskLock{}, &model.Log{}))
	require.NoError(t, db.Create(&model.User{Username: "operator", Role: common.RoleRootUser, Group: "default"}).Error)
	service.InitHttpClient()
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		var body struct {
			Model     string   `json:"model"`
			MaxTokens int      `json:"max_tokens"`
			TopN      int      `json:"top_n"`
			Input     []string `json:"input"`
		}
		assert.NoError(t, common.DecodeJson(r.Body, &body))
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v1/chat/completions":
			assert.Equal(t, "custom-unpriced", body.Model)
			assert.Equal(t, 1, body.MaxTokens)
			_, _ = w.Write([]byte(`{"model":"custom-unpriced","choices":[{"index":0,"message":{"role":"assistant","content":"hello"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}`))
		case "/v1/rerank":
			assert.Equal(t, "bge-reranker-v2-m3", body.Model)
			assert.Equal(t, 1, body.TopN)
			w.WriteHeader(http.StatusGatewayTimeout)
			_, _ = w.Write([]byte(`{"error":{"message":"private failure"}}`))
		case "/v1/embeddings":
			assert.Equal(t, "text-embedding-3-small", body.Model)
			assert.Equal(t, []string{"1"}, body.Input)
			_, _ = w.Write([]byte(`{"object":"list","data":[{"object":"embedding","embedding":[1],"index":0}],"usage":{"prompt_tokens":1,"total_tokens":1}}`))
		default:
			t.Errorf("unexpected path %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()
	monitors := []model.GroupHealthMonitor{
		{Group: "text-pool", Name: "Text", Model: "custom-unpriced"},
		{Group: "rerank-pool", Name: "Rerank", Model: "bge-reranker-v2-m3"},
		{Group: "image-pool", Name: "Media", Model: "alias"},
		{Group: "doc-pool", Name: "Docs", Model: "docs"},
	}
	for _, monitor := range monitors {
		ch := &model.Channel{Name: "internal", Type: constant.ChannelTypeOpenAI, Key: "worker-only", BaseURL: &server.URL,
			Group: monitor.Group, Models: "other," + monitor.Model, TestModel: common.GetPointer("other"), Status: common.ChannelStatusEnabled}
		switch monitor.Model {
		case "alias":
			ch.ModelMapping = common.GetPointer(`{"alias":"gpt-image-1"}`)
		case "docs":
			ch.ModelMapping = common.GetPointer(`{"docs":"vector","vector":"text-embedding-3-small"}`)
		default:
			ch.ParamOverride = common.GetPointer(`{"max_tokens":4096,"top_n":50}`)
		}
		require.NoError(t, db.Create(ch).Error)
		require.NoError(t, ch.AddAbilities(nil))
	}
	useGroupMonitors(t, monitors)
	handler := channelHealthHandler{}
	require.True(t, handler.Enabled())
	previous := model.CurrentRequestPolicy().Options
	t.Cleanup(func() {
		require.NoError(t, model.UpdateRequestPolicyOptions(map[string]string{
			"GroupHealthIntervalMinutes": previous["GroupHealthIntervalMinutes"],
			"GroupHealthRetryCount":      previous["GroupHealthRetryCount"],
		}))
	})
	require.NoError(t, model.UpdateOption("GroupHealthRetryCount", "2"))
	task, err := model.CreateSystemTask(handler.Type(), nil, nil)
	require.NoError(t, err)
	task, claimed, err := model.ClaimSystemTask(task.ID, handler.Type(), "runner", common.GetTimestamp()+600)
	require.NoError(t, err)
	require.True(t, claimed)
	handler.Run(t.Context(), task, "runner")
	task, err = model.GetSystemTaskByTaskID(task.TaskID)
	require.NoError(t, err)
	require.Equal(t, model.SystemTaskStatusSucceeded, task.Status, task.Error)
	assert.NotContains(t, task.Result, "private failure")
	assert.NotContains(t, task.Result, "worker-only")
	healthCache.report = nil
	t.Cleanup(func() { healthCache.report = nil })
	for _, interval := range []int{5, 15} {
		require.NoError(t, model.UpdateOption("GroupHealthIntervalMinutes", fmt.Sprint(interval)))
		assert.Equal(t, time.Duration(interval)*time.Minute, handler.Interval())
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodGet, "/api/group-health", nil)
		GetGroupHealth(c)
		var response struct {
			Success bool              `json:"success"`
			Data    groupHealthReport `json:"data"`
		}
		require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
		require.True(t, response.Success)
		require.Len(t, response.Data.Groups, 4)
		assert.Equal(t, interval, response.Data.IntervalMinutes)
		assert.Equal(t, "up", response.Data.Groups[0].Status)
		assert.Equal(t, "down", response.Data.Groups[1].Status)
		assert.Equal(t, &response.Data.Groups[0].LatencyMS, response.Data.Groups[0].History[47].LatencyMS)
		assert.Equal(t, &response.Data.Groups[1].LatencyMS, response.Data.Groups[1].History[47].MaxLatencyMS)
		assert.Equal(t, "probe", response.Data.Groups[0].Source)
		assert.Equal(t, "pending", response.Data.Groups[2].Status)
		assert.Equal(t, "up", response.Data.Groups[3].Status)
		assert.Equal(t, "docs", response.Data.Groups[3].Model)
		assert.NotContains(t, recorder.Body.String(), "text-embedding-3-small")
		assert.NotContains(t, recorder.Body.String(), "internal")
		assert.NotContains(t, recorder.Body.String(), "-pool")
	}
	assert.EqualValues(t, 5, calls.Load(), "two healthy groups and three attempts for the unavailable group")
	var records int64
	require.NoError(t, db.Model(&model.Log{}).Count(&records).Error)
	assert.Zero(t, records)
}

func TestPublicGroupHealthTraffic(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SystemTask{}))
	server := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: server.Addr(), MaxRetries: -1})
	previousEnabled, previousClient := common.RedisEnabled, common.RDB
	t.Cleanup(func() {
		common.RedisEnabled, common.RDB = previousEnabled, previousClient
		require.NoError(t, client.Close())
	})
	ctx := t.Context()
	var monitors []model.GroupHealthMonitor
	for _, group := range []string{"used", "idle", "in-progress", "timeout", "canceled", "rejected"} {
		monitors = append(monitors, model.GroupHealthMonitor{Group: group, Name: "Public " + group, Model: "idle-model"})
	}
	ch := &model.Channel{Group: "used,idle,in-progress,timeout,canceled,rejected", Models: "customer-model,idle-model", Status: common.ChannelStatusEnabled}
	require.NoError(t, db.Create(ch).Error)
	require.NoError(t, ch.AddAbilities(nil))
	useGroupMonitors(t, monitors)
	common.RedisEnabled, common.RDB = true, client
	info := &relaycommon.RelayInfo{OriginModelName: "customer-model", UsingGroup: "used", TokenGroup: "auto", ChannelMeta: &relaycommon.ChannelMeta{ChannelId: ch.Id}}
	failure := relaytypes.WithOpenAIError(relaytypes.OpenAIError{Message: "private upstream"}, http.StatusGatewayTimeout)
	var traffic service.GroupTraffic
	traffic.Begin(ctx, info)
	traffic.Observe(ctx, info, failure)
	traffic.Finish()
	// A different channel in the same group succeeds. The other groups on
	// the first channel must not inherit its failure or its busy timestamp.
	info.ChannelId = 2
	traffic.Begin(ctx, info)
	traffic.Observe(ctx, info, nil)
	traffic.Finish()
	info.ChannelId = ch.Id
	info.UsingGroup = "in-progress"
	var active service.GroupTraffic
	active.Begin(ctx, info)
	defer active.Finish()
	for _, group := range []string{"timeout", "canceled"} {
		info.UsingGroup = group
		traffic.Begin(ctx, info)
		attempt := relayHedgeAttempt{info: info, interrupted: true, err: failure}
		attempt.observeTraffic(ctx, &traffic, group == "timeout")
		traffic.Finish()
	}
	info.UsingGroup = "rejected"
	traffic.Begin(ctx, info)
	traffic.Observe(ctx, info, relaytypes.WithOpenAIError(relaytypes.OpenAIError{Type: "invalid_request_error"}, http.StatusBadRequest))
	traffic.Finish()
	policy := model.CurrentRequestPolicy()
	report, err := buildGroupHealthReport(ctx, common.GetTimestamp(), policy)
	require.NoError(t, err)
	require.Len(t, report.Groups, 6)
	assert.Equal(t, "up", report.Groups[0].Status)
	assert.Equal(t, common.GetPointer(50.0), report.Groups[0].Availability)
	var calls atomic.Int32
	results := checkGroupHealth(ctx, policy, 0, func(_ context.Context, channel *model.Channel, options channelTestOptions) testResult {
		calls.Add(1)
		assert.Equal(t, "idle", options.group)
		assert.Equal(t, ch.Id, channel.Id)
		return testResult{}
	})
	require.EqualValues(t, 1, calls.Load())
	encoded, err := common.Marshal(results)
	require.NoError(t, err)
	require.NoError(t, db.Create(&model.SystemTask{TaskID: "traffic", Type: model.SystemTaskTypeChannelHealth, Status: model.SystemTaskStatusSucceeded, Result: string(encoded)}).Error)
	for _, cached := range []bool{true, false} {
		if !cached {
			server.FlushAll()
		}
		report, err = buildGroupHealthReport(ctx, common.GetTimestamp(), policy)
		require.NoError(t, err)
		assert.Equal(t, 2, report.Groups[0].History[47].Total)
		assert.Equal(t, common.GetPointer(50.0), report.Groups[0].History[47].Availability)
		assert.NotNil(t, report.Groups[0].History[47].LatencyMS)
		assert.Equal(t, "probe", report.Groups[1].Source)
		assert.Equal(t, "pending", report.Groups[2].Status)
		assert.Nil(t, report.Groups[2].History[47].LatencyMS)
		assert.Equal(t, "down", report.Groups[3].Status)
		assert.NotNil(t, report.Groups[3].History[47].LatencyMS)
		assert.Nil(t, report.Groups[4].Availability)
		assert.Nil(t, report.Groups[5].Availability)
		public, err := common.Marshal(report)
		require.NoError(t, err)
		for _, private := range []string{"private", "customer-model", `"total"`, `"passed"`, `"timing"`} {
			assert.NotContains(t, string(public), private)
		}
	}
}

func TestPublicGroupHealthReport(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SystemTask{}))
	now := common.GetTimestamp()
	policy, err := model.BuildRequestPolicy(map[string]string{model.GroupHealthOption: `[{"group":"private","name":"Public A","model":"test"},{"group":"archive","name":"Public B","model":"test"},{"group":"changed","name":"Public C","model":"test"}]`})
	require.NoError(t, err)
	data, err := common.Marshal([]service.GroupHealthSample{
		{Group: "private", Model: "test", At: now - 86400, OK: true},
		{Group: "private", Model: "test", At: now - 86399, OK: true},
		{Group: "private", Model: "test", At: now - 100, OK: true},
		{Group: "private", Model: "test", At: now - 10, OK: false, LatencyMS: common.GetPointer(int64(456))},
		{Group: "private", Model: "test", At: now + 1, OK: true},
		{Group: "hidden", Model: "test", At: now - 5, OK: true},
		{Group: "archive", Model: "test", At: now - 1500, OK: true, LatencyMS: common.GetPointer(int64(7))},
		{Group: "archive", Model: "test", At: now - 901, OK: true, Total: 4, Passed: 3, LatencyMS: common.GetPointer(int64(16))},
		{Group: "archive", Model: "test", At: now - 901, OK: true, Total: 4, Passed: 3, LatencyMS: common.GetPointer(int64(16)),
			Timing: service.GroupHealthLatency{Count: 4, SumMS: 120046, MaxMS: 120000}},
		{Group: "archive", Model: "test", At: now - 901, OK: false, Total: 2, Passed: 1, LatencyMS: common.GetPointer(int64(999999))},
		{Group: "changed", Model: "before-change", At: now - 2, OK: true},
	})
	require.NoError(t, err)
	legacy := fmt.Sprintf(`[
		{"id":1,"model":"test","at":%d,"ok":true},
		{"group":"private","model":"test","at":%d,"ms":0,"ok":true},
		{"group":"private","model":"test","at":%d,"ok":false},
		{"group":"private","model":"test","at":%d,"ms":1001,"ok":true,"total":9,"passed":9},
		{"group":"private","model":"test","at":%d,"ms":2,"ok":true}
	]`, now, now-1800, now-1801, now-5400, now-5401)
	require.NoError(t, db.Create(&[]model.SystemTask{
		{TaskID: "cycle", Type: model.SystemTaskTypeChannelHealth, Status: model.SystemTaskStatusSucceeded, Result: string(data)},
		{TaskID: "legacy", Type: model.SystemTaskTypeChannelHealth, Status: model.SystemTaskStatusSucceeded, Result: legacy},
	}).Error)
	report, err := buildGroupHealthReport(t.Context(), now, policy)
	require.NoError(t, err)
	require.Len(t, report.Groups, 3)
	row := report.Groups[0]
	assert.Equal(t, "Public A", row.Name)
	assert.Equal(t, "down", row.Status)
	assert.EqualValues(t, 456, row.LatencyMS)
	assert.Equal(t, healthBucket{Total: 1, Passed: 1, Availability: common.GetPointer(100.0)}, row.History[0])
	assert.Equal(t, 2, row.History[47].Total)
	assert.Equal(t, 1, row.History[47].Passed)
	assert.Empty(t, row.History[45])
	assert.Equal(t, "stale", report.Groups[1].Status)
	assert.Equal(t, "traffic", report.Groups[1].Source)
	assert.Equal(t, common.GetPointer(80.0), report.Groups[1].Availability)
	assert.EqualValues(t, 16, report.Groups[1].LatencyMS)
	assert.Equal(t, common.GetPointer(int64(24011)), report.Groups[1].History[47].LatencyMS)
	assert.Equal(t, common.GetPointer(int64(120000)), report.Groups[1].History[47].MaxLatencyMS)
	assert.Equal(t, "pending", report.Groups[2].Status)
	policy.GroupHealthSchedule.Interval = 10 * time.Minute
	report, err = buildGroupHealthReport(t.Context(), now, policy)
	require.NoError(t, err)
	assert.Equal(t, "up", report.Groups[1].Status, "staleness follows the configured cadence")
	public, err := common.Marshal(report)
	require.NoError(t, err)
	var response struct {
		Groups []struct {
			History []map[string]any `json:"history"`
		} `json:"groups"`
	}
	require.NoError(t, common.Unmarshal(public, &response))
	require.Len(t, response.Groups, 3)
	history := response.Groups[0].History
	require.Len(t, history, 48)
	assert.Equal(t, map[string]any{"availability": nil, "latency_ms": nil, "max_latency_ms": nil}, history[45])
	assert.Equal(t, map[string]any{"availability": 50.0, "latency_ms": 0.0, "max_latency_ms": 0.0}, history[46])
	assert.Equal(t, map[string]any{"availability": 50.0, "latency_ms": 456.0, "max_latency_ms": 456.0}, history[47])
	assert.Equal(t, 502.0, history[44]["latency_ms"], "a legacy traffic window reports just its last known duration")
	assert.Equal(t, 1001.0, history[44]["max_latency_ms"])
	for _, private := range []string{"private", "hidden", "before-change", "channel_id", "settings", "archive"} {
		assert.NotContains(t, string(public), private)
	}
	shifted, err := buildGroupHealthReport(t.Context(), now+1800, policy)
	require.NoError(t, err)
	assert.Equal(t, report.Groups[1].History[47], shifted.Groups[1].History[46])
	assert.Empty(t, shifted.Groups[1].History[47])
}

func TestPublicGroupHealthRefreshOutlivesCanceledWaiter(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SystemTask{}))
	ch := model.Channel{Group: "refresh", Models: "test", Status: common.ChannelStatusEnabled}
	require.NoError(t, db.Create(&ch).Error)
	require.NoError(t, ch.AddAbilities(nil))
	useGroupMonitors(t, []model.GroupHealthMonitor{{Group: "refresh", Model: "test", Name: "Public"}})
	healthCache.report = nil
	t.Cleanup(func() { healthCache.report = nil })
	var reads atomic.Int32
	started, release := make(chan struct{}), make(chan struct{})
	require.NoError(t, db.Callback().Query().Before("gorm:query").Register("test:read_refresh", func(tx *gorm.DB) {
		if reads.Add(1) == 1 {
			close(started)
			<-release
		}
	}))
	t.Cleanup(func() { require.NoError(t, db.Callback().Query().Remove("test:read_refresh")) })
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	response := make(chan error, 1)
	go func() { _, err := currentChannelHealth(ctx); response <- err }()
	<-started
	cancel()
	firstErr := <-response
	close(release)
	assert.ErrorIs(t, firstErr, context.Canceled)
	report, err := currentChannelHealth(t.Context())
	require.NoError(t, err)
	require.Len(t, report.Groups, 1)
	assert.Equal(t, "Public", report.Groups[0].Name)
	assert.EqualValues(t, 1, reads.Load())
}

func TestPublicGroupHealthIsolatesBrokenTrafficAndRechecksQueuedGroups(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	server := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: server.Addr(), MaxRetries: -1})
	previousEnabled, previousClient := common.RedisEnabled, common.RDB
	setting := operation_setting.GetMonitorSetting()
	previousConcurrency := setting.ChannelTestConcurrency
	t.Cleanup(func() {
		common.RedisEnabled, common.RDB = previousEnabled, previousClient
		setting.ChannelTestConcurrency = previousConcurrency
		require.NoError(t, client.Close())
	})
	setting.ChannelTestConcurrency = 1
	monitors := []model.GroupHealthMonitor{
		{Group: "batch-a", Name: "A", Model: "batch-test"},
		{Group: "batch-b", Name: "B", Model: "batch-test"},
		{Group: "batch-c", Name: "C", Model: "batch-test"},
	}
	ch := model.Channel{Group: "batch-a,batch-b,batch-c", Models: "batch-test", Status: common.ChannelStatusEnabled}
	require.NoError(t, db.Create(&ch).Error)
	require.NoError(t, ch.AddAbilities(nil))
	useGroupMonitors(t, monitors)
	common.RedisEnabled, common.RDB = true, client
	policy := model.CurrentRequestPolicy()
	// A Redis type mismatch must fail closed for just that group.
	key := fmt.Sprintf("group-health:v1:%d:7:batch-c:batch-test", common.GetTimestamp()/300)
	require.NoError(t, server.Set(key, "wrong type"))
	var seen []string
	samples := checkGroupHealth(t.Context(), policy, 0, func(ctx context.Context, channel *model.Channel, options channelTestOptions) testResult {
		seen = append(seen, options.group)
		return testResult{}
	})
	assert.Equal(t, []string{"batch-a", "batch-b"}, seen)
	assert.Len(t, samples, 2)
	server.FlushAll()
	seen = nil
	samples = checkGroupHealth(t.Context(), policy, 0, func(ctx context.Context, channel *model.Channel, options channelTestOptions) testResult {
		seen = append(seen, options.group)
		if options.group == "batch-a" {
			// Traffic arrived while A was being probed. The queued B must not
			// start another probe from the initial idle snapshot.
			now := common.GetTimestamp()
			value, err := common.Marshal(service.GroupHealthSample{Group: "batch-b", Model: "batch-test", UsedAt: now})
			assert.NoError(t, err)
			server.HSet(fmt.Sprintf("group-health:v1:%d:7:batch-b:batch-test", now/300), "sibling", "1:"+string(value))
		}
		return testResult{}
	})
	assert.Equal(t, []string{"batch-a", "batch-c"}, seen)
	assert.Len(t, samples, 2)
}
