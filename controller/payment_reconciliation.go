package controller

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

func GetPaymentWebhookEvents(c *gin.Context) {
	page := common.GetPageQuery(c)
	events, total, err := model.GetAuditLogs(model.AuditLogFilter{Category: model.AuditCategoryOperation, Action: "payment.webhook", RequestId: c.Query("request_id")}, page.GetStartIdx(), page.GetPageSize(), c.GetInt("role"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	page.SetItems(events)
	page.SetTotal(int(total))
	common.ApiSuccess(c, page)
}
