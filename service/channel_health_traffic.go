package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/go-redis/redis/v8"
)

// Internal task results never contain upstream responses or errors. The model
// is stored with the resolved routing group so that changing it starts a fresh history.
type GroupHealthSample struct {
	UsedAt    int64  `json:"used,omitempty"`
	Group     string `json:"group"`
	Model     string `json:"model"`
	At        int64  `json:"at"`
	LatencyMS *int64 `json:"ms,omitempty"`
	OK        bool   `json:"ok"`
	// A positive total denotes a traffic window. Existing task results
	// without counters still represent one scheduled check.
	Total  int                `json:"total,omitempty"`
	Passed int                `json:"passed,omitempty"`
	Timing GroupHealthLatency `json:"timing,omitzero"`
}

// Keep the latest latency for the live status, and cumulative timings for
// traffic windows. Counts may be smaller than Total during a rolling upgrade.
type GroupHealthLatency struct {
	Count int   `json:"n"`
	SumMS int64 `json:"sum"`
	MaxMS int64 `json:"max"`
}

func (l *GroupHealthLatency) record(ms int64) {
	l.Count++
	l.SumMS += ms
	l.MaxMS = max(l.MaxMS, ms)
}

func (l *GroupHealthLatency) Merge(sample GroupHealthSample) {
	timing := sample.Timing
	if timing.Count > 0 && timing.Count <= sample.Total && timing.MaxMS >= 0 && timing.SumMS >= timing.MaxMS {
		l.Count += timing.Count
		l.SumMS += timing.SumMS
		l.MaxMS = max(l.MaxMS, timing.MaxMS)
		return
	}
	// Probes and older traffic snapshots carry just one measured duration.
	// A missing measurement differs from a request completed in under 1 ms.
	if sample.LatencyMS != nil && *sample.LatencyMS >= 0 {
		l.record(*sample.LatencyMS)
	}
}

// Keep the existing slot boundaries across schedule changes so that matching
// cumulative snapshots still deduplicate. Retain a full maximum interval plus
// three slots for the current partial window, delayed runs and retries.
const (
	trafficWindow        = 5 * time.Minute
	trafficWindowSeconds = int64(trafficWindow / time.Second)
	trafficWindowCount   = int64(model.MaxGroupHealthInterval/trafficWindow) + 3
)

// A window belongs to the public monitor, not to the model requested by a
// customer. No user identifiers, request bodies or upstream messages are kept.
type GroupTrafficWindow struct {
	group string
	model string
	slot  int64
}

func (w GroupTrafficWindow) redisKey() string {
	return fmt.Sprintf("group-health:v1:%d:%d:%s:%s", w.slot, len(w.group), w.group, w.model)
}

func (s GroupHealthSample) Window() GroupTrafficWindow {
	return GroupTrafficWindow{s.Group, s.Model, s.At / trafficWindowSeconds}
}

func (s GroupHealthSample) RecentlyUsed(now int64, interval time.Duration) bool {
	return s.UsedAt > now-int64(interval/time.Second)
}

// Reads never drain counters, including on another master or after a failed write.
var localTraffic = struct {
	sync.Mutex
	windows     map[GroupTrafficWindow]GroupHealthSample
	lastCleanup int64
	sequence    uint64
}{windows: make(map[GroupTrafficWindow]GroupHealthSample)}

// Each process owns one cumulative snapshot per window. Publishing the same
// snapshot twice after a timeout is safe. A slow write cannot undo a newer one.
var trafficSource = common.GetUUID()

type trafficSnapshot struct {
	sample   GroupHealthSample
	sequence uint64
}

func (s trafficSnapshot) publish(ctx context.Context, target redis.Scripter) {
	payload, err := common.Marshal(s.sample)
	if err != nil {
		return
	}
	// Activity-only windows have no result timestamp.
	key := GroupTrafficWindow{s.sample.Group, s.sample.Model, s.sample.UsedAt / trafficWindowSeconds}
	// EVAL also works in a pipeline on a cold Redis server, where Run
	// cannot see NOSCRIPT until after the commands have been sent.
	recordTrafficScript.Eval(ctx, target, []string{key.redisKey()}, trafficSource, s.sequence, payload, trafficWindowCount*trafficWindowSeconds)
}

var recordTrafficScript = redis.NewScript(`
local previous = redis.call('HGET', KEYS[1], ARGV[1])
if previous and tonumber(string.match(previous, '^(%d+):')) >= tonumber(ARGV[2]) then
 return 0
end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2] .. ':' .. ARGV[3])
redis.call('EXPIRE', KEYS[1], ARGV[4])
return 1
`)

// GroupTraffic belongs to one request (or one WebSocket generation).
// The relay coordinator records one final outcome per resolved group, even
// when it retries a different channel or races several providers in parallel.
type GroupTraffic struct {
	groups map[string]*groupAttempt
}

type groupAttempt struct {
	model   string
	started time.Time
	stop    context.CancelFunc
	outcome perfmetrics.Outcome
	ended   time.Time
}

func (traffic *GroupTraffic) Begin(ctx context.Context, info *relaycommon.RelayInfo) {
	if info == nil || info.ChannelMeta == nil || info.ChannelId <= 0 || info.IsChannelTest {
		return
	}
	group := info.UsingGroup
	if group == "" || group == "auto" || traffic.groups[group] != nil {
		return
	}
	modelName := model.CurrentRequestPolicy().GroupHealthModels[group]
	if modelName == "" {
		return
	}
	if traffic.groups == nil {
		traffic.groups = make(map[string]*groupAttempt)
	}
	active, stop := context.WithCancel(ctx)
	started := time.Now()
	traffic.groups[group] = &groupAttempt{model: modelName, started: started, stop: stop, outcome: perfmetrics.OutcomeIgnored}
	recordGroupTraffic(group, modelName, started.Unix(), 0, perfmetrics.OutcomeIgnored)
	// Stay busy even when the operator shortens the interval mid-stream.
	go func() {
		ticker := time.NewTicker(model.MinGroupHealthInterval / 2)
		defer ticker.Stop()
		for {
			select {
			case <-active.Done():
				return
			case now := <-ticker.C:
				recordGroupTraffic(group, modelName, now.Unix(), 0, perfmetrics.OutcomeIgnored)
			}
		}
	}()
}

func (traffic *GroupTraffic) Observe(ctx context.Context, info *relaycommon.RelayInfo, apiErr *types.NewAPIError) {
	if info == nil {
		return
	}
	attempt := traffic.groups[info.UsingGroup]
	if attempt == nil || attempt.outcome == perfmetrics.OutcomeSuccess {
		return
	}
	if apiErr != nil {
		// The operator may map an upstream 504 to a public 400. Classify the
		// original status without changing the error used by routing.
		if apiErr.UpstreamStatusCode >= 400 && apiErr.UpstreamStatusCode != apiErr.StatusCode {
			original := *apiErr
			original.StatusCode = original.UpstreamStatusCode
			apiErr = &original
		}
		if RelayErrorSource(apiErr) == "local" {
			return
		}
	}
	outcome := perfmetrics.ClassifyRelayOutcome(ctx, info, apiErr)
	if outcome == perfmetrics.OutcomeSuccess && info.StreamStatus != nil {
		// A generic [DONE] marker cannot replace a protocol-required terminal
		// event. Match HTTPStreamFailure while preserving ignored cancellations.
		stream := info.StreamStatus.OutcomeSnapshot()
		if stream.ExpectsTerminal && stream.Response == relaycommon.ResponseOutcomeUnknown {
			outcome = perfmetrics.OutcomeFailure
		}
	}
	if outcome != perfmetrics.OutcomeIgnored {
		attempt.outcome, attempt.ended = outcome, time.Now()
	}
}

func (traffic *GroupTraffic) Finish() {
	for group, attempt := range traffic.groups {
		attempt.stop()
		ended := attempt.ended
		if ended.IsZero() {
			ended = time.Now()
		}
		recordGroupTraffic(group, attempt.model, ended.Unix(), ended.Sub(attempt.started).Milliseconds(), attempt.outcome)
	}
	traffic.groups = nil
}

func recordGroupTraffic(group, modelName string, at, latencyMS int64, outcome perfmetrics.Outcome) {
	key := GroupTrafficWindow{group, modelName, at / trafficWindowSeconds}
	localTraffic.Lock()
	if key.slot > localTraffic.lastCleanup {
		for window := range localTraffic.windows {
			if window.slot <= key.slot-trafficWindowCount {
				delete(localTraffic.windows, window)
			}
		}
		localTraffic.lastCleanup = key.slot
	}
	entry := localTraffic.windows[key]
	entry.Group, entry.Model = group, modelName
	entry.UsedAt = max(entry.UsedAt, at)
	if outcome != perfmetrics.OutcomeIgnored {
		entry.Total++
		entry.Timing.record(latencyMS)
		if outcome == perfmetrics.OutcomeSuccess {
			entry.Passed++
		}
		if at >= entry.At {
			entry.At, entry.LatencyMS, entry.OK = at, &latencyMS, outcome == perfmetrics.OutcomeSuccess
		}
	}
	localTraffic.windows[key] = entry
	localTraffic.sequence++
	snapshot := trafficSnapshot{sample: entry, sequence: localTraffic.sequence}
	localTraffic.Unlock()

	if !common.RedisEnabled || common.RDB == nil {
		return
	}
	queueTrafficSnapshot(common.RDB, key, snapshot)
}

// Coalesce updates to each window while Redis
// is busy and bound both the backlog and the number of connections used.
const maxPendingTraffic = 1024

var trafficPublisher = struct {
	sync.Mutex
	pending map[GroupTrafficWindow]trafficSnapshot
	running bool
}{pending: make(map[GroupTrafficWindow]trafficSnapshot)}

func queueTrafficSnapshot(client *redis.Client, key GroupTrafficWindow, snapshot trafficSnapshot) {
	trafficPublisher.Lock()
	defer trafficPublisher.Unlock()
	current, queued := trafficPublisher.pending[key]
	if queued && current.sequence >= snapshot.sequence || !queued && len(trafficPublisher.pending) >= maxPendingTraffic {
		return
	}
	trafficPublisher.pending[key] = snapshot
	if !trafficPublisher.running {
		trafficPublisher.running = true
		go publishPendingTraffic(client)
	}
}

func publishPendingTraffic(client *redis.Client) {
	for {
		trafficPublisher.Lock()
		if len(trafficPublisher.pending) == 0 {
			trafficPublisher.running = false
			trafficPublisher.Unlock()
			return
		}
		var batch []trafficSnapshot
		for key, snapshot := range trafficPublisher.pending {
			batch = append(batch, snapshot)
			delete(trafficPublisher.pending, key)
			if len(batch) == 64 {
				break
			}
		}
		trafficPublisher.Unlock()
		ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
		// Failed writes stay visible locally and are included in the next
		// cumulative snapshot. A monitor outage must not stall generation.
		_, _ = client.Pipelined(ctx, func(pipe redis.Pipeliner) error {
			for _, snapshot := range batch {
				snapshot.publish(ctx, pipe)
			}
			return nil
		})
		cancel()
	}
}

// A public refresh includes all retained traffic, even if the schedule was
// just shortened and the worker has not yet gathered the previous interval.
func RecentGroupTraffic(ctx context.Context, monitors map[string]string, now int64) (map[GroupTrafficWindow]GroupHealthSample, error) {
	return GroupTrafficSince(ctx, monitors, now, 0)
}

// GroupTrafficSince reads complete slots, overlapping one preceding slot
// for late cumulative updates. Redis reads are batched in a single pipeline.
func GroupTrafficSince(ctx context.Context, monitors map[string]string, now, since int64) (map[GroupTrafficWindow]GroupHealthSample, error) {
	entries := make(map[GroupTrafficWindow]GroupHealthSample)
	slot := now / trafficWindowSeconds
	count := min(trafficWindowCount, max(0, slot-since/trafficWindowSeconds)+2)
	localTraffic.Lock()
	for group, modelName := range monitors {
		for offset := range count {
			key := GroupTrafficWindow{group, modelName, slot - offset}
			if sample, ok := localTraffic.windows[key]; ok {
				entries[key] = sample
			}
		}
	}
	localTraffic.Unlock()
	if !common.RedisEnabled || len(monitors) == 0 {
		return entries, nil
	}

	if common.RDB == nil {
		return entries, errors.New("group traffic cache unavailable")
	}
	readCtx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	commands := make(map[GroupTrafficWindow]*redis.StringStringMapCmd, len(monitors)*int(count))
	_, err := common.RDB.Pipelined(readCtx, func(pipe redis.Pipeliner) error {
		for group, modelName := range monitors {
			for offset := range count {
				key := GroupTrafficWindow{group, modelName, slot - offset}
				commands[key] = pipe.HGetAll(readCtx, key.redisKey())
			}
		}
		return nil
	})
	if err != nil {
		return entries, err
	}
	for key, command := range commands {
		entry, local := entries[key]
		for source, value := range command.Val() {
			if source == trafficSource && local {
				continue
			}
			_, payload, ok := strings.Cut(value, ":")
			var snapshot GroupHealthSample
			if !ok || common.UnmarshalJsonStr(payload, &snapshot) != nil ||
				snapshot.Group != key.group || snapshot.Model != key.model || snapshot.UsedAt/trafficWindowSeconds != key.slot ||
				snapshot.Passed < 0 || snapshot.Passed > snapshot.Total || (snapshot.Total > 0 && snapshot.Window() != key) {
				return entries, errors.New("invalid group traffic snapshot")
			}
			entry.Group, entry.Model = key.group, key.model
			entry.UsedAt = max(entry.UsedAt, snapshot.UsedAt)
			entry.Total += snapshot.Total
			entry.Passed += snapshot.Passed
			if snapshot.Total > 0 {
				entry.Timing.Merge(snapshot)
			}
			if snapshot.At > entry.At || (snapshot.At == entry.At && !snapshot.OK) {
				entry.At, entry.OK, entry.LatencyMS = snapshot.At, snapshot.OK, snapshot.LatencyMS
			}
			entries[key] = entry
		}
	}
	return entries, nil
}
