package controller

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestUpdateOptionRejectsRetiredFrontendTheme(t *testing.T) {
	response := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(response)
	context.Request = httptest.NewRequest(
		http.MethodPut,
		"/api/option/",
		strings.NewReader(`{"key":"theme.frontend","value":"classic"}`),
	)

	UpdateOption(context)

	assert.Equal(t, http.StatusOK, response.Code)
	assert.JSONEq(t, `{"success":false,"message":"The Classic frontend has been removed. The theme can only be set to default","message_key":"The Classic frontend has been removed. The theme can only be set to default"}`, response.Body.String())
}

func TestGetStatusAdvertisesDefaultDashboard(t *testing.T) {
	previousMap := common.OptionMap
	common.OptionMap = map[string]string{"SignInIcon": "login", "SignUpIcon": "register", "ForgotPasswordIcon": "forgot"}
	t.Cleanup(func() { common.OptionMap = previousMap })
	response := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(response)
	context.Request = httptest.NewRequest(http.MethodGet, "/api/status", nil)

	GetStatus(context)

	var payload struct {
		Success bool           `json:"success"`
		Data    map[string]any `json:"data"`
	}
	require.NoError(t, common.Unmarshal(response.Body.Bytes(), &payload))
	assert.True(t, payload.Success)
	assert.Equal(t, "default", payload.Data["theme"])
	assert.Equal(t, "login", payload.Data["SignInIcon"])
	assert.Equal(t, "register", payload.Data["SignUpIcon"])
	assert.Equal(t, "forgot", payload.Data["ForgotPasswordIcon"])
}

func TestGetStatusRevalidatesPublicSettings(t *testing.T) {
	previous := common.OptionMap
	common.OptionMap = map[string]string{"CustomSidebarLinks": "initial"}
	t.Cleanup(func() { common.OptionMap = previous })

	settings := console_setting.GetConsoleSetting()
	previousSettings := *settings
	t.Cleanup(func() { *settings = previousSettings })
	settings.FAQEnabled = true
	settings.FAQ = `[{"question":"before"}]`
	router := gin.New()
	router.GET("/api/status", GetStatus)
	fetch := func(validator string) *httptest.ResponseRecorder {
		response := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/api/status", nil)
		req.Header.Set("If-None-Match", validator)
		router.ServeHTTP(response, req)
		return response
	}

	first := fetch("")
	require.Equal(t, http.StatusOK, first.Code)
	etag := first.Header().Get("ETag")
	require.NotEmpty(t, etag)
	assert.Contains(t, first.Header().Get("Cache-Control"), "no-cache")
	assert.Contains(t, first.Header().Values("Vary"), "Accept-Encoding")

	unchanged := fetch(etag)
	assert.Equal(t, http.StatusNotModified, unchanged.Code)
	assert.Equal(t, etag, unchanged.Header().Get("ETag"))
	assert.Empty(t, unchanged.Body.String())

	common.OptionMap["CustomSidebarLinks"] = "updated"
	updated := fetch(etag)
	require.Equal(t, http.StatusOK, updated.Code)
	assert.NotEqual(t, etag, updated.Header().Get("ETag"))
	assert.Contains(t, updated.Body.String(), `"CustomSidebarLinks":"updated"`)

	settings.FAQ = `[{"question":"after"}]`
	revised := fetch(updated.Header().Get("ETag"))
	require.Equal(t, http.StatusOK, revised.Code)
	assert.Contains(t, revised.Body.String(), `"question":"after"`)
	settings.FAQEnabled = false
	disabled := fetch(revised.Header().Get("ETag"))
	require.Equal(t, http.StatusOK, disabled.Code)
	assert.NotContains(t, disabled.Body.String(), `"faq":`)
}
