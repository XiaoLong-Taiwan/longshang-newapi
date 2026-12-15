package middleware

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

// PaymentWebhookAudit records receipt and verification separately from the
// persisted order state. It never captures bodies, signatures, or query strings.
func PaymentWebhookAudit(provider string) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Next()
		fields := model.AuditFields{"provider": provider, "verified": c.GetBool("payment_webhook_verified")}
		tradeNo := c.GetString("payment_webhook_trade_no")
		if tradeNo != "" && len(tradeNo) <= 255 {
			fields["trade_no"] = tradeNo
			if order := model.GetTopUpByTradeNo(tradeNo); order != nil {
				fields["order_status"] = order.Status
			}
		}
		if event := c.GetString("payment_webhook_event"); event != "" && len(event) <= 128 {
			fields["event_type"] = event
		}
		model.RecordAuditLog(c, model.AuditLog{
			Username: "payment-webhook", ActorRole: common.RoleAdminUser,
			Category: model.AuditCategoryOperation, Action: "payment.webhook", AuthMethod: "webhook",
			Success: c.GetBool("payment_webhook_verified"),
			Content: "Payment webhook received",
			Other:   model.AuditOther{Op: &model.AuditOperation{Action: "payment.webhook", Params: fields}},
		})
	}
}
