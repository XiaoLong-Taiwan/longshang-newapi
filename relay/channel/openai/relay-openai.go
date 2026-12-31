package openai

import (
	"fmt"
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/relay/channel/openrouter"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/tokenkit"

	"github.com/MoeForge/moego/ojson"
	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
)

func sendStreamData(c *gin.Context, info *relaycommon.RelayInfo, data string, forceFormat bool, thinkToContent bool) error {
	if data == "" {
		return nil
	}

	if !forceFormat && !thinkToContent {
		return helper.StringData(c, data)
	}

	var lastStreamResponse dto.ChatCompletionsStreamResponse
	if err := common.UnmarshalJsonStr(data, &lastStreamResponse); err != nil {
		return err
	}

	if !thinkToContent {
		return helper.ObjectData(c, lastStreamResponse)
	}

	hasThinkingContent := false
	hasContent := false
	var thinkingContent strings.Builder
	for _, choice := range lastStreamResponse.Choices {
		if len(choice.Delta.GetReasoningContent()) > 0 {
			hasThinkingContent = true
			thinkingContent.WriteString(choice.Delta.GetReasoningContent())
		}
		if len(choice.Delta.GetContentString()) > 0 {
			hasContent = true
		}
	}

	// Handle think to content conversion
	if info.ThinkingContentInfo.IsFirstThinkingContent {
		if hasThinkingContent {
			response := lastStreamResponse.Copy()
			for i := range response.Choices {
				// send `think` tag with thinking content
				response.Choices[i].Delta.SetContentString("<think>\n" + thinkingContent.String())
				response.Choices[i].Delta.ReasoningContent = nil
				response.Choices[i].Delta.Reasoning = nil
			}
			info.ThinkingContentInfo.IsFirstThinkingContent = false
			info.ThinkingContentInfo.HasSentThinkingContent = true
			return helper.ObjectData(c, response)
		}
	}

	if lastStreamResponse.Choices == nil || len(lastStreamResponse.Choices) == 0 {
		return helper.ObjectData(c, lastStreamResponse)
	}

	// Process each choice
	for i, choice := range lastStreamResponse.Choices {
		// Handle transition from thinking to content
		// only send `</think>` tag when previous thinking content has been sent
		if hasContent && !info.ThinkingContentInfo.SendLastThinkingContent && info.ThinkingContentInfo.HasSentThinkingContent {
			response := lastStreamResponse.Copy()
			for j := range response.Choices {
				response.Choices[j].Delta.SetContentString("\n</think>\n")
				response.Choices[j].Delta.ReasoningContent = nil
				response.Choices[j].Delta.Reasoning = nil
			}
			info.ThinkingContentInfo.SendLastThinkingContent = true
			helper.ObjectData(c, response)
		}

		// Convert reasoning content to regular content if any
		if len(choice.Delta.GetReasoningContent()) > 0 {
			lastStreamResponse.Choices[i].Delta.SetContentString(choice.Delta.GetReasoningContent())
			lastStreamResponse.Choices[i].Delta.ReasoningContent = nil
			lastStreamResponse.Choices[i].Delta.Reasoning = nil
		} else if !hasThinkingContent && !hasContent {
			// flush thinking content
			lastStreamResponse.Choices[i].Delta.ReasoningContent = nil
			lastStreamResponse.Choices[i].Delta.Reasoning = nil
		}
	}

	return helper.ObjectData(c, lastStreamResponse)
}

func OaiStreamHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	if resp == nil || resp.Body == nil {
		logger.LogError(c, common.LogText("invalid response or response body"))
		return nil, types.NewOpenAIError(fmt.Errorf("invalid response"), types.ErrorCodeBadResponse, http.StatusInternalServerError)
	}

	defer service.CloseResponseBodyGracefully(resp)

	model := info.UpstreamModelName
	var responseId string
	var createAt int64 = 0
	var systemFingerprint string
	var containStreamUsage bool
	var observed openAIStreamUsage
	var usage = &dto.Usage{}
	var lastStreamData string
	var secondLastStreamData string // 保留倒数第二个stream data；部分兼容网关把完整usage放在倒数第二个事件
	managed := service.HTTPRelayBudgetFromRequest(c.Request) != nil
	managedOpenAI := managed && info.RelayFormat == types.RelayFormatOpenAI
	flushText := managedOpenAI && info.RelayMode == relayconstant.RelayModeChatCompletions &&
		!info.ChannelSetting.ForceFormat && !info.ChannelSetting.ThinkingToContent
	var streamErr *types.NewAPIError
	hasOutput := false
	var pendingFrames []string
	pendingBytes := 0
	var pendingTools chatStreamToolArguments
	lastSent := false

	helper.StreamScannerHandler(c, resp, info, func(data string, sr *helper.StreamResult) {
		if managed {
			streamErr = service.HTTPRelayPayloadError("", data)
			if streamErr == nil && !gjson.Valid(data) {
				streamErr = types.NewErrorWithStatusCode(fmt.Errorf("invalid upstream stream frame"), types.ErrorCodeBadResponseBody, http.StatusBadGateway)
			}
			if streamErr != nil {
				sr.Stop(streamErr)
				return
			}
			hasOutput = hasOutput || hasOpenAIStreamOutput(data)
		}
		if lastStreamData != "" && !lastSent {
			if managedOpenAI &&
				(len(pendingTools) > 0 || !helper.StreamResponseStarted(c) && !hasOpenAIStreamOutput(lastStreamData)) {
				pendingBytes += len(lastStreamData)
				if pendingBytes > 1<<20 {
					streamErr = types.NewErrorWithStatusCode(fmt.Errorf("upstream stream prefix exceeds relay buffer limit"), types.ErrorCodeBadResponseBody, http.StatusBadGateway)
					sr.Stop(streamErr)
					return
				}
				pendingFrames = append(pendingFrames, lastStreamData)
			} else {
				for _, frame := range pendingFrames {
					sr.Error(HandleStreamFormat(c, info, frame, info.ChannelSetting.ForceFormat, info.ChannelSetting.ThinkingToContent))
				}
				pendingFrames, pendingBytes = nil, 0
				sr.Error(HandleStreamFormat(c, info, lastStreamData, info.ChannelSetting.ForceFormat, info.ChannelSetting.ThinkingToContent))
			}
		}
		if len(data) > 0 {
			plainText := flushText && len(pendingTools) == 0 && isPlainChatTextChunk(data)
			if managedOpenAI && !plainText && !pendingTools.observe(data) {
				streamErr = types.NewErrorWithStatusCode(fmt.Errorf("invalid upstream tool arguments"), types.ErrorCodeBadResponseBody, http.StatusBadGateway)
				sr.Stop(streamErr)
				return
			}
			// Keep the two usage candidates independently of delivery. A text
			// chunk may also be the last event before [DONE].
			if lastStreamData != "" {
				secondLastStreamData = lastStreamData
			}

			lastStreamData = data
			lastSent = false
			if plainText || managedOpenAI && len(pendingTools) == 0 &&
				!helper.StreamResponseStarted(c) && hasOpenAIStreamOutput(data) {
				for _, frame := range pendingFrames {
					sr.Error(HandleStreamFormat(c, info, frame, info.ChannelSetting.ForceFormat, info.ChannelSetting.ThinkingToContent))
				}
				pendingFrames, pendingBytes = nil, 0
				sr.Error(HandleStreamFormat(c, info, data, info.ChannelSetting.ForceFormat, info.ChannelSetting.ThinkingToContent))
				lastSent = true
			}
			if err := observed.observe(info, data); err != nil {
				logger.LogError(c, common.LogText("error processing stream token data: %s", err.Error()))
				sr.Error(err)
			}
		}
	}, helper.WithFirstResponsePredicate(hasOpenAIStreamOutput))

	info.StreamStatus.RequireTerminal()
	if managed {
		switch {
		case streamErr != nil:
		case info.StreamStatus.EndReason != relaycommon.StreamEndReasonDone:
			streamErr = helper.HTTPStreamFailure(c, info)
			if streamErr == nil {
				streamErr = types.NewErrorWithStatusCode(fmt.Errorf("upstream stream ended without [DONE]"), types.ErrorCodeFirstStreamOutputMissing, http.StatusBadGateway)
			}
		case !hasOutput && !info.PerformanceBusinessRejection:
			streamErr = types.NewErrorWithStatusCode(fmt.Errorf("upstream stream contained no result"), types.ErrorCodeEmptyResponse, http.StatusBadGateway)
		case !pendingTools.valid():
			streamErr = types.NewErrorWithStatusCode(fmt.Errorf("incomplete upstream tool arguments"), types.ErrorCodeBadResponseBody, http.StatusBadGateway)
		default:
			info.StreamStatus.MarkCompleted()
			streamErr = helper.HTTPStreamFailure(c, info)
		}
		if streamErr != nil {
			if !helper.StreamResponseStarted(c) {
				return nil, streamErr
			}
			info.StreamStatus.MarkFailed(string(streamErr.GetErrorCode()), "", streamErr.StatusCode)
		}
	}
	// The last chunk is held for usage processing but may already contain generated output.
	if err := helper.StreamReadErrorBeforeOutput(c, info); err != nil && !hasOpenAIStreamOutput(lastStreamData) {
		return nil, err
	}

	// 处理最后的响应
	shouldSendLastResp := true
	if err := handleLastResponse(lastStreamData, &responseId, &createAt, &systemFingerprint, &model, &usage,
		&containStreamUsage, info, &shouldSendLastResp); err != nil {
		logger.LogError(c, common.LogText("error handling last response: %s, lastStreamData: [%s]", err.Error(), lastStreamData))
	}

	// 部分兼容网关把完整的累计usage附在倒数第二个事件上，随后发送一个空的最后事件。
	// 仅当最后一个事件没有有效usage时，回退到倒数第二个事件的完整快照。
	usageFrame := lastStreamData
	if !containStreamUsage && secondLastStreamData != "" {
		var streamResp struct {
			Usage *dto.Usage `json:"usage"`
		}
		err := common.Unmarshal([]byte(secondLastStreamData), &streamResp)
		if err == nil && streamResp.Usage != nil &&
			streamResp.Usage.PromptTokens > 0 &&
			(streamResp.Usage.CompletionTokens > 0 || streamResp.Usage.TotalTokens > 0) {
			usage = dto.MergeUsageNonZero(usage, streamResp.Usage)
			containStreamUsage = true
			usageFrame = secondLastStreamData

			if common.DebugEnabled {
				logger.LogDebug(c, "usage extracted from second last SSE: PromptTokens=%d, CompletionTokens=%d, TotalTokens=%d, InputTokens=%d, OutputTokens=%d",
					usage.PromptTokens, usage.CompletionTokens, usage.TotalTokens,
					usage.InputTokens, usage.OutputTokens)
			}
		}
	}

	if info.RelayFormat == types.RelayFormatOpenAI && streamErr == nil {
		for _, frame := range pendingFrames {
			_ = HandleStreamFormat(c, info, frame, info.ChannelSetting.ForceFormat, info.ChannelSetting.ThinkingToContent)
		}
		if shouldSendLastResp && !lastSent {
			_ = sendStreamData(c, info, lastStreamData, info.ChannelSetting.ForceFormat, info.ChannelSetting.ThinkingToContent)
		}
	}

	if !containStreamUsage {
		usage = service.ResponseText2Usage(c, observed.text.String(), info.UpstreamModelName, info.GetEstimatePromptTokens())
		usage.CompletionTokens += observed.toolCount * 7
	}

	applyUsagePostProcessing(info, usage, common.StringToByteSlice(usageFrame))

	for _, name := range observed.functionNames {
		info.CountBillableToolCall(dto.BuildInCallFunctionCall, name)
	}

	if streamErr == nil {
		HandleFinalResponse(c, info, lastStreamData, responseId, createAt, model, systemFingerprint, usage, containStreamUsage)
	}

	return usage, nil
}

// Only a single, non-terminal content delta can bypass tool buffering.
// Unknown fields and mixed events follow the usual lookahead path.
func isPlainChatTextChunk(data string) bool {
	var choices, choice, delta gjson.Result
	ok := true
	gjson.Parse(data).ForEach(func(key, value gjson.Result) bool {
		switch key.Str {
		case "id", "model", "created", "system_fingerprint", "service_tier":
		case "object":
			ok = value.Str == "chat.completion.chunk"
		case "usage":
			ok = value.Type == gjson.Null
		case "choices":
			ok = !choices.Exists() && value.IsArray()
			choices = value
		default:
			ok = false
		}
		return ok
	})
	if !ok || !choices.Exists() {
		return false
	}
	choices.ForEach(func(_, value gjson.Result) bool {
		ok = !choice.Exists() && value.IsObject()
		choice = value
		return ok
	})
	if !ok || !choice.Exists() {
		return false
	}
	choice.ForEach(func(key, value gjson.Result) bool {
		switch key.Str {
		case "index":
		case "finish_reason", "logprobs":
			ok = value.Type == gjson.Null
		case "delta":
			ok = !delta.Exists() && value.IsObject()
			delta = value
		default:
			ok = false
		}
		return ok
	})
	if !ok || !delta.Exists() {
		return false
	}
	hasText := false
	delta.ForEach(func(key, value gjson.Result) bool {
		hasText = !hasText && key.Str == "content" && value.Type == gjson.String && value.Str != ""
		return hasText
	})
	return hasText
}

type chatStreamToolArguments map[[2]int64]*strings.Builder

func (tools *chatStreamToolArguments) observe(data string) bool {
	// Most deltas contain neither kind of call. Escaped field names must
	// still reach the structural parser before any pending frame is emitted.
	if !strings.Contains(data, "tool_calls") && !strings.Contains(data, "function_call") && !strings.Contains(data, `\u`) {
		return true
	}
	for _, choice := range gjson.Get(data, "choices").Array() {
		delta := choice.Get("delta")
		choiceIndex := choice.Get("index").Int()
		if legacy := delta.Get("function_call"); legacy.IsObject() {
			if !tools.append([2]int64{choiceIndex, -1}, legacy.Get("arguments")) {
				return false
			}
		}
		for pos, tool := range delta.Get("tool_calls").Array() {
			if function := tool.Get("function"); function.IsObject() {
				index := int64(pos)
				if value := tool.Get("index"); value.Exists() {
					index = value.Int()
				}
				if !tools.append([2]int64{choiceIndex, index}, function.Get("arguments")) {
					return false
				}
			}
		}
	}
	return true
}

func (tools *chatStreamToolArguments) append(index [2]int64, value gjson.Result) bool {
	if *tools == nil {
		*tools = make(chatStreamToolArguments)
	}
	args := (*tools)[index]
	if args == nil {
		if len(*tools) >= 128 {
			return false
		}
		args = &strings.Builder{}
		(*tools)[index] = args
	}
	if !value.Exists() || value.Type == gjson.Null {
		return true
	}
	if value.Type != gjson.String || len(value.Str) > (1<<20)-args.Len() {
		return false
	}
	args.WriteString(value.Str)
	return true
}

func (tools chatStreamToolArguments) valid() bool {
	for _, args := range tools {
		if !gjson.Valid(args.String()) || !gjson.Parse(args.String()).IsObject() {
			return false
		}
	}
	return true
}

func OpenaiHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	defer service.CloseResponseBodyGracefully(resp)

	var simpleResponse dto.OpenAITextResponse
	responseBody, err := service.ReadRelayResponseBody(resp.Body)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeReadResponseBodyFailed, http.StatusInternalServerError)
	}
	logger.LogDebug(c, "upstream response body: %s", responseBody)
	// Unmarshal to simpleResponse
	if info.ChannelType == constant.ChannelTypeOpenRouter && info.ChannelOtherSettings.IsOpenRouterEnterprise() {
		// 尝试解析为 openrouter enterprise
		var enterpriseResponse openrouter.OpenRouterEnterpriseResponse
		err = common.Unmarshal(responseBody, &enterpriseResponse)
		if err != nil {
			return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
		}
		if enterpriseResponse.Success {
			responseBody = enterpriseResponse.Data
		} else {
			logger.LogError(c, common.LogText("openrouter enterprise response success=false, data: %s", enterpriseResponse.Data))
			return nil, types.NewOpenAIError(fmt.Errorf("openrouter response success=false"), types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
		}
	}

	err = common.Unmarshal(responseBody, &simpleResponse)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}
	if service.HTTPRelayBudgetFromRequest(c.Request) != nil {
		if payloadErr := service.HTTPRelayPayloadErrorBytes(responseBody); payloadErr != nil {
			return nil, payloadErr
		}
		if len(simpleResponse.Choices) == 0 && !gjson.GetBytes(responseBody, "data.0").Exists() && !gjson.GetBytes(responseBody, "results.0").Exists() {
			return nil, types.NewErrorWithStatusCode(fmt.Errorf("upstream response contained no result"), types.ErrorCodeEmptyResponse, http.StatusBadGateway)
		}
	}

	if oaiError := simpleResponse.GetOpenAIError(); oaiError != nil && oaiError.Type != "" {
		return nil, types.WithOpenAIError(*oaiError, resp.StatusCode)
	}

	info.ObserveResponseModel(simpleResponse.Model)
	for _, choice := range simpleResponse.Choices {
		if choice.FinishReason == constant.FinishReasonContentFilter {
			info.PerformanceBusinessRejection = true
			common.SetContextKey(c, constant.ContextKeyAdminRejectReason, "openai_finish_reason=content_filter")
			break
		}
	}

	for _, choice := range simpleResponse.Choices {
		for _, tc := range choice.Message.ParseToolCalls() {
			info.CountBillableToolCall(dto.BuildInCallFunctionCall, tc.Function.Name)
		}
	}
	info.ApplyVendorToolUsage(responseBody)

	forceFormat := false
	if info.ChannelSetting.ForceFormat {
		forceFormat = true
	}

	usageModified := false
	if simpleResponse.Usage.PromptTokens == 0 {
		completionTokens := simpleResponse.Usage.CompletionTokens
		if completionTokens == 0 {
			for _, choice := range simpleResponse.Choices {
				ctkm := tokenkit.Count(info.UpstreamModelName, choice.Message.StringContent()+choice.Message.GetReasoningContent())
				completionTokens += ctkm
			}
		}
		fallbackUsage := &dto.Usage{
			PromptTokens:     info.GetEstimatePromptTokens(),
			CompletionTokens: completionTokens,
			TotalTokens:      info.GetEstimatePromptTokens() + completionTokens,
		}
		simpleResponse.Usage = *fallbackUsage
		usageModified = true
	}

	applyUsagePostProcessing(info, &simpleResponse.Usage, responseBody)

	switch info.RelayFormat {
	case types.RelayFormatOpenAI:
		if usageModified {
			usageJSON, err := common.Marshal(simpleResponse.Usage)
			if err != nil {
				return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
			}
			responseBody, err = ojson.SetRawBytes(responseBody, "usage", usageJSON)
			if err != nil {
				return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
			}
		}
		if forceFormat {
			responseBody, err = common.Marshal(simpleResponse)
			if err != nil {
				return nil, types.NewError(err, types.ErrorCodeBadResponseBody)
			}
		} else {
			break
		}
	case types.RelayFormatClaude:
		convertResult, err := service.ConvertResponse(c, info, types.RelayFormatClaude, &simpleResponse)
		if err != nil {
			return nil, types.NewError(err, types.ErrorCodeBadResponseBody)
		}
		claudeRespStr, err := common.Marshal(convertResult.Value)
		if err != nil {
			return nil, types.NewError(err, types.ErrorCodeBadResponseBody)
		}
		responseBody = claudeRespStr
	case types.RelayFormatGemini:
		convertResult, err := service.ConvertResponse(c, info, types.RelayFormatGemini, &simpleResponse)
		if err != nil {
			return nil, types.NewError(err, types.ErrorCodeBadResponseBody)
		}
		geminiRespStr, err := common.Marshal(convertResult.Value)
		if err != nil {
			return nil, types.NewError(err, types.ErrorCodeBadResponseBody)
		}
		responseBody = geminiRespStr
	}

	service.IOCopyBytesGracefully(c, resp, responseBody)

	return &simpleResponse.Usage, nil
}
