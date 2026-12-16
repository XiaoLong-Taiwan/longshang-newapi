package i18n

import (
	"fmt"
	"regexp"
	"slices"
	"strings"
	"unicode"

	"github.com/QuantumNous/new-api/common"
)

type clientErrorTemplate struct {
	pattern *regexp.Regexp
	key     string
}

var clientErrorTemplates []clientErrorTemplate
var clientConsoleMessages map[string]string

// ClientMessageText shares the console's Traditional Chinese error catalogue.
func ClientMessageText(key string, params map[string]any) string {
	translated := clientConsoleMessages[key]
	if translated == "" {
		return ""
	}
	pairs := make([]string, 0, len(params)*2)
	for name, value := range params {
		text := common.PublicErrorText(fmt.Sprint(value))
		if strings.EqualFold(name, "error") || strings.EqualFold(name, "reason") {
			text = ClientErrorText(text, "", 0)
		}
		pairs = append(pairs, "{{"+name+"}}", text)
	}
	return strings.NewReplacer(pairs...).Replace(translated)
}

var clientErrorRules = []struct {
	pattern *regexp.Regexp
	key     string
}{
	{regexp.MustCompile(`(?i)no first token|(?:timed out|timeout|time out).*first (?:stream output|token|response)|first (?:stream output|token).*timed out`), MsgClientErrorFirstOutputTimeout},
	{regexp.MustCompile(`(?i)\b(?:client_gone|scanner_error)\b|stream.*(?:disconnected|ended before|closed before)|unexpected (?:EOF|end of stream)`), MsgClientErrorDisconnect},
	{regexp.MustCompile(`(?i)maximum context length|context[_ ](?:length[_ ]exceeded|window)|too many (?:input )?tokens|input.*(?:too long|token limit)|prompt is too long`), MsgClientErrorContextLength},
	{regexp.MustCompile(`(?i)insufficient[_ ]quota|quota (?:exceeded|exhausted)|exceeded.*(?:quota|credits)|(?:credit|account) balance.*(?:low|insufficient)|insufficient (?:credits|balance)|billing[_ ]hard[_ ]limit|resource[_ ]exhausted.*quota`), MsgClientErrorUpstreamQuota},
	{regexp.MustCompile(`(?i)invalid[_ ]api[_ ]key|incorrect API key|API key.*(?:invalid|expired|revoked)|authentication[_ ]error|invalid[_ ]authentication|invalid x-api-key|unauthorized`), MsgClientErrorCredentials},
	{regexp.MustCompile(`(?i)rate[_ -]?limit|too many requests|requests per (?:minute|second)|tokens per minute`), MsgClientErrorRateLimit},
	{regexp.MustCompile(`(?i)model[_ ]not[_ ]found|model.*(?:does not exist|not found|not available|not supported)|(?:unknown|unsupported) model`), MsgClientErrorModel},
	{regexp.MustCompile(`(?i)content[_ ](?:policy|filter)|safety[_ ](?:check|blocked)|content violates|blocked.*safety|prohibited[_ ]content|prompt[_ ]blocked`), MsgClientErrorContentPolicy},
	{regexp.MustCompile(`(?i)overloaded|at capacity|server.*busy`), MsgClientErrorOverloaded},
	{regexp.MustCompile(`(?i)timed? out|timeout|deadline exceeded|context deadline`), MsgClientErrorTimeout},
	{regexp.MustCompile(`(?i)bad gateway|invalid upstream response|bad response status code 502`), MsgClientErrorGateway},
	{regexp.MustCompile(`(?i)service unavailable|temporarily unavailable`), MsgClientErrorUnavailable},
	{regexp.MustCompile(`(?i)network connection failed|connection (?:refused|reset|failed)|no such host|TLS handshake|certificate verification`), MsgClientErrorNetwork},
	{regexp.MustCompile(`(?i)permission denied|access denied|forbidden|not (?:allowed|authorized)|permission[_ ]denied`), MsgClientErrorPermission},
	{regexp.MustCompile(`(?i)request (?:body |entity )?too large|payload too large|request body exceeds`), MsgClientErrorRequestTooLarge},
	{regexp.MustCompile(`(?i)not implemented|unsupported (?:operation|request|format|parameter)|not supported`), MsgClientErrorUnsupported},
	{regexp.MustCompile(`(?i)no available (?:channel|candidate)|no eligible channel|channel candidates exhausted`), MsgClientErrorNoChannel},
	{regexp.MustCompile(`(?i)invalid (?:request|parameter|JSON)|missing required|is required|must be (?:a |an )?(?:boolean|string|integer|number|JSON)|cannot unmarshal|unexpected end of JSON|invalid character`), MsgClientErrorInvalidRequest},
	{regexp.MustCompile(`(?i)\b(?:request|context) cancel(?:ed|led)\b`), MsgClientErrorCanceled},
	{regexp.MustCompile(`(?i)internal server error|internal[_ ]error`), MsgClientErrorInternal},
}

var clientErrorChineseRules = []struct {
	pattern *regexp.Regexp
	key     string
}{
	{regexp.MustCompile(`首(?:字|个|段).*(?:超时|超時)|等待.*(?:流式输出|流式輸出).*超时`), MsgClientErrorFirstOutputTimeout},
	{regexp.MustCompile(`上下文.*(?:超出|超过|超過|限制)|输入.*(?:过长|超限)|提示词.*过长`), MsgClientErrorContextLength},
	{regexp.MustCompile(`(?:余额|额度|配额).*(?:不足|用尽|耗尽|超出)|(?:超出|超过).*(?:额度|配额)`), MsgClientErrorUpstreamQuota},
	{regexp.MustCompile(`请求.*(?:频繁|频率)|速率.*限制|限流`), MsgClientErrorRateLimit},
	{regexp.MustCompile(`(?:密钥|凭证).*(?:无效|过期|失效)|(?:无效|错误)的.*(?:密钥|凭证)`), MsgClientErrorCredentials},
	{regexp.MustCompile(`模型.*(?:不存在|不可用|不支持|无权限)`), MsgClientErrorModel},
	{regexp.MustCompile(`内容.*(?:违规|安全策略|审核)|敏感词`), MsgClientErrorContentPolicy},
	{regexp.MustCompile(`负载过高|服务繁忙|服务器繁忙`), MsgClientErrorOverloaded},
	{regexp.MustCompile(`超时`), MsgClientErrorTimeout},
	{regexp.MustCompile(`连接.*(?:断开|中断|关闭)|流式.*(?:中断|断开)`), MsgClientErrorDisconnect},
	{regexp.MustCompile(`网关错误|错误的网关|上游响应无效`), MsgClientErrorGateway},
	{regexp.MustCompile(`服务.*(?:不可用|无法使用)`), MsgClientErrorUnavailable},
	{regexp.MustCompile(`权限不足|无权访问|拒绝访问`), MsgClientErrorPermission},
	{regexp.MustCompile(`参数.*(?:无效|错误|缺失)|无效.*请求|请求格式错误`), MsgClientErrorInvalidRequest},
}

var clientErrorCodeKeys = map[string]string{
	"invalid_request": MsgClientErrorInvalidRequest, "invalid_request_error": MsgClientErrorInvalidRequest,
	"bad_request_body": MsgClientErrorInvalidRequest, "read_request_body_failed": MsgClientErrorInvalidRequest,
	"convert_request_failed": MsgClientErrorInvalidRequest, "count_token_failed": MsgClientErrorInvalidRequest,
	"sensitive_words_detected": MsgClientErrorContentPolicy, "prompt_blocked": MsgClientErrorContentPolicy,
	"request_rejected": MsgClientErrorRequestRejected, "response_rejected": MsgClientErrorResponseRejected,
	"request_plugin_failed": MsgClientErrorPlugin, "violation_fee.grok.csam": MsgClientErrorContentPolicy,
	"model_price_error": MsgClientErrorPricing, "model_not_found": MsgClientErrorModel,
	"invalid_api_type": MsgClientErrorUnsupported, "json_marshal_failed": MsgClientErrorInternal,
	"do_request_failed": MsgClientErrorNetwork, "gen_relay_info_failed": MsgClientErrorInternal,
	"get_channel_failed": MsgClientErrorNoChannel, "channel_candidates_exhausted": MsgClientErrorNoChannel,
	"channel:no_available_key": MsgClientErrorNoKey, "channel:invalid_key": MsgClientErrorCredentials,
	"channel:param_override_invalid": MsgClientErrorInternal, "channel:header_override_invalid": MsgClientErrorInternal,
	"channel:model_mapped_error": MsgClientErrorModel, "channel:aws_client_error": MsgClientErrorNetwork,
	"channel:response_time_exceeded": MsgClientErrorFirstOutputTimeout,
	"read_response_body_failed":      MsgClientErrorGateway, "bad_response_status_code": MsgClientErrorGateway,
	"bad_response": MsgClientErrorGateway, "bad_response_body": MsgClientErrorGateway,
	"first_stream_output_missing": MsgClientErrorDisconnect, "empty_response": MsgRelayUpstreamNoOutput,
	"aws_invoke_error": MsgClientErrorGateway, "access_denied": MsgClientErrorPermission,
	"query_data_error": MsgClientErrorDatabase, "update_data_error": MsgClientErrorDatabase,
	"insufficient_user_quota": MsgClientErrorQuota, "pre_consume_token_quota_failed": MsgClientErrorQuota,
	"max_output_tokens": MsgClientErrorOutputLimit, "max_tokens": MsgClientErrorOutputLimit,
}

var clientErrorPlaceholder = regexp.MustCompile(`\{\{\.([A-Za-z][A-Za-z0-9_]*)\}\}`)

// ClientErrorText renders human-readable client errors in Traditional Chinese.
// Unrecognized provider diagnostics keep their original text after a Chinese explanation.
func ClientErrorText(message, code string, status int) string {
	message = common.PublicErrorText(message)
	text, requestID, hasRequestID := strings.Cut(message, " (request id: ")
	if hasRequestID {
		return clientErrorText(text, code, status) + "（請求識別碼：" + strings.TrimSuffix(requestID, ")") + "）"
	}
	return clientErrorText(message, code, status)
}

func clientErrorText(message, code string, status int) string {
	if translated := ClientMessageText(message, nil); translated != "" {
		return translated
	}
	for _, template := range clientErrorTemplates {
		matched := template.pattern.FindStringSubmatch(message)
		if matched == nil {
			continue
		}
		params := make(map[string]any)
		for i, name := range template.pattern.SubexpNames() {
			if name == "" {
				continue
			}
			value := matched[i]
			if name == "Error" {
				value = ClientErrorText(value, "", 0)
			}
			params[name] = value
		}
		return Translate(LangZhTW, template.key, params)
	}
	// A translated message can pass multiple output boundaries. Recognize
	// simplified provider errors before preserving other Chinese diagnostics.
	if strings.ContainsFunc(message, func(r rune) bool { return unicode.Is(unicode.Han, r) }) {
		for _, rule := range clientErrorChineseRules {
			if rule.pattern.MatchString(message) {
				return Translate(LangZhTW, rule.key)
			}
		}
		return message
	}
	for _, rule := range clientErrorRules {
		if rule.pattern.MatchString(message) || rule.pattern.MatchString(code) {
			return Translate(LangZhTW, rule.key)
		}
	}
	if key := clientErrorCodeKeys[strings.ToLower(code)]; key != "" {
		translated := Translate(LangZhTW, key)
		if message != "" {
			return translated + " " + Translate(LangZhTW, MsgClientErrorUnknown, map[string]any{"Error": message})
		}
		return translated
	}
	key := map[int]string{
		400: MsgClientErrorInvalidRequest, 401: MsgClientErrorPermission, 402: MsgClientErrorQuota,
		403: MsgClientErrorPermission, 408: MsgClientErrorTimeout, 413: MsgClientErrorRequestTooLarge,
		415: MsgClientErrorUnsupported, 422: MsgClientErrorInvalidRequest, 429: MsgClientErrorRateLimit,
		499: MsgClientErrorCanceled, 500: MsgClientErrorInternal, 501: MsgClientErrorUnsupported,
		502: MsgClientErrorGateway, 503: MsgClientErrorUnavailable, 504: MsgClientErrorTimeout, 524: MsgClientErrorTimeout,
	}[status]
	if key != "" {
		translated := Translate(LangZhTW, key)
		if message != "" {
			return translated + " " + Translate(LangZhTW, MsgClientErrorUnknown, map[string]any{"Error": message})
		}
		return translated
	}
	return Translate(LangZhTW, MsgClientErrorUnknown, map[string]any{"Error": message})
}

// loadClientErrorTemplates reuses existing locale messages, including their placeholders.
func loadClientErrorTemplates(messages map[string]map[string]string) {
	var keys []string
	for key := range messages[LangEn] {
		if strings.HasPrefix(key, "client_error.") || strings.HasPrefix(key, "email.") ||
			strings.HasPrefix(key, "notify.") || strings.HasPrefix(key, "channel.") || key == "user.default_token_name" {
			continue
		}
		keys = append(keys, key)
	}
	slices.Sort(keys)
	for _, key := range keys {
		for _, lang := range []string{LangEn, LangZhCN, LangZhTW} {
			source := messages[lang][key]
			var pattern strings.Builder
			pattern.WriteString(`(?s)^`)
			last := 0
			for _, match := range clientErrorPlaceholder.FindAllStringSubmatchIndex(source, -1) {
				pattern.WriteString(regexp.QuoteMeta(source[last:match[0]]))
				pattern.WriteString("(?P<" + source[match[2]:match[3]] + ">.*?)")
				last = match[1]
			}
			pattern.WriteString(regexp.QuoteMeta(source[last:]))
			pattern.WriteString(`$`)
			clientErrorTemplates = append(clientErrorTemplates, clientErrorTemplate{pattern: regexp.MustCompile(pattern.String()), key: key})
		}
	}
}
