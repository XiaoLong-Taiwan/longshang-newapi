package model

import (
	"os"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

func TestPaymentReconciliationDatabaseMatrix(t *testing.T) {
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
			db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: "payment_reconcile_test_"}})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			sqlDB.SetMaxOpenConns(1)
			previousDB, previousLogDB := DB, LOG_DB
			previousMain, previousLog := common.MainDatabaseType(), common.LogDatabaseType()
			DB, LOG_DB = db, db
			common.SetDatabaseTypes(common.DatabaseType(dialect), common.DatabaseType(dialect))
			initCol()
			t.Cleanup(func() {
				assert.NoError(t, db.Migrator().DropTable(&TopUp{}, &AuditLog{}))
				DB, LOG_DB = previousDB, previousLogDB
				common.SetDatabaseTypes(previousMain, previousLog)
				initCol()
				assert.NoError(t, sqlDB.Close())
			})
			for range 2 {
				require.NoError(t, db.AutoMigrate(&TopUp{}, &AuditLog{}))
			}
			versionSQL := "SELECT version()"
			if dialect == "sqlite" {
				versionSQL = "SELECT sqlite_version()"
			}
			var version string
			require.NoError(t, db.Raw(versionSQL).Scan(&version).Error)
			t.Logf("database=%s version=%s", dialect, version)
			orders := []TopUp{
				{TradeNo: "old-pending", Status: "pending", PaymentProvider: "stripe", CreateTime: 100},
				{TradeNo: "new-pending", Status: "pending", PaymentProvider: "stripe", CreateTime: 300},
				{TradeNo: "settled", Status: "success", PaymentProvider: "stripe", CreateTime: 100},
				{TradeNo: "other", Status: "pending", PaymentProvider: "creem", CreateTime: 100},
			}
			require.NoError(t, db.Create(&orders).Error)
			page := &common.PageInfo{Page: 1, PageSize: 10}
			filter := TopUpFilter{Status: "pending", Provider: "stripe", PendingBefore: 200}
			rows, total, err := GetAllTopUps(page, filter)
			require.NoError(t, err)
			assert.EqualValues(t, 1, total)
			require.Len(t, rows, 1)
			assert.Equal(t, "old-pending", rows[0].TradeNo)
			rows, total, err = SearchAllTopUps("%pending", page, filter)
			require.NoError(t, err)
			assert.EqualValues(t, 1, total)
			require.Len(t, rows, 1)
			assert.Equal(t, "old-pending", rows[0].TradeNo)
			rows, total, err = GetAllTopUps(page, TopUpFilter{TradeNo: "settled"})
			require.NoError(t, err)
			require.EqualValues(t, 1, total)
			require.Len(t, rows, 1)
			assert.Equal(t, "settled", rows[0].TradeNo)
			audit := []AuditLog{
				{EventId: "payment", CreatedAt: 100, ActorRole: common.RoleAdminUser, Category: AuditCategoryOperation, Action: "payment.webhook", Other: AuditOther{Op: &AuditOperation{Params: AuditFields{"trade_no": "ref_A%"}}}},
				{EventId: "different", CreatedAt: 101, ActorRole: common.RoleAdminUser, Category: AuditCategoryOperation, Action: "payment.webhook", Other: AuditOther{Op: &AuditOperation{Params: AuditFields{"trade_no": "ref_A%extra"}}}},
				{EventId: "other", CreatedAt: 101, ActorRole: common.RoleAdminUser, Category: AuditCategoryOperation, Action: "user.update", Other: AuditOther{Op: &AuditOperation{Params: AuditFields{"trade_no": "ref_A%"}}}},
			}
			require.NoError(t, db.Create(&audit).Error)
			_, eventTotal, err := GetAuditLogs(AuditLogFilter{Action: "payment.webhook"}, 0, 20, common.RoleAdminUser)
			require.NoError(t, err)
			assert.EqualValues(t, 2, eventTotal)
			events, eventTotal, err := GetAuditLogs(AuditLogFilter{Action: "payment.webhook", PaymentTradeNo: "ref_A%"}, 0, 20, common.RoleAdminUser)
			require.NoError(t, err)
			assert.EqualValues(t, 1, eventTotal)
			require.Len(t, events, 1)
			assert.Equal(t, "payment", events[0].EventId)
		})
	}
}

func TestPaymentWebhookAuditClickHouse(t *testing.T) {
	dsn := os.Getenv("TEST_CLICKHOUSE_DSN")
	if dsn == "" {
		t.Skip("TEST_CLICKHOUSE_DSN is not configured")
	}
	t.Setenv("LOG_SQL_DSN", dsn)
	db, databaseType, err := chooseDB("LOG_SQL_DSN", true)
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	previousLog, previousType := LOG_DB, common.LogDatabaseType()
	LOG_DB = db
	common.SetLogDatabaseType(databaseType)
	t.Cleanup(func() {
		LOG_DB = previousLog
		common.SetLogDatabaseType(previousType)
		assert.NoError(t, sqlDB.Close())
	})
	for range 2 {
		require.NoError(t, MigrateAuditLogs())
	}
	var version string
	require.NoError(t, db.Raw("SELECT version()").Scan(&version).Error)
	t.Logf("ClickHouse version=%s", version)
	eventID := common.NewRequestId()
	RecordAuditLog(nil, AuditLog{EventId: eventID, Username: "payment-webhook", ActorRole: common.RoleAdminUser,
		Category: AuditCategoryOperation, Action: "payment.webhook", RequestId: eventID, Success: true,
		Other: AuditOther{Op: &AuditOperation{Action: "payment.webhook", Params: AuditFields{"verified": true, "order_status": "pending", "trade_no": "ref_" + eventID}}},
	})
	_, count, err := GetAuditLogs(AuditLogFilter{Action: "payment.webhook", RequestId: eventID, PaymentTradeNo: "ref_" + eventID + "-other"}, 0, 20, common.RoleAdminUser)
	require.NoError(t, err)
	assert.Zero(t, count)
	rows, total, err := GetAuditLogs(AuditLogFilter{Action: "payment.webhook", RequestId: eventID, PaymentTradeNo: "ref_" + eventID}, 0, 20, common.RoleAdminUser)
	require.NoError(t, err)
	require.EqualValues(t, 1, total)
	require.Len(t, rows, 1)
	assert.Equal(t, eventID, rows[0].EventId)
	assert.True(t, rows[0].Success)
	encoded, err := common.Marshal(rows[0].Other.Op.Params["order_status"])
	require.NoError(t, err)
	assert.JSONEq(t, "\"pending\"", string(encoded))
}
