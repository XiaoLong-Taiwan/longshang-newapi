package service

import (
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupChannelSelectAutoGroupsTest(t *testing.T) *gorm.DB {
	t.Helper()

	originalDB := model.DB
	originalMemoryCacheEnabled := common.MemoryCacheEnabled
	originalRetryTimes := common.RetryTimes
	originalAutoGroups := setting.AutoGroups2JsonString()
	originalUsableGroups := setting.UserUsableGroups2JSONString()
	originalGroupRatios := ratio_setting.GroupRatio2JSONString()
	originalMaxTokenAutoGroups := setting.GetMaxTokenAutoGroups()

	dsn := fmt.Sprintf("file:%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}))
	model.DB = db
	common.MemoryCacheEnabled = true
	common.RetryTimes = 0

	require.NoError(t, setting.UpdateAutoGroupsByJsonString(`[]`))
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default","vip":"VIP"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":2}`))
	require.NoError(t, setting.UpdateMaxTokenAutoGroups("2"))

	t.Cleanup(func() {
		model.DB = originalDB
		common.MemoryCacheEnabled = originalMemoryCacheEnabled
		common.RetryTimes = originalRetryTimes
		require.NoError(t, setting.UpdateAutoGroupsByJsonString(originalAutoGroups))
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(originalUsableGroups))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(originalGroupRatios))
		require.NoError(t, setting.UpdateMaxTokenAutoGroups(fmt.Sprintf("%d", originalMaxTokenAutoGroups)))

		if originalMemoryCacheEnabled && originalDB != nil &&
			originalDB.Migrator().HasTable(&model.Channel{}) && originalDB.Migrator().HasTable(&model.Ability{}) {
			model.InitChannelCache()
		}
		sqlDB, err := db.DB()
		if err == nil {
			require.NoError(t, sqlDB.Close())
		}
	})

	return db
}

func createChannelSelectAutoGroupsChannel(t *testing.T, db *gorm.DB, id int, group, modelName string, priority int64) {
	t.Helper()
	weight := uint(100)
	require.NoError(t, db.Create(&model.Channel{
		Id:       id,
		Type:     constant.ChannelTypeOpenAI,
		Key:      fmt.Sprintf("key-%d", id),
		Status:   common.ChannelStatusEnabled,
		Name:     fmt.Sprintf("channel-%d", id),
		Weight:   &weight,
		Models:   modelName,
		Group:    group,
		Priority: &priority,
	}).Error)
	require.NoError(t, db.Create(&model.Ability{
		Group:     group,
		Model:     modelName,
		ChannelId: id,
		Enabled:   true,
		Priority:  &priority,
		Weight:    weight,
	}).Error)
}

func TestCacheGetRandomSatisfiedChannelUsesTokenAutoGroupsWhenGlobalAutoIsEmpty(t *testing.T) {
	db := setupChannelSelectAutoGroupsTest(t)
	const modelName = "auto-groups-runtime-model"
	createChannelSelectAutoGroupsChannel(t, db, 2101, "vip", modelName, 0)
	createChannelSelectAutoGroupsChannel(t, db, 2102, "default", modelName, 0)
	model.InitChannelCache()

	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"vip", "default"})
	common.SetContextKey(ctx, constant.ContextKeyTokenCrossGroupRetry, true)

	retry := 0
	param := &RetryParam{
		Ctx:         ctx,
		TokenGroup:  "auto",
		ModelName:   modelName,
		RequestPath: "/v1/chat/completions",
		Retry:       &retry,
	}

	first, selectedGroup, err := CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	require.NotNil(t, first)
	assert.Equal(t, 2101, first.Id)
	assert.Equal(t, "vip", selectedGroup)
	assert.Equal(t, "vip", common.GetContextKeyString(ctx, constant.ContextKeyAutoGroup))
	assert.Empty(t, setting.GetAutoGroups(), "the selection must not depend on the global Auto list")

	param.IncreaseRetry()
	second, selectedGroup, err := CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	require.NotNil(t, second)
	assert.Equal(t, 2102, second.Id)
	assert.Equal(t, "default", selectedGroup)
	assert.Equal(t, "default", common.GetContextKeyString(ctx, constant.ContextKeyAutoGroup))
}

func TestCacheGetRandomSatisfiedChannelRotatesExcludedChannels(t *testing.T) {
	db := setupChannelSelectAutoGroupsTest(t)
	const (
		modelName = "channel-rotation-model"
		vipHigh   = 2201
		vipMiddle = 2202
		vipLow    = 2203
		fallback  = 2204
	)
	createChannelSelectAutoGroupsChannel(t, db, vipHigh, "vip", modelName, 30)
	createChannelSelectAutoGroupsChannel(t, db, vipMiddle, "vip", modelName, 20)
	createChannelSelectAutoGroupsChannel(t, db, vipLow, "vip", modelName, 10)
	createChannelSelectAutoGroupsChannel(t, db, fallback, "default", modelName, 30)
	model.InitChannelCache()

	newAutoParam := func(crossGroupRetry bool) *RetryParam {
		ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
		common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
		common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"vip", "default"})
		common.SetContextKey(ctx, constant.ContextKeyTokenCrossGroupRetry, crossGroupRetry)
		return &RetryParam{Ctx: ctx, TokenGroup: "auto", ModelName: modelName}
	}
	assertSelection := func(t *testing.T, param *RetryParam, wantID int, wantGroup string) {
		t.Helper()
		channel, group, err := CacheGetRandomSatisfiedChannel(param)
		require.NoError(t, err)
		require.NotNil(t, channel)
		assert.Equal(t, wantID, channel.Id)
		assert.Equal(t, wantGroup, group)
	}

	t.Run("highest remaining priority after exclusion", func(t *testing.T) {
		ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
		param := &RetryParam{Ctx: ctx, TokenGroup: "vip", ModelName: modelName, ExcludedChannelIDs: []int{vipHigh}}
		param.SetRetry(1)
		assertSelection(t, param, vipMiddle, "vip")
	})

	t.Run("auto keeps selecting current group at zero retry budget", func(t *testing.T) {
		param := newAutoParam(true)
		assertSelection(t, param, vipHigh, "vip")
		param.IncreaseRetry()
		param.ExcludedChannelIDs = []int{vipHigh}
		assertSelection(t, param, vipMiddle, "vip")
		param.ExcludedChannelIDs = []int{vipHigh, vipMiddle}
		assertSelection(t, param, vipLow, "vip")
		param.ExcludedChannelIDs = []int{vipHigh, vipMiddle, vipLow}
		assertSelection(t, param, fallback, "default")
	})

	t.Run("auto does not cross groups without authorization", func(t *testing.T) {
		param := newAutoParam(false)
		assertSelection(t, param, vipHigh, "vip")
		param.ExcludedChannelIDs = []int{vipHigh, vipMiddle, vipLow}
		channel, group, err := CacheGetRandomSatisfiedChannel(param)
		require.NoError(t, err)
		assert.Nil(t, channel)
		assert.Equal(t, "vip", group)
	})

	t.Run("empty non-nil exclusions restart rotation", func(t *testing.T) {
		param := newAutoParam(true)
		assertSelection(t, param, vipHigh, "vip")
		param.ExcludedChannelIDs = []int{vipHigh, vipMiddle, vipLow}
		assertSelection(t, param, fallback, "default")
		param.ExcludedChannelIDs = append(param.ExcludedChannelIDs, fallback)
		channel, _, err := CacheGetRandomSatisfiedChannel(param)
		require.NoError(t, err)
		require.Nil(t, channel)

		param.SetRetry(1)
		param.ExcludedChannelIDs = param.ExcludedChannelIDs[:0]
		assertSelection(t, param, vipHigh, "vip")
	})
	t.Run("affinity in a later group exhausts that group first", func(t *testing.T) {
		param := newAutoParam(true)
		common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroup, "default")
		param.ExcludedChannelIDs = []int{vipHigh}
		assertSelection(t, param, fallback, "default")
	})
}
