package service

import (
	"fmt"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relaykit/types"
)

// HTTPRelayRequirements describes the client-facing behavior a candidate must
// preserve. Token counts are admission estimates, independent of settlement.
type HTTPRelayRequirements struct {
	Format           types.RelayFormat
	InputModalities  map[string]bool
	Streaming        bool
	Tools            bool
	HostedTools      bool
	StructuredOutput bool
	NativeState      bool
	InputTokens      int64
	OutputTokens     int64
}

type httpRelayCapability struct {
	Formats          []types.RelayFormat `json:"formats"`
	InputModalities  []string            `json:"input_modalities"`
	Streaming        *bool               `json:"streaming"`
	Tools            *bool               `json:"tools"`
	HostedTools      *bool               `json:"hosted_tools"`
	StructuredOutput *bool               `json:"structured_output"`
	NativeState      *bool               `json:"native_state"`
	MaxContextTokens int64               `json:"max_context_tokens"`
	MaxOutputTokens  int64               `json:"max_output_tokens"`
}

type httpRelayCapabilities map[int]map[string]httpRelayCapability

var relayCapabilities atomic.Pointer[httpRelayCapabilities]

// ConfigureHTTPRelayCapabilities loads an operator declaration indexed by
// channel ID and upstream model. A model entry replaces the channel's "*"
// entry. Absent properties leave that capability undecided.
func ConfigureHTTPRelayCapabilities(config string) error {
	if strings.TrimSpace(config) == "" {
		relayCapabilities.Store(nil)
		return nil
	}
	var raw map[string]map[string]map[string]common.RawMessage
	if err := common.UnmarshalJsonStr(config, &raw); err != nil || raw == nil {
		return fmt.Errorf("RELAY_CHANNEL_CAPABILITIES must be an object keyed by channel ID")
	}
	profiles := make(httpRelayCapabilities, len(raw))
	for channelID, models := range raw {
		id, err := strconv.Atoi(channelID)
		if err != nil || id <= 0 || strconv.Itoa(id) != channelID || models == nil {
			return fmt.Errorf("invalid channel in RELAY_CHANNEL_CAPABILITIES")
		}
		profiles[id] = make(map[string]httpRelayCapability, len(models))
		for model, fields := range models {
			if model == "" || strings.TrimSpace(model) != model || fields == nil {
				return fmt.Errorf("invalid capability model for channel %d", id)
			}
			var profile httpRelayCapability
			for name, value := range fields {
				var target any
				switch name {
				case "formats":
					target = &profile.Formats
				case "input_modalities":
					target = &profile.InputModalities
				case "streaming":
					target = &profile.Streaming
				case "tools":
					target = &profile.Tools
				case "hosted_tools":
					target = &profile.HostedTools
				case "structured_output":
					target = &profile.StructuredOutput
				case "native_state":
					target = &profile.NativeState
				case "max_context_tokens":
					target = &profile.MaxContextTokens
				case "max_output_tokens":
					target = &profile.MaxOutputTokens
				default:
					return fmt.Errorf("unknown relay capability %q for channel %d", name, id)
				}
				if err := common.Unmarshal(value, target); err != nil || common.GetJsonType(value) == "null" {
					return fmt.Errorf("invalid relay capability %q for channel %d", name, id)
				}
			}
			for _, format := range profile.Formats {
				switch format {
				case types.RelayFormatOpenAI, types.RelayFormatClaude, types.RelayFormatGemini, types.RelayFormatEmbedding,
					types.RelayFormatOpenAIResponses, types.RelayFormatOpenAIResponsesCompaction, types.RelayFormatOpenAIAlphaSearch,
					types.RelayFormatDeepSeekTools, types.RelayFormatOpenAIImage, types.RelayFormatOpenAIAudio, types.RelayFormatRerank:
				default:
					return fmt.Errorf("unknown relay format %q for channel %d", format, id)
				}
			}
			for _, modality := range profile.InputModalities {
				switch modality {
				case "text", "image", "audio", "video", "file":
				default:
					return fmt.Errorf("unknown input modality %q for channel %d", modality, id)
				}
			}
			if profile.MaxContextTokens < 0 || profile.MaxOutputTokens < 0 {
				return fmt.Errorf("negative token limit for channel %d", id)
			}
			profiles[id][model] = profile
		}
	}
	relayCapabilities.Store(&profiles)
	return nil
}

// HTTPRelayCapabilityMismatch returns a stable reason when a declared
// capability excludes the request.
func HTTPRelayCapabilityMismatch(id int, upstreamModel string, req HTTPRelayRequirements) string {
	profiles := relayCapabilities.Load()
	if profiles == nil {
		return ""
	}
	models := (*profiles)[id]
	profile, found := models[upstreamModel]
	if !found {
		profile, found = models["*"]
	}
	if !found {
		return ""
	}
	denies := func(required bool, supported *bool) bool {
		return required && supported != nil && !*supported
	}
	switch {
	case profile.Formats != nil && !slices.Contains(profile.Formats, req.Format):
		return "channel_format_unsupported"
	case denies(req.Streaming, profile.Streaming):
		return "channel_streaming_unsupported"
	case denies(req.Tools, profile.Tools):
		return "channel_tools_unsupported"
	case denies(req.HostedTools, profile.HostedTools):
		return "channel_hosted_tools_unsupported"
	case denies(req.StructuredOutput, profile.StructuredOutput):
		return "channel_structured_output_unsupported"
	case denies(req.NativeState, profile.NativeState):
		return "channel_native_state_unsupported"
	case profile.MaxOutputTokens > 0 && req.OutputTokens > profile.MaxOutputTokens:
		return "channel_output_limit_exceeded"
	case profile.MaxContextTokens > 0 && req.InputTokens > profile.MaxContextTokens-req.OutputTokens:
		return "channel_context_limit_exceeded"
	}
	if profile.InputModalities != nil {
		for modality := range req.InputModalities {
			if !slices.Contains(profile.InputModalities, modality) {
				return "channel_input_modality_unsupported"
			}
		}
	}
	return ""
}

// HTTPRelayChannelFormatMismatch lists adapters with deliberately restricted
// native entry points. Other adapters retain their existing conversion paths.
func HTTPRelayChannelFormatMismatch(channelType int, format types.RelayFormat) string {
	if channelType == constant.ChannelTypeCodex && format != types.RelayFormatOpenAIResponses && format != types.RelayFormatOpenAIResponsesCompaction && format != types.RelayFormatOpenAIAlphaSearch {
		return "channel_format_unsupported"
	}
	return ""
}

func HTTPRelayNeedsContextEstimate() bool {
	profiles := relayCapabilities.Load()
	if profiles == nil {
		return false
	}
	for _, models := range *profiles {
		for _, profile := range models {
			if profile.MaxContextTokens > 0 {
				return true
			}
		}
	}
	return false
}
