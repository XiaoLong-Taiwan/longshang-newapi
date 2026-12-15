package controller

import (
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/relay"
	"github.com/gin-gonic/gin"
)

func GetGatewayCapabilities(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{
		"schema_version": 1, "gateway_version": common.Version,
		"token_count_method":    "local-estimate",
		"providers":             relay.ProviderCapabilities(),
		"unsupported_endpoints": []string{"POST /v1/images/variations", "GET /v1/files", "POST /v1/files", "DELETE /v1/files/:id", "GET /v1/files/:id/content", "POST /v1/fine-tunes", "GET /v1/fine-tunes", "GET /v1/fine-tunes/:id", "POST /v1/fine-tunes/:id/cancel", "GET /v1/fine-tunes/:id/events", "DELETE /v1/models/:model"},
		"protocols":             []string{"openai_chat", "openai_responses", "anthropic_messages", "gemini_generate_content"},
		"capability_scope":      "host_conversion",
	}})
}
