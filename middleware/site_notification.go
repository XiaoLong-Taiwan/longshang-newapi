package middleware

import (
	"errors"
	"net"
	"net/http"
	"net/url"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

const (
	relayNotificationEventKey     constant.ContextKey = "relay_notification_event"
	relayNotificationErrorCodeKey constant.ContextKey = "relay_notification_error_code"
	relayNotificationDelegatedKey constant.ContextKey = "relay_notification_delegated"
)

// DelegateRelayRequestNotification defers reporting to the matched inner router.
func DelegateRelayRequestNotification(c *gin.Context) {
	common.SetContextKey(c, relayNotificationDelegatedKey, true)
}

func NotifyRelayRequestError() gin.HandlerFunc {
	return func(c *gin.Context) {
		requestContext := c.Request.Context()
		c.Next()
		if c.GetString(RouteTagKey) != "relay" || requestContext.Err() != nil || common.GetContextKeyBool(c, relayNotificationDelegatedKey) {
			return
		}
		event, found := common.GetContextKeyType[service.SiteNotificationEvent](c, relayNotificationEventKey)
		if !found {
			if c.Writer.Status() < http.StatusBadRequest {
				return
			}
			event = RelayNotificationEvent(c, nil, nil)
		}
		if event.Status >= http.StatusBadRequest {
			service.QueueSiteRequestError(event)
		}
	}
}

// SetRelayNotificationError records the terminal HTTP or SSE error for the outer middleware.
func SetRelayNotificationError(c *gin.Context, info *relaycommon.RelayInfo, apiErr *types.NewAPIError) {
	if _, found := common.GetContextKey(c, relayNotificationEventKey); found {
		return
	}
	event := RelayNotificationEvent(c, info, apiErr)
	if event.Status >= http.StatusBadRequest {
		common.SetContextKey(c, relayNotificationEventKey, event)
	}
}

// RelayNotificationEvent snapshots metadata while the request's Gin context is still live.
func RelayNotificationEvent(c *gin.Context, info *relaycommon.RelayInfo, apiErr *types.NewAPIError) service.SiteNotificationEvent {
	event := service.SiteNotificationEvent{
		Method:    c.Request.Method,
		Route:     c.FullPath(),
		RequestID: c.GetString(common.RequestIdKey),
		Kind:      service.SiteNotificationKindRequestError,
		Status:    c.Writer.Status(),
		ChannelID: common.GetContextKeyInt(c, constant.ContextKeyChannelId),
		Model:     common.GetContextKeyString(c, constant.ContextKeyOriginalModel),
	}
	if event.ChannelID != 0 {
		event.UpstreamStatus = common.GetContextKeyInt(c, constant.ContextKeyUpstreamResponseStatus)
		event.ChannelName = common.GetContextKeyString(c, constant.ContextKeyChannelName)
		event.UpstreamType = constant.GetChannelTypeName(common.GetContextKeyInt(c, constant.ContextKeyChannelType))
		event.Upstream = notificationHostname(common.GetContextKeyString(c, constant.ContextKeyUpstreamRequestOrigin))
		if event.Upstream == "" {
			event.Upstream = notificationHostname(common.GetContextKeyString(c, constant.ContextKeyChannelBaseUrl))
		}
	}
	if info != nil {
		if event.Model == "" {
			event.Model = info.OriginModelName
		}
		if apiErr == nil && info.StreamStatus.ResponseFailed() {
			stream := info.StreamStatus.OutcomeSnapshot()
			if !errors.As(info.StreamStatus.EndError, &apiErr) {
				event.Status = stream.ErrorStatus
				if event.Status < http.StatusBadRequest || event.Status > 599 {
					event.Status = http.StatusBadGateway
				}
				event.ErrorCode = notificationErrorCode(types.ErrorCode(stream.ErrorCode), types.ErrorCodeBadResponse)
			}
		}
	}
	if model := common.GetContextKeyString(c, constant.ContextKeyUpstreamRequestModel); model != "" {
		event.Model = model
	}
	if code, ok := common.GetContextKeyType[types.ErrorCode](c, relayNotificationErrorCodeKey); ok && event.ErrorCode == "" {
		event.ErrorCode = notificationErrorCode(code, types.ErrorCodeInvalidRequest)
	}
	ApplyRelayNotificationError(&event, apiErr)
	return event
}

// ApplyRelayNotificationError adds the typed error after a response or a WebSocket runner returns.
func ApplyRelayNotificationError(event *service.SiteNotificationEvent, apiErr *types.NewAPIError) {
	if apiErr == nil {
		return
	}
	if apiErr.StatusCode >= http.StatusBadRequest || event.Status < http.StatusBadRequest {
		event.Status = apiErr.StatusCode
	}
	if apiErr.UpstreamStatusCode >= 100 && apiErr.UpstreamStatusCode <= 599 {
		event.UpstreamStatus = apiErr.UpstreamStatusCode
	}
	event.ErrorCode = notificationErrorCode(apiErr.GetErrorCode(), types.ErrorCodeBadResponseStatusCode)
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
func notificationErrorCode(code, fallback types.ErrorCode) string {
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
		return string(fallback)
	}
}
