package controller

import (
	"net/http"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
)

type channelDiagnostic struct {
	ID            int    `json:"id"`
	Name          string `json:"name"`
	Status        int    `json:"status"`
	Priority      int64  `json:"priority"`
	Weight        int    `json:"weight"`
	Reason        string `json:"reason"`
	UpstreamModel string `json:"upstream_model"`
	TestTime      int64  `json:"test_time"`
	ResponseTime  int    `json:"response_time"`
	AvailableKeys int    `json:"available_keys"`
}

// PreviewChannelRouting reads configuration without selecting credentials or
// changing affinity, polling indexes, balances, or channel status.
func PreviewChannelRouting(c *gin.Context) {
	group := strings.TrimSpace(c.Query("group"))
	requestedModel := strings.TrimSpace(c.Query("model"))
	path := strings.TrimSpace(c.DefaultQuery("path", "/v1/chat/completions"))
	if group == "" || group == "auto" || requestedModel == "" || len(group) > 64 || len(requestedModel) > 512 || !strings.HasPrefix(path, "/") || len(path) > 512 {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "A concrete group, model, and absolute request path are required"})
		return
	}
	channels, err := model.GetAllChannels(0, -1, false, true)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	filters := []dto.ChannelFilter{{Kind: dto.FilterRequestPath, RequestPath: common.NormalizeRelayPath(path)}}
	matchedModel := requestedModel
	exactMatch := slices.ContainsFunc(channels, func(ch *model.Channel) bool {
		allowed, _ := model.ChannelSatisfiesFilters(ch, requestedModel, filters)
		return ch.Status == common.ChannelStatusEnabled && slices.Contains(strings.Split(ch.Group, ","), group) && slices.Contains(ch.GetModels(), requestedModel) && allowed
	})
	if !exactMatch {
		matchedModel = ratio_setting.RoutingMatchModelName(requestedModel)
	}
	result := make([]channelDiagnostic, 0, len(channels))
	for _, ch := range channels {
		item := channelDiagnostic{
			ID: ch.Id, Name: ch.Name, Status: ch.Status,
			Priority: ch.GetPriority(), Weight: ch.GetWeight(),
			TestTime: ch.TestTime, ResponseTime: ch.ResponseTime,
			AvailableKeys: 1, UpstreamModel: requestedModel, Reason: "eligible",
		}
		if ch.ChannelInfo.IsMultiKey {
			item.AvailableKeys = ch.ChannelInfo.MultiKeySize
			for index, status := range ch.ChannelInfo.MultiKeyStatusList {
				if index >= 0 && index < ch.ChannelInfo.MultiKeySize && status != common.ChannelStatusEnabled {
					item.AvailableKeys--
				}
			}
		}
		switch {
		case ch.Status != common.ChannelStatusEnabled:
			item.Reason = "disabled"
		case !slices.Contains(strings.Split(ch.Group, ","), group):
			item.Reason = "group_mismatch"
		case !slices.Contains(ch.GetModels(), matchedModel):
			item.Reason = "model_mismatch"
		default:
			if ok, _ := model.ChannelSatisfiesFilters(ch, requestedModel, filters); !ok {
				item.Reason = "path_mismatch"
			}
		}
		mappingContext := c.Copy()
		if ch.ModelMapping != nil {
			mappingContext.Set("model_mapping", *ch.ModelMapping)
		}
		info := &relaycommon.RelayInfo{OriginModelName: requestedModel, ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: requestedModel}}
		if err := helper.ModelMappedHelper(mappingContext, info, nil); err != nil {
			item.Reason = "invalid_mapping"
		} else {
			item.UpstreamModel = info.UpstreamModelName
		}
		result = append(result, item)
	}
	slices.SortStableFunc(result, func(a, b channelDiagnostic) int {
		if a.Priority > b.Priority {
			return -1
		}
		if a.Priority < b.Priority {
			return 1
		}
		return a.ID - b.ID
	})
	common.ApiSuccess(c, gin.H{"channels": result, "matched_model": matchedModel, "memory_cache_enabled": common.MemoryCacheEnabled, "scope": "configuration_preview"})
}
