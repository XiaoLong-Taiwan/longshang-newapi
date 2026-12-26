package controller

import (
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/oauth"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestRegistrationLimitCommitsOnlySuccessfulAccountsAndExpires(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.Migrator().DropTable(&model.RegistrationLimit{}))
	// The new table is additive. Repeated startup migrations preserve existing users.
	existing := model.User{Username: "existing-registration-user", AffCode: "existing-registration-aff", Quota: 42}
	require.NoError(t, db.Create(&existing).Error)
	for range 2 {
		require.NoError(t, db.AutoMigrate(&model.RegistrationLimit{}))
	}
	var stored model.User
	require.NoError(t, db.First(&stored, existing.Id).Error)
	assert.Equal(t, 42, stored.Quota)
	pair := strings.Repeat("a", 64)
	failure := errors.New("registration failed")
	require.ErrorIs(t, model.WithRegistrationLimit(pair, func(tx *gorm.DB) error {
		require.NoError(t, tx.Create(&model.User{Username: "rolled-back-user", AffCode: "rolled-back-aff"}).Error)
		return failure
	}), failure)
	var count int64
	require.NoError(t, db.Model(&model.User{}).Where("username = ?", "rolled-back-user").Count(&count).Error)
	assert.Zero(t, count)
	for index := range 5 {
		require.NoError(t, model.WithRegistrationLimit(pair, func(tx *gorm.DB) error {
			return tx.Create(&model.User{Username: fmt.Sprintf("registered-%d", index), AffCode: fmt.Sprintf("registered-aff-%d", index)}).Error
		}))
	}
	require.NoError(t, db.Unscoped().Where("username = ?", "registered-0").Delete(&model.User{}).Error)
	require.ErrorIs(t, model.WithRegistrationLimit(pair, func(tx *gorm.DB) error {
		return tx.Create(&model.User{Username: "blocked-sixth", AffCode: "blocked-sixth-aff"}).Error
	}), model.ErrRegistrationLimit)
	require.NoError(t, model.WithRegistrationLimit(strings.Repeat("b", 64), func(tx *gorm.DB) error { return nil }))
	now := time.Now().Unix()
	timestamps, err := common.Marshal([]int64{now - model.RegistrationWindowSeconds, now, now, now, now})
	require.NoError(t, err)
	require.NoError(t, db.Model(&model.RegistrationLimit{}).Where("pair_hash = ?", pair).Update("registrations", string(timestamps)).Error)
	require.NoError(t, model.WithRegistrationLimit(pair, func(tx *gorm.DB) error { return nil }))
}

func TestRegistrationLimitSerializesConcurrentRegistrations(t *testing.T) {
	db := setupManageUserTestDB(t)
	pair := strings.Repeat("c", 64)
	for range 4 {
		require.NoError(t, model.WithRegistrationLimit(pair, func(tx *gorm.DB) error { return nil }))
	}
	start := make(chan struct{})
	results := make(chan error, 2)
	var workers sync.WaitGroup
	for index := range 2 {
		workers.Go(func() {
			<-start
			results <- model.WithRegistrationLimit(pair, func(tx *gorm.DB) error {
				return tx.Create(&model.User{Username: fmt.Sprintf("concurrent-%d", index), AffCode: fmt.Sprintf("concurrent-aff-%d", index)}).Error
			})
		})
	}
	close(start)
	workers.Wait()
	close(results)
	successes := 0
	for err := range results {
		if err == nil {
			successes++
		}
	}
	assert.Equal(t, 1, successes)
	var count int64
	require.NoError(t, db.Model(&model.User{}).Where("username LIKE ?", "concurrent-%").Count(&count).Error)
	assert.EqualValues(t, 1, count)
}

func TestRegistrationPairUsesBothIPAndDevice(t *testing.T) {
	makePair := func(ip, device string) string {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/api/user/register", nil)
		c.Request.RemoteAddr = ip + ":1234"
		c.Request.Header.Set("X-Device-Fingerprint", device)
		value, err := registrationPairHash(c)
		require.NoError(t, err)
		return value
	}
	pair := makePair("192.0.2.1", "device-a")
	previousSecret := common.CryptoSecret
	common.CryptoSecret = "rotated-application-secret"
	t.Cleanup(func() { common.CryptoSecret = previousSecret })
	assert.Equal(t, pair, makePair("192.0.2.1", "device-a"))
	assert.NotEqual(t, pair, makePair("192.0.2.2", "device-a"))
	assert.NotEqual(t, pair, makePair("192.0.2.1", "device-b"))
}

func TestPasswordRegistrationRejectsSixthIPDevicePair(t *testing.T) {
	setupManageUserTestDB(t)
	register, password, verification := common.RegisterEnabled, common.PasswordRegisterEnabled, common.EmailVerificationEnabled
	common.RegisterEnabled, common.PasswordRegisterEnabled, common.EmailVerificationEnabled = true, true, false
	t.Cleanup(func() {
		common.RegisterEnabled, common.PasswordRegisterEnabled, common.EmailVerificationEnabled = register, password, verification
	})
	engine := gin.New()
	engine.POST("/api/user/register", Register)
	for index := range 7 {
		request := httptest.NewRequest(http.MethodPost, "/api/user/register", strings.NewReader(fmt.Sprintf(`{"username":"pair-signup-%d","password":"Test-password-123"}`, index)))
		request.RemoteAddr = "192.0.2.9:1234"
		request.Header.Set("X-Device-Fingerprint", "same-device")
		if index == 6 {
			request.Header.Set("X-Device-Fingerprint", "different-device")
		}
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, request)
		if index == 5 {
			assert.Equal(t, http.StatusTooManyRequests, response.Code)
			assert.Equal(t, "604800", response.Header().Get("Retry-After"))
			continue
		}
		assert.Contains(t, response.Body.String(), `"success":true`)
	}
}

func TestAdminUserTokensMaskSecretsAndEnforceOwnership(t *testing.T) {
	_, identity, target := setupAdminUserTest(t)
	require.NoError(t, model.DB.AutoMigrate(&model.Token{}))
	token := model.Token{UserId: target.Id, Key: "private-managed-token-secret", Name: "Managed key", ExpiredTime: -1, UnlimitedQuota: true}
	require.NoError(t, model.DB.Create(&token).Error)
	params := gin.Params{{Key: "id", Value: fmt.Sprint(target.Id)}, {Key: "token_id", Value: fmt.Sprint(token.Id)}}
	response := adminUserRequest(http.MethodGet, "/api/user/2/tokens", "", "", identity, common.RoleRootUser, params, AdminListUserTokens)
	assert.Contains(t, response.Body.String(), "**********")
	assert.NotContains(t, response.Body.String(), token.Key)
	proofFor := func(tokenID int, action string) string {
		t.Helper()
		return issueSecurityEnrollmentProof(t, identity, service.VerificationOperation{
			Scope:   service.VerificationScopeAdminUserTokenManage,
			Context: []byte(fmt.Sprintf(`{"user_id":%d,"token_id":%d,"action":%q}`, target.Id, tokenID, action)),
		}, service.VerificationMethodPassword)
	}
	manage := func(action, proof string) securityEnrollmentResponse {
		t.Helper()
		result := adminUserRequest(http.MethodPost, "/api/user/2/tokens/"+params[1].Value, fmt.Sprintf(`{"action":%q}`, action), proof, identity, common.RoleRootUser, params, AdminManageUserToken)
		assert.NotContains(t, result.Body.String(), token.Key)
		return decodeSecurityEnrollmentResponse(t, result)
	}
	disable := proofFor(token.Id, "disable")
	accountProof := issueSecurityEnrollmentProof(t, identity, service.VerificationOperation{
		Scope:   service.VerificationScopeAdminUserManage,
		Context: []byte(fmt.Sprintf(`{"user_id":%d,"action":"disable"}`, target.Id)),
	}, service.VerificationMethodPassword)
	assert.Equal(t, "SECURITY_PROOF_REQUIRED", manage("disable", "").Code)
	assert.Equal(t, "SECURITY_PROOF_SCOPE_MISMATCH", manage("disable", accountProof).Code)
	assert.Equal(t, "SECURITY_PROOF_CONTEXT_MISMATCH", manage("disable", proofFor(token.Id+1, "disable")).Code)
	assert.Equal(t, "SECURITY_PROOF_CONTEXT_MISMATCH", manage("delete", disable).Code)
	stale := identity
	stale.SessionVersion++
	response = adminUserRequest(http.MethodPost, "/api/user/2/tokens/1", `{"action":"disable"}`, disable, stale, common.RoleRootUser, params, AdminManageUserToken)
	assert.Equal(t, "SECURITY_PROOF_INVALID", decodeSecurityEnrollmentResponse(t, response).Code)
	response = adminUserRequest(http.MethodPost, "/api/user/2/tokens/1", `{"action":"disable"}`, disable, identity, common.RoleCommonUser, params, AdminManageUserToken)
	assert.Equal(t, http.StatusForbidden, response.Code)
	require.True(t, manage("disable", disable).Success)
	stored, err := model.GetTokenByIds(token.Id, target.Id)
	require.NoError(t, err)
	assert.Equal(t, common.TokenStatusDisabled, stored.Status)
	assert.Equal(t, "SECURITY_PROOF_CONSUMED", manage("disable", disable).Code)
	require.True(t, manage("enable", proofFor(token.Id, "enable")).Success)
	stored, err = model.GetTokenByIds(token.Id, target.Id)
	require.NoError(t, err)
	assert.Equal(t, common.TokenStatusEnabled, stored.Status)
	foreign := model.Token{UserId: identity.UserID, Key: "foreign-managed-secret", Name: "Foreign"}
	require.NoError(t, model.DB.Create(&foreign).Error)
	params[1].Value = fmt.Sprint(foreign.Id)
	assert.False(t, manage("delete", proofFor(foreign.Id, "delete")).Success)
	_, err = model.GetTokenByIds(foreign.Id, identity.UserID)
	assert.NoError(t, err)
	params[1].Value = fmt.Sprint(token.Id)
	expired := proofFor(token.Id, "delete")
	require.NoError(t, model.DB.Model(&model.AuthFlow{}).Where("purpose = ?", model.AuthFlowPurposeSecurityProof).Update("expires_at", time.Now().Add(-time.Minute)).Error)
	assert.Equal(t, "SECURITY_PROOF_EXPIRED", manage("delete", expired).Code)
	_, err = model.GetTokenByIds(token.Id, target.Id)
	require.NoError(t, err)
	deletion := proofFor(token.Id, "delete")
	require.True(t, manage("delete", deletion).Success)
	_, err = model.GetTokenByIds(token.Id, target.Id)
	assert.Error(t, err)
	var logs []model.AuditLog
	require.NoError(t, model.LOG_DB.Where("action = ?", "user.token.manage").Find(&logs).Error)
	require.Len(t, logs, 3)
	encoded, err := common.Marshal(logs)
	require.NoError(t, err)
	assert.Contains(t, string(encoded), "verification_method")
	for _, secret := range []string{token.Key, disable, deletion} {
		assert.NotContains(t, string(encoded), secret)
	}
}

func TestOAuthRegistrationLimitAllowsExistingUserLogin(t *testing.T) {
	setupManageUserTestDB(t)
	previous := common.RegisterEnabled
	common.RegisterEnabled = true
	t.Cleanup(func() { common.RegisterEnabled = previous })
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/oauth/github", nil)
	ctx.Request.RemoteAddr = "192.0.2.10:1234"
	ctx.Request.Header.Set("X-Device-Fingerprint", "oauth-device")
	provider := &oauth.GitHubProvider{}
	for index := range 6 {
		identity := &oauth.OAuthUser{ProviderUserID: fmt.Sprintf("limited-oauth-%d", index), Username: fmt.Sprintf("limited-oauth-%d", index)}
		_, _, err := findOrCreateOAuthUser(ctx, provider, identity, &oauth.OAuthToken{}, "")
		if index == 5 {
			assert.ErrorIs(t, err, model.ErrRegistrationLimit)
			continue
		}
		require.NoError(t, err)
	}
	user, _, err := findOrCreateOAuthUser(ctx, provider, &oauth.OAuthUser{ProviderUserID: "limited-oauth-0"}, &oauth.OAuthToken{}, "")
	require.NoError(t, err)
	assert.Equal(t, "limited-oauth-0", user.GitHubId)
}

func TestChannelKeyDisclosureRejectsInactiveSession(t *testing.T) {
	_, identity, _ := setupAdminUserTest(t)
	require.NoError(t, model.DB.Model(&model.UserSession{}).Where("sid = ?", identity.SessionID).Update("expires_at", time.Now().Unix()-1).Error)
	response := adminUserRequest(http.MethodPost, "/api/channel/123/key", "", "", identity, common.RoleRootUser, gin.Params{{Key: "id", Value: "123"}}, middleware.SecureVerificationRequired())
	assert.Equal(t, http.StatusForbidden, response.Code)
}
