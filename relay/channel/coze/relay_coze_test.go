package coze

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/tokenkit"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestCozeStreamPreservesFragmentsAndUsage(t *testing.T) {
	const body = "event: conversation.message.delta\ndata: " + `{"content":"abc\n"}` + "\n\n" +
		"event: conversation.message.delta\ndata: " + `{"content":"中文"}`
	const reported = "\n\nevent: conversation.chat.completed\ndata: " + `{"usage":{"input_count":8,"output_count":9,"token_count":17}}`
	for _, tc := range []struct {
		name, suffix       string
		prompt, completion int
	}{
		{"estimate at EOF", "", 4, tokenkit.Estimate("gpt-4o", "abc\n中文")},
		{"upstream wins", reported, 8, 9},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest(http.MethodPost, "/", nil)
			c.Set("coze_input_count", 4)
			info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: "gpt-4o"}}
			usage, apiErr := cozeChatStreamHandler(c, info, &http.Response{Body: io.NopCloser(strings.NewReader(body + tc.suffix))})
			require.Nil(t, apiErr)
			require.NotNil(t, usage)
			assert.Equal(t, tc.prompt, usage.PromptTokens)
			assert.Equal(t, tc.completion, usage.CompletionTokens)
			assert.Equal(t, tc.prompt+tc.completion, usage.TotalTokens)
			var fragments []string
			for line := range strings.SplitSeq(w.Body.String(), "\n") {
				value, ok := strings.CutPrefix(line, "data:")
				if !ok || strings.TrimSpace(value) == "[DONE]" {
					continue
				}
				var chunk dto.ChatCompletionsStreamResponse
				require.NoError(t, common.UnmarshalJsonStr(value, &chunk))
				for _, choice := range chunk.Choices {
					if text := choice.Delta.GetContentString(); text != "" {
						fragments = append(fragments, text)
					}
				}
			}
			assert.Equal(t, []string{"abc\n", "中文"}, fragments)
			assert.Contains(t, w.Body.String(), "[DONE]")
		})
	}
}
