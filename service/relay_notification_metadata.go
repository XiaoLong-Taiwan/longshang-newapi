package service

import (
	"net"
	"net/url"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

func relayLogNotification(c *gin.Context, log *model.Log, info *relaycommon.RelayInfo, apiErr *types.NewAPIError) SiteNotificationEvent {
	event := SiteNotificationEvent{
		Kind:      SiteNotificationKindRequestError,
		Route:     c.FullPath(),
		RequestID: log.RequestId,
		Status:    apiErr.StatusCode,
		ChannelID: log.ChannelId,
		Model:     log.ModelName,
		ErrorCode: notificationErrorCode(apiErr.GetErrorCode()),
	}
	if c.Request != nil {
		event.Method = c.Request.Method
	}
	if event.Model == "" && info != nil {
		event.Model = info.OriginModelName
	}
	if event.ChannelID != 0 && event.ChannelID == common.GetContextKeyInt(c, constant.ContextKeyChannelId) {
		event.UpstreamStatus = common.GetContextKeyInt(c, constant.ContextKeyUpstreamResponseStatus)
		event.ChannelName = common.GetContextKeyString(c, constant.ContextKeyChannelName)
		event.UpstreamType = constant.GetChannelTypeName(common.GetContextKeyInt(c, constant.ContextKeyChannelType))
		event.Upstream = notificationHostname(common.GetContextKeyString(c, constant.ContextKeyUpstreamRequestOrigin))
		if event.Upstream == "" {
			event.Upstream = notificationHostname(common.GetContextKeyString(c, constant.ContextKeyChannelBaseUrl))
		}
		if upstreamModel := common.GetContextKeyString(c, constant.ContextKeyUpstreamRequestModel); upstreamModel != "" {
			event.Model = upstreamModel
		}
	}
	if apiErr.UpstreamStatusCode >= 100 && apiErr.UpstreamStatusCode <= 599 {
		event.UpstreamStatus = apiErr.UpstreamStatusCode
	}
	return event
}

func queueRelayLogNotification(c *gin.Context, log *model.Log, info *relaycommon.RelayInfo, apiErr *types.NewAPIError) {
	if log == nil {
		return
	}
	queueSiteRequestError(relayLogNotification(c, log, info, apiErr))
}

func notificationHostname(address string) string {
	parsed, err := url.Parse(strings.TrimSpace(address))
	if err != nil {
		return ""
	}
	switch parsed.Scheme {
	case "http", "https", "ws", "wss":
	default:
		return ""
	}
	host := strings.ToLower(parsed.Hostname())
	if net.ParseIP(host) != nil {
		return host
	}
	if strings.ContainsFunc(host, func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '.' || r == '-' || r == '_')
	}) {
		return ""
	}
	return host
}

// Some NewAPIErrors carry arbitrary provider codes. Only gateway codes may leave the relay.
func notificationErrorCode(code types.ErrorCode) string {
	switch code {
	case types.ErrorCodeInvalidRequest, types.ErrorCodeSensitiveWordsDetected, types.ErrorCodeRequestRejected,
		types.ErrorCodeRequestPluginFailed, types.ErrorCodeResponseRejected, types.ErrorCodeViolationFeeGrokCSAM,
		types.ErrorCodeCountTokenFailed, types.ErrorCodeModelPriceError, types.ErrorCodeInvalidApiType,
		types.ErrorCodeJsonMarshalFailed, types.ErrorCodeDoRequestFailed, types.ErrorCodeGetChannelFailed,
		types.ErrorCodeChannelCandidatesExhausted, types.ErrorCodeGenRelayInfoFailed, types.ErrorCodeChannelNoAvailableKey,
		types.ErrorCodeChannelParamOverrideInvalid, types.ErrorCodeChannelHeaderOverrideInvalid, types.ErrorCodeChannelModelMappedError,
		types.ErrorCodeChannelAwsClientError, types.ErrorCodeChannelInvalidKey, types.ErrorCodeChannelResponseTimeExceeded,
		types.ErrorCodeReadRequestBodyFailed, types.ErrorCodeConvertRequestFailed, types.ErrorCodeAccessDenied,
		types.ErrorCodeBadRequestBody, types.ErrorCodeReadResponseBodyFailed, types.ErrorCodeBadResponseStatusCode,
		types.ErrorCodeBadResponse, types.ErrorCodeBadResponseBody, types.ErrorCodeFirstStreamOutputMissing,
		types.ErrorCodeEmptyResponse, types.ErrorCodeAwsInvokeError, types.ErrorCodeModelNotFound, types.ErrorCodePromptBlocked,
		types.ErrorCodeQueryDataError, types.ErrorCodeUpdateDataError, types.ErrorCodeInsufficientUserQuota,
		types.ErrorCodePreConsumeTokenQuotaFailed, types.ErrorCode(dto.FilterRequestPath), types.ErrorCode(dto.FilterTaskPluginEndpoint),
		types.ErrorCode(dto.FilterTaskPluginIdentity), types.ErrorCode(dto.FilterResponsesWebSocket), types.ErrorCode(dto.FilterExcludeChannel):
		return string(code)
	default:
		return string(types.ErrorCodeBadResponseStatusCode)
	}
}
