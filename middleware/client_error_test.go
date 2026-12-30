package middleware

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	gzipmiddleware "github.com/gin-contrib/gzip"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestClientErrorResponsesUseTraditionalChinese(t *testing.T) {
	require.NoError(t, i18n.Init())
	for _, test := range []struct {
		name, input, path, want string
		status                  int
	}{
		{"rate limit", `{"error":{"code":"rate_limit_exceeded","type":"rate_limit_error","message":"Rate limit exceeded"}}`, "error.message", "請求過於頻繁，已達到速率限制，請稍候再試。", 429},
		{"context limit", `{"error":{"code":"context_length_exceeded","message":"maximum context length is 128000 tokens"}}`, "error.message", "請求超過模型的上下文長度限制，請縮短對話內容或降低輸出 token 上限。", 400},
		{"string disconnect", `{"error":"client_gone"}`, "error", "上游連線在回應完成前中斷，請稍後再試。", 502},
		{"first output timeout", `{"error":{"code":"channel:response_time_exceeded","message":"timed out waiting for first stream output"}}`, "error.message", "上游等待首段回應內容逾時，請稍後再試。", 504},
		{"upstream balance", `{"error":{"message":"Your credit balance is too low"}}`, "error.message", "上游帳戶額度或餘額不足，請聯絡管理員。", 400},
		{"credentials", `{"error":{"code":"invalid_api_key","message":"Incorrect API key provided"}}`, "error.message", "上游 API 憑證無效或已失效，請聯絡管理員。", 401},
		{"unknown provider", `{"error":{"code":"provider_specific","message":"custom diagnostic"}}`, "error.message", "閘道收到無效的上游回應，請稍後再試。 請求失敗，原始錯誤資訊如下。custom diagnostic", 502},
		{"local template", `{"error":{"message":"No available channel for model test-model under group backup (retry)"}}`, "error.message", "分組 backup 下模型 test-model 的可用管道不存在（retry）", 503},
		{"simplified template", `{"error":{"message":"无效的令牌"}}`, "error.message", "無效的令牌", 401},
		{"simplified provider", `{"error":{"message":"账户余额不足"}}`, "error.message", "上游帳戶額度或餘額不足，請聯絡管理員。", 400},
		{"request id", `{"error":{"message":"Bad gateway (request id: request-123)"}}`, "error.message", "閘道收到無效的上游回應，請稍後再試。（請求識別碼：request-123）", 502},
		{"dashboard", `{"success":false,"message":"Invalid parameters","message_key":"Invalid parameters"}`, "message", "無效的參數", 200},
		{"dashboard parameters", `{"success":false,"message":"The time range cannot exceed 7 days","message_key":"The time range cannot exceed {{days}} days","message_params":{"days":7}}`, "message", "時間跨度不能超過 7 天", 200},
	} {
		t.Run(test.name, func(t *testing.T) {
			engine := gin.New()
			engine.Use(RouteTag("relay"))
			engine.GET("/error", func(c *gin.Context) {
				c.Header("Content-Type", "application/json")
				c.Header("Content-Length", strconv.Itoa(len(test.input)))
				c.Writer.WriteHeader(test.status)
				n, err := c.Writer.WriteString(test.input)
				require.NoError(t, err)
				assert.Equal(t, len(test.input), n)
			})
			response := httptest.NewRecorder()
			engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/error", nil))
			assert.Equal(t, test.status, response.Code)
			assert.Equal(t, test.want, gjson.Get(response.Body.String(), test.path).Str)
			if len(test.input) != response.Body.Len() {
				assert.Empty(t, response.Header().Get("Content-Length"))
			}
			assert.Equal(t, gjson.Get(test.input, "error.code"), gjson.Get(response.Body.String(), "error.code"))
			assert.Equal(t, response.Body.String(), string(common.ClientErrorJSON(response.Body.Bytes(), test.status)))
		})
	}
}

func TestClientErrorCompressedAndPlainResponses(t *testing.T) {
	require.NoError(t, i18n.Init())
	engine := gin.New()
	engine.Use(gzipmiddleware.Gzip(gzipmiddleware.DefaultCompression), ClientErrors())
	engine.GET("/json", func(c *gin.Context) {
		c.JSON(400, gin.H{"success": false, "message": "Log export is disabled", "message_key": "Log export is disabled"})
	})
	engine.GET("/plain", func(c *gin.Context) { c.String(504, "timed out waiting for first stream output") })
	engine.GET("/stream", func(c *gin.Context) {
		c.Data(200, "text/event-stream", []byte("event: error\ndata: {\"error\":{\"message\":\"Bad gateway\"}}\n\n"))
	})
	server := httptest.NewServer(engine)
	t.Cleanup(server.Close)
	for _, path := range []string{"/json", "/plain", "/stream"} {
		request, err := http.NewRequest(http.MethodGet, server.URL+path, nil)
		require.NoError(t, err)
		request.Header.Set("Accept-Encoding", "gzip")
		response, err := server.Client().Do(request)
		require.NoError(t, err)
		reader, err := gzip.NewReader(response.Body)
		require.NoError(t, err)
		body, err := io.ReadAll(reader)
		require.NoError(t, err)
		require.NoError(t, reader.Close())
		require.NoError(t, response.Body.Close())
		if path == "/json" {
			assert.Equal(t, i18n.ClientMessageText("Log export is disabled", nil), gjson.GetBytes(body, "message").Str)
			assert.Equal(t, "Log export is disabled", gjson.GetBytes(body, "message_key").Str)
		} else if path == "/plain" {
			assert.Equal(t, "上游等待首段回應內容逾時，請稍後再試。", string(body))
		} else {
			assert.Equal(t, "event: error\ndata: {\"error\":{\"message\":\"閘道收到無效的上游回應，請稍後再試。\"}}\n\n", string(body))
		}
	}
}

func TestClientErrorEventsPreserveProtocolAndGeneratedContent(t *testing.T) {
	require.NoError(t, i18n.Init())
	for _, input := range []string{
		`{"type":"response.output_text.delta","delta":"Rate limit exceeded client_gone"}`,
		`{"message":"generated content","id":9007199254740993}`,
		`{"success":true,"fail_reason":"","error":null}`,
		`{"type":"response.completed","response":{"output":[{"error":"generated content"}]}}`,
		"[DONE]",
	} {
		assert.Equal(t, input, string(common.ClientErrorJSON([]byte(input), 200)))
		assert.Equal(t, "data: "+input, common.ClientErrorEvent("data: "+input))
	}
	input := `{"type":"response.failed","sequence_number":9007199254740993,"response":{"id":"resp_123","error":{"code":"client_gone","message":"stream ended: client_gone"},"output":[{"text":"model not found"}]}}`
	translated := common.ClientErrorEvent("data: " + input)
	assert.Contains(t, translated, "上游連線在回應完成前中斷")
	assert.Contains(t, translated, `"sequence_number":9007199254740993`)
	assert.Contains(t, translated, `"code":"client_gone"`)
	assert.Contains(t, translated, `"output":[{"text":"model not found"}]`)
	assert.Equal(t, translated+"\n\n", common.ClientErrorEvent("data: "+input+"\n\n"))
}

func TestStreamWritesPreserveMixedEventsAndTranslateEmbeddedErrors(t *testing.T) {
	require.NoError(t, i18n.Init())
	const normal = "event: message\r\ndata: {\"choices\":[{\"delta\":{\"content\":\"Bad gateway\"}}]}\r\n\r\n"
	const partial = "data: {\"error\":{\"message\":"
	for _, payload := range []string{
		`{"response":{"status_details":{"error":{"message":"Bad gateway"}}}}`,
		`{"success":false,"message":"Bad gateway"}`,
		`{"type":"response.failed","detail":"Bad gateway"}`,
		`{"status":502,"description":"Bad gateway"}`,
		`{"fail_reason":"Bad gateway"}`,
		`{"\u0065rror":"Bad gateway"}`,
	} {
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Header("Content-Type", "text/event-stream")
		writer := &clientErrorWriter{ResponseWriter: c.Writer}
		input := normal + "data: " + payload + "\n\n: PING\n\n" + partial
		n, err := writer.Write([]byte(input))
		require.NoError(t, err)
		assert.Equal(t, len(input), n)
		want := common.ClientErrorJSON([]byte(payload), 0)
		assert.Equal(t, normal+"data: "+string(want)+"\n\n: PING\n\n"+partial, rec.Body.String())
	}
}

type shortEventWriter struct{ gin.ResponseWriter }

func (w shortEventWriter) Write(data []byte) (int, error) {
	return w.ResponseWriter.Write(data[:len(data)-1])
}

func TestShortStreamWriteReachesCaller(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	writer := &clientErrorWriter{ResponseWriter: shortEventWriter{c.Writer}}
	require.ErrorIs(t, common.WriteSSEData(writer, nil, "text"), io.ErrShortWrite)
}
