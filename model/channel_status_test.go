package model

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	hostdto "github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

func TestBatchSetChannelTagDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect {
			case "sqlite":
				driver = sqlite.Open(filepath.Join(t.TempDir(), "channel-tags.db"))
			case "mysql":
				dsn := os.Getenv("TEST_MYSQL_DSN")
				if dsn == "" {
					t.Skip("TEST_MYSQL_DSN is not configured")
				}
				driver = mysql.Open(dsn)
			case "postgres":
				dsn := os.Getenv("TEST_POSTGRES_DSN")
				if dsn == "" {
					t.Skip("TEST_POSTGRES_DSN is not configured")
				}
				driver = postgres.Open(dsn)
			}
			db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: "channel_tag_test_"}})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			sqlDB.SetMaxOpenConns(2)
			previousDB, previousType := DB, common.MainDatabaseType()
			DB = db
			common.SetMainDatabaseType(common.DatabaseType(dialect))
			initCol()
			t.Cleanup(func() {
				DB = previousDB
				common.SetMainDatabaseType(previousType)
				initCol()
				assert.NoError(t, db.Migrator().DropTable(&Ability{}, &Channel{}, &SystemTask{}))
				assert.NoError(t, sqlDB.Close())
			})
			require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &SystemTask{}))
			var version string
			versionQuery := "SELECT version()"
			if dialect == "sqlite" {
				versionQuery = "SELECT sqlite_version()"
			}
			require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
			t.Logf("database version: %s", version)

			oldTag, newTag := "old-tag", "new-tag"
			priority, weight := int64(7), uint(23)
			channels := []Channel{
				{Name: "enabled", Status: common.ChannelStatusEnabled},
				{Name: "disabled", Status: common.ChannelStatusAutoDisabled},
				{Name: "unselected", Status: common.ChannelStatusEnabled},
			}
			for i := range channels {
				channel := &channels[i]
				channel.Models, channel.Group = "model-a,model-b", "default,second"
				channel.Tag, channel.Priority, channel.Weight = &oldTag, &priority, &weight
				require.NoError(t, db.Create(channel).Error)
				require.NoError(t, channel.AddAbilities(db))
			}
			t.Run("uncached selection reuses only this request's candidates", func(t *testing.T) {
				queries := 0
				const callback = "test:selection_queries"
				require.NoError(t, db.Callback().Query().After("gorm:query").Register(callback, func(tx *gorm.DB) { queries++ }))
				t.Cleanup(func() { require.NoError(t, db.Callback().Query().Remove(callback)) })
				filters := []hostdto.ChannelFilter{{Kind: hostdto.FilterExcludeChannel, ExcludedChannelIDs: []int{channels[2].Id}}}
				for _, name := range []string{"first", "rotated"} {
					require.NoError(t, db.Model(&channels[0]).Update("name", name).Error)
					queries = 0
					ch, err := GetChannel("default", "model-a", 0, filters)
					require.NoError(t, err)
					require.NotNil(t, ch)
					assert.Equal(t, name, ch.Name)
					assert.Equal(t, 2, queries)
				}
				require.NoError(t, db.Model(&channels[0]).Update("status", common.ChannelStatusManuallyDisabled).Error)
				ch, err := GetChannel("default", "model-a", 0, filters)
				require.NoError(t, err)
				assert.Nil(t, ch, "a stale ability cannot re-enable a disabled channel")
				require.NoError(t, db.Model(&channels[0]).Updates(map[string]any{"name": "enabled", "status": common.ChannelStatusEnabled}).Error)
			})
			t.Run("cache keeps case-distinct groups", func(t *testing.T) {
				oldCache, oldGroupCol := common.MemoryCacheEnabled, commonGroupCol
				common.MemoryCacheEnabled, commonGroupCol = true, ""
				t.Cleanup(func() { common.MemoryCacheEnabled, commonGroupCol = oldCache, oldGroupCol })
				for i, name := range []string{"Mixed", "mixed"} {
					channel := Channel{Name: name, Group: name, Models: fmt.Sprintf("case-%d", i), Status: common.ChannelStatusEnabled}
					require.NoError(t, db.Create(&channel).Error)
					require.NoError(t, channel.AddAbilities(db))
				}
				InitChannelCache()
				for i, name := range []string{"Mixed", "mixed"} {
					ch, err := GetRandomSatisfiedChannel(name, fmt.Sprintf("case-%d", i), 0, nil)
					require.NoError(t, err)
					require.NotNil(t, ch)
					assert.Equal(t, name, ch.Name)
				}
			})
			t.Run("cached route reindex and removal", func(t *testing.T) {
				oldCache := common.MemoryCacheEnabled
				common.MemoryCacheEnabled = true
				t.Cleanup(func() { common.MemoryCacheEnabled = oldCache })
				require.NoError(t, db.Model(&channels[0]).Update("models", "model-a,model-b,model-a").Error)
				t.Cleanup(func() { require.NoError(t, db.Model(&channels[0]).Update("models", "model-a,model-b").Error) })
				InitChannelCache()
				ch, err := CacheGetChannel(channels[0].Id)
				require.NoError(t, err)
				for _, priority := range []int64{12, 1} {
					ch.Priority = &priority
					CacheUpdateChannel(ch)
					for _, group := range []string{"default", "second"} {
						for _, name := range []string{"model-a", "model-b"} {
							selected, err := GetRandomSatisfiedChannel(group, name, 0, nil)
							require.NoError(t, err)
							require.NotNil(t, selected)
							assert.Equal(t, max(priority, int64(7)), selected.GetPriority())
						}
					}
				}
				CacheUpdateChannelStatus(ch.Id, common.ChannelStatusManuallyDisabled)
				for _, group := range []string{"default", "second"} {
					for _, name := range []string{"model-a", "model-b"} {
						assert.False(t, IsChannelEnabledForGroupModel(group, name, ch.Id))
						assert.True(t, IsChannelEnabledForGroupModel(group, name, channels[2].Id))
					}
				}
			})
			t.Run("search returns siblings and counts before type filtering", func(t *testing.T) {
				tag1, tag2, tag3 := "group-a", "group-b", "Group-A"
				testChannels := []Channel{
					{Group: "scope", Models: "needle", Name: "B2", Tag: &tag2, Type: 1, Key: "private"},
					{Group: "scope", Models: "other", Name: "B1", Tag: &tag2, Type: 2, Key: "private"},
					{Group: "scope", Models: "needle", Name: "A2", Tag: &tag1, Type: 1, Key: "private"},
					{Group: "scope", Models: "other", Name: "A1", Tag: &tag1, Type: 2, Key: "private"},
					{Group: "scope", Models: "other", Name: "A0", Tag: &tag1, Type: 2, Status: common.ChannelStatusAutoDisabled, Key: "private"},
					{Group: "unrelated", Models: "other", Name: "X", Tag: &tag1, Type: 3, Key: "private"},
					{Group: "scope", Models: "other", Name: "A3", Tag: &tag3, Type: 2, Key: "private"},
					{Group: "scope", Models: "needle", Name: "untagged", Type: 3, Key: "private"},
				}
				require.NoError(t, db.Create(&testChannels).Error)
				search := ChannelSearch{Group: "scope", Model: "needle", Status: common.ChannelStatusEnabled, Type: 2, ByTag: true, Page: 1, PageSize: 2, Sort: NewChannelSortOptions("name", "asc", true)}
				// Compare with the original per-tag lookup using this database's collation.
				tags, err := SearchTags("", "scope", "needle", true)
				require.NoError(t, err)
				require.Len(t, tags, 2)
				var names []string
				for _, tag := range tags {
					var page []Channel
					require.NoError(t, ApplyChannelGroupFilter(db.Model(&Channel{}), "scope").Where("tag = ? AND type = ? AND status = ?", *tag, 2, common.ChannelStatusEnabled).Order("name ASC").Find(&page).Error)
					for _, ch := range page {
						names = append(names, ch.Name)
					}
				}
				result, err := search.FindPage(t.Context())
				require.NoError(t, err)
				assert.Equal(t, map[int64]int64{1: 2, 2: int64(len(names))}, result.TypeCounts)
				assert.Equal(t, len(names), result.Total)
				require.Len(t, result.Items, 2)
				for i, ch := range result.Items {
					assert.Equal(t, names[i], ch.Name)
					assert.Empty(t, ch.Key)
				}
				search.PageSize, search.Page = 1, 2
				result, err = search.FindPage(t.Context())
				require.NoError(t, err)
				require.Len(t, result.Items, 1)
				assert.Equal(t, names[1], result.Items[0].Name)
				search.Status, search.Page = 0, 1
				result, err = search.FindPage(t.Context())
				require.NoError(t, err)
				require.Len(t, result.Items, 1)
				assert.Equal(t, "A0", result.Items[0].Name)
				search.ByTag, search.Status, search.Type = false, -1, -1
				result, err = search.FindPage(t.Context())
				require.NoError(t, err)
				assert.Equal(t, 3, result.Total)
				require.Len(t, result.Items, 1)
				assert.Equal(t, "A2", result.Items[0].Name)
				assert.Empty(t, result.Items[0].Key)
			})
			ids := []int{channels[0].Id, channels[1].Id}
			for _, tc := range []struct {
				name string
				tag  *string
			}{
				{name: "set", tag: &newTag},
				{name: "clear", tag: nil},
			} {
				t.Run(tc.name, func(t *testing.T) {
					require.NoError(t, BatchSetChannelTag(ids, tc.tag))
					for i, channel := range channels {
						wantTag := tc.tag
						if i == 2 {
							wantTag = &oldTag
						}
						var stored Channel
						require.NoError(t, db.First(&stored, channel.Id).Error)
						assert.Equal(t, wantTag, stored.Tag, channel.Name)
						assert.Equal(t, channel.Status, stored.Status, channel.Name)
						var abilities []Ability
						require.NoError(t, db.Where("channel_id = ?", channel.Id).Find(&abilities).Error)
						require.Len(t, abilities, 4)
						for _, ability := range abilities {
							assert.Equal(t, wantTag, ability.Tag, channel.Name)
							assert.Equal(t, channel.Status == common.ChannelStatusEnabled, ability.Enabled, channel.Name)
							assert.Equal(t, channel.Priority, ability.Priority, channel.Name)
							assert.Equal(t, weight, ability.Weight, channel.Name)
						}
					}
				})
			}
		})
	}
}

// channelsRevision is the id of the newest channels sync task, 0 without one.
func channelsRevision(t *testing.T) int64 {
	t.Helper()
	revisions, err := GetLatestSyncRevisions()
	require.NoError(t, err)
	return revisions[SyncTopicChannels]
}

func setupChannelStatusTest(t *testing.T) {
	t.Helper()
	truncateTables(t)
	require.NoError(t, DB.Exec("DELETE FROM abilities").Error)
	require.NoError(t, DB.Exec("DELETE FROM channels").Error)

	memoryCacheEnabled := common.MemoryCacheEnabled
	common.MemoryCacheEnabled = false
	t.Cleanup(func() {
		common.MemoryCacheEnabled = memoryCacheEnabled
	})
}

func TestUpdateChannelStatusPersistsMultiKeyState(t *testing.T) {
	setupChannelStatusTest(t)

	channel := Channel{
		Name:   "multi-key-status",
		Key:    "key-a\nkey-b",
		Status: common.ChannelStatusEnabled,
		ChannelInfo: ChannelInfo{
			IsMultiKey:           true,
			MultiKeySize:         2,
			MultiKeyMode:         constant.MultiKeyModePolling,
			MultiKeyPollingIndex: 1,
		},
	}
	require.NoError(t, DB.Create(&channel).Error)

	changed := UpdateChannelStatus(channel.Id, "key-a", common.ChannelStatusAutoDisabled, "provider rejected key")
	require.True(t, changed)

	var stored Channel
	require.NoError(t, DB.First(&stored, channel.Id).Error)
	assert.Equal(t, common.ChannelStatusEnabled, stored.Status)
	assert.Equal(t, common.ChannelStatusAutoDisabled, stored.ChannelInfo.MultiKeyStatusList[0])
	assert.Equal(t, "provider rejected key", stored.ChannelInfo.MultiKeyDisabledReason[0])
	assert.NotZero(t, stored.ChannelInfo.MultiKeyDisabledTime[0])
	assert.Equal(t, 1, stored.ChannelInfo.MultiKeyPollingIndex)
}

func TestCachedChannelSelectionSkipsEmptyPriorities(t *testing.T) {
	resetPricingEndpointTestTables(t)
	const base, exact = "deepseek-flash", "deepseek-flash@effort:max"
	channels := []Channel{
		{Models: exact, Priority: common.GetPointer(int64(50))},
		{Models: base, Priority: common.GetPointer(int64(30))},
		{Models: base, Priority: common.GetPointer(int64(20))},
		{Models: base, Priority: common.GetPointer(int64(20)), Weight: common.GetPointer(uint(2))},
		{Models: base, Priority: common.GetPointer(int64(-10))},
		{Models: base, Priority: common.GetPointer(int64(20))},
	}
	for i := range channels {
		ch := &channels[i]
		ch.Key, ch.Status, ch.Group = "test", common.ChannelStatusEnabled, "default"
		require.NoError(t, ch.Insert())
	}
	InitChannelCache()
	selectID := func(name string, retry int, excluded ...int) int {
		t.Helper()
		var filters []hostdto.ChannelFilter
		if len(excluded) > 0 {
			filters = append(filters, hostdto.ChannelFilter{Kind: hostdto.FilterExcludeChannel, ExcludedChannelIDs: excluded})
		}
		selected, err := GetRandomSatisfiedChannel("default", name, retry, filters)
		require.NoError(t, err)
		if selected == nil {
			return 0
		}
		return selected.Id
	}
	assert.Equal(t, channels[0].Id, selectID(exact, 1))
	assert.Equal(t, channels[1].Id, selectID(exact, 0, channels[0].Id))
	assert.Equal(t, channels[3].Id, selectID(base, 1), "a zero weight must not win over a positive one")
	assert.Equal(t, channels[3].Id, selectID(base, 0, channels[1].Id))
	assert.Contains(t, []int{channels[2].Id, channels[5].Id}, selectID(base, 1, channels[3].Id))
	assert.Equal(t, channels[3].Id, selectID(base, 1, channels[2].Id))
	assert.Equal(t, channels[4].Id, selectID(base, 1, channels[1].Id))
	assert.Equal(t, channels[3].Id, selectID(base, 99, channels[4].Id))
	assert.Zero(t, selectID(base, 0, channels[1].Id, channels[2].Id, channels[3].Id, channels[4].Id, channels[5].Id))

	updated := channels[4]
	updated.Priority = common.GetPointer(int64(40))
	CacheUpdateChannel(&updated)
	assert.Equal(t, updated.Id, selectID(base, 0))
	CacheUpdateChannelStatus(updated.Id, common.ChannelStatusAutoDisabled)
	assert.False(t, IsChannelEnabledForGroupModel("default", base, updated.Id))
	assert.Equal(t, channels[1].Id, selectID(base, 0))
}

func TestMultiKeySelectionAcrossReload(t *testing.T) {
	resetPricingEndpointTestTables(t)
	channel := Channel{Key: "first\nsecond\nthird\nfourth", Models: "poll", Group: "default", Status: common.ChannelStatusEnabled,
		ChannelInfo: ChannelInfo{IsMultiKey: true, MultiKeyMode: constant.MultiKeyModePolling, MultiKeySize: 4,
			MultiKeyStatusList: map[int]int{0: common.ChannelStatusAutoDisabled, 2: common.ChannelStatusManuallyDisabled}}}
	require.NoError(t, channel.Insert())
	InitChannelCache()
	before, err := CacheGetChannel(channel.Id)
	require.NoError(t, err)
	key, index, keyErr := before.GetNextEnabledKey()
	require.Nil(t, keyErr)
	assert.Equal(t, "second", key)
	assert.Equal(t, 1, index)
	InitChannelCache()
	after, err := CacheGetChannel(channel.Id)
	require.NoError(t, err)
	// A request selected just before reload still advances the same cursor.
	key, index, keyErr = before.GetNextEnabledKey()
	require.Nil(t, keyErr)
	assert.Equal(t, "fourth", key)
	assert.Equal(t, 3, index)
	key, index, keyErr = after.GetNextEnabledKey()
	require.Nil(t, keyErr)
	assert.Equal(t, "second", key)
	assert.Equal(t, 1, index)

	var workers sync.WaitGroup
	picks := make(chan string, 4)
	for _, snapshot := range []*Channel{before, after, before, after} {
		workers.Go(func() {
			key, _, _ := snapshot.GetNextEnabledKey()
			picks <- key
		})
	}
	workers.Wait()
	close(picks)
	var got []string
	for key := range picks {
		got = append(got, key)
	}
	assert.ElementsMatch(t, []string{"second", "fourth", "second", "fourth"}, got)
	require.True(t, UpdateChannelStatus(channel.Id, "fourth", common.ChannelStatusAutoDisabled, "test"))
	key, index, keyErr = before.GetNextEnabledKey()
	require.Nil(t, keyErr)
	assert.Equal(t, "second", key)
	assert.Equal(t, 1, index)
}

func TestMultiKeyPollingWithoutCache(t *testing.T) {
	setupChannelStatusTest(t)
	channel := Channel{Key: "first\nsecond\nthird", Status: common.ChannelStatusEnabled,
		ChannelInfo: ChannelInfo{IsMultiKey: true, MultiKeyMode: constant.MultiKeyModePolling, MultiKeySize: 3,
			MultiKeyPollingIndex: 2, MultiKeyStatusList: map[int]int{2: common.ChannelStatusAutoDisabled}}}
	require.NoError(t, DB.Create(&channel).Error)
	for i, want := range []string{"first", "second"} {
		var snapshot Channel
		require.NoError(t, DB.First(&snapshot, channel.Id).Error)
		key, index, keyErr := snapshot.GetNextEnabledKey()
		require.Nil(t, keyErr)
		assert.Equal(t, want, key)
		assert.Equal(t, i, index)
	}
	channel.ChannelInfo.MultiKeyStatusList[0] = common.ChannelStatusManuallyDisabled
	channel.ChannelInfo.MultiKeyStatusList[1] = common.ChannelStatusAutoDisabled
	_, _, keyErr := channel.GetNextEnabledKey()
	require.NotNil(t, keyErr)
	assert.Equal(t, types.ErrorCodeChannelNoAvailableKey, keyErr.GetErrorCode())
}

func TestMultiKeyRandomTracksDisableAndRecovery(t *testing.T) {
	resetPricingEndpointTestTables(t)
	channel := Channel{Key: "first\nsecond", Models: "random", Group: "default", Status: common.ChannelStatusEnabled,
		ChannelInfo: ChannelInfo{IsMultiKey: true, MultiKeyMode: constant.MultiKeyModeRandom, MultiKeySize: 2,
			MultiKeyStatusList: map[int]int{0: common.ChannelStatusManuallyDisabled}}}
	require.NoError(t, channel.Insert())
	InitChannelCache()
	cached, err := CacheGetChannel(channel.Id)
	require.NoError(t, err)
	key, index, keyErr := cached.GetNextEnabledKey()
	require.Nil(t, keyErr)
	assert.Equal(t, "second", key)
	assert.Equal(t, 1, index)
	InitChannelCache()
	require.True(t, UpdateChannelStatus(channel.Id, "second", common.ChannelStatusAutoDisabled, "test"))
	key, _, keyErr = cached.GetNextEnabledKey()
	require.NotNil(t, keyErr)
	assert.Equal(t, types.ErrorCodeChannelNoAvailableKey, keyErr.GetErrorCode())
	assert.Empty(t, key)
	require.True(t, UpdateChannelStatus(channel.Id, "first", common.ChannelStatusEnabled, "test"))
	key, index, keyErr = cached.GetNextEnabledKey()
	require.Nil(t, keyErr)
	assert.Equal(t, "first", key)
	assert.Equal(t, 0, index)

	CacheUpdateChannelKey(channel.Id, "replacement")
	rotated, err := CacheGetChannel(channel.Id)
	require.NoError(t, err)
	key, index, keyErr = rotated.GetNextEnabledKey()
	require.Nil(t, keyErr)
	assert.Equal(t, "replacement", key)
	assert.Zero(t, index)
}

// writeAfterNextChannelRead stands for another node: right after the next
// read of the channel, before the writer under test writes, it stores the
// columns write returns for the channel it reads.
func writeAfterNextChannelRead(t *testing.T, channelID int, write func(stored *Channel) map[string]any) {
	t.Helper()
	var done atomic.Bool
	require.NoError(t, DB.Callback().Query().After("gorm:query").Register("test:other_node_write", func(tx *gorm.DB) {
		if !strings.HasSuffix(tx.Statement.Table, "channels") || !done.CompareAndSwap(false, true) {
			return
		}
		var stored Channel
		require.NoError(t, DB.First(&stored, "id = ?", channelID).Error)
		require.NoError(t, DB.Model(&Channel{}).Where("id = ?", channelID).Updates(write(&stored)).Error)
	}))
	t.Cleanup(func() { _ = DB.Callback().Query().Remove("test:other_node_write") })
}

// A writer of other_info writes back only while no other writer, on any node,
// changed it since the read; otherwise it reads again, so both changes are
// kept. It writes its own columns only, so a stale read never puts back the
// key, counters, models or channel_info another writer stored.
func TestChannelOtherInfoWritesKeepConcurrentChanges(t *testing.T) {
	useScheduledChannelDatabase(t)
	common.MemoryCacheEnabled = false

	t.Run("a status change and a balance query of another node", func(t *testing.T) {
		channel := Channel{Name: "status-race", Key: "original-key", Status: common.ChannelStatusEnabled, Models: "original-model", Group: "default", UsedQuota: 100}
		require.NoError(t, channel.Insert())
		concurrentInfo := ChannelInfo{MultiKeyMode: constant.MultiKeyModePolling, MultiKeyPollingIndex: 1}
		writeAfterNextChannelRead(t, channel.Id, func(stored *Channel) map[string]any {
			info := stored.GetOtherInfo()
			info[channelBalanceDetailKey] = map[string]any{"amount": 7, "currency": "USD"}
			stored.SetOtherInfo(info)
			return map[string]any{
				"other_info":   stored.OtherInfo,
				"key":          "rotated-key",
				"used_quota":   gorm.Expr("used_quota + ?", 250),
				"models":       "concurrent-model",
				"channel_info": concurrentInfo,
			}
		})

		require.True(t, UpdateChannelStatus(channel.Id, "", common.ChannelStatusManuallyDisabled, "manual operation"))

		var stored Channel
		require.NoError(t, DB.First(&stored, channel.Id).Error)
		assert.Equal(t, common.ChannelStatusManuallyDisabled, stored.Status)
		assert.Equal(t, "manual operation", stored.GetOtherInfo()["status_reason"])
		detail := stored.GetBalanceDetail()
		require.NotNil(t, detail, stored.OtherInfo)
		require.NotNil(t, detail.Amount)
		assert.Equal(t, 7.0, *detail.Amount)
		assert.Equal(t, "rotated-key", stored.Key)
		assert.Equal(t, int64(350), stored.UsedQuota)
		assert.Equal(t, "concurrent-model", stored.Models)
		assert.Equal(t, concurrentInfo, stored.ChannelInfo)
	})

	t.Run("a balance query and a status change of another node", func(t *testing.T) {
		channel := Channel{Name: "balance-race", Key: "key", Status: common.ChannelStatusEnabled, Models: "balance-model", Group: "default"}
		require.NoError(t, channel.Insert())
		// A channel stored before other_info was written has it NULL.
		require.NoError(t, DB.Model(&Channel{}).Where("id = ?", channel.Id).Update("other_info", gorm.Expr("NULL")).Error)
		writeAfterNextChannelRead(t, channel.Id, func(stored *Channel) map[string]any {
			info := stored.GetOtherInfo()
			info["status_reason"] = "other node"
			stored.SetOtherInfo(info)
			return map[string]any{"other_info": stored.OtherInfo, "status": common.ChannelStatusManuallyDisabled}
		})
		amount := 3.5
		detail, err := UpdateChannelBalanceDetail(channel.Id, func(*ChannelBalanceDetail) (*ChannelBalanceDetail, *float64) {
			return &ChannelBalanceDetail{BalanceResult: jsplugin.BalanceResult{Amount: &amount, Currency: "USD"}}, &amount
		})
		require.NoError(t, err)
		require.NotNil(t, detail)

		var stored Channel
		require.NoError(t, DB.First(&stored, channel.Id).Error)
		assert.Equal(t, common.ChannelStatusManuallyDisabled, stored.Status)
		assert.Equal(t, "other node", stored.GetOtherInfo()["status_reason"])
		assert.Equal(t, 3.5, stored.Balance)
		assert.NotZero(t, stored.BalanceUpdatedTime)
		require.NotNil(t, stored.GetBalanceDetail())
		assert.Equal(t, 3.5, *stored.GetBalanceDetail().Amount)

		// Storing the same failure twice writes the same values again, which
		// MySQL reports as no changed row.
		for range 2 {
			_, err = UpdateChannelBalanceDetail(channel.Id, func(stored *ChannelBalanceDetail) (*ChannelBalanceDetail, *float64) {
				stored.Error = "upstream failed"
				return stored, nil
			})
			require.NoError(t, err)
		}
		require.NoError(t, DB.First(&stored, channel.Id).Error)
		assert.Equal(t, "upstream failed", stored.GetBalanceDetail().Error)
		assert.Equal(t, "other node", stored.GetOtherInfo()["status_reason"])
	})
}

func TestAutoDisableKeepsManualDisable(t *testing.T) {
	for _, cacheEnabled := range []bool{false, true} {
		for _, tc := range []struct {
			name          string
			multiKey      bool
			initialStatus int
			wantChanged   bool
			wantStatus    int
		}{
			{name: "single key manual disable is kept", initialStatus: common.ChannelStatusManuallyDisabled, wantStatus: common.ChannelStatusManuallyDisabled},
			{name: "multi key manual disable is kept", multiKey: true, initialStatus: common.ChannelStatusManuallyDisabled, wantStatus: common.ChannelStatusManuallyDisabled},
			{name: "single key enabled is auto disabled", initialStatus: common.ChannelStatusEnabled, wantChanged: true, wantStatus: common.ChannelStatusAutoDisabled},
			{name: "multi key enabled is auto disabled", multiKey: true, initialStatus: common.ChannelStatusEnabled, wantChanged: true, wantStatus: common.ChannelStatusAutoDisabled},
		} {
			t.Run(fmt.Sprintf("cache=%t/%s", cacheEnabled, tc.name), func(t *testing.T) {
				setupChannelStatusTest(t)
				common.MemoryCacheEnabled = cacheEnabled

				channel := Channel{Name: t.Name(), Key: "key-a", Status: tc.initialStatus, Models: "test-model", Group: "default"}
				usingKey := "key-a"
				if tc.multiKey {
					// key-b already failed, so a failure on key-a disables every key.
					channel.Key = "key-a\nkey-b"
					channel.ChannelInfo = ChannelInfo{IsMultiKey: true, MultiKeySize: 2, MultiKeyStatusList: map[int]int{1: common.ChannelStatusAutoDisabled}}
				}
				channel.SetOtherInfo(map[string]any{"status_reason": "manual operation", "status_time": int64(1234)})
				require.NoError(t, channel.Insert())
				InitChannelCache()

				changed := UpdateChannelStatus(channel.Id, usingKey, common.ChannelStatusAutoDisabled, "provider rejected key")
				assert.Equal(t, tc.wantChanged, changed)

				stored, err := GetChannelById(channel.Id, true)
				require.NoError(t, err)
				assert.Equal(t, tc.wantStatus, stored.Status)
				if !tc.wantChanged {
					assert.Equal(t, "manual operation", stored.GetOtherInfo()["status_reason"])
					assert.Equal(t, float64(1234), stored.GetOtherInfo()["status_time"])
					assert.Equal(t, channel.ChannelInfo.MultiKeyStatusList, stored.ChannelInfo.MultiKeyStatusList)
				}
				var abilities []Ability
				require.NoError(t, DB.Where("channel_id = ?", channel.Id).Find(&abilities).Error)
				require.NotEmpty(t, abilities)
				for _, ability := range abilities {
					assert.False(t, ability.Enabled)
				}
				if cacheEnabled {
					cached, err := CacheGetChannel(channel.Id)
					require.NoError(t, err)
					assert.Equal(t, tc.wantStatus, cached.Status)
					assert.Equal(t, stored.ChannelInfo.MultiKeyStatusList, cached.ChannelInfo.MultiKeyStatusList)
				}
			})
		}
	}
}

// A status set by hand reaches every node at once through the channels topic.
// An automatic change, made for the key a request or a channel test used, is
// left to the periodic channel sync and bumps nothing.
func TestUpdateChannelStatusBumpsChannelsOnlyForChangesByHand(t *testing.T) {
	for _, cacheEnabled := range []bool{false, true} {
		t.Run(fmt.Sprintf("cache=%t", cacheEnabled), func(t *testing.T) {
			setupChannelStatusTest(t)
			common.MemoryCacheEnabled = cacheEnabled
			revision := func() int64 { return channelsRevision(t) }
			single := Channel{Name: "status-single", Key: "key-a", Status: common.ChannelStatusEnabled, Models: "status-model", Group: "default"}
			multi := Channel{Name: "status-multi", Key: "key-a\nkey-b", Status: common.ChannelStatusEnabled, Models: "status-model", Group: "default",
				ChannelInfo: ChannelInfo{IsMultiKey: true, MultiKeySize: 2, MultiKeyMode: constant.MultiKeyModePolling}}
			require.NoError(t, single.Insert())
			require.NoError(t, multi.Insert())
			InitChannelCache()

			for _, step := range []struct {
				name     string
				id       int
				usingKey string
				status   int
				bump     bool
			}{
				{name: "a request disables a key", id: multi.Id, usingKey: "key-a", status: common.ChannelStatusAutoDisabled},
				{name: "a request disables a single-key channel", id: single.Id, usingKey: "key-a", status: common.ChannelStatusAutoDisabled},
				{name: "a test re-enables the channel", id: single.Id, usingKey: "key-a", status: common.ChannelStatusEnabled},
				{name: "an admin disables a channel", id: single.Id, status: common.ChannelStatusManuallyDisabled, bump: true},
				{name: "an admin disables it again", id: single.Id, status: common.ChannelStatusManuallyDisabled},
				{name: "an admin enables a channel", id: single.Id, status: common.ChannelStatusEnabled, bump: true},
				{name: "an admin disables a multi-key channel", id: multi.Id, status: common.ChannelStatusManuallyDisabled, bump: true},
			} {
				before := revision()
				changed := UpdateChannelStatus(step.id, step.usingKey, step.status, step.name)
				assert.Equal(t, step.bump || step.usingKey != "", changed, step.name)
				assert.Equal(t, step.bump, before != revision(), step.name)
			}
		})
	}
}

// The master runs a plugin's scheduled hook when a key is disabled
// automatically, so a follower's automatic disable of such a key bumps the
// channels topic; the master's own, or one for a plugin without the hook,
// does not.
func TestAutoDisableOfAScheduledPluginKeyBumpsChannelsOnFollowers(t *testing.T) {
	setupChannelStatusTest(t)
	master := common.IsMasterNode
	t.Cleanup(func() { common.IsMasterNode = master })
	for key, hooks := range map[string]string{
		"status-scheduled": `export function scheduled() { return {next: 3600}; }`,
		"status-plain":     "",
	} {
		_, err := jsplugin.DefaultRegistry.Register(`export const meta = {apiVersion: 1, key: "`+key+`", name: "Status", version: "1.0.0", author: {name: "Test"}, relay: [{incoming_path: "/v1/chat/completions", upstream_path: "/chat"}]};`+hooks, jsplugin.Options{})
		require.NoError(t, err)
		t.Cleanup(func() { require.NoError(t, jsplugin.DefaultRegistry.Unregister(key)) })
	}
	revision := func() int64 { return channelsRevision(t) }

	for _, tc := range []struct {
		plugin string
		master bool
		bump   bool
	}{
		{plugin: "status-scheduled", bump: true},
		{plugin: "status-scheduled", master: true},
		{plugin: "status-plain"},
	} {
		t.Run(fmt.Sprintf("%s/master=%t", tc.plugin, tc.master), func(t *testing.T) {
			common.IsMasterNode = tc.master
			channel := Channel{Type: constant.ChannelTypeTaskPlugin, Name: t.Name(), Key: "key-a", Status: common.ChannelStatusEnabled, Models: "status-model", Group: "default"}
			channel.SetSetting(dto.ChannelSettings{TaskPluginKey: tc.plugin})
			require.NoError(t, channel.Insert())

			before := revision()
			require.True(t, UpdateChannelStatus(channel.Id, "key-a", common.ChannelStatusAutoDisabled, "quota"))
			assert.Equal(t, tc.bump, before != revision())
		})
	}
}
