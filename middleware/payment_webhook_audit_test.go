package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestPaymentWebhookAuditPreservesVerificationAndOrderStatusWithoutSecrets(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	previousDB, previousLog := model.DB, model.LOG_DB
	previousType := common.LogDatabaseType()
	model.DB, model.LOG_DB = db, db
	common.SetLogDatabaseType(common.DatabaseTypeSQLite)
	t.Cleanup(func() {
		model.DB, model.LOG_DB = previousDB, previousLog
		common.SetLogDatabaseType(previousType)
		require.NoError(t, sqlDB.Close())
	})
	require.NoError(t, db.AutoMigrate(&model.TopUp{}, &model.AuditLog{}))
	require.NoError(t, db.Create(&model.TopUp{TradeNo: "order-a", Status: "pending"}).Error)
	engine := gin.New()
	engine.POST("/webhook", PaymentWebhookAudit("stripe"), func(c *gin.Context) {
		c.Set("payment_webhook_verified", true)
		c.Set("payment_webhook_trade_no", "order-a")
		c.Set("payment_webhook_event", "checkout.completed")
		c.Status(http.StatusOK)
	})
	request := httptest.NewRequest(http.MethodPost, "/webhook?signature=secret-query", nil)
	request.Header.Set("Stripe-Signature", "secret-signature")
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, request)
	var entry model.AuditLog
	require.NoError(t, db.First(&entry).Error)
	assert.True(t, entry.Success)
	assert.Equal(t, "payment.webhook", entry.Action)
	var orderStatus string
	encodedStatus, err := common.Marshal(entry.Other.Op.Params["order_status"])
	require.NoError(t, err)
	require.NoError(t, common.Unmarshal(encodedStatus, &orderStatus))
	assert.Equal(t, "pending", orderStatus)
	encoded, err := common.Marshal(entry)
	require.NoError(t, err)
	assert.NotContains(t, string(encoded), "secret-")
	assert.Equal(t, "/webhook", entry.Route)
}
