package controller

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRoutingPreviewReportsFiltersAndMappingWithoutCredentials(t *testing.T) {
	setupChannelCreateTest(t)
	mapping := `{"preview-model":"upstream-model"}`
	channels := []model.Channel{
		{Name: "eligible", Type: 1, Key: "secret-preview-key", Status: 1, Group: "default", Models: "preview-model", ModelMapping: &mapping, Priority: common.GetPointer(int64(10))},
		{Name: "disabled", Type: 1, Key: "secret-disabled-key", Status: 3, Group: "default", Models: "preview-model"},
		{Name: "other-group", Type: 1, Key: "secret-other-key", Status: 1, Group: "vip", Models: "preview-model"},
		{Name: "other-model", Type: 1, Key: "secret-model-key", Status: 1, Group: "default", Models: "different-model"},
	}
	require.NoError(t, model.DB.Create(&channels).Error)
	t.Cleanup(func() {
		require.NoError(t, model.DB.Where("name IN ?", []string{"eligible", "disabled", "other-group", "other-model"}).Delete(&model.Channel{}).Error)
	})
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/channel/routing/preview?group=default&model=preview-model", nil)
	PreviewChannelRouting(ctx)
	require.Equal(t, http.StatusOK, recorder.Code)
	var response struct {
		Success bool `json:"success"`
		Data    struct {
			Channels []channelDiagnostic `json:"channels"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	require.True(t, response.Success)
	results := map[string]channelDiagnostic{}
	for _, item := range response.Data.Channels {
		results[item.Name] = item
	}
	assert.Equal(t, "eligible", results["eligible"].Reason)
	assert.Equal(t, "upstream-model", results["eligible"].UpstreamModel)
	assert.Equal(t, "disabled", results["disabled"].Reason)
	assert.Equal(t, "group_mismatch", results["other-group"].Reason)
	assert.Equal(t, "model_mismatch", results["other-model"].Reason)
	assert.NotContains(t, recorder.Body.String(), "secret-")
	var stored model.Channel
	require.NoError(t, model.DB.First(&stored, channels[0].Id).Error)
	assert.Equal(t, int64(0), stored.TestTime)
	assert.Equal(t, 1, stored.Status)
}

func TestRoutingPreviewRejectsAutomaticGroup(t *testing.T) {
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/channel/routing/preview?group=auto&model=example", nil)
	PreviewChannelRouting(ctx)
	assert.Equal(t, http.StatusBadRequest, recorder.Code)
}

func TestGatewayCapabilitiesContract(t *testing.T) {
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/capabilities", nil)
	GetGatewayCapabilities(ctx)
	require.Equal(t, http.StatusOK, recorder.Code)
	var response struct {
		Success bool `json:"success"`
		Data    struct {
			Version     int      `json:"schema_version"`
			Method      string   `json:"token_count_method"`
			Unsupported []string `json:"unsupported_endpoints"`
			Providers   []struct {
				Type        int               `json:"channel_type"`
				Conversions map[string]string `json:"conversions"`
			} `json:"providers"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	require.True(t, response.Success)
	assert.Equal(t, 1, response.Data.Version)
	assert.Equal(t, "local-estimate", response.Data.Method)
	assert.Contains(t, response.Data.Unsupported, "POST /v1/files")
	require.NotEmpty(t, response.Data.Providers)
	for _, provider := range response.Data.Providers {
		require.Len(t, provider.Conversions, 8)
		if provider.Type == constant.ChannelTypeCodex {
			assert.Equal(t, "unsupported", provider.Conversions["OpenAI"])
			assert.Equal(t, "available", provider.Conversions["OpenAIResponses"])
		}
		for _, status := range provider.Conversions {
			assert.Contains(t, []string{"available", "unsupported", "conditional"}, status)
		}
	}
	assert.Equal(t, "no-store", recorder.Header().Get("Cache-Control"))
}
