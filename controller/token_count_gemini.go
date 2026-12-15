package controller

import (
	"encoding/json"
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

// CountGeminiTokens counts expanded native requests using the host estimator.
// It accepts contents directly or a generateContentRequest envelope.
func CountGeminiTokens(c *gin.Context) {
	var body json.RawMessage
	if err := common.UnmarshalBodyReusableNoCopy(c, &body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": 400, "status": "INVALID_ARGUMENT", "message": i18n.T(c, i18n.MsgTokenCountInvalidRequest)}})
		return
	}
	var envelope struct {
		Request json.RawMessage `json:"generateContentRequest"`
	}
	if err := common.Unmarshal(body, &envelope); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": 400, "status": "INVALID_ARGUMENT", "message": i18n.T(c, i18n.MsgTokenCountInvalidRequest)}})
		return
	}
	if len(envelope.Request) > 0 {
		body = envelope.Request
	}
	var request dto.GeminiChatRequest
	if err := common.Unmarshal(body, &request); err != nil || len(request.Contents) == 0 || helper.ExceedsMaxTokensLimit(request.GenerationConfig.MaxOutputTokens) {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": 400, "status": "INVALID_ARGUMENT", "message": i18n.T(c, i18n.MsgTokenCountInvalidContents)}})
		return
	}
	if request.CachedContent != "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": 400, "status": "INVALID_ARGUMENT", "message": i18n.T(c, i18n.MsgTokenCountExpandedCacheRequired)}})
		return
	}
	tokens, err := service.CountRequestToken(c, request.GetTokenCountMeta(), relaycommon.GenRelayInfoGemini(c, &request))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": 500, "status": "INTERNAL", "message": i18n.T(c, i18n.MsgTokenCountFailed)}})
		return
	}
	c.Header("X-Token-Count-Method", "local-estimate")
	c.JSON(http.StatusOK, gin.H{"totalTokens": tokens})
}
