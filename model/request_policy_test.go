package model

import (
	"errors"
	"maps"
	"math"
	"os"
	"strconv"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

func TestGroupHealthScheduleValidation(t *testing.T) {
	policy, err := BuildRequestPolicy(nil)
	require.NoError(t, err)
	assert.Equal(t, GroupHealthSchedule{Interval: 5 * time.Minute, RetryCount: 1}, policy.GroupHealthSchedule)
	for _, tc := range []struct {
		key                 string
		low, high, tooLarge string
	}{
		{"GroupHealthIntervalMinutes", "1", "60", "61"},
		{"GroupHealthRetryCount", "0", "5", "6"},
		{"GroupHealthRetryIntervalSeconds", "0", "60", "61"},
	} {
		for _, value := range []string{tc.low, tc.high} {
			_, err := BuildRequestPolicy(map[string]string{tc.key: value})
			require.NoError(t, err)
		}
		for _, value := range []string{"", "-1", "1.5", "invalid", tc.tooLarge, "18446744073709551616"} {
			_, err := BuildRequestPolicy(map[string]string{tc.key: value})
			assert.Error(t, err, "%s=%q", tc.key, value)
		}
	}
	_, err = BuildRequestPolicy(map[string]string{"GroupHealthIntervalMinutes": "0"})
	assert.Error(t, err)
}

func TestRequestPolicyDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect {
			case "sqlite":
				driver = sqlite.Open(":memory:")
			case "mysql":
				dsn := os.Getenv("TEST_MYSQL_DSN")
				if dsn == "" {
					t.Skip("TEST_MYSQL_DSN not configured")
				}
				driver = mysql.Open(dsn)
			case "postgres":
				dsn := os.Getenv("TEST_POSTGRES_DSN")
				if dsn == "" {
					t.Skip("TEST_POSTGRES_DSN not configured")
				}
				driver = postgres.Open(dsn)
			}
			db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: "policy_test_"}})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			sqlDB.SetMaxOpenConns(1)
			previousDB, previousType, previousSnapshot := DB, common.MainDatabaseType(), CurrentRequestPolicy()
			common.OptionMapRWMutex.Lock()
			previousOptions := maps.Clone(common.OptionMap)
			common.OptionMap = maps.Clone(previousSnapshot.Options)
			common.OptionMapRWMutex.Unlock()
			DB = db
			common.SetMainDatabaseType(common.DatabaseType(dialect))
			initCol()
			t.Cleanup(func() {
				require.NoError(t, db.Migrator().DropTable(&Option{}, &Ability{}, &SystemTask{}))
				for k, v := range previousSnapshot.Options {
					require.NoError(t, updateOptionMap(k, v))
				}
				requestPolicySnapshot.Store(previousSnapshot)
				common.OptionMapRWMutex.Lock()
				common.OptionMap = previousOptions
				common.OptionMapRWMutex.Unlock()
				DB = previousDB
				common.SetMainDatabaseType(previousType)
				initCol()
				require.NoError(t, sqlDB.Close())
			})
			require.NoError(t, db.AutoMigrate(&Option{}, &Ability{}, &SystemTask{}))
			var version string
			query := "SELECT version()"
			if dialect == "sqlite" {
				query = "SELECT sqlite_version()"
			}
			require.NoError(t, db.Raw(query).Scan(&version).Error)
			t.Logf("database version: %s", version)
			require.NoError(t, db.Create(&Ability{Group: "standard", Model: "test", ChannelId: 1, Enabled: true}).Error)
			const valid = `[{"group":"standard","name":"Public","model":"test"}]`
			require.NoError(t, UpdateRequestPolicyOptions(map[string]string{
				GroupHealthOption: valid, "GroupHealthIntervalMinutes": "30",
				"GroupHealthRetryCount": "0", "GroupHealthRetryIntervalSeconds": "12",
			}))
			var notifications int64
			require.NoError(t, db.Model(&SystemTask{}).Where("type = ?", SyncTaskType(SyncTopicOptions)).Count(&notifications).Error)
			assert.EqualValues(t, 1, notifications)
			require.NoError(t, LoadOptionsFromDatabase())
			assert.Equal(t, "test", CurrentRequestPolicy().GroupHealthModels["standard"])
			schedule := GroupHealthSchedule{Interval: 30 * time.Minute, RetryInterval: 12 * time.Second}
			assert.Equal(t, schedule, CurrentRequestPolicy().GroupHealthSchedule)
			assert.Error(t, UpdateOption("GroupHealthRetryCount", "-1"))
			assert.Error(t, UpdateOptionsBulk(map[string]string{"GroupHealthRetryCount": "3", "GroupHealthIntervalMinutes": "0"}))
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"GroupHealthIntervalMinutes": "1", "GroupHealthRetryIntervalSeconds": "61"}))
			require.NoError(t, LoadOptionsFromDatabase())
			assert.Equal(t, schedule, CurrentRequestPolicy().GroupHealthSchedule)
			for _, invalid := range []string{"null", `[{}]`, `[{"group":"auto","name":"Public","model":"test"}]`,
				`[{"group":"standard","name":" ","model":"test"}]`, `[{"group":"standard","name":"Public","model":"unavailable"}]`,
				`[{"group":"standard","name":"Public","model":"test"},{"group":" standard ","name":"Other","model":"test"}]`} {
				assert.Error(t, UpdateOption(GroupHealthOption, invalid))
				assert.Error(t, UpdateOptionsBulk(map[string]string{GroupHealthOption: invalid}))
			}
			assert.Equal(t, valid, CurrentRequestPolicy().Options[GroupHealthOption])
			require.NoError(t, UpdateOption(GroupHealthOption, "[]"))
			require.NoError(t, LoadOptionsFromDatabase())
			assert.Empty(t, CurrentRequestPolicy().GroupMonitors)
			rules := `[{"name":"session","model_regex":[".*"],"key_sources":[{"type":"request_header","key":"X-Session"}],"ttl_seconds":0,"skip_retry_on_failure":false,"include_using_group":false,"param_override_template":{"temperature":0},"future_field":{"enabled":false}}]`
			require.NoError(t, UpdateRequestPolicyOptions(map[string]string{"RetryTimes": "2", "channel_affinity_setting.rules": rules}))
			assert.Equal(t, 2, CurrentRequestPolicy().RetryTimes)
			assert.Equal(t, 2, common.RetryTimes, "the runtime global follows the same write")
			require.NoError(t, UpdateOption("AutomaticRetryStatusCodes", "429,500-503"))
			assert.Equal(t, "429,500-503", CurrentRequestPolicy().Options["AutomaticRetryStatusCodes"])
			assert.Equal(t, "429,500-503", operation_setting.AutomaticRetryStatusCodesToString())
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"request_policy_setting.mode": "off"}), "the removed mode switch is not a policy option")
			assert.False(t, CurrentRequestPolicy().Affinity.Rules[0].SkipRetryOnFailure)
			assert.Equal(t, rules, CurrentRequestPolicy().Options["channel_affinity_setting.rules"])
			LoadOptionsFromDatabase()
			LoadOptionsFromDatabase()
			assert.Equal(t, rules, CurrentRequestPolicy().Options["channel_affinity_setting.rules"], "legacy rule JSON survives reloads without dropping extension fields")
			require.NoError(t, UpdateRequestPolicyOptions(map[string]string{"channel_affinity_setting.session_mode": "strict"}))
			LoadOptionsFromDatabase()
			LoadOptionsFromDatabase()
			assert.Equal(t, "strict", CurrentRequestPolicy().Affinity.SessionMode)
			assert.Equal(t, rules, CurrentRequestPolicy().Options["channel_affinity_setting.rules"], "a global mode never rewrites rule fields")
			snapshot := CurrentRequestPolicy()
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"channel_affinity_setting.session_mode": "unknown"}))
			assert.Same(t, snapshot, CurrentRequestPolicy())
			for _, value := range []string{"-1", "1.5", "bad", strconv.Itoa(math.MaxInt)} {
				assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"RetryTimes": value}))
				assert.Same(t, snapshot, CurrentRequestPolicy())
			}
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"channel_affinity_setting.rules": "[", "RetryTimes": "8"}))
			assert.Same(t, snapshot, CurrentRequestPolicy())
			var option Option
			require.NoError(t, db.Where(map[string]any{"key": "RetryTimes"}).First(&option).Error)
			assert.Equal(t, "2", option.Value)
			require.NoError(t, db.Callback().Update().Before("gorm:update").Register("policy_fail", func(tx *gorm.DB) {
				if tx.Statement.Table == "policy_test_options" {
					tx.AddError(errors.New("save rejected"))
				}
			}))
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"RetryTimes": "8", "channel_affinity_setting.session_mode": "off"}))
			assert.Same(t, snapshot, CurrentRequestPolicy())
			require.NoError(t, db.Callback().Update().Remove("policy_fail"))
			option = Option{}
			require.NoError(t, db.Where(map[string]any{"key": "RetryTimes"}).First(&option).Error)
			assert.Equal(t, "2", option.Value)
			LoadOptionsFromDatabase()
			assert.Equal(t, "strict", CurrentRequestPolicy().Affinity.SessionMode, "a failed save keeps the persisted global mode")
		})
	}
}
