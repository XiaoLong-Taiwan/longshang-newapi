package controller

import (
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/oauth"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestSocialBindingRewardsAreAtomicAndOncePerIdentity(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SocialBindingReward{}))
	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	previous := common.OptionMap[operation_setting.SocialBindingRewardsOptionKey]
	common.OptionMap[operation_setting.SocialBindingRewardsOptionKey] = `{"discord":"0.5","github":{"name":"GitHub","amount":"1","logo":"https://example.com/github.png"},"google":{"amount":"2","enabled":false}}`
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		if common.OptionMap == nil {
			common.OptionMap = make(map[string]string)
		}
		common.OptionMap[operation_setting.SocialBindingRewardsOptionKey] = previous
		common.OptionMapRWMutex.Unlock()
	})
	rewards, err := operation_setting.GetSocialBindingRewards()
	require.NoError(t, err)
	user := model.User{Username: "email-reward", RegistrationSource: "email", Status: common.UserStatusEnabled, AffCode: "reward-aff"}
	require.NoError(t, db.Create(&user).Error)
	offers, err := model.GetSocialBindingRewardOffers(user.Id)
	require.NoError(t, err)
	require.Len(t, offers, 2)
	assert.Equal(t, "discord", offers[0].Provider)
	assert.Equal(t, "GitHub", offers[1].Name)
	assert.Equal(t, "https://example.com/github.png", offers[1].Logo)
	assert.Equal(t, rewards["github"].Quota, offers[1].Quota)
	grant := func(userID int, provider, subject string) (int, error) {
		amount := 0
		err := db.Transaction(func(tx *gorm.DB) error {
			var err error
			amount, err = model.GrantSocialBindingRewardWithTx(tx, userID, provider, subject)
			return err
		})
		return amount, err
	}
	failure := errors.New("binding write failed")
	require.ErrorIs(t, db.Transaction(func(tx *gorm.DB) error {
		_, err := model.GrantSocialBindingRewardWithTx(tx, user.Id, "discord", "subject-a")
		if err != nil {
			return err
		}
		return failure
	}), failure)
	amount, err := grant(user.Id, "discord", "subject-a")
	require.NoError(t, err)
	assert.Equal(t, rewards["discord"].Quota, amount)
	for _, subject := range []string{"subject-a", "subject-b"} {
		amount, err = grant(user.Id, "discord", subject)
		require.NoError(t, err)
		assert.Zero(t, amount)
	}
	amount, err = grant(user.Id, "github", "github-subject")
	require.NoError(t, err)
	assert.Equal(t, rewards["github"].Quota, amount)
	var stored model.User
	require.NoError(t, db.First(&stored, user.Id).Error)
	assert.Equal(t, rewards["discord"].Quota+rewards["github"].Quota, stored.Quota)
	other := model.User{Username: "other-reward", RegistrationSource: "email", Status: common.UserStatusEnabled, AffCode: "other-reward-aff"}
	require.NoError(t, db.Create(&other).Error)
	require.NoError(t, db.Unscoped().Delete(&user).Error)
	amount, err = grant(other.Id, "discord", "subject-a")
	require.NoError(t, err)
	assert.Zero(t, amount)
	require.NoError(t, db.Model(&other).Update("registration_source", "").Error)
	amount, err = grant(other.Id, "github", "new-subject")
	require.NoError(t, err)
	assert.Zero(t, amount)
	require.NoError(t, db.Model(&other).Updates(map[string]any{"registration_source": "email", "quota": common.MaxWalletQuota}).Error)
	_, err = grant(other.Id, "github", "new-subject")
	assert.ErrorIs(t, err, model.ErrWalletQuotaLimitExceeded)
	require.NoError(t, db.Model(&other).Update("quota", 0).Error)
	amount, err = grant(other.Id, "github", "new-subject")
	require.NoError(t, err)
	assert.Equal(t, rewards["github"].Quota, amount)
	for range 2 {
		require.NoError(t, db.AutoMigrate(&model.SocialBindingReward{}))
	}
	amount, err = grant(other.Id, "github", "new-subject")
	require.NoError(t, err)
	assert.Zero(t, amount)
}

func TestSocialBindingRewardConcurrentCallbacksCreditOnce(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SocialBindingReward{}))
	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	previous := common.OptionMap[operation_setting.SocialBindingRewardsOptionKey]
	common.OptionMap[operation_setting.SocialBindingRewardsOptionKey] = `{"discord":"1"}`
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		if common.OptionMap == nil {
			common.OptionMap = make(map[string]string)
		}
		common.OptionMap[operation_setting.SocialBindingRewardsOptionKey] = previous
		common.OptionMapRWMutex.Unlock()
	})
	user := model.User{Username: "parallel-reward", RegistrationSource: "email", Status: common.UserStatusEnabled, AffCode: "parallel-reward-aff"}
	require.NoError(t, db.Create(&user).Error)
	start := make(chan struct{})
	type result struct {
		quota int
		err   error
	}
	results := make(chan result, 2)
	var workers sync.WaitGroup
	for range 2 {
		workers.Go(func() {
			<-start
			var quota int
			err := db.Transaction(func(tx *gorm.DB) error {
				var err error
				quota, err = model.GrantSocialBindingRewardWithTx(tx, user.Id, "discord", "same-subject")
				return err
			})
			results <- result{quota: quota, err: err}
		})
	}
	close(start)
	workers.Wait()
	close(results)
	var credits []int
	for grant := range results {
		require.NoError(t, grant.err)
		credits = append(credits, grant.quota)
	}
	rewards, err := operation_setting.GetSocialBindingRewards()
	require.NoError(t, err)
	assert.ElementsMatch(t, []int{0, rewards["discord"].Quota}, credits)
	var count int64
	require.NoError(t, db.Model(&model.SocialBindingReward{}).Where("user_id = ?", user.Id).Count(&count).Error)
	assert.Equal(t, int64(1), count)
	require.NoError(t, db.First(&user, user.Id).Error)
	assert.Equal(t, rewards["discord"].Quota, user.Quota)
}

func TestSocialRewardAndExternalPurchaseOptionsRejectInvalidValues(t *testing.T) {
	for _, value := range []string{`null`, `{"discord":"-1"}`, `{"discord":"NaN"}`, `{"discord":"999999999999999999999"}`, `{"email":"1"}`, `{"github":{"amount":"1","enabled":"false"}}`, `{"discord":{"amount":"1","logo":"data:text/plain,icon"}}`} {
		_, err := operation_setting.ParseSocialBindingRewards(value)
		assert.Error(t, err, value)
	}
	for _, address := range []string{"javascript:alert(1)", "data:image/png;base64,abc", "https://user:secret@example.com"} {
		raw := fmt.Sprintf(`[{"id":"shop","name":"Shop","url":%q,"enabled":true}]`, address)
		_, err := operation_setting.ParseExternalPurchasePlatforms(raw)
		assert.Error(t, err)
	}
	platforms, err := operation_setting.ParseExternalPurchasePlatforms(`[{"id":"shop","name":"Shop","url":"https://shop.example.com/buy","logo":"https://shop.example.com/logo.png","fee":"3% + $0.30","enabled":true}]`)
	require.NoError(t, err)
	require.Len(t, platforms, 1)
}

func TestSocialBindingRewardRequiresSuccessfulSingleUseOAuthFlow(t *testing.T) {
	user, identity := setupSecurityEnrollmentTest(t)
	require.NoError(t, model.LOG_DB.AutoMigrate(&model.Log{}))
	require.NoError(t, model.DB.AutoMigrate(&model.SocialBindingReward{}))
	require.NoError(t, model.DB.Model(user).Update("registration_source", "email").Error)
	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	previous := common.OptionMap[operation_setting.SocialBindingRewardsOptionKey]
	common.OptionMap[operation_setting.SocialBindingRewardsOptionKey] = `{"github":"1"}`
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		if common.OptionMap == nil {
			common.OptionMap = make(map[string]string)
		}
		common.OptionMap[operation_setting.SocialBindingRewardsOptionKey] = previous
		common.OptionMapRWMutex.Unlock()
	})
	provider := &legacyGitHubOAuthProvider{providerUserID: "reward-github-subject"}
	original := oauth.GetProvider("github")
	oauth.Register("github", provider)
	t.Cleanup(func() {
		if original != nil {
			oauth.Register("github", original)
		} else {
			oauth.Unregister("github")
		}
	})
	proof := issueSecurityEnrollmentProof(t, identity, service.VerificationOperation{Scope: service.VerificationScopeAccountBind, Context: []byte(`{"provider":"github"}`)}, service.VerificationMethodPassword)
	started := securityEnrollmentRequest(http.MethodPost, "/api/oauth/state", `{"provider":"github","intent":"bind"}`, proof, identity, GenerateOAuthCode)
	var flow struct {
		Data struct {
			FlowToken string `json:"flow_token"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(started.Body.Bytes(), &flow))
	require.NotEmpty(t, flow.Data.FlowToken, started.Body.String())
	callback := func() *httptest.ResponseRecorder {
		return securityEnrollmentRequest(http.MethodGet, "/api/oauth/github?state="+flow.Data.FlowToken+"&code=provider-code", "", "", identity, func(c *gin.Context) { c.Params = gin.Params{{Key: "provider", Value: "github"}}; HandleOAuth(c) })
	}
	before := user.Quota
	response := callback()
	require.Contains(t, response.Body.String(), `"success":true`)
	require.NoError(t, model.DB.First(user, user.Id).Error)
	balance := user.Quota
	assert.Positive(t, balance)
	var receipt struct {
		Data struct {
			RewardQuota int `json:"reward_quota"`
			WalletQuota int `json:"wallet_quota"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(response.Body.Bytes(), &receipt))
	assert.Equal(t, balance-before, receipt.Data.RewardQuota)
	assert.Equal(t, balance, receipt.Data.WalletQuota)
	response = callback()
	assert.True(t, strings.Contains(response.Body.String(), `"success":false`))
	assert.NotContains(t, response.Body.String(), "reward_quota")
	require.NoError(t, model.DB.First(user, user.Id).Error)
	assert.Equal(t, balance, user.Quota)
	offers, err := model.GetSocialBindingRewardOffers(user.Id)
	require.NoError(t, err)
	require.Len(t, offers, 1)
	assert.True(t, offers[0].Claimed)
	responseRecorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(responseRecorder)
	ctx.Set("id", user.Id)
	GetTopUpInfo(ctx)
	assert.Contains(t, responseRecorder.Body.String(), `"social_binding_rewards"`)
	assert.Contains(t, responseRecorder.Body.String(), `"claimed":true`)
	var logs []model.Log
	require.NoError(t, model.LOG_DB.Where("user_id = ? AND type = ?", user.Id, model.LogTypeSystem).Find(&logs).Error)
	require.Len(t, logs, 1)
	assert.Contains(t, fmt.Sprint(logs[0].Content), "Social account binding reward")
}
