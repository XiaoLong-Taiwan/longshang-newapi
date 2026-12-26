package controller

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

func GetPaymentWebhookEvents(c *gin.Context) {
	page := common.GetPageQuery(c)
	filter := model.AuditLogFilter{
		Category: model.AuditCategoryOperation, Action: "payment.webhook",
		RequestId: c.Query("request_id"), PaymentTradeNo: c.Query("trade_no"),
	}
	if len(filter.PaymentTradeNo) > 255 || len(filter.RequestId) > 64 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	events, total, err := model.GetAuditLogs(filter, page.GetStartIdx(), page.GetPageSize(), c.GetInt("role"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	page.SetItems(events)
	page.SetTotal(int(total))
	common.ApiSuccess(c, page)
}

// GetCheckoutStatus is read-only: returning from a payment page is never
// proof of settlement. Only report the persisted state of a recent order.
func GetCheckoutStatus(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	userID, tradeNo := c.GetInt("id"), c.Query("trade_no")
	if userID <= 0 || tradeNo == "" || len(tradeNo) > 255 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var status string
	cutoff := common.GetTimestamp() - 24*60*60
	switch c.Query("kind") {
	case "topup":
		order, err := model.FindTopUpByTradeNo(tradeNo)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		if order != nil && order.UserId == userID && order.TradeNo == tradeNo && order.CreateTime >= cutoff {
			status = order.Status
		}
	case "subscription":
		order, err := model.FindSubscriptionOrderByTradeNo(tradeNo)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		if order != nil && order.UserId == userID && order.TradeNo == tradeNo && order.CreateTime >= cutoff {
			status = order.Status
		}
	default:
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if status == "" {
		common.ApiErrorT(c, "Order not found")
		return
	}
	common.ApiSuccess(c, gin.H{"status": status})
}
