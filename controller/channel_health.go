package controller

import (
	"context"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/gin-gonic/gin"
)

const (
	channelHealthInterval = service.ChannelHealthInterval
	channelHealthWindow   = 24 * time.Hour
	channelHealthBuckets  = 48
)

// A monitor is opt-in. Never infer a public label from the internal channel
// name, or fall back to a different model after an upstream model update.
func channelMonitor(channel *model.Channel) (dto.ChannelOtherSettings, error) {
	var settings dto.ChannelOtherSettings
	if channel.OtherSettings == "" {
		return settings, nil
	}
	if err := common.UnmarshalJsonStr(channel.OtherSettings, &settings); err != nil {
		return settings, err
	}
	settings.HealthName = strings.TrimSpace(settings.HealthName)
	settings.HealthModel = strings.TrimSpace(settings.HealthModel)
	if settings.HealthModel == "" && settings.HealthName == "" {
		return settings, nil
	}
	if settings.HealthName == "" || utf8.RuneCountInString(settings.HealthName) > 80 {
		return settings, common.NewMessage("Enter a public alias of up to 80 characters.")
	}
	if settings.HealthModel != "" {
		for name := range strings.SplitSeq(channel.Models, ",") {
			if settings.HealthModel == strings.TrimSpace(name) {
				return settings, nil
			}
		}
	}
	return settings, common.NewMessage("Select a model configured for this channel.")
}

func validateChannelMonitor(channel *model.Channel) error {
	settings, err := channelMonitor(channel)
	if err != nil || settings.HealthModel == "" {
		return err
	}
	if slices.Contains(unsupportedTestChannelTypes, channel.Type) || channel.Type == constant.ChannelTypeSora {
		plugin, bound := service.PluginOfChannel(channel)
		if !bound || !plugin.Meta.HasProviderPart() {
			return common.NewMessage("This channel type does not support health checks.")
		}
	}
	return nil
}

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
	enabled, err := model.HasActiveChannelMonitors(context.Background())
	if err != nil {
		common.SysError(common.LogText("failed to look up channel monitors: %v", err))
	}
	return enabled
}

func (channelHealthHandler) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	channels, err := model.ChannelHealthTargets(ctx, true)
	if err != nil {
		finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusFailed, nil, err)
		return
	}
	resolveUser := sync.OnceValues(func() (int, error) { return resolveChannelTestUserID(nil) })
	observations := checkChannelHealth(ctx, channels, func(ctx context.Context, channel *model.Channel, options channelTestOptions) testResult {
		userID, err := resolveUser()
		if err != nil {
			common.SysError(common.LogText("failed to resolve channel health check user: %v", err))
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

func checkChannelHealth(ctx context.Context, channels []*model.Channel,
	probe func(context.Context, *model.Channel, channelTestOptions) testResult,
) []service.ChannelHealthSample {
	var mu sync.Mutex
	observations := make([]service.ChannelHealthSample, 0, len(channels))
	runChannelTestWorkers(ctx, channels, operation_setting.GetMonitorSetting().ChannelTestConcurrency,
		func(ctx context.Context, channel *model.Channel) channelTestSummary {
			config, err := channelMonitor(channel)
			if err != nil || config.HealthModel == "" || channel.Status != common.ChannelStatusEnabled {
				return channelTestSummary{}
			}
			// Check for streams still in progress before looking at completed
			// attempts. A finishing relay records its result before releasing
			// its lease, so it cannot fall between the two reads.
			busy, err := service.HTTPRelayChannelBusy(ctx, channel.Id)
			if err != nil {
				common.SysError(common.LogText("could not check active channel requests: %v", err))
				return channelTestSummary{}
			}
			now := common.GetTimestamp()
			traffic, err := service.RecentChannelTraffic(ctx, map[int]string{channel.Id: config.HealthModel}, now)
			if err != nil {
				// A cache outage is not evidence that a paid check is needed.
				common.SysError(common.LogText("could not read recent channel traffic: %v", err))
				return channelTestSummary{}
			}
			for _, sample := range traffic {
				if sample.RecentlyUsed(now) {
					busy = true
				}
				if sample.Total > 0 {
					sample.UsedAt = 0 // Only the live scheduler needs the last activity time.
					mu.Lock()
					observations = append(observations, sample)
					mu.Unlock()
				}
			}
			if busy || ctx.Err() != nil {
				return channelTestSummary{}
			}
			endpoint, supported := channelHealthEndpoint(channel, config.HealthModel)
			if !supported {
				return channelTestSummary{}
			}
			// Use the channel's normal test adapter, without invoking the
			// automatic disable/recovery policy or updating routing latency.
			requestCtx, cancel := context.WithTimeout(ctx, time.Minute)
			defer cancel()
			start := time.Now()
			result := probe(requestCtx, channel, channelTestOptions{
				model:       config.HealthModel,
				endpoint:    endpoint,
				stream:      shouldUseStreamForAutomaticChannelTest(channel),
				healthCheck: true,
			})
			// A missing provider or local test user means there was no
			// request to measure. Do not count it as an outage.
			if ctx.Err() != nil || (result.context == nil && result.localErr != nil) {
				return channelTestSummary{}
			}
			item := service.ChannelHealthSample{
				ChannelID: channel.Id, Model: config.HealthModel, At: time.Now().Unix(),
				LatencyMS: time.Since(start).Milliseconds(),
				OK:        requestCtx.Err() == nil && result.localErr == nil && result.newAPIError == nil,
			}
			mu.Lock()
			observations = append(observations, item)
			mu.Unlock()
			return channelTestSummary{Tested: 1}
		}, nil)
	return observations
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

type channelHealthReport struct {
	AsOf     int64            `json:"as_of"`
	Channels []*publicMonitor `json:"channels"`
}

func buildChannelHealthReport(ctx context.Context, now int64) (*channelHealthReport, error) {
	channels, err := model.ChannelHealthTargets(ctx, false)
	if err != nil {
		return nil, err
	}
	report := &channelHealthReport{AsOf: now, Channels: make([]*publicMonitor, 0, len(channels))}
	byID := make(map[int]*publicMonitor, len(channels))
	monitors := make(map[int]string, len(channels))
	for _, channel := range channels {
		settings, err := channelMonitor(channel)
		if err != nil || settings.HealthModel == "" {
			continue
		}
		row := &publicMonitor{Name: settings.HealthName, Model: settings.HealthModel, Status: "pending"}
		if channel.Status != common.ChannelStatusEnabled {
			row.Status = "paused"
		}
		byID[channel.Id] = row
		monitors[channel.Id] = settings.HealthModel
		report.Channels = append(report.Channels, row)
	}
	if len(byID) == 0 {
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
	traffic, err := service.RecentChannelTraffic(ctx, monitors, now)
	if err != nil {
		common.SysError(common.LogText("could not read current channel traffic: %v", err))
	}
	for _, result := range results {
		var items []service.ChannelHealthSample
		if err := common.UnmarshalJsonStr(result, &items); err != nil {
			continue
		}
		for _, item := range items {
			row := byID[item.ChannelID]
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
			byID[sample.ChannelID].addObservation(sample, now)
		}
	}
	for _, row := range report.Channels {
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

func (row *publicMonitor) addObservation(item service.ChannelHealthSample, now int64) {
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
	if row.Status == "paused" {
		return
	}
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
	report *channelHealthReport
}

func currentChannelHealth(ctx context.Context) (*channelHealthReport, error) {
	healthCache.Lock()
	defer healthCache.Unlock()
	now := common.GetTimestamp()
	if snapshot := healthCache.report; snapshot != nil && now-snapshot.AsOf < 15 {
		return snapshot, nil
	}
	report, err := buildChannelHealthReport(ctx, now)
	if err == nil {
		healthCache.report = report
	}
	return report, err
}

func GetChannelHealth(c *gin.Context) {
	report, err := currentChannelHealth(c.Request.Context())
	if err != nil {
		common.ApiErrorT(c, "Unable to load channel health")
		return
	}
	common.ApiSuccess(c, report)
}
