package router

import (
	"go/ast"
	"go/parser"
	"go/token"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// accessTokenExemptRoutes are /api routes that never reach dashboard
// authentication, so a personal access token has no rule to satisfy there.
var accessTokenExemptRoutes = []string{
	// Anonymous pages and setup.
	"GET /api/setup",
	"POST /api/setup",
	"GET /api/status",
	"GET /api/uptime/status",
	"GET /api/channel-health",
	"GET /api/group-health",
	"GET /api/notice",
	"GET /api/user-agreement",
	"GET /api/privacy-policy",
	"GET /api/about",
	"GET /api/home_page_content",
	"GET /api/ratio_config",
	"GET /api/user/groups",

	// Anonymous account entry points.
	"GET /api/verification",
	"GET /api/reset_password",
	"POST /api/user/reset",
	"POST /api/user/register",
	"GET /api/user/login/encryption-key",
	"POST /api/user/login",
	"POST /api/user/login/2fa",
	"POST /api/user/login/verify",
	"POST /api/user/login/passkey/begin",
	"POST /api/user/login/passkey/finish",
	"POST /api/user/passkey/login/begin",
	"POST /api/user/passkey/login/finish",
	"GET /api/oauth/wechat",
	"GET /api/oauth/telegram/login",
	"GET /api/oauth/telegram/bind/:flow_token",

	// Browser session cookie endpoints.
	"POST /api/user/auth/refresh",
	"POST /api/user/auth/logout",

	// Payment callbacks.
	"POST /api/paypal/webhook",
	"GET /api/user/paypal/return",
	"POST /api/stripe/webhook",
	"POST /api/creem/webhook",
	"POST /api/waffo/webhook",
	"POST /api/waffo-pancake/webhook/:env",
	"GET /api/user/epay/notify",
	"POST /api/user/epay/notify",
	"GET /api/user/epay/notify/:gateway",
	"POST /api/user/epay/notify/:gateway",
	"GET /api/subscription/epay/notify",
	"POST /api/subscription/epay/notify",
	"GET /api/subscription/epay/return",
	"POST /api/subscription/epay/return",
	"GET /api/subscription/epay/notify/:gateway",
	"POST /api/subscription/epay/notify/:gateway",
	"GET /api/subscription/epay/return/:gateway",
	"POST /api/subscription/epay/return/:gateway",

	// API key authentication (TokenAuthReadOnly).
	"GET /api/usage/token/",
	"GET /api/log/token",
}

// accessTokenHelperRoutes are declared through handlePermissionRoute outside
// channelPermissionRoutes.
var accessTokenHelperRoutes = map[string]authz.Permission{
	"GET /api/task_plugin_options": authz.TaskPluginBind,
	"GET /api/audit":               authz.AuditRead,
}

func newAccessTokenScopeTestEngine(t *testing.T) *gin.Engine {
	t.Helper()
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	// A permission route that is also in the static table panics here.
	require.NotPanics(t, func() {
		SetApiRouter(engine)
		SetDashboardRouter(engine)
		SetRelayRouter(engine)
		SetTaskPluginProtocolRouter(engine)
		SetVideoRouter(engine)
		SetTaskRouter(engine)
	})
	return engine
}

func TestAccessTokenRouteRulesCoverEveryDashboardRoute(t *testing.T) {
	engine := newAccessTokenScopeTestEngine(t)
	exempt := map[string]bool{}
	for _, key := range accessTokenExemptRoutes {
		exempt[key] = true
	}
	registered := map[string]bool{}
	panel := map[string]bool{}
	for _, route := range engine.Routes() {
		if !strings.HasPrefix(route.Path, "/api/") && !strings.HasPrefix(route.Path, "/pg/") {
			continue
		}
		key := route.Method + " " + route.Path
		registered[key] = true
		if !exempt[key] {
			panel[key] = true
		}
	}
	for _, key := range accessTokenExemptRoutes {
		assert.True(t, registered[key], "exempt route %s is no longer registered", key)
	}

	declared := map[string]int{}
	for _, key := range middleware.AccessTokenRouteRuleKeys() {
		declared[key]++
	}
	for key := range panel {
		assert.Equal(t, 1, declared[key], "panel route %s must be declared exactly once", key)
	}
	for key := range declared {
		assert.True(t, panel[key], "declared route %s is not a registered panel route", key)
	}

	permissionRoutes := map[string]authz.Permission{}
	for _, route := range channelPermissionRoutes {
		permissionRoutes[route.method+" "+joinPaths("/api/channel", route.path)] = route.permission
	}
	for key, permission := range accessTokenHelperRoutes {
		permissionRoutes[key] = permission
	}
	for key, permission := range permissionRoutes {
		rule, ok := middleware.AccessTokenRouteRule(key)
		require.True(t, ok, key)
		assert.Equal(t, "scope", rule.Kind(), key)
		assert.Equal(t, service.AccessTokenScopeOf(permission), rule.Scope(), key)
	}
}

func TestPayPalRoutesRequireWalletAccessTokenScopes(t *testing.T) {
	for _, tc := range []struct {
		route string
		scope string
	}{
		{"POST /api/user/paypal/pay", "wallet:write"},
		{"POST /api/user/paypal/amount", "wallet:read"},
		{"GET /api/user/topup/status", "wallet:read"},
	} {
		t.Run(tc.route, func(t *testing.T) {
			rule, ok := middleware.AccessTokenRouteRule(tc.route)
			require.True(t, ok)
			assert.Equal(t, "scope", rule.Kind())
			assert.Equal(t, tc.scope, rule.Scope())
		})
	}
}

func TestEmailTemplateDeliveryRequiresWriteAccess(t *testing.T) {
	for route, scope := range map[string]string{"POST /api/option/email/test": "option:write", "POST /api/option/email/preview": "option:read"} {
		rule, ok := middleware.AccessTokenRouteRule(route)
		require.True(t, ok)
		assert.Equal(t, "scope", rule.Kind())
		assert.Equal(t, scope, rule.Scope())
	}
	setupRelayRouterTestDB(t)
	engine := gin.New()
	SetApiRouter(engine)
	response := httptest.NewRecorder()
	engine.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/option/email/test", nil))
	assert.Equal(t, http.StatusUnauthorized, response.Code)
}

func TestPublicGroupHealthRoutes(t *testing.T) {
	setupRelayRouterTestDB(t)
	engine := gin.New()
	SetApiRouter(engine)
	for path, field := range map[string]string{"/api/group-health": "groups", "/api/channel-health": "channels"} {
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
		require.Equal(t, http.StatusOK, response.Code)
		var body struct {
			Success bool           `json:"success"`
			Data    map[string]any `json:"data"`
		}
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &body))
		require.True(t, body.Success)
		assert.Contains(t, body.Data, field)
		assert.Contains(t, body.Data, "as_of")
		if path == "/api/group-health" {
			assert.EqualValues(t, 5, body.Data["interval_minutes"])
			assert.Len(t, body.Data, 3)
		} else {
			assert.Len(t, body.Data, 2)
		}
	}
	const path = "/api/option/group_health_targets"
	rule, ok := middleware.AccessTokenRouteRule("GET " + path)
	require.True(t, ok)
	assert.Equal(t, "option:read", rule.Scope())
	response := httptest.NewRecorder()
	engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
	assert.Equal(t, http.StatusUnauthorized, response.Code)
}

func TestGeoIPLookupUsesOnlyRootConfiguredSource(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, model.DB.AutoMigrate(&model.UserSession{}, &model.AuditLog{}, &model.Option{}, &model.UserAccessToken{}))
	t.Cleanup(func() { require.NoError(t, model.DB.Migrator().DropTable(&model.UserSession{})) })
	common.OptionMapRWMutex.Lock()
	oldOptions := common.OptionMap
	common.OptionMap = map[string]string{"GeoIPProvider": "mmdb"}
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		common.OptionMap = oldOptions
		common.OptionMapRWMutex.Unlock()
	})

	user := model.User{Username: "geo-user", AffCode: "geo-u", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", AuthVersion: 1}
	root := model.User{Username: "geo-root", AffCode: "geo-r", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Group: "default", AuthVersion: 1}
	require.NoError(t, model.DB.Create(&user).Error)
	require.NoError(t, model.DB.Create(&root).Error)
	member, err := service.CreateLoginSession(user.Id, "password", "127.0.0.1", "geoip-test")
	require.NoError(t, err)
	admin, err := service.CreateLoginSession(root.Id, "password", "127.0.0.1", "geoip-test")
	require.NoError(t, err)
	suffix, err := common.GenerateRandomCharsKey(43)
	require.NoError(t, err)
	raw := model.AccessTokenPrefix + suffix
	token := model.UserAccessToken{Name: "logs", TokenHash: model.AccessTokenFingerprint(raw), TokenHint: model.AccessTokenHint(raw)}
	require.NoError(t, token.SetScopes([]string{"log:read"}))
	require.NoError(t, model.CreateUserAccessToken(user.Id, &token, service.AccessTokenMaxPerUser))

	engine := gin.New()
	SetApiRouter(engine)
	req := httptest.NewRequest(http.MethodGet, "/api/option/", nil)
	req.Header.Set("Authorization", "Bearer "+admin.AccessToken)
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)
	require.Equal(t, http.StatusOK, rec.Code)
	var options struct {
		Data []model.Option `json:"data"`
	}
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &options))
	assert.Contains(t, options.Data, model.Option{Key: "GeoIPProvider", Value: "disabled"})

	const path = "/api/geoip/lookup"
	const lookup = `{"ip":"8.8.8.8","provider":"ipapi"}`
	const remote = `{"key":"GeoIPProvider","value":"ipwhois"}`
	for _, tc := range []struct {
		name, method, url, credential, body string
		wantCode                            int
		wantStatus                          string
	}{
		{"guest", http.MethodPost, path, "", lookup, http.StatusUnauthorized, ""},
		{"personal token", http.MethodPost, path, raw, lookup, http.StatusForbidden, ""},
		{"cannot override disabled", http.MethodPost, path, member.AccessToken, lookup, http.StatusOK, "disabled"},
		{"source change not yet applied", http.MethodPost, path, admin.AccessToken, `{"ip":"8.8.8.8","expected_provider":"ipapi"}`, http.StatusConflict, ""},
		{"invalid address", http.MethodPost, path, member.AccessToken, `{"ip":"https://example.org"}`, http.StatusBadRequest, ""},
		{"multiple values", http.MethodPost, path, member.AccessToken, lookup + "{}", http.StatusBadRequest, ""},
		{"oversized", http.MethodPost, path, member.AccessToken, lookup + strings.Repeat(" ", 1024), http.StatusBadRequest, ""},
		{"member cannot enable", http.MethodPut, "/api/option/", member.AccessToken, remote, http.StatusForbidden, ""},
		{"arbitrary URL", http.MethodPut, "/api/option/", admin.AccessToken, `{"key":"GeoIPProvider","value":"https://example.org"}`, http.StatusBadRequest, ""},
		{"retired provider", http.MethodPut, "/api/option/", admin.AccessToken, `{"key":"GeoIPProvider","value":"mmdb"}`, http.StatusBadRequest, ""},
		{"root enables remote", http.MethodPut, "/api/option/", admin.AccessToken, remote, http.StatusOK, ""},
		{"must not use another remote", http.MethodPost, path, admin.AccessToken, `{"ip":"::1","expected_provider":"ipapi"}`, http.StatusConflict, ""},
		{"source change applied", http.MethodPost, path, admin.AccessToken, `{"ip":"::1","expected_provider":"ipwhois"}`, http.StatusOK, "non_public"},
		{"local address", http.MethodPost, path, member.AccessToken, `{"ip":"::1"}`, http.StatusOK, "non_public"},
	} {
		req := httptest.NewRequest(tc.method, tc.url, strings.NewReader(tc.body))
		req.Header.Set("Content-Type", "application/json")
		if tc.credential != "" {
			req.Header.Set("Authorization", "Bearer "+tc.credential)
		}
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)
		require.Equal(t, tc.wantCode, rec.Code, tc.name)
		if tc.url == path {
			assert.Contains(t, rec.Header().Get("Cache-Control"), "no-store", tc.name)
		}
		if tc.wantStatus == "" {
			continue
		}
		var result struct {
			Success bool `json:"success"`
			Data    struct {
				Status string `json:"status"`
			} `json:"data"`
		}
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &result), tc.name)
		require.True(t, result.Success, tc.name)
		assert.Equal(t, tc.wantStatus, result.Data.Status, tc.name)
	}
}

func dashboardTestAccessToken(t *testing.T, name, scope string, role int, expiresAt int64) string {
	t.Helper()
	user := model.User{Username: name, AffCode: name, Role: role, Group: "default", Status: common.UserStatusEnabled}
	require.NoError(t, model.DB.Create(&user).Error)
	suffix, err := common.GenerateRandomCharsKey(43)
	require.NoError(t, err)
	raw := model.AccessTokenPrefix + suffix
	token := model.UserAccessToken{Name: name, TokenHash: model.AccessTokenFingerprint(raw), TokenHint: model.AccessTokenHint(raw), ExpiresAt: expiresAt}
	require.NoError(t, token.SetScopes([]string{scope}))
	require.NoError(t, model.CreateUserAccessToken(user.Id, &token, service.AccessTokenMaxPerUser))
	return raw
}

func TestBatchModelStatusRequiresAdminWriteAccess(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, model.DB.AutoMigrate(&model.UserAccessToken{}, &model.AuditLog{}, &model.Model{}))
	t.Cleanup(func() { require.NoError(t, model.DB.Migrator().DropTable(&model.Model{})) })
	engine := gin.New()
	SetApiRouter(engine)
	for _, tc := range []struct {
		name, scope string
		role        int
		expiresAt   int64
		want        int
	}{
		{"guest", "", 0, 0, http.StatusUnauthorized},
		{"member", "model:write", common.RoleCommonUser, 0, http.StatusForbidden},
		{"reader", "model:read", common.RoleAdminUser, 0, http.StatusForbidden},
		{"expired", "model:write", common.RoleAdminUser, 1, http.StatusUnauthorized},
		{"writer", "model:write", common.RoleAdminUser, 0, http.StatusOK},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPut, "/api/models/batch/status", strings.NewReader(`{"ids":[42],"status":0}`))
			req.Header.Set("Content-Type", "application/json")
			if tc.role != 0 {
				req.Header.Set("Authorization", "Bearer "+dashboardTestAccessToken(t, tc.name, tc.scope, tc.role, tc.expiresAt))
			}
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, req)
			require.Equal(t, tc.want, recorder.Code)
			if tc.want == http.StatusOK {
				var result struct {
					Success bool
					Data    model.ModelStatusResult
				}
				require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &result))
				require.True(t, result.Success)
				assert.Equal(t, []int{42}, result.Data.Failed)
			}
		})
	}
}

func TestDashboardPerfMetricsRequiresAdminReadAccess(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, model.DB.AutoMigrate(&model.UserAccessToken{}, &model.AuditLog{}, &model.PerfMetric{}))
	engine := gin.New()
	SetApiRouter(engine)
	for _, tc := range []struct {
		name, scope string
		role, want  int
	}{
		{"guest", "", 0, http.StatusUnauthorized},
		{"member", "log:read", common.RoleCommonUser, http.StatusForbidden},
		{"admin-profile", "profile:read", common.RoleAdminUser, http.StatusForbidden},
		{"admin-log", "log:read", common.RoleAdminUser, http.StatusOK},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/api/data/perf-metrics/summary", nil)
			if tc.role != 0 {
				req.Header.Set("Authorization", "Bearer "+dashboardTestAccessToken(t, tc.name, tc.scope, tc.role, 0))
			}
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, req)
			assert.Equal(t, tc.want, recorder.Code)
			assert.Contains(t, recorder.Header().Get("Cache-Control"), "no-store")
		})
	}
}

func TestAccessTokenCatalogCoversEveryPermission(t *testing.T) {
	catalog := service.AccessTokenCatalog(1, common.RoleRootUser)
	scopes := map[string]bool{}
	resources := map[string]int{}
	for _, group := range catalog {
		for _, resource := range group.Resources {
			resources[resource.Resource]++
			for _, action := range resource.Actions {
				scopes[resource.Resource+":"+action.Action] = true
			}
		}
	}
	for _, permission := range authz.AllPermissions() {
		assert.True(t, scopes[service.AccessTokenScopeOf(permission)], "root catalog lacks %s", service.AccessTokenScopeOf(permission))
	}
	for resource, count := range resources {
		assert.Equal(t, 1, count, "resource %s appears in more than one catalog entry", resource)
	}
}

func TestAccessTokenVerificationScopesAreAllListed(t *testing.T) {
	files, err := filepath.Glob("../service/*.go")
	require.NoError(t, err)
	fileSet := token.NewFileSet()
	var scopes []string
	for _, file := range files {
		if strings.HasSuffix(file, "_test.go") {
			continue
		}
		parsed, err := parser.ParseFile(fileSet, file, nil, 0)
		require.NoError(t, err)
		for _, declaration := range parsed.Decls {
			general, ok := declaration.(*ast.GenDecl)
			if !ok || general.Tok != token.CONST {
				continue
			}
			for _, spec := range general.Specs {
				value := spec.(*ast.ValueSpec)
				for i, name := range value.Names {
					if !strings.HasPrefix(name.Name, "VerificationScope") || i >= len(value.Values) {
						continue
					}
					literal, ok := value.Values[i].(*ast.BasicLit)
					require.True(t, ok, name.Name)
					scope, err := strconv.Unquote(literal.Value)
					require.NoError(t, err)
					scopes = append(scopes, scope)
				}
			}
		}
	}
	require.NotEmpty(t, scopes)
	for _, scope := range scopes {
		_, listed := service.AccessTokenVerificationScope(scope)
		assert.True(t, listed, "verification scope %s has no access token rule", scope)
	}
}
