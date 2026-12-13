package middleware

import (
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

// RelayNotificationStatusKey holds the final protocol error status when the
// HTTP response has already started (for example an SSE stream or WebSocket).
const RelayNotificationStatusKey = "relay_notification_status"

func NotifyRelayRequestError() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Next()
		if c.GetString(RouteTagKey) != "relay" || c.Request.Context().Err() != nil {
			return
		}
		status := c.Writer.Status()
		if protocolStatus := c.GetInt(RelayNotificationStatusKey); protocolStatus >= http.StatusBadRequest {
			status = protocolStatus
		}
		if status >= http.StatusBadRequest {
			service.QueueSiteRequestError(c.Request.Method, c.FullPath(), c.GetString(common.RequestIdKey), status)
		}
	}
}
