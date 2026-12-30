package channel

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDoRequestReturnsUpstreamRedirectWithoutFollowing(t *testing.T) {
	service.InitHttpClient()
	gin.SetMode(gin.TestMode)
	sharedClient := service.GetHttpClient()
	require.NotNil(t, sharedClient)
	require.NotNil(t, sharedClient.CheckRedirect)
	originalRedirectPolicy := reflect.ValueOf(sharedClient.CheckRedirect).Pointer()

	var targetRequests atomic.Int32
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		targetRequests.Add(1)
		w.WriteHeader(http.StatusTeapot)
	}))
	defer target.Close()

	const responseBody = "redirect response"
	tests := []int{
		http.StatusMovedPermanently,
		http.StatusFound,
		http.StatusSeeOther,
		http.StatusTemporaryRedirect,
		http.StatusPermanentRedirect,
	}

	for _, statusCode := range tests {
		t.Run(http.StatusText(statusCode), func(t *testing.T) {
			targetRequests.Store(0)
			var sourceRequests atomic.Int32
			type sourceResult struct {
				body []byte
				err  error
			}
			sourceResultCh := make(chan sourceResult, 1)
			source := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				sourceRequests.Add(1)
				body, err := io.ReadAll(r.Body)
				sourceResultCh <- sourceResult{body: body, err: err}
				w.Header().Set("Location", target.URL+"/redirect-target")
				w.WriteHeader(statusCode)
				_, _ = io.WriteString(w, responseBody)
			}))
			defer source.Close()

			recorder := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(recorder)
			ctx.Request = httptest.NewRequest(http.MethodPost, "/relay", nil)

			req, err := http.NewRequest(http.MethodPost, source.URL, bytes.NewReader([]byte("request body")))
			require.NoError(t, err)
			info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{}}

			resp, err := doRequest(ctx, req, info)
			require.NoError(t, err)
			defer resp.Body.Close()
			body, err := io.ReadAll(resp.Body)
			require.NoError(t, err)
			gotSource := <-sourceResultCh
			require.NoError(t, gotSource.err)

			assert.Equal(t, statusCode, resp.StatusCode)
			assert.Equal(t, target.URL+"/redirect-target", resp.Header.Get("Location"))
			assert.Equal(t, responseBody, string(body))
			assert.Equal(t, []byte("request body"), gotSource.body)
			assert.EqualValues(t, 1, sourceRequests.Load())
			assert.Zero(t, targetRequests.Load())
		})
	}

	assert.Equal(t, originalRedirectPolicy, reflect.ValueOf(sharedClient.CheckRedirect).Pointer(), "the cached client must not be mutated")
}

func TestFirstStreamOutputTimeoutLeavesDownstreamAndNextAttemptUsable(t *testing.T) {
	service.InitHttpClient()
	settings := operation_setting.GetGeneralSetting()
	oldSettings := *settings
	t.Cleanup(func() { *settings = oldSettings })
	settings.PingIntervalEnabled = true
	settings.PingIntervalSeconds = 1
	const successfulStream = ": upstream heartbeat\r\n\r\ndata: {\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}\r\n\r\ndata: {\"choices\":[{\"delta\":{\"content\":\"hello\"}}]}\n\ndata: [DONE]\n\n"
	success := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
		_, _ = io.WriteString(w, successfulStream)
	}))
	defer success.Close()

	for _, tc := range []struct{ name, prefix string }{
		{name: "waiting for headers"},
		{name: "metadata and heartbeat", prefix: ": keepalive\n\ndata: {\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}\n\ndata: {\"choices\":[],\"usage\":{\"total_tokens\":17}}\n\n"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			upstreamCanceled := make(chan struct{})
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				defer close(upstreamCanceled)
				if tc.prefix == "" {
					<-r.Context().Done()
					return
				}
				w.Header().Set("Content-Type", "text/event-stream")
				_, _ = io.WriteString(w, tc.prefix)
				w.(http.Flusher).Flush()
				ticker := time.NewTicker(50 * time.Millisecond)
				defer ticker.Stop()
				for {
					select {
					case <-r.Context().Done():
						return
					case <-ticker.C:
						_, _ = io.WriteString(w, ": keepalive\n\n")
						w.(http.Flusher).Flush()
					}
				}
			}))
			defer upstream.Close()

			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
			info := &relaycommon.RelayInfo{IsStream: true, RelayMode: constant.RelayModeChatCompletions, ChannelMeta: &relaycommon.ChannelMeta{}}
			req, err := http.NewRequest(http.MethodPost, upstream.URL, nil)
			require.NoError(t, err)
			timeout := 200 * time.Millisecond
			if tc.prefix != "" {
				timeout = 2200 * time.Millisecond // allow the configured downstream heartbeat to fire if enabled
			}
			stopKeepAlive := helper.StartStreamKeepAlive(c, 100*time.Millisecond)
			resp, err := sendRequest(c, req, info, timeout)
			require.Nil(t, resp)
			require.Error(t, err)
			relayErr := types.NewOpenAIError(err, types.ErrorCodeDoRequestFailed, http.StatusInternalServerError)
			require.Equal(t, http.StatusGatewayTimeout, relayErr.StatusCode)
			assert.Equal(t, types.ErrorCodeChannelResponseTimeExceeded, relayErr.GetErrorCode())
			assert.Equal(t, "retry", service.DecideRelayRetry(c, relayErr, 1).Action)
			assert.True(t, c.Writer.Written())
			assert.False(t, helper.StreamResponseStarted(c))
			assert.NoError(t, c.Request.Context().Err())
			select {
			case <-upstreamCanceled:
			case <-time.After(2 * time.Second):
				t.Fatal("upstream request was not canceled")
			}

			req, err = http.NewRequest(http.MethodPost, success.URL, nil)
			require.NoError(t, err)
			resp, err = doRequest(c, req, info)
			require.NoError(t, err)
			stopKeepAlive()
			defer resp.Body.Close()
			body, err := io.ReadAll(resp.Body)
			require.NoError(t, err)
			assert.Equal(t, successfulStream, string(body))
		})
	}
}

func TestFirstStreamOutputClientCancellationDoesNotRetry(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, ": waiting\n\n")
		w.(http.Flusher).Flush()
		cancel()
		<-r.Context().Done()
	}))
	defer upstream.Close()
	req, err := http.NewRequest(http.MethodPost, upstream.URL, nil)
	require.NoError(t, err)
	resp, err := requestWithFirstStreamOutput(ctx, upstream.Client(), req, time.Minute, false)
	require.Nil(t, resp)
	require.ErrorIs(t, err, context.Canceled)
	assert.True(t, types.IsSkipRetryError(types.NewOpenAIError(err, types.ErrorCodeDoRequestFailed, http.StatusInternalServerError)))
}

func TestFirstStreamOutputUpstreamCancellationIsRetryable(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	defer upstream.Close()
	ctx, cancel := context.WithCancel(context.Background())
	req, err := http.NewRequest(http.MethodPost, upstream.URL, nil)
	require.NoError(t, err)
	req = req.WithContext(ctx)
	info := &relaycommon.RelayInfo{IsStream: true, RelayMode: constant.RelayModeChatCompletions, ChannelMeta: &relaycommon.ChannelMeta{}}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	cancel()

	for _, timeout := range []time.Duration{0, time.Second} {
		_, err = sendRequest(c, req, info, timeout)
		require.ErrorIs(t, err, context.Canceled)
		relayErr, ok := err.(*types.NewAPIError)
		require.True(t, ok)
		assert.Equal(t, http.StatusBadGateway, relayErr.StatusCode)
		assert.False(t, types.IsSkipRetryError(relayErr))
		_, retry := service.DecideStreamFailover(c, relayErr)
		assert.True(t, retry)
	}
}

func TestFirstStreamOutputBodyCloseCancelsUpstream(t *testing.T) {
	upstreamCanceled := make(chan struct{})
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer close(upstreamCanceled)
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, "data: {\"choices\":[{\"delta\":{\"content\":\"hello\"}}]}\n\n")
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	}))
	defer upstream.Close()
	req, err := http.NewRequest(http.MethodPost, upstream.URL, nil)
	require.NoError(t, err)
	resp, err := requestWithFirstStreamOutput(req.Context(), upstream.Client(), req, time.Second, false)
	require.NoError(t, err)
	require.NoError(t, resp.Body.Close())
	select {
	case <-upstreamCanceled:
	case <-time.After(time.Second):
		t.Fatal("closing the replayable response body did not cancel the upstream")
	}
}

func TestFirstStreamOutputPreservesResponseAfterGate(t *testing.T) {
	for _, tc := range []struct {
		name, mediaType, prefix string
		status                  int
	}{
		{name: "valid output", mediaType: "text/event-stream", status: 200, prefix: "data: {\"choices\":[{\"delta\":{\"content\":\"hello\"}}]}\n\n"},
		{name: "valid terminal without output", mediaType: "text/event-stream", status: 200, prefix: "data: [DONE]\n\n"},
		{name: "JSON bypasses gate", mediaType: "application/json", status: 200, prefix: `{"message":"hello"}`},
		{name: "502 uses status policy", mediaType: "text/event-stream", status: 502},
		{name: "504 uses status policy", mediaType: "text/event-stream", status: 504},
		{name: "524 uses status policy", mediaType: "text/event-stream", status: 524},
	} {
		t.Run(tc.name, func(t *testing.T) {
			release := make(chan struct{})
			const tail = "more upstream data"
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", tc.mediaType)
				w.WriteHeader(tc.status)
				_, _ = io.WriteString(w, tc.prefix)
				w.(http.Flusher).Flush()
				select {
				case <-release:
					_, _ = io.WriteString(w, tail)
				case <-r.Context().Done():
				}
			}))
			defer upstream.Close()
			req, err := http.NewRequest(http.MethodPost, upstream.URL, nil)
			require.NoError(t, err)
			const timeout = 400 * time.Millisecond
			resp, err := requestWithFirstStreamOutput(req.Context(), upstream.Client(), req, timeout, false)
			require.NoError(t, err)
			defer resp.Body.Close()
			assert.Equal(t, tc.status, resp.StatusCode)
			// Send the tail after the deadline to exercise cancellation after release.
			timer := time.AfterFunc(timeout, func() { close(release) })
			defer timer.Stop()
			body, err := io.ReadAll(resp.Body)
			require.NoError(t, err)
			assert.Equal(t, tc.prefix+tail, string(body))
		})
	}
}

func TestFirstStreamOutputReleasesReplayedPrefix(t *testing.T) {
	oldConfig := common.GetDiskCacheConfig()
	t.Cleanup(func() { common.SetDiskCacheConfig(oldConfig) })
	prefix := ": upstream heartbeat\r\n\r\n" +
		`data: {"choices":[{"delta":{"role":"assistant"}}]}` + "\r\n\r\n" +
		`data: {"choices":[{"delta":{"content":"` + strings.Repeat("a", 64<<10) + `"}}]}` + "\r\n\r\n" +
		`data: {"choices":[{"delta":{"content":"next"}}]}` + "\r\n\r\n"
	const tail = "data: [DONE]\r\n\r\n"
	for _, tc := range []struct {
		name string
		disk bool
	}{
		{"memory", false},
		{"disk", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			common.SetDiskCacheConfig(common.DiskCacheConfig{Enabled: tc.disk, MaxSizeMB: 16, Path: t.TempDir()})
			before := common.GetDiskCacheStats()
			release := make(chan struct{})
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "text/event-stream")
				_, _ = io.WriteString(w, prefix)
				w.(http.Flusher).Flush()
				select {
				case <-release:
					_, _ = io.WriteString(w, tail)
				case <-r.Context().Done():
				}
			}))
			defer upstream.Close()
			req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, upstream.URL, nil)
			require.NoError(t, err)
			resp, err := requestWithFirstStreamOutput(req.Context(), upstream.Client(), req, 2*time.Second, false)
			require.NoError(t, err)
			defer resp.Body.Close()
			buffered := common.GetDiskCacheStats()
			if tc.disk {
				require.Equal(t, before.ActiveDiskFiles+1, buffered.ActiveDiskFiles)
			} else {
				require.Equal(t, before.ActiveMemoryBuffers+1, buffered.ActiveMemoryBuffers)
			}
			body := make([]byte, len(prefix))
			_, err = io.ReadFull(resp.Body, body)
			require.NoError(t, err)
			require.Equal(t, prefix, string(body))
			// The upstream is still open and no subsequent read has started.
			after := common.GetDiskCacheStats()
			assert.Equal(t, before.ActiveMemoryBuffers, after.ActiveMemoryBuffers)
			assert.Equal(t, before.CurrentMemoryUsageBytes, after.CurrentMemoryUsageBytes)
			assert.Equal(t, before.ActiveDiskFiles, after.ActiveDiskFiles)
			assert.Equal(t, before.CurrentDiskUsageBytes, after.CurrentDiskUsageBytes)
			close(release)
			data, err := io.ReadAll(resp.Body)
			require.NoError(t, err)
			assert.Equal(t, tail, string(data))
			require.NoError(t, resp.Body.Close())
		})
	}
}

func TestFirstStreamOutputPrefixIsBounded(t *testing.T) {
	upstreamCanceled := make(chan struct{})
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer close(upstreamCanceled)
		w.Header().Set("Content-Type", "text/event-stream")
		chunk := []byte(":" + strings.Repeat(" ", (32<<10)-2) + "\n")
		for range 1 + maxFirstStreamMetadata/len(chunk) {
			if _, err := w.Write(chunk); err != nil {
				return
			}
			w.(http.Flusher).Flush()
		}
		<-r.Context().Done()
	}))
	defer upstream.Close()
	req, err := http.NewRequest(http.MethodPost, upstream.URL, nil)
	require.NoError(t, err)
	resp, err := requestWithFirstStreamOutput(req.Context(), upstream.Client(), req, time.Second, false)
	require.Nil(t, resp)
	require.Error(t, err)
	assert.Equal(t, http.StatusBadGateway, types.NewOpenAIError(err, types.ErrorCodeDoRequestFailed, http.StatusInternalServerError).StatusCode)
	select {
	case <-upstreamCanceled:
	case <-time.After(time.Second):
		t.Fatal("oversized prefix did not cancel the upstream")
	}
}

func TestFirstStreamOutputProtocolFrames(t *testing.T) {
	for _, tc := range []struct {
		name, event, data string
		ready             bool
	}{
		{name: "OpenAI role", data: `{"choices":[{"delta":{"role":"assistant","content":""}}]}`},
		{name: "OpenAI usage", data: `{"choices":[],"usage":{"total_tokens":42}}`},
		{name: "OpenAI whitespace", data: `{"choices":[{"text":" "}]}`},
		{name: "OpenAI text", data: `{"choices":[{"text":"hello"}]}`, ready: true},
		{name: "OpenAI reasoning", data: `{"choices":[{"delta":{"reasoning_content":"step"}}]}`, ready: true},
		{name: "OpenAI tool call", data: `{"choices":[{"delta":{"tool_calls":[{"function":{"name":"search"}}]}}]}`, ready: true},
		{name: "OpenAI final choice", data: `{"choices":[{"delta":{},"finish_reason":"stop"}]}`, ready: true},
		{name: "Claude ping", data: `{"type":"ping"}`},
		{name: "Claude message start", data: `{"type":"message_start","message":{"role":"assistant","usage":{"input_tokens":10}}}`},
		{name: "Claude empty text block", data: `{"type":"content_block_start","content_block":{"type":"text","text":""}}`},
		{name: "Claude empty block stop", data: `{"type":"content_block_stop"}`},
		{name: "empty SSE event", event: "message"},
		{name: "Claude tool block", data: `{"type":"content_block_start","content_block":{"type":"tool_use","name":"search","input":{}}}`, ready: true},
		{name: "Claude zero output terminal", event: "message_stop", data: `{}`, ready: true},
		{name: "Responses created", data: `{"type":"response.created","response":{"output":[]}}`},
		{name: "Responses in progress", data: `{"type":"response.in_progress","response":{"output":[]}}`},
		{name: "Responses reasoning placeholder", data: `{"type":"response.output_item.added","item":{"type":"reasoning","summary":[]}}`},
		{name: "Responses reasoning", data: `{"type":"response.reasoning_summary_text.delta","delta":"step"}`, ready: true},
		{name: "Responses media", data: `{"type":"response.image_generation_call.partial_image","partial_image_b64":"AA=="}`, ready: true},
		{name: "Responses failure", data: `{"type":"response.failed","response":{"error":{"message":"busy"}}}`, ready: true},
		{name: "Gemini usage", data: `{"usageMetadata":{"totalTokenCount":42},"candidates":[{"content":{"role":"model","parts":[]}}]}`},
		{name: "Gemini media", data: `{"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"image/png","data":"AA=="}}]}}]}`, ready: true},
		{name: "Gemini terminal", data: `{"candidates":[{"finishReason":"SAFETY"}]}`, ready: true},
		{name: "upstream error", data: `{"error":{"message":"failed"}}`, ready: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.ready, releasesFirstStreamOutput(tc.event, strings.TrimSpace(tc.data)))
		})
	}
}

func TestFirstStreamOutputUpstreamErrorFrames(t *testing.T) {
	for _, tc := range []struct {
		name, event, data string
		code              types.ErrorCode
	}{
		{"text error", "error", "no first token in 30s", types.ErrorCodeChannelResponseTimeExceeded},
		{"upstream scanner error", "", `{"type":"error","error":{"code":"scanner_error"}}`, types.ErrorCodeFirstStreamOutputMissing},
		{"upstream client gone", "", `{"type":"response.failed","response":{"error":{"code":"client_gone"}}}`, types.ErrorCodeFirstStreamOutputMissing},
		{"upstream error type", "", `{"type":"error","error":{"type":"client_gone","message":"connection closed"}}`, types.ErrorCodeFirstStreamOutputMissing},
		{"upstream nested error type", "", `{"type":"response.failed","response":{"error":{"type":"client_gone"}}}`, types.ErrorCodeFirstStreamOutputMissing},
		{"upstream error string", "", `{"error":"client_gone"}`, types.ErrorCodeFirstStreamOutputMissing},
		{"upstream error message", "", `{"type":"error","error":{"message":"stream ended: client_gone, received=0"}}`, types.ErrorCodeFirstStreamOutputMissing},
		{"upstream text disconnect", "error", "client_gone", types.ErrorCodeFirstStreamOutputMissing},
		{"upstream JSON string disconnect", "error", `"client_gone"`, types.ErrorCodeFirstStreamOutputMissing},
		{"upstream top level type", "", `{"type":"client_gone"}`, types.ErrorCodeFirstStreamOutputMissing},
		{"upstream top level code", "error", `{"code":"client_gone"}`, types.ErrorCodeFirstStreamOutputMissing},
		{"generated disconnect text", "", `{"choices":[{"delta":{"content":"client_gone"}}]}`, ""},
		{"generated message", "message", `{"message":"client_gone"}`, ""},
		{"unrelated code", "error", `{"code":"client_gone_unrelated"}`, ""},
		{"unrelated message", "error", `{"message":"not_client_gone"}`, ""},
		{"completed generated disconnect text", "", `{"type":"response.completed","response":{"output":[{"text":"client_gone"}]}}`, ""},
		{"generated text", "", `{"choices":[{"delta":{"content":"no first token in 30s"}}]}`, ""},
		{"terminal with earlier generated text", "", `{"type":"response.failed","response":{"error":{"message":"quota exhausted"},"output":[{"text":"no first token in 30s"}]}}`, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := FirstStreamFrameError(tc.event, tc.data)
			if tc.code == "" {
				require.Nil(t, err)
				return
			}
			require.NotNil(t, err)
			assert.Equal(t, tc.code, err.GetErrorCode())
		})
	}
}
