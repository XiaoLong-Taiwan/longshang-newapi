package channel

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"strings"
	"sync"
	"time"

	hostcommon "github.com/QuantumNous/new-api/common"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/tidwall/gjson"
)

const (
	firstStreamOutputTimeout   = 30 * time.Second
	maxFirstStreamMetadata     = 1 << 20
	maxFirstStreamOutputPrefix = helper.DefaultMaxScannerBufferSize + maxFirstStreamMetadata
)

func waitsForFirstStreamOutput(info *relaycommon.RelayInfo) bool {
	if !info.IsStream {
		return false
	}
	switch info.RelayMode {
	case constant.RelayModeChatCompletions, constant.RelayModeCompletions,
		constant.RelayModeResponses, constant.RelayModeGemini:
		return true
	case constant.RelayModeUnknown:
		return info.RelayFormat == types.RelayFormatClaude // /v1/messages
	default:
		return false
	}
}

// 首字計時從 Do 開始，涵蓋回應標頭與串流前綴；逾時只會取消本次上游請求。
// 通過檢查後，回應主體負責清理上游請求及前綴。
func requestWithFirstStreamOutput(clientCtx context.Context, client *http.Client, req *http.Request, timeout time.Duration, legacyText bool) (*http.Response, error) {
	attempt, cancel := context.WithCancel(req.Context())
	stopClientCancel := context.AfterFunc(clientCtx, cancel)
	cleanup := func() {
		stopClientCancel()
		cancel()
	}
	if clientCtx.Err() != nil {
		cancel()
	}
	deadline := time.Now().Add(timeout)
	var timer *time.Timer
	if timeout > 0 {
		timer = time.AfterFunc(timeout, cancel)
	}
	resp, err := client.Do(req.WithContext(attempt))
	call := service.RelayCallFromRequest(req)
	call.GotHeaders(resp)
	var prefix []byte
	var prefixErr error
	if err == nil && resp.StatusCode == http.StatusOK {
		mediaType, _, _ := mime.ParseMediaType(resp.Header.Get("Content-Type"))
		if mediaType == "text/event-stream" {
			prefix, prefixErr = readFirstStreamOutput(attempt, resp.Body, legacyText)
			if prefixErr == nil {
				call.OutputReady()
			}
		}
	}
	// 回傳主體前先停止計時。若逾時回呼已啟動，仍可能取消同時讀到事件的請求。
	timedOut := timer != nil && (!timer.Stop() || !time.Now().Before(deadline))
	switch {
	case clientCtx.Err() != nil:
		err = types.NewError(clientCtx.Err(), types.ErrorCodeDoRequestFailed, types.ErrOptionWithSkipRetry())
	case req.Context().Err() != nil:
		err = req.Context().Err()
	case timedOut:
		err = types.NewOpenAIError(errors.New("timed out waiting for first stream output"), types.ErrorCodeChannelResponseTimeExceeded, http.StatusGatewayTimeout)
	case prefixErr != nil:
		var relayErr *types.NewAPIError
		if errors.As(prefixErr, &relayErr) {
			err = relayErr
		} else {
			err = types.NewErrorWithStatusCode(prefixErr, types.ErrorCodeFirstStreamOutputMissing, http.StatusBadGateway)
		}
	}

	var storage hostcommon.BodyStorage
	if err == nil && len(prefix) > 0 {
		// 保留已讀取的原始前綴，包含掃描器預讀的資料；若已啟用磁碟快取，可用它儲存較大的前綴。
		storage, err = hostcommon.CreateBodyStorage(prefix)
	}
	if err != nil {
		cleanup()
		if resp != nil {
			var apiErr *types.NewAPIError
			if errors.As(err, &apiErr) {
				apiErr.UpstreamStatusCode = resp.StatusCode
			}
			if resp.Body != nil {
				_ = resp.Body.Close()
			}
		}
		return nil, err
	}

	resp.Body = &firstStreamOutputBody{
		upstream: resp.Body, prefix: storage, remaining: len(prefix), cleanup: cleanup,
	}
	return resp, nil
}

// 沿用共用掃描器的逐行解析方式，分別限制中繼資料及單行大小。
// TeeReader 保留原始換行與掃描器預讀的位元組。
func readFirstStreamOutput(ctx context.Context, body io.Reader, legacyText bool) ([]byte, error) {
	var prefix bytes.Buffer
	limited := io.LimitReader(body, maxFirstStreamOutputPrefix)
	scanner := helper.NewStreamScanner(io.TeeReader(limited, &prefix), helper.DefaultMaxScannerBufferSize)
	var event string
	var metadataBytes int
	var fragments helper.SSEJSONData
	managed := service.HTTPRelayBudgetFromContext(ctx) != nil
	for scanner.Scan() {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		line := scanner.Text()
		data, hasData := strings.CutPrefix(line, "data:")
		if managed {
			data, hasData = fragments.Data(line)
		}
		if hasData {
			data = strings.TrimSpace(data)
			if startupErr := FirstStreamFrameError(event, data); startupErr != nil {
				return nil, startupErr
			}
			if managed && data != "" {
				if startupErr := service.HTTPRelayPayloadError(event, data); startupErr != nil {
					return nil, startupErr
				}
			}
			if managed && data == "[DONE]" {
				return nil, errors.New("upstream stream ended before output")
			}
			if releasesFirstStreamOutput(event, data) || (legacyText && event != "ping" && data != "" && (!strings.HasPrefix(data, "{") || !gjson.Valid(data))) {
				return prefix.Bytes(), nil
			}
		} else if name, ok := strings.CutPrefix(line, "event:"); ok {
			event = strings.TrimSpace(name)
		} else if line == "" {
			event = ""
		} else if managed && strings.TrimSpace(line) == "[DONE]" {
			return nil, errors.New("upstream stream ended before output")
		} else if strings.TrimSpace(line) == "[DONE]" || (legacyText && strings.HasPrefix(line, "meta:")) {
			return prefix.Bytes(), nil
		}
		// 中繼資料上限包含換行，按 CRLF 的兩個位元組計算。
		metadataBytes += len(line) + 2
		if metadataBytes > maxFirstStreamMetadata {
			return nil, errors.New("upstream stream metadata exceeds first output buffer limit")
		}
	}
	if err := scanner.Err(); err != nil {
		return nil, fmt.Errorf("reading upstream stream prefix: %w", err)
	}
	return nil, errors.New("upstream stream ended before output or terminal event")
}

type firstStreamOutputBody struct {
	upstream  io.ReadCloser
	prefixMu  sync.Mutex
	prefix    hostcommon.BodyStorage
	remaining int // Only the reader updates this. Close may run concurrently.
	cleanup   func()
	close     sync.Once
	err       error
}

func (b *firstStreamOutputBody) Read(p []byte) (int, error) {
	if b.remaining == 0 {
		return b.upstream.Read(p)
	}
	b.prefixMu.Lock()
	defer b.prefixMu.Unlock()
	if b.prefix == nil {
		return 0, http.ErrBodyReadAfterClose
	}
	n, err := b.prefix.Read(p)
	b.remaining -= n
	if b.remaining == 0 {
		// Release the backing buffer or cache file on the last byte, even
		// when the scanner pauses before asking for the next upstream chunk.
		_ = b.prefix.Close()
		b.prefix = nil
		if err == io.EOF {
			err = nil
		}
	} else if err == io.EOF {
		err = io.ErrUnexpectedEOF
	}
	return n, err
}

func (b *firstStreamOutputBody) Close() error {
	b.close.Do(func() {
		b.cleanup()
		b.err = b.upstream.Close()
		b.prefixMu.Lock()
		defer b.prefixMu.Unlock()
		if b.prefix != nil {
			_ = b.prefix.Close()
			b.prefix = nil
		}
	})
	return b.err
}

// FirstStreamFrameError classifies upstream startup errors before output is released.
func FirstStreamFrameError(event, data string) *types.NewAPIError {
	if service.IsUpstreamStreamDisconnectPayload(event, data) {
		status := http.StatusBadGateway
		if payloadErr := service.HTTPRelayPayloadError(event, data); payloadErr != nil && payloadErr.StatusCode == 499 {
			status = payloadErr.StatusCode
		}
		return types.NewErrorWithStatusCode(errors.New("upstream stream disconnected before output"), types.ErrorCodeFirstStreamOutputMissing, status)
	}
	chunk := gjson.Parse(data)
	if kind := chunk.Get("type").Str; kind != "" {
		event = kind
	}
	paths := []string{"error.message", "error", "error_msg", "response.error.message"}
	switch event {
	case "error", "response.error", "response.failed", "response.incomplete":
		paths = append(paths, "message")
	}
	for _, path := range paths {
		if service.IsUpstreamFirstStreamTimeoutMessage(chunk.Get(path).Str) {
			return types.NewErrorWithStatusCode(errors.New("upstream timed out waiting for first stream output"), types.ErrorCodeChannelResponseTimeExceeded, http.StatusGatewayTimeout)
		}
	}
	if event == "error" && !chunk.IsObject() && service.IsUpstreamFirstStreamTimeoutMessage(data) {
		return types.NewErrorWithStatusCode(errors.New("upstream timed out waiting for first stream output"), types.ErrorCodeChannelResponseTimeExceeded, http.StatusGatewayTimeout)
	}
	return nil
}

func releasesFirstStreamOutput(event, data string) bool {
	if data == "[DONE]" {
		return true
	}
	if data == "" {
		return false
	}
	if event == "error" {
		return true
	}
	if data[0] != '{' || !gjson.Valid(data) {
		return false
	}
	chunk := gjson.Parse(data)
	if hasStreamPayload(chunk, "error", "error_msg") {
		return true
	}
	if kind := chunk.Get("type").Str; kind != "" {
		event = kind
	}
	switch event {
	case "ping", "message_start", "content_block_stop", "response.created", "response.in_progress":
		return false
	case "error", "message_stop", "response.completed", "response.done", "response.failed", "response.incomplete", "response.cancelled",
		"conversation.chat.completed", "conversation.chat.failed", "stream-end":
		return true
	case "message_delta":
		return hasStreamPayload(chunk, "delta.stop_reason")
	case "content_block_delta":
		return hasStreamPayload(chunk, "delta.text", "delta.thinking", "delta.partial_json", "delta.signature", "delta.content", "delta.data")
	case "content_block_start":
		return hasStreamPayload(chunk, "content_block.name", "content_block.input", "content_block.text", "content_block.thinking",
			"content_block.data", "content_block.source", "content_block.content")
	case "response.output_item.added", "response.output_item.done":
		item := chunk.Get("item")
		switch item.Get("type").Str {
		case "function_call", "custom_tool_call", "mcp_call":
			return hasStreamPayload(item, "name", "arguments", "input")
		case "web_search_call", "file_search_call", "code_interpreter_call", "computer_call", "mcp_list_tools":
			return event == "response.output_item.done" || hasStreamPayload(item, "action", "code", "results")
		}
		for _, path := range []string{"content", "summary"} {
			for _, part := range item.Get(path).Array() {
				if hasStreamPayload(part, "text", "refusal", "audio", "image_url") {
					return true
				}
			}
		}
		return hasStreamPayload(item, "encrypted_content", "result", "output")
	case "response.content_part.added", "response.content_part.done", "response.reasoning_summary_part.added", "response.reasoning_summary_part.done":
		return hasStreamPayload(chunk, "part.text", "part.refusal", "part.audio", "part.image_url")
	case "response.image_generation_call.partial_image":
		return hasStreamPayload(chunk, "partial_image_b64")
	case "conversation.message.delta":
		return hasStreamPayload(chunk, "content")
	}
	if strings.HasPrefix(event, "response.") && strings.HasSuffix(event, ".delta") {
		return hasStreamPayload(chunk, "delta")
	}
	if strings.HasPrefix(event, "response.") && strings.HasSuffix(event, ".done") {
		return hasStreamPayload(chunk, "text", "refusal", "arguments", "input", "transcript", "audio", "output")
	}
	for _, choice := range chunk.Get("choices").Array() {
		if hasStreamPayload(choice, "finish_reason", "text", "delta.content", "delta.reasoning_content", "delta.reasoning",
			"delta.reasoning_details", "delta.refusal", "delta.tool_calls", "delta.function_call", "delta.audio", "delta.annotations", "delta.images") {
			return true
		}
	}
	for _, candidate := range chunk.Get("candidates").Array() {
		if reason := candidate.Get("finishReason").Str; reason != "" && reason != "FINISH_REASON_UNSPECIFIED" {
			return true
		}
		for _, part := range candidate.Get("content.parts").Array() {
			if hasStreamPayload(part, "text", "thoughtSignature", "functionCall", "functionResponse", "inlineData.data", "fileData.fileUri",
				"executableCode.code", "codeExecutionResult.output") {
				return true
			}
		}
	}
	if reason := chunk.Get("promptFeedback.blockReason").Str; reason != "" && reason != "BLOCK_REASON_UNSPECIFIED" {
		return true
	}
	// Native chat adaptors also accept these legacy upstream event shapes.
	for _, choice := range chunk.Get("Choices").Array() {
		if hasStreamPayload(choice, "Delta.Content", "FinishReason") {
			return true
		}
	}
	switch chunk.Get("event").Str {
	case "message_end", "workflow_finished", "error":
		return true
	}
	return hasStreamPayload(chunk, "result", "text", "answer", "Error.Message") || chunk.Get("is_end").Bool() || chunk.Get("is_finished").Bool()
}

func hasStreamPayload(chunk gjson.Result, paths ...string) bool {
	for _, path := range paths {
		value := chunk.Get(path)
		switch value.Type {
		case gjson.String:
			if strings.TrimSpace(value.Str) != "" {
				return true
			}
		case gjson.JSON:
			if len(value.Raw) >= 2 && strings.TrimSpace(value.Raw[1:len(value.Raw)-1]) != "" {
				return true
			}
		}
	}
	return false
}
