package openai

import (
	"testing"

	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestObserveStreamChoicesDedupesFunctionCallNames(t *testing.T) {
	info := &relaycommon.RelayInfo{RelayMode: relayconstant.RelayModeChatCompletions, StreamStatus: relaycommon.NewStreamStatus()}
	var observed openAIStreamUsage

	chunks := []string{
		`{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"get_weather","arguments":""}}]}}]}`,
		`{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\"q\":"}}]}}]}`,
		`{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\"x\"}"}}]}}]}`,
		`{"choices":[{"index":0,"delta":{"tool_calls":[{"index":1,"id":"c2","type":"function","function":{"name":"get_time","arguments":""}}]}}]}`,
		`{"choices":[{"index":0,"delta":{"tool_calls":[{"index":1,"function":{"arguments":"{}"}}]}}]}`,
	}
	for _, chunk := range chunks {
		require.NoError(t, observed.observe(info, chunk))
	}

	assert.Equal(t, []string{"get_weather", "get_time"}, observed.functionNames)
	assert.Equal(t, `get_weather{"q":"x"}get_time{}`, observed.text.String())
	assert.Equal(t, 1, observed.toolCount)
	assert.Empty(t, info.StreamStatus.ResponseOutcome(), "tool call deltas carry no finish reason")

	require.NoError(t, observed.observe(info, `{"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}`))
	assert.Equal(t, "completed", info.StreamStatus.ResponseOutcome())
	assert.False(t, info.PerformanceBusinessRejection)

	filtered := &relaycommon.RelayInfo{StreamStatus: relaycommon.NewStreamStatus()}
	require.NoError(t, observed.observe(filtered, `{"choices":[{"index":0,"delta":{},"finish_reason":"content_filter"}]}`))
	assert.True(t, filtered.PerformanceBusinessRejection)
}
