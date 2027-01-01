package controller

import (
	"cmp"
	"context"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/gin-gonic/gin"
	"golang.org/x/sync/singleflight"
)

const (
	channelHealthWindow  = 24 * time.Hour
	channelHealthBuckets = 48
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

func (channelHealthHandler) Type() string { return model.SystemTaskTypeChannelHealth }
func (channelHealthHandler) Interval() time.Duration {
	return model.CurrentRequestPolicy().GroupHealthSchedule.Interval
}
func (channelHealthHandler) NewPayload() any { return nil }

func (channelHealthHandler) Enabled() bool {
	return len(model.CurrentRequestPolicy().GroupMonitors) != 0
}

func (channelHealthHandler) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	policy := model.CurrentRequestPolicy()
	lastStart, err := model.GroupHealthLastStart(ctx)
	if err != nil {
		finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusFailed, nil, err)
		return
	}
	resolveUser := sync.OnceValues(func() (int, error) { return resolveChannelTestUserID(nil) })
	observations := checkGroupHealth(ctx, policy, lastStart, func(ctx context.Context, channel *model.Channel, options channelTestOptions) testResult {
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

// Load each small batch only when a worker reaches it. Slow upstream checks
// must not turn an old idle snapshot into an extra paid probe.
type scheduledTrafficBatch struct {
	once     sync.Once
	monitors map[string]string
	at       int64
	traffic  map[service.GroupTrafficWindow]service.GroupHealthSample
	err      error
	probed   atomic.Bool
}

func (b *scheduledTrafficBatch) read(ctx context.Context, monitor model.GroupHealthMonitor, now, since int64) (map[service.GroupTrafficWindow]service.GroupHealthSample, error) {
	b.once.Do(func() {
		b.at = now
		b.traffic, b.err = service.GroupTrafficSince(ctx, b.monitors, now, since)
	})
	// Retry a failed batch individually so one damaged group cannot suppress
	// checks for the others. Re-read after a probe or a new clock second.
	if len(b.monitors) > 1 && (b.err != nil || b.at != now || b.probed.Load()) && ctx.Err() == nil {
		return service.GroupTrafficSince(ctx, map[string]string{monitor.Group: monitor.Model}, now, since)
	}
	return b.traffic, b.err
}

func checkGroupHealth(ctx context.Context, policy *model.RequestPolicySnapshot, lastStart int64, probe groupProbe) []service.GroupHealthSample {
	monitors, schedule := policy.GroupMonitors, policy.GroupHealthSchedule
	var mu sync.Mutex
	observations := make([]service.GroupHealthSample, 0, len(monitors))
	concurrency := operation_setting.GetMonitorSetting().ChannelTestConcurrency
	type target struct {
		monitor model.GroupHealthMonitor
		batch   *scheduledTrafficBatch
	}
	targets := make([]target, 0, len(monitors))
	batchSize := 1
	if common.RedisEnabled {
		batchSize = max(8, concurrency)
	}
	for chunk := range slices.Chunk(monitors, batchSize) {
		batch := &scheduledTrafficBatch{monitors: make(map[string]string, len(chunk))}
		for _, monitor := range chunk {
			batch.monitors[monitor.Group] = monitor.Model
			targets = append(targets, target{monitor: monitor, batch: batch})
		}
	}
	runHealthWorkers(ctx, targets, concurrency,
		func(ctx context.Context, work target) channelTestSummary {
			monitor := work.monitor
			now := common.GetTimestamp()
			// Collect across a change of cadence without writing the entire
			// retention window on every short cycle. Overlap the last cycle
			// for delayed Redis updates and de-duplicate when reporting.
			since := min(lastStart, now-int64(schedule.Interval/time.Second))
			traffic, err := work.batch.read(ctx, monitor, now, since)
			if err != nil {
				common.SysError(common.LogText("could not read recent group traffic: %v", err))
				return channelTestSummary{}
			}
			busy := false
			for _, sample := range traffic {
				if sample.Group != monitor.Group || sample.Model != monitor.Model {
					continue
				}
				busy = busy || sample.RecentlyUsed(now, schedule.Interval)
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
			item, ok := probeGroup(ctx, monitor, schedule, probe)
			work.batch.probed.Store(true)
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

// Exhaust the group's eligible channels before trying any of them again.
// Each attempt has its own timeout, but only the final outcome is recorded.
func probeGroup(ctx context.Context, monitor model.GroupHealthMonitor, schedule model.GroupHealthSchedule, probe groupProbe) (service.GroupHealthSample, bool) {
	retry := &service.RetryParam{Ctx: &gin.Context{}, TokenGroup: monitor.Group, ModelName: monitor.Model, ExcludedChannelIDs: []int{}}
	start := time.Now()
	item := service.GroupHealthSample{Group: monitor.Group, Model: monitor.Model}
	attempted := false
	for attempt := range schedule.RetryCount + 1 {
		if attempt > 0 && schedule.RetryInterval > 0 {
			select {
			case <-ctx.Done():
				return item, false
			case <-time.After(schedule.RetryInterval):
			}
		}
		if ctx.Err() != nil {
			return item, false
		}
		channel, group, err := service.CacheGetRandomSatisfiedChannel(retry)
		if err == nil && channel == nil && len(retry.ExcludedChannelIDs) > 0 {
			retry.ExcludedChannelIDs = retry.ExcludedChannelIDs[:0]
			channel, group, err = service.CacheGetRandomSatisfiedChannel(retry)
		}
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
		requestCtx, cancel := context.WithTimeout(ctx, time.Minute)
		result := probe(requestCtx, channel, channelTestOptions{
			group: group, model: monitor.Model, endpoint: endpoint,
			stream: shouldUseStreamForAutomaticChannelTest(channel), healthCheck: true,
		})
		timedOut := requestCtx.Err() == context.DeadlineExceeded
		cancel()
		if ctx.Err() != nil {
			return item, false
		}
		if !timedOut && result.context == nil && result.localErr != nil {
			break
		}
		attempted = true
		// One end-to-end duration per check, including retries and backoff.
		// A group with no route has an availability result but no response time.
		item.LatencyMS = common.GetPointer(time.Since(start).Milliseconds())
		if !timedOut && result.localErr == nil && result.newAPIError == nil {
			item.OK = true
			break
		}
		if !timedOut {
			if result.newAPIError == nil {
				break
			}
			decision, _ := classifyHTTPRelayFailure(result.newAPIError)
			if decision.Action != "retry" {
				break
			}
		}
		retry.ExcludedChannelIDs = append(retry.ExcludedChannelIDs, channel.Id)
	}
	item.At = common.GetTimestamp()
	return item, attempted && ctx.Err() == nil
}

type healthBucket struct {
	// Public history shows rates without disclosing customer request volume.
	Passed       int      `json:"-"`
	Total        int      `json:"-"`
	Availability *float64 `json:"availability"`
	LatencyMS    *int64   `json:"latency_ms"`
	MaxLatencyMS *int64   `json:"max_latency_ms"`
	timing       service.GroupHealthLatency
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
	AsOf            int64            `json:"as_of"`
	IntervalMinutes int              `json:"interval_minutes"`
	Groups          []*publicMonitor `json:"groups"`
}

func buildGroupHealthReport(ctx context.Context, now int64, policy *model.RequestPolicySnapshot) (*groupHealthReport, error) {
	interval := policy.GroupHealthSchedule.Interval
	report := &groupHealthReport{AsOf: now, IntervalMinutes: int(interval / time.Minute), Groups: make([]*publicMonitor, 0, len(policy.GroupMonitors))}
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
	// The previous 24 hours may include checks at a shorter interval.
	results, err := model.ChannelHealthResults(ctx, start, int(channelHealthWindow/model.MinGroupHealthInterval)+1)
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
				current := traffic[key]
				if cmp.Or(
					cmp.Compare(item.Total, current.Total),
					cmp.Compare(item.At, current.At),
					cmp.Compare(item.Timing.Count, current.Timing.Count),
				) > 0 {
					traffic[key] = item
				}
				continue
			}
			row.addObservation(item, now, interval)
		}
	}
	for _, sample := range traffic {
		if sample.Total > 0 && sample.At > start && sample.At <= now {
			byGroup[sample.Group].addObservation(sample, now, interval)
		}
	}
	for _, row := range report.Groups {
		var overall healthBucket
		for i := range row.History {
			bucket := &row.History[i]
			overall.Passed += bucket.Passed
			overall.Total += bucket.Total
			bucket.Availability = bucket.rate()
			if n := int64(bucket.timing.Count); n > 0 {
				bucket.LatencyMS = common.GetPointer((bucket.timing.SumMS + n/2) / n)
				bucket.MaxLatencyMS = &bucket.timing.MaxMS
			}
		}
		row.Availability = overall.rate()
	}
	return report, nil
}

func (row *publicMonitor) addObservation(item service.GroupHealthSample, now int64, interval time.Duration) {
	// Buckets are right-closed, from oldest to newest. Missing checks
	// count as neither downtime nor uptime.
	start := now - int64(channelHealthWindow/time.Second)
	index := (item.At - start - 1) / int64(channelHealthWindow/channelHealthBuckets/time.Second)
	bucket := &row.History[index]
	bucket.timing.Merge(item)
	source := "traffic"
	if item.Total == 0 {
		source = "probe"
		item.Total = 1
		if item.OK {
			item.Passed = 1
		}
	}
	bucket.Total += item.Total
	bucket.Passed += item.Passed
	if item.At < row.CheckedAt || (item.At == row.CheckedAt && source != "traffic") {
		return
	}
	row.CheckedAt, row.Source = item.At, source
	row.LatencyMS = 0
	if item.LatencyMS != nil {
		row.LatencyMS = *item.LatencyMS
	}
	switch {
	case now-item.At > int64(3*interval/time.Second):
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
	refresh  singleflight.Group
}

func cachedGroupHealth(policy *model.RequestPolicySnapshot, now int64) *groupHealthReport {
	healthCache.Lock()
	defer healthCache.Unlock()
	if snapshot := healthCache.report; snapshot != nil && policy.Options[model.GroupHealthOption] == healthCache.settings &&
		snapshot.IntervalMinutes == int(policy.GroupHealthSchedule.Interval/time.Minute) && now-snapshot.AsOf < 15 {
		return snapshot
	}
	return nil
}

func currentChannelHealth(ctx context.Context) (*groupHealthReport, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	policy := model.CurrentRequestPolicy()
	if report := cachedGroupHealth(policy, common.GetTimestamp()); report != nil {
		return report, nil
	}
	settings := policy.Options[model.GroupHealthOption]
	interval := policy.GroupHealthSchedule.Interval
	key := interval.String() + "\x00" + settings
	result := healthCache.refresh.DoChan(key, func() (any, error) {
		now := common.GetTimestamp()
		if cached := cachedGroupHealth(policy, now); cached != nil {
			return cached, nil
		}
		// Each caller may leave independently. Bound the shared database and
		// Redis read even if the initiating request has been canceled.
		refresh, cancel := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
		defer cancel()
		report, err := buildGroupHealthReport(refresh, now, policy)
		if err != nil {
			return nil, err
		}
		healthCache.Lock()
		active := model.CurrentRequestPolicy()
		if active.Options[model.GroupHealthOption] == settings && active.GroupHealthSchedule.Interval == interval {
			healthCache.settings, healthCache.report = settings, report
		}
		healthCache.Unlock()
		return report, nil
	})
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case response := <-result:
		if response.Err != nil {
			return nil, response.Err
		}
		return response.Val.(*groupHealthReport), nil
	}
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
