package relay

import (
	"reflect"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
)

type ProviderCapability struct {
	ChannelType int               `json:"channel_type"`
	Name        string            `json:"name"`
	Conversions map[string]string `json:"conversions"`
}

// ProviderCapabilities reports host conversion availability. Upstream model
// support and configurable routes still require a successful channel test.
func ProviderCapabilities() []ProviderCapability {
	result := make([]ProviderCapability, 0, len(constant.ChannelTypeNames))
	for id, name := range constant.ChannelTypeNames {
		if id == constant.ChannelTypeUnknown {
			continue
		}
		apiType, mapped := common.ChannelType2APIType(id)
		adaptor := GetAdaptor(apiType)
		item := ProviderCapability{ChannelType: id, Name: name, Conversions: map[string]string{}}
		provider := ""
		if adaptor != nil {
			packagePath := reflect.TypeOf(adaptor).Elem().PkgPath()
			provider = packagePath[strings.LastIndex(packagePath, "/")+1:]
		}
		for _, operation := range []string{"OpenAI", "OpenAIResponses", "Claude", "Gemini", "Embedding", "Rerank", "Audio", "Image"} {
			status := "available"
			if slices.Contains(providerUnsupportedConversions[provider], "Convert"+operation+"Request") {
				status = "unsupported"
			}
			if adaptor == nil || !mapped {
				status = "unsupported"
			}
			if id == constant.ChannelTypeTaskPlugin || constant.IsAdvancedCustomChannel(id) || id == constant.ChannelTypeTencent || (id == constant.ChannelTypeVertexAi && status == "available") {
				status = "conditional"
			}
			item.Conversions[operation] = status
		}
		result = append(result, item)
	}
	slices.SortFunc(result, func(a, b ProviderCapability) int { return a.ChannelType - b.ChannelType })
	return result
}

// providerUnsupportedConversions describes conversions rejected by built-in adaptors.
var providerUnsupportedConversions = map[string][]string{
	"codex":       {"ConvertGeminiRequest", "ConvertClaudeRequest", "ConvertAudioRequest", "ConvertImageRequest", "ConvertOpenAIRequest", "ConvertRerankRequest", "ConvertEmbeddingRequest"},
	"replicate":   {"ConvertGeminiRequest", "ConvertClaudeRequest", "ConvertAudioRequest", "ConvertOpenAIRequest", "ConvertRerankRequest", "ConvertEmbeddingRequest", "ConvertOpenAIResponsesRequest"},
	"submodel":    {"ConvertGeminiRequest", "ConvertClaudeRequest", "ConvertAudioRequest", "ConvertImageRequest", "ConvertRerankRequest", "ConvertEmbeddingRequest", "ConvertOpenAIResponsesRequest"},
	"newapi":      {"ConvertRerankRequest", "ConvertAudioRequest"},
	"ali":         {"ConvertGeminiRequest", "ConvertAudioRequest"},
	"aws":         {"ConvertGeminiRequest", "ConvertAudioRequest", "ConvertImageRequest", "ConvertRerankRequest", "ConvertEmbeddingRequest", "ConvertOpenAIResponsesRequest"},
	"baidu":       {"ConvertGeminiRequest", "ConvertClaudeRequest", "ConvertAudioRequest", "ConvertImageRequest", "ConvertRerankRequest", "ConvertOpenAIResponsesRequest"},
	"baidu_v2":    {"ConvertGeminiRequest", "ConvertAudioRequest", "ConvertImageRequest", "ConvertRerankRequest", "ConvertEmbeddingRequest", "ConvertOpenAIResponsesRequest"},
	"claude":      {"ConvertAudioRequest", "ConvertImageRequest", "ConvertRerankRequest", "ConvertEmbeddingRequest"},
	"cloudflare":  {"ConvertGeminiRequest", "ConvertClaudeRequest", "ConvertImageRequest"},
	"cohere":      {"ConvertGeminiRequest", "ConvertClaudeRequest", "ConvertAudioRequest", "ConvertImageRequest", "ConvertOpenAIResponsesRequest", "ConvertEmbeddingRequest"},
	"coze":        {"ConvertGeminiRequest", "ConvertAudioRequest", "ConvertClaudeRequest", "ConvertEmbeddingRequest", "ConvertImageRequest", "ConvertOpenAIResponsesRequest", "ConvertRerankRequest"},
	"deepseek":    {"ConvertGeminiRequest", "ConvertAudioRequest", "ConvertImageRequest", "ConvertRerankRequest", "ConvertEmbeddingRequest"},
	"dify":        {"ConvertGeminiRequest", "ConvertClaudeRequest", "ConvertAudioRequest", "ConvertImageRequest", "ConvertRerankRequest", "ConvertEmbeddingRequest", "ConvertOpenAIResponsesRequest"},
	"gemini":      {"ConvertAudioRequest", "ConvertRerankRequest"},
	"jimeng":      {"ConvertGeminiRequest", "ConvertClaudeRequest", "ConvertRerankRequest", "ConvertEmbeddingRequest", "ConvertAudioRequest", "ConvertOpenAIResponsesRequest"},
	"jina":        {"ConvertGeminiRequest", "ConvertClaudeRequest", "ConvertAudioRequest", "ConvertImageRequest", "ConvertOpenAIResponsesRequest"},
	"minimax":     {"ConvertGeminiRequest", "ConvertRerankRequest", "ConvertOpenAIResponsesRequest"},
	"mistral":     {"ConvertGeminiRequest", "ConvertClaudeRequest", "ConvertAudioRequest", "ConvertImageRequest", "ConvertRerankRequest", "ConvertEmbeddingRequest", "ConvertOpenAIResponsesRequest"},
	"mokaai":      {"ConvertGeminiRequest", "ConvertClaudeRequest", "ConvertAudioRequest", "ConvertImageRequest", "ConvertOpenAIRequest", "ConvertRerankRequest", "ConvertOpenAIResponsesRequest"},
	"moonshot":    {"ConvertGeminiRequest", "ConvertAudioRequest"},
	"ollama":      {"ConvertGeminiRequest", "ConvertAudioRequest", "ConvertImageRequest", "ConvertRerankRequest"},
	"palm":        {"ConvertGeminiRequest", "ConvertClaudeRequest", "ConvertAudioRequest", "ConvertImageRequest", "ConvertRerankRequest", "ConvertEmbeddingRequest", "ConvertOpenAIResponsesRequest"},
	"perplexity":  {"ConvertGeminiRequest", "ConvertAudioRequest", "ConvertImageRequest", "ConvertRerankRequest", "ConvertEmbeddingRequest"},
	"siliconflow": {"ConvertGeminiRequest", "ConvertOpenAIResponsesRequest"},
	"tencent":     {"ConvertGeminiRequest", "ConvertClaudeRequest", "ConvertAudioRequest", "ConvertImageRequest", "ConvertRerankRequest", "ConvertEmbeddingRequest", "ConvertOpenAIResponsesRequest"},
	"vertex":      {"ConvertAudioRequest", "ConvertRerankRequest", "ConvertEmbeddingRequest", "ConvertOpenAIResponsesRequest"},
	"volcengine":  {"ConvertGeminiRequest", "ConvertRerankRequest"},
	"xai":         {"ConvertGeminiRequest", "ConvertClaudeRequest", "ConvertAudioRequest", "ConvertEmbeddingRequest", "ConvertRerankRequest"},
	"xunfei":      {"ConvertGeminiRequest", "ConvertClaudeRequest", "ConvertAudioRequest", "ConvertImageRequest", "ConvertRerankRequest", "ConvertEmbeddingRequest", "ConvertOpenAIResponsesRequest"},
	"zhipu":       {"ConvertGeminiRequest", "ConvertClaudeRequest", "ConvertAudioRequest", "ConvertImageRequest", "ConvertRerankRequest", "ConvertEmbeddingRequest", "ConvertOpenAIResponsesRequest"},
	"zhipu_4v":    {"ConvertAudioRequest", "ConvertRerankRequest"},
}
