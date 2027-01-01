package model

import (
	"errors"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	"gorm.io/gorm/schema"
)

func seedFlowQuotaData(t *testing.T, quotaData QuotaData) {
	t.Helper()
	require.NoError(t, DB.Create(&quotaData).Error)
}

func seedFlowLookupData(t *testing.T) {
	t.Helper()
	require.NoError(t, DB.Create(&Channel{Id: 1, Name: "east"}).Error)
	require.NoError(t, DB.Create(&Channel{Id: 2, Name: "west"}).Error)
	require.NoError(t, DB.Create(&Token{Id: 11, UserId: 1, Key: "sk-primary", Name: "primary"}).Error)
	require.NoError(t, DB.Create(&Token{Id: 22, UserId: 2, Key: "sk-backup", Name: "backup"}).Error)
	require.NoError(t, DB.Delete(&Token{Id: 11}).Error)
}

func TestGetFlowQuotaDataUsesQuotaDataRoleSpecificDimensions(t *testing.T) {
	truncateTables(t)
	seedFlowLookupData(t)

	seedFlowQuotaData(t, QuotaData{
		UserID:    1,
		Username:  "alice",
		NodeName:  "node-a",
		TokenID:   11,
		UseGroup:  "vip",
		ModelName: "gpt-a",
		ChannelID: 1,
		CreatedAt: 1000,
		Count:     2,
		Quota:     100,
		TokenUsed: 40,
	})
	seedFlowQuotaData(t, QuotaData{
		UserID:    1,
		Username:  "alice",
		NodeName:  "node-a",
		TokenID:   11,
		UseGroup:  "vip",
		ModelName: "gpt-a",
		ChannelID: 1,
		CreatedAt: 1100,
		Count:     1,
		Quota:     50,
		TokenUsed: 20,
	})
	seedFlowQuotaData(t, QuotaData{
		UserID:    1,
		Username:  "alice",
		NodeName:  "node-a",
		TokenID:   11,
		UseGroup:  "vip",
		ModelName: "gpt-a",
		ChannelID: 2,
		CreatedAt: 1200,
		Count:     1,
		Quota:     25,
		TokenUsed: 10,
	})
	seedFlowQuotaData(t, QuotaData{
		UserID:    2,
		Username:  "bob",
		NodeName:  "node-b",
		TokenID:   22,
		UseGroup:  "default",
		ModelName: "gpt-b",
		ChannelID: 1,
		CreatedAt: 1300,
		Count:     3,
		Quota:     70,
		TokenUsed: 30,
	})
	seedFlowQuotaData(t, QuotaData{
		UserID:    1,
		Username:  "alice",
		ModelName: "legacy",
		CreatedAt: 1400,
		Count:     99,
		Quota:     999,
		TokenUsed: 999,
	})

	rootRows, err := GetFlowQuotaData(900, 2000, "", 0, common.RoleRootUser)
	require.NoError(t, err)
	require.Len(t, rootRows, 3)
	// Token 11 was soft-deleted, so its name is intentionally left empty for the
	// frontend to render a localized "deleted (id)" label instead.
	require.Equal(t, FlowQuotaData{
		UserID:      1,
		Username:    "alice",
		NodeName:    "node-a",
		TokenID:     11,
		TokenName:   "",
		UseGroup:    "vip",
		ChannelID:   1,
		ChannelName: "east",
		ModelName:   "gpt-a",
		TokenUsed:   60,
		Count:       3,
		Quota:       150,
	}, *rootRows[0])
	// A token that still exists resolves to its current name.
	require.Equal(t, 22, rootRows[1].TokenID)
	require.Equal(t, "backup", rootRows[1].TokenName)

	adminRows, err := GetFlowQuotaData(900, 2000, "alice", 0, common.RoleAdminUser)
	require.NoError(t, err)
	require.Len(t, adminRows, 2)
	require.Equal(t, 0, adminRows[0].TokenID)
	require.Empty(t, adminRows[0].TokenName)
	require.Empty(t, adminRows[0].NodeName)
	require.Equal(t, "alice", adminRows[0].Username)
	require.Equal(t, "vip", adminRows[0].UseGroup)
	require.Equal(t, "east", adminRows[0].ChannelName)
	require.Equal(t, 150, adminRows[0].Quota)

	selfRows, err := GetFlowQuotaData(900, 2000, "", 1, common.RoleCommonUser)
	require.NoError(t, err)
	require.Len(t, selfRows, 1)
	require.Empty(t, selfRows[0].Username)
	require.Equal(t, 0, selfRows[0].ChannelID)
	require.Empty(t, selfRows[0].ChannelName)
	require.Empty(t, selfRows[0].TokenName)
	require.Equal(t, "vip", selfRows[0].UseGroup)
	require.Equal(t, 175, selfRows[0].Quota)
}

func TestLogQuotaDataSplitsRowsByUseGroupTokenChannelAndNode(t *testing.T) {
	truncateTables(t)
	CacheQuotaDataLock.Lock()
	CacheQuotaData = make(map[quotaDataKey]*QuotaData)
	CacheQuotaDataLock.Unlock()

	LogQuotaData(QuotaDataLogParams{
		UserID:    1,
		Username:  "alice",
		ModelName: "gpt-a",
		CreatedAt: 3661,
		UseGroup:  "vip",
		TokenID:   11,
		ChannelID: 1,
		NodeName:  "node-a",
		Quota:     100,
		TokenUsed: 40,
	})
	LogQuotaData(QuotaDataLogParams{
		UserID:    1,
		Username:  "alice",
		ModelName: "gpt-a",
		CreatedAt: 3700,
		UseGroup:  "vip",
		TokenID:   11,
		ChannelID: 1,
		NodeName:  "node-a",
		Quota:     50,
		TokenUsed: 20,
	})
	LogQuotaData(QuotaDataLogParams{
		UserID:    1,
		Username:  "alice",
		ModelName: "gpt-a",
		CreatedAt: 3700,
		UseGroup:  "default",
		TokenID:   11,
		ChannelID: 1,
		NodeName:  "node-a",
		Quota:     25,
		TokenUsed: 10,
	})

	SaveQuotaDataCache()

	var rows []QuotaData
	require.NoError(t, DB.Order("quota DESC").Find(&rows).Error)
	require.Len(t, rows, 2)
	require.Equal(t, int64(3600), rows[0].CreatedAt)
	require.Equal(t, "vip", rows[0].UseGroup)
	require.Equal(t, 11, rows[0].TokenID)
	require.Equal(t, 1, rows[0].ChannelID)
	require.Equal(t, "node-a", rows[0].NodeName)
	require.Equal(t, 2, rows[0].Count)
	require.Equal(t, 150, rows[0].Quota)
	require.Equal(t, 60, rows[0].TokenUsed)
	require.Equal(t, "default", rows[1].UseGroup)
	require.Equal(t, 25, rows[1].Quota)
}

func TestSaveQuotaDataCacheDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect {
			case "sqlite":
				driver = sqlite.Open(":memory:")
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
			db, err := gorm.Open(driver, &gorm.Config{
				NamingStrategy: schema.NamingStrategy{TablePrefix: "quota_flush_test_"},
				Logger:         logger.Default.LogMode(logger.Silent),
			})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			sqlDB.SetMaxOpenConns(1)
			oldDB, oldCache := DB, CacheQuotaData
			DB, CacheQuotaData = db, make(map[quotaDataKey]*QuotaData)
			t.Cleanup(func() {
				DB, CacheQuotaData = oldDB, oldCache
				assert.NoError(t, db.Migrator().DropTable(&QuotaData{}))
				assert.NoError(t, sqlDB.Close())
			})
			require.NoError(t, db.AutoMigrate(&QuotaData{}))
			sqlVersion := "SELECT version()"
			if dialect == "sqlite" {
				sqlVersion = "SELECT sqlite_version()"
			}
			var version string
			require.NoError(t, db.Raw(sqlVersion).Scan(&version).Error)
			t.Logf("database version: %s", version)

			t.Run("full batches and partial retry", testQuotaDataBatchRetry)
			t.Run("concurrent recording and rollback", testQuotaDataConcurrentFlush)
			t.Run("collation and duplicate rows", testQuotaDataCollation)
			t.Run("identity dimensions", testQuotaDataDimensions)
		})
	}
}

func testQuotaDataBatchRetry(t *testing.T) {
	// Enough distinct hourly keys that the inserts would exceed 999 binds
	// without batching. Fail one transaction after the driver assigned IDs.
	const channels = 80
	var once sync.Once
	require.NoError(t, DB.Callback().Create().After("gorm:create").Register("fail_quota_insert", func(tx *gorm.DB) {
		once.Do(func() { tx.AddError(errors.New("failed insert")) })
	}))
	for channel := range channels {
		LogQuotaData(QuotaDataLogParams{UserID: 1, CreatedAt: 3700, ChannelID: channel, Quota: channel + 1, TokenUsed: 12})
	}
	SaveQuotaDataCache()
	require.NoError(t, DB.Callback().Create().Remove("fail_quota_insert"))
	var committed int64
	require.NoError(t, DB.Model(&QuotaData{}).Where("user_id = ?", 1).Count(&committed).Error)
	assert.Positive(t, committed)
	assert.Less(t, committed, int64(channels))
	SaveQuotaDataCache()
	for channel := range channels {
		LogQuotaData(QuotaDataLogParams{UserID: 1, CreatedAt: 3800, ChannelID: channel, Quota: 2, TokenUsed: channel, CacheReadTokens: 1 << 33, CacheCreationTokens: 3})
	}
	SaveQuotaDataCache()
	var rows []QuotaData
	require.NoError(t, DB.Where("user_id = ?", 1).Order("channel_id").Find(&rows).Error)
	require.Len(t, rows, channels)
	for channel, row := range rows {
		assert.Equal(t, channel, row.ChannelID)
		assert.Equal(t, 2, row.Count)
		assert.Equal(t, channel+3, row.Quota)
		assert.Equal(t, channel+12, row.TokenUsed)
		assert.Equal(t, int64(1<<33), row.CacheReadTokens)
		assert.Equal(t, int64(3), row.CacheCreationTokens)
	}
}

func testQuotaDataConcurrentFlush(t *testing.T) {
	seedFlowQuotaData(t, QuotaData{UserID: 2, CreatedAt: 3600, Count: 1, Quota: 20})
	event := QuotaDataLogParams{UserID: 2, CreatedAt: 3700, Quota: 5, TokenUsed: 11, CacheReadTokens: 7, CacheCreationTokens: 3}
	LogQuotaData(event)
	LogQuotaData(QuotaDataLogParams{UserID: 2, CreatedAt: 7200, Quota: 6})
	started, resume := make(chan struct{}), make(chan struct{})
	var once sync.Once
	require.NoError(t, DB.Callback().Update().After("gorm:update").Register("fail_quota_update", func(tx *gorm.DB) {
		once.Do(func() {
			close(started)
			<-resume
			tx.AddError(errors.New("failed update"))
		})
	}))
	var workers sync.WaitGroup
	finished := make(chan struct{})
	workers.Go(func() {
		SaveQuotaDataCache()
		close(finished)
	})
	select {
	case <-started:
	case <-finished:
		t.Fatal("flush returned before updating the existing hour")
	}
	recorded := make(chan struct{})
	workers.Go(func() {
		LogQuotaData(event)
		close(recorded)
	})
	select {
	case <-recorded:
	case <-time.After(5 * time.Second):
		t.Error("recording blocked on the in-flight database transaction")
	}
	// A second flush must also pick up the rolled-back first batch.
	workers.Go(SaveQuotaDataCache)
	close(resume)
	workers.Wait()
	require.NoError(t, DB.Callback().Update().Remove("fail_quota_update"))
	var rows []QuotaData
	require.NoError(t, DB.Where("user_id = ?", 2).Order("created_at").Find(&rows).Error)
	require.Len(t, rows, 2)
	assert.Equal(t, 3, rows[0].Count)
	assert.Equal(t, 30, rows[0].Quota)
	assert.Equal(t, 22, rows[0].TokenUsed)
	assert.Equal(t, int64(14), rows[0].CacheReadTokens)
	assert.Equal(t, int64(6), rows[0].CacheCreationTokens)
	assert.Equal(t, 1, rows[1].Count)
	assert.Equal(t, 6, rows[1].Quota)
}

func testQuotaDataCollation(t *testing.T) {
	for range 2 {
		seedFlowQuotaData(t, QuotaData{UserID: 3, CreatedAt: 3600, ModelName: "Model-A", Count: 1, Quota: 10})
	}
	var previous int64
	require.NoError(t, DB.Model(&QuotaData{}).Where("user_id = ? AND model_name = ?", 3, "model-a").Count(&previous).Error)
	LogQuotaData(QuotaDataLogParams{UserID: 3, CreatedAt: 3700, ModelName: "Model-A", Quota: 2})
	LogQuotaData(QuotaDataLogParams{UserID: 3, CreatedAt: 3700, ModelName: "model-a", Quota: 3})
	SaveQuotaDataCache()
	var totals []QuotaData
	require.NoError(t, DB.Model(&QuotaData{}).Select("SUM(quota) AS quota, SUM(count) AS count").Where("user_id = ?", 3).
		Group("model_name").Order("SUM(quota)").Find(&totals).Error)
	if previous == 0 {
		assert.Equal(t, []QuotaData{{Quota: 3, Count: 1}, {Quota: 22, Count: 3}}, totals)
	} else {
		assert.Equal(t, []QuotaData{{Quota: 25, Count: 4}}, totals)
	}
}

func testQuotaDataDimensions(t *testing.T) {
	// Every variant differs from the first key in exactly one dimension.
	events := make([]QuotaDataLogParams, 9)
	for i := range events {
		events[i] = QuotaDataLogParams{UserID: 4, CreatedAt: 3700, Quota: 1}
	}
	events[1].UserID = 5
	events[2].Username = "alex"
	events[3].ModelName = "alpha"
	events[4].CreatedAt = 7200
	events[5].UseGroup = "team"
	events[6].TokenID = 3
	events[7].ChannelID = 7
	events[8].NodeName = "east"
	for range 2 {
		for _, event := range events {
			LogQuotaData(event)
		}
		SaveQuotaDataCache()
	}
	var rows []QuotaData
	require.NoError(t, DB.Where("user_id IN ?", []int{4, 5}).Find(&rows).Error)
	require.Len(t, rows, len(events))
	for _, row := range rows {
		assert.Equal(t, 2, row.Count)
		assert.Equal(t, 2, row.Quota)
	}
}

func TestLogQuotaDataSeparatesEmbeddedDelimiters(t *testing.T) {
	previous := CacheQuotaData
	CacheQuotaData = make(map[quotaDataKey]*QuotaData)
	t.Cleanup(func() { CacheQuotaData = previous })
	LogQuotaData(QuotaDataLogParams{UserID: 1, Username: "a\x00b", ModelName: "c", CreatedAt: 3600, Quota: 2})
	LogQuotaData(QuotaDataLogParams{UserID: 1, Username: "a", ModelName: "b\x00c", CreatedAt: 3601, Quota: 3})
	LogQuotaData(QuotaDataLogParams{UserID: 1, Username: "a\x00b", ModelName: "c", CreatedAt: 3610, Quota: 5})
	actual := map[string]int{}
	for _, entry := range CacheQuotaData {
		actual[entry.Username] = entry.Quota
	}
	assert.Equal(t, map[string]int{"a\x00b": 7, "a": 3}, actual)
}
