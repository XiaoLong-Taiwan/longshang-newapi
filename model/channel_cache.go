package model

import (
	"cmp"
	"errors"
	"fmt"
	"math/rand"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/logger"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
)

// Each tier occupies a contiguous range of ids. Cumulative weights restart
// at zero for each tier. Keep IDs, not channel pointers, so key rotations
// that replace a Channel remain visible without rebuilding every route.
type channelRoute struct {
	ids               []int
	tierEnds          []int
	cumulativeWeights []int
}

func (route *channelRoute) index(channels map[int]*Channel) {
	slices.SortFunc(route.ids, func(a, b int) int {
		return cmp.Compare(channels[b].GetPriority(), channels[a].GetPriority())
	})
	route.tierEnds = route.tierEnds[:0]
	route.cumulativeWeights = slices.Grow(route.cumulativeWeights[:0], len(route.ids))
	var priority int64
	weight := 0
	for i, id := range route.ids {
		ch := channels[id]
		if i > 0 && ch.GetPriority() != priority {
			route.tierEnds = append(route.tierEnds, i)
			weight = 0
		}
		priority = ch.GetPriority()
		weight += ch.GetWeight()
		route.cumulativeWeights = append(route.cumulativeWeights, weight)
	}
	if len(route.ids) > 0 {
		route.tierEnds = append(route.tierEnds, len(route.ids))
	}
}

// All members of a route share one reference; each channel stores only one
// pointer per affected route, even if its model list contains duplicates.
type channelRouteKey struct {
	group string
	model string
}

var routesByChannel = make(map[int][]*channelRouteKey)
var group2model2channels map[string]map[string]channelRoute // enabled channels
var channelsIDM map[int]*Channel                            // all channels include disabled
// channel2advancedCustomConfig caches parsed Advanced Custom (type 58) configs so
// path-aware selection avoids re-parsing JSON per request. Refreshed on full sync.
var channel2advancedCustomConfig map[int]*kitdto.AdvancedCustomConfig
var channelSyncLock sync.RWMutex

// channelCacheReloadLock runs one channel cache reload at a time, so a reload
// that read the database earlier never publishes over a later one.
var channelCacheReloadLock sync.Mutex

func InitChannelCache() {
	channelCacheReloadLock.Lock()
	defer channelCacheReloadLock.Unlock()
	if !common.MemoryCacheEnabled {
		InvalidatePricingCache()
		rebuildTaskAliasView()
		return
	}
	newChannelId2channel := make(map[int]*Channel)
	newChannel2advancedCustomConfig := make(map[int]*kitdto.AdvancedCustomConfig)
	var channels []*Channel
	if err := DB.Find(&channels).Error; err != nil {
		common.SysError(common.LogText("failed to load channels: %s", err.Error()))
		return
	}
	for _, channel := range channels {
		newChannelId2channel[channel.Id] = channel
		if channel.ChannelInfo.IsMultiKey {
			channel.Keys = channel.GetKeys()
			channel.indexRandomKeys()
		}
		if channel.Type == constant.ChannelTypeAdvancedCustom {
			if config := channel.GetOtherSettings().AdvancedCustom; config != nil {
				newChannel2advancedCustomConfig[channel.Id] = config
			}
		}
	}
	// Only the existence of an ability group is needed here. Preserve
	// byte-distinct group names on case-insensitive MySQL installations.
	var groups []string
	groupExpr := commonGroupCol
	if groupExpr == "" {
		// Embedded callers can open a GORM handle without running InitDB.
		groupExpr = DB.Statement.Quote("group")
	}
	if common.UsingMainDatabase(common.DatabaseTypeMySQL) {
		groupExpr = "CAST(" + groupExpr + " AS BINARY)"
	}
	if err := DB.Model(&Ability{}).Select("DISTINCT " + groupExpr).Scan(&groups).Error; err != nil {
		common.SysError(common.LogText("failed to load channel groups: %s", err.Error()))
		return
	}
	newGroup2model2channels := make(map[string]map[string]channelRoute, len(groups))
	for _, group := range groups {
		newGroup2model2channels[group] = make(map[string]channelRoute)
	}
	for _, channel := range channels {
		if channel.Status != common.ChannelStatusEnabled {
			continue // skip disabled channels
		}
		models := channel.GetModels()
		for group := range strings.SplitSeq(channel.Group, ",") {
			routes := newGroup2model2channels[group]
			if routes == nil {
				continue
			}
			for _, model := range models {
				route := routes[model]
				route.ids = append(route.ids, channel.Id)
				routes[model] = route
			}
		}
	}

	newRoutesByChannel := make(map[int][]*channelRouteKey, len(newChannelId2channel))
	for group, routes := range newGroup2model2channels {
		for model, route := range routes {
			route.index(newChannelId2channel)
			key := &channelRouteKey{group: group, model: model}
			for _, id := range route.ids {
				refs := newRoutesByChannel[id]
				if len(refs) == 0 || refs[len(refs)-1] != key {
					newRoutesByChannel[id] = append(refs, key)
				}
			}
			routes[model] = route
		}
	}

	channelSyncLock.Lock()
	group2model2channels = newGroup2model2channels
	routesByChannel = newRoutesByChannel
	for id, channel := range newChannelId2channel {
		if !channel.ChannelInfo.IsMultiKey || channel.ChannelInfo.MultiKeyMode != constant.MultiKeyModePolling {
			continue
		}
		old := channelsIDM[id]
		if old != nil && old.ChannelInfo.IsMultiKey && old.ChannelInfo.MultiKeyMode == constant.MultiKeyModePolling {
			channel.ChannelInfo.MultiKeyPollingIndex = old.ChannelInfo.MultiKeyPollingIndex
		}
	}
	channelsIDM = newChannelId2channel
	channel2advancedCustomConfig = newChannel2advancedCustomConfig
	channelSyncLock.Unlock()
	// Lock ordering: InvalidatePricingCache acquires updatePricingLock, and
	// GetPricing (holding updatePricingLock) nests channelSyncLock.RLock via
	// loadPricingAdvancedCustomConfigs. channelSyncLock MUST be released before
	// invalidating the pricing cache, otherwise the reversed order deadlocks.
	InvalidatePricingCache()
	rebuildTaskAliasView()
	common.SysLog(common.LogText("channels synced from database"))
}

func SyncChannelCache(frequency int) {
	for {
		time.Sleep(time.Duration(frequency) * time.Second)
		common.SysLog(common.LogText("syncing channels from database"))
		InitChannelCache()
	}
}

func GetRandomSatisfiedChannel(
	group string,
	model string,
	retry int,
	filters []dto.ChannelFilter,
) (*Channel, error) {
	// if memory cache is disabled, get channel directly from database
	if !common.MemoryCacheEnabled {
		return GetChannel(group, model, retry, filters)
	}

	channelSyncLock.RLock()
	defer channelSyncLock.RUnlock()

	routes := group2model2channels[group]
	selected, err := routes[model].pick(model, retry, filters)
	if selected != nil || err != nil {
		return selected, err
	}
	normalized := ratio_setting.RoutingMatchModelName(model)
	if normalized == model {
		return nil, nil
	}
	return routes[normalized].pick(model, retry, filters)
}

// pick counts only priorities with at least one eligible channel. A retry
// beyond the last nonempty tier stays there, even when lower tiers exist
// but were filtered out. The caller holds channelSyncLock for reading.
func (route channelRoute) pick(model string, retry int, filters []dto.ChannelFilter) (*Channel, error) {
	var eligible, weights []int
	start := 0
	for _, end := range route.tierEnds {
		ids := route.ids[start:end]
		kept, _ := filterCandidateIDs(ids, model, filters)
		if len(kept) > 0 {
			eligible = kept
			weights = route.cumulativeWeights[start:end]
			if retry <= 0 {
				break
			}
			retry--
		}
		start = end
	}
	if len(eligible) == 0 {
		return nil, nil
	}
	if len(eligible) == 1 || len(eligible) == len(weights) {
		// PickWeightedChannel's common scale factor cancels. Zero-total
		// tiers are uniform; a positive total skips zero-weight entries.
		idx := 0
		if len(eligible) > 1 {
			if sum := weights[len(weights)-1]; sum > 0 {
				idx = sort.SearchInts(weights, rand.Intn(sum)+1)
			} else {
				idx = rand.Intn(len(eligible))
			}
		}
		id := eligible[idx]
		if ch := channelsIDM[id]; ch != nil {
			return ch, nil
		}
		return nil, fmt.Errorf("database consistency error: channel #%d does not exist, please contact the administrator", id)
	}

	// Exclusions change the weight distribution. Only rebuild the winning
	// tier, leaving the cached IDs and prefix sums untouched.
	matches := make([]*Channel, 0, len(eligible))
	for _, id := range eligible {
		ch := channelsIDM[id]
		if ch == nil {
			return nil, fmt.Errorf("database consistency error: channel #%d does not exist, please contact the administrator", id)
		}
		matches = append(matches, ch)
	}
	return PickWeightedChannel(matches)
}

// PickWeightedChannel selects among channels at the same priority. A set
// with only zero weights is distributed uniformly.
func PickWeightedChannel(targetChannels []*Channel) (*Channel, error) {
	if len(targetChannels) == 0 {
		return nil, errors.New("no channel found")
	}
	sumWeight := 0
	for _, channel := range targetChannels {
		sumWeight += channel.GetWeight()
	}
	// smoothing factor and adjustment
	smoothingFactor := 1
	smoothingAdjustment := 0

	if sumWeight == 0 {
		// when all channels have weight 0, set sumWeight to the number of channels and set smoothing adjustment to 100
		// each channel's effective weight = 100
		sumWeight = len(targetChannels) * 100
		smoothingAdjustment = 100
	} else if sumWeight/len(targetChannels) < 10 {
		// when the average weight is less than 10, set smoothing factor to 100
		smoothingFactor = 100
	}

	// Calculate the total weight of all channels up to endIdx
	totalWeight := sumWeight * smoothingFactor

	// Generate a random value in the range [0, totalWeight)
	randomWeight := rand.Intn(totalWeight)

	// Find a channel based on its weight
	for _, channel := range targetChannels {
		randomWeight -= channel.GetWeight()*smoothingFactor + smoothingAdjustment
		if randomWeight < 0 {
			return channel, nil
		}
	}
	// return null if no channel is not found
	return nil, errors.New("channel not found")
}

func CacheGetChannel(id int) (*Channel, error) {
	if !common.MemoryCacheEnabled {
		return GetChannelById(id, true)
	}
	channelSyncLock.RLock()
	defer channelSyncLock.RUnlock()

	c, ok := channelsIDM[id]
	if !ok {
		return nil, fmt.Errorf("channel #%d no longer exists", id)
	}
	return c, nil
}

func CacheGetChannelInfo(id int) (*ChannelInfo, error) {
	if !common.MemoryCacheEnabled {
		channel, err := GetChannelById(id, true)
		if err != nil {
			return nil, err
		}
		return &channel.ChannelInfo, nil
	}
	channelSyncLock.RLock()
	defer channelSyncLock.RUnlock()

	c, ok := channelsIDM[id]
	if !ok {
		return nil, fmt.Errorf("channel #%d no longer exists", id)
	}
	return &c.ChannelInfo, nil
}

func CacheUpdateChannelStatus(id int, status int) {
	if !common.MemoryCacheEnabled {
		return
	}
	channelSyncLock.Lock()
	defer channelSyncLock.Unlock()
	if channel, ok := channelsIDM[id]; ok {
		channel.Status = status
	}
	if status != common.ChannelStatusEnabled {
		refreshChannelRoutes(id, true)
	}
}

// The caller serializes status changes with key selection using the channel's
// polling lock. Also exclude cache copies and reloads while updating the status
// map and its derived random-key index together.
func applyCachedChannelStatus(id int, usingKey string, status int, reason string) bool {
	channelSyncLock.Lock()
	defer channelSyncLock.Unlock()
	channel := channelsIDM[id]
	if channel == nil {
		return false
	}
	// A request failure must not replace an admin's manual disable.
	before := channel.Status
	if status == common.ChannelStatusAutoDisabled && before == common.ChannelStatusManuallyDisabled {
		return false
	}
	if channel.ChannelInfo.IsMultiKey {
		handlerMultiKeyUpdate(channel, usingKey, status, reason)
	} else if before == status {
		return false
	} else {
		channel.Status = status
	}
	if before != channel.Status && channel.Status != common.ChannelStatusEnabled {
		refreshChannelRoutes(id, true)
	}
	return true
}

// refreshChannelRoutes runs under the cache write lock. Reindex even when
// an update reused the old pointer and changed its priority or weight.
func refreshChannelRoutes(id int, remove bool) {
	for _, key := range routesByChannel[id] {
		routes := group2model2channels[key.group]
		route := routes[key.model]
		if remove {
			route.ids = slices.DeleteFunc(route.ids, func(candidate int) bool { return candidate == id })
		}
		route.index(channelsIDM)
		routes[key.model] = route
	}
	if remove {
		delete(routesByChannel, id)
	}
}

func CacheUpdateChannel(channel *Channel) {
	if !common.MemoryCacheEnabled {
		return
	}
	channelSyncLock.Lock()
	if channel == nil {
		channelSyncLock.Unlock()
		return
	}

	if channelsIDM == nil {
		channelsIDM = make(map[int]*Channel)
	}
	if oldChannel, ok := channelsIDM[channel.Id]; ok {
		logger.LogDebug(nil, "CacheUpdateChannel before: id=%d, name=%s, status=%d, polling_index=%d", channel.Id, channel.Name, channel.Status, oldChannel.ChannelInfo.MultiKeyPollingIndex)
	}
	if channel.ChannelInfo.IsMultiKey {
		// A caller can pass the current snapshot back. Avoid rewriting the
		// key slice while a request holding that snapshot is reading it.
		updated := *channel
		channel = &updated
		channel.Keys = nil
		channel.Keys = channel.GetKeys()
		channel.indexRandomKeys()
	}
	channelsIDM[channel.Id] = channel
	refreshChannelRoutes(channel.Id, channel.Status != common.ChannelStatusEnabled)
	if channel2advancedCustomConfig == nil {
		channel2advancedCustomConfig = make(map[int]*kitdto.AdvancedCustomConfig)
	}
	delete(channel2advancedCustomConfig, channel.Id)
	if channel.Type == constant.ChannelTypeAdvancedCustom {
		if config := channel.GetOtherSettings().AdvancedCustom; config != nil {
			channel2advancedCustomConfig[channel.Id] = config
		}
	}
	logger.LogDebug(nil, "CacheUpdateChannel after: id=%d, name=%s, status=%d, polling_index=%d", channel.Id, channel.Name, channel.Status, channel.ChannelInfo.MultiKeyPollingIndex)
	// Lock ordering: do NOT hold channelSyncLock while calling
	// InvalidatePricingCache. GetPricing acquires updatePricingLock first and then
	// channelSyncLock.RLock (via loadPricingAdvancedCustomConfigs); acquiring
	// updatePricingLock while holding channelSyncLock would be an AB-BA deadlock.
	channelSyncLock.Unlock()
	InvalidatePricingCache()
}
