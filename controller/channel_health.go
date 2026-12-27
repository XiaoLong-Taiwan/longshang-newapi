package controller

import (
	"context"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/gin-gonic/gin"
)

const (
	channelHealthInterval = service.GroupHealthInterval
	channelHealthWindow   = 24 * time.Hour
	channelHealthBuckets  = 48
)

// Choose a single endpoint for both the request path and its body. In
// particular, bge-reranker models also match the embedding naming pattern.
func channelHealthEndpoint(channel *model.Channel, modelName string) (string, bool) {
	// An alias can hide an embedding, reranker, Responses-only or image
	// model. Use the gateway's normal mapping chain before choosing a body.
	if mapping := channel.GetModelMapping(); mapping != "" && mapping != "{}" {
		c := &gin.Context{}
		c.Set("model_mapping", mapping)
		info := &relaycommon.RelayInfo{OriginModelName: modelName}
		if err := helper.ModelMappedHelper(c, info, nil); err != nil {
			return "", false
		}
		if info.IsModelMapped {
			modelName = info.UpstreamModelName
		}
	}
	name := strings.ToLower(modelName)
	switch {
	case isChannelHealthImageModel(modelName):
		return "", false
	case channel.Type == constant.ChannelTypeTaskPlugin:
		return "", true // use the provider's configured routes
	case channel.Type == constant.ChannelTypeCodex, strings.Contains(name, "codex"), common.IsOpenAIResponseOnlyModel(name):
		return string(constant.EndpointTypeOpenAIResponse), true
	case strings.Contains(name, "rerank"):
		return string(constant.EndpointTypeJinaRerank), true
	case channel.Type == constant.ChannelTypeMokaAI, strings.Contains(name, "embed"), strings.HasPrefix(name, "m3e"), strings.Contains(name, "bge-"):
		return string(constant.EndpointTypeEmbeddings), true
	default:
		return string(constant.EndpointTypeOpenAI), true
	}
}

type channelHealthHandler struct{}

func (channelHealthHandler) Type() string            { return model.SystemTaskTypeChannelHealth }
func (channelHealthHandler) Interval() time.Duration { return channelHealthInterval }
func (channelHealthHandler) NewPayload() any         { return nil }

func (channelHealthHandler) Enabled() bool {
	return len(model.CurrentRequestPolicy().GroupMonitors) != 0
}

func (channelHealthHandler) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	monitors := model.CurrentRequestPolicy().GroupMonitors
	resolveUser := sync.OnceValues(func() (int, error) { return resolveChannelTestUserID(nil) })
	observations := checkGroupHealth(ctx, monitors, func(ctx context.Context, channel *model.Channel, options channelTestOptions) testResult {
		userID, err := resolveUser()
		if err != nil {
			common.SysError(common.LogText("failed to resolve group health check user: %v", err))
			return testResult{localErr: err}
		}
		return testChannel(ctx, channel, userID, options)
	})
	if ctx.Err() != nil {
		finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusFailed, nil, ctx.Err())
		return
	}
	finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusSucceeded, observations, nil)
}

type groupProbe func(context.Context, *model.Channel, channelTestOptions) testResult

func checkGroupHealth(ctx context.Context, monitors []model.GroupHealthMonitor, probe groupProbe) []service.GroupHealthSample {
	var mu sync.Mutex
	observations := make([]service.GroupHealthSample, 0, len(monitors))
	runHealthWorkers(ctx, monitors, operation_setting.GetMonitorSetting().ChannelTestConcurrency,
		func(ctx context.Context, monitor model.GroupHealthMonitor) channelTestSummary {
			now := common.GetTimestamp()
			traffic, err := service.RecentGroupTraffic(ctx, map[string]string{monitor.Group: monitor.Model}, now)
			if err != nil {
				common.SysError(common.LogText("could not read recent group traffic: %v", err))
				return channelTestSummary{}
			}
			busy := false
			for _, sample := range traffic {
				busy = busy || sample.RecentlyUsed(now)
				if sample.Total > 0 {
					sample.UsedAt = 0
					mu.Lock()
					observations = append(observations, sample)
					mu.Unlock()
				}
			}
			if busy || ctx.Err() != nil || isChannelHealthImageModel(monitor.Model) {
				return channelTestSummary{}
			}
			item, ok := probeGroup(ctx, monitor, probe)
			if !ok {
				return channelTestSummary{}
			}
			mu.Lock()
			observations = append(observations, item)
			mu.Unlock()
			return channelTestSummary{Tested: 1}
		}, nil)
	return observations
}

// Use the same priority, weight and exclusion rules as a real group request.
// Retries share one deadline and produce just one observation.
func probeGroup(ctx context.Context, monitor model.GroupHealthMonitor, probe groupProbe) (service.GroupHealthSample, bool) {
	requestCtx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	retry := &service.RetryParam{Ctx: &gin.Context{}, TokenGroup: monitor.Group, ModelName: monitor.Model, ExcludedChannelIDs: []int{}}
	start := time.Now()
	item := service.GroupHealthSample{Group: monitor.Group, Model: monitor.Model}
	attempted := false
	limit := min(max(common.RelayMaxUpstreamCalls, 1), maxRelayCandidates)
	for range limit {
		if requestCtx.Err() != nil {
			break
		}
		channel, group, err := service.CacheGetRandomSatisfiedChannel(retry)
		if err != nil {
			common.SysError(common.LogText("group health routing failed: %v", err))
			return item, false
		}
		if channel == nil {
			// No enabled route is itself an availability failure.
			attempted = true
			break
		}
		if group != monitor.Group || !slices.Contains(channel.GetGroups(), group) || channel.Status != common.ChannelStatusEnabled {
			return item, false
		}
		endpoint, supported := channelHealthEndpoint(channel, monitor.Model)
		if !supported || channel.Type == constant.ChannelTypeSora {
			break
		}
		result := probe(requestCtx, channel, channelTestOptions{
			group: group, model: monitor.Model, endpoint: endpoint,
			stream: shouldUseStreamForAutomaticChannelTest(channel), healthCheck: true,
		})
		if result.context == nil && result.localErr != nil {
			break
		}
		attempted = true
		if requestCtx.Err() == nil && result.localErr == nil && result.newAPIError == nil {
			item.OK = true
			break
		}
		if result.newAPIError == nil {
			break
		}
		decision, _ := classifyHTTPRelayFailure(result.newAPIError)
		if decision.Action != "retry" {
			break
		}
		retry.ExcludedChannelIDs = append(retry.ExcludedChannelIDs, channel.Id)
	}
	item.At, item.LatencyMS = time.Now().Unix(), time.Since(start).Milliseconds()
	return item, attempted && ctx.Err() == nil
}

type healthBucket struct {
	// Public history shows rates without disclosing customer request volume.
	Passed       int      `json:"-"`
	Total        int      `json:"-"`
	Availability *float64 `json:"availability"`
}

func (b healthBucket) rate() *float64 {
	if b.Total == 0 {
		return nil
	}
	return common.GetPointer(100 * float64(b.Passed) / float64(b.Total))
}

type publicMonitor struct {
	Name         string                             `json:"name"`
	Model        string                             `json:"model"`
	Status       string                             `json:"status"`
	Source       string                             `json:"source"`
	Availability *float64                           `json:"availability"`
	CheckedAt    int64                              `json:"checked_at"`
	LatencyMS    int64                              `json:"latency_ms"`
	History      [channelHealthBuckets]healthBucket `json:"history"`
}

type groupHealthReport struct {
	AsOf   int64            `json:"as_of"`
	Groups []*publicMonitor `json:"groups"`
}

func buildGroupHealthReport(ctx context.Context, now int64, policy *model.RequestPolicySnapshot) (*groupHealthReport, error) {
	report := &groupHealthReport{AsOf: now, Groups: make([]*publicMonitor, 0, len(policy.GroupMonitors))}
	byGroup := make(map[string]*publicMonitor, len(policy.GroupMonitors))
	for _, monitor := range policy.GroupMonitors {
		row := &publicMonitor{Name: monitor.Name, Model: monitor.Model, Status: "pending"}
		byGroup[monitor.Group] = row
		report.Groups = append(report.Groups, row)
	}
	if len(byGroup) == 0 {
		return report, nil
	}
	start := now - int64(channelHealthWindow/time.Second)
	results, err := model.ChannelHealthResults(ctx, start, int(channelHealthWindow/channelHealthInterval)+1)
	if err != nil {
		return nil, err
	}
	// Include traffic immediately, even before the next task runs. A window
	// can appear in the live cache and multiple task snapshots. Count only
	// its most complete version, even when many requests share a timestamp.
	traffic, err := service.RecentGroupTraffic(ctx, policy.GroupHealthModels, now)
	if err != nil {
		common.SysError(common.LogText("could not read current group traffic: %v", err))
	}
	for _, result := range results {
		var items []service.GroupHealthSample
		if err := common.UnmarshalJsonStr(result, &items); err != nil {
			continue
		}
		for _, item := range items {
			row := byGroup[item.Group]
			if row == nil || row.Model != item.Model || item.At <= start || item.At > now {
				continue
			}
			if item.Total > 0 {
				key := item.Window()
				if current := traffic[key]; item.Total > current.Total || (item.Total == current.Total && item.At > current.At) {
					traffic[key] = item
				}
				continue
			}
			row.addObservation(item, now)
		}
	}
	for _, sample := range traffic {
		if sample.Total > 0 && sample.At > start && sample.At <= now {
			byGroup[sample.Group].addObservation(sample, now)
		}
	}
	for _, row := range report.Groups {
		var overall healthBucket
		for i := range row.History {
			bucket := &row.History[i]
			overall.Passed += bucket.Passed
			overall.Total += bucket.Total
			bucket.Availability = bucket.rate()
		}
		row.Availability = overall.rate()
	}
	return report, nil
}

func (row *publicMonitor) addObservation(item service.GroupHealthSample, now int64) {
	// Buckets are right-closed, from oldest to newest. Missing checks
	// count as neither downtime nor uptime.
	start := now - int64(channelHealthWindow/time.Second)
	index := (item.At - start - 1) / int64(channelHealthWindow/channelHealthBuckets/time.Second)
	source := "traffic"
	if item.Total == 0 {
		source = "probe"
		item.Total = 1
		if item.OK {
			item.Passed = 1
		}
	}
	row.History[index].Total += item.Total
	row.History[index].Passed += item.Passed
	if item.At < row.CheckedAt || (item.At == row.CheckedAt && source != "traffic") {
		return
	}
	row.CheckedAt, row.LatencyMS, row.Source = item.At, item.LatencyMS, source
	switch {
	case now-item.At > int64(3*channelHealthInterval/time.Second):
		row.Status = "stale"
	case item.OK:
		row.Status = "up"
	default:
		row.Status = "down"
	}
}

// Cache only the public projection. Refreshing the page never sends a probe.
var healthCache struct {
	sync.Mutex
	settings string
	report   *groupHealthReport
}

func currentChannelHealth(ctx context.Context) (*groupHealthReport, error) {
	healthCache.Lock()
	defer healthCache.Unlock()
	now := common.GetTimestamp()
	policy := model.CurrentRequestPolicy()
	settings := policy.Options[model.GroupHealthOption]
	if snapshot := healthCache.report; snapshot != nil && settings == healthCache.settings && now-snapshot.AsOf < 15 {
		return snapshot, nil
	}
	report, err := buildGroupHealthReport(ctx, now, policy)
	if err == nil {
		healthCache.settings, healthCache.report = settings, report
	}
	return report, err
}

func GetGroupHealth(c *gin.Context) {
	report, err := currentChannelHealth(c.Request.Context())
	if err != nil {
		common.ApiErrorT(c, "Unable to load group status")
		return
	}
	if c.FullPath() == "/api/channel-health" {
		// Preserve the original response shape for older consoles.
		common.ApiSuccess(c, gin.H{"as_of": report.AsOf, "channels": report.Groups})
		return
	}
	common.ApiSuccess(c, report)
}

func GetGroupHealthTargets(c *gin.Context) {
	targets, err := model.GroupHealthTargets(c.Request.Context())
	if err != nil {
		common.ApiErrorT(c, "Failed to load settings")
		return
	}
	common.ApiSuccess(c, targets)
}
