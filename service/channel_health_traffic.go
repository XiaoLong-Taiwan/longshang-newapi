package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/go-redis/redis/v8"
)

// Internal task results never contain upstream responses or errors. The model
// is stored with the channel ID so that changing it starts a fresh history.
type ChannelHealthSample struct {
	UsedAt    int64  `json:"used,omitempty"`
	ChannelID int    `json:"id"`
	Model     string `json:"model"`
	At        int64  `json:"at"`
	LatencyMS int64  `json:"ms"`
	OK        bool   `json:"ok"`
	// A positive total denotes a traffic window. Existing task results
	// without counters still represent one scheduled check.
	Total  int `json:"total,omitempty"`
	Passed int `json:"passed,omitempty"`
}

// A window belongs to the public monitor, not to the model requested by a
// customer. No user identifiers, request bodies or upstream messages are kept.
const ChannelHealthInterval = 5 * time.Minute
const trafficWindowSeconds = int64(ChannelHealthInterval / time.Second)

type ChannelTrafficWindow struct {
	channelID int
	model     string
	slot      int64
}

func (w ChannelTrafficWindow) redisKey() string {
	return fmt.Sprintf("channel-health:v2:%d:%d:%s", w.channelID, w.slot, w.model)
}

func (s ChannelHealthSample) Window() ChannelTrafficWindow {
	return ChannelTrafficWindow{s.ChannelID, s.Model, s.At / trafficWindowSeconds}
}

func (s ChannelHealthSample) RecentlyUsed(now int64) bool {
	return s.UsedAt > now-trafficWindowSeconds
}

// Keep the current window and two preceding windows so a slow or late
// scheduler can still collect the last complete sample. Reads never drain
// counters, including on another master or after a failed write.
var localTraffic = struct {
	sync.Mutex
	windows     map[ChannelTrafficWindow]ChannelHealthSample
	lastCleanup int64
	sequence    uint64
}{windows: make(map[ChannelTrafficWindow]ChannelHealthSample)}

// Each process owns one cumulative snapshot per window. Publishing the same
// snapshot twice after a timeout is safe. A slow write cannot undo a newer one.
var trafficSource = common.GetUUID()

type trafficSnapshot struct {
	sample   ChannelHealthSample
	sequence uint64
}

func (s trafficSnapshot) publish(ctx context.Context, target redis.Scripter) {
	payload, err := common.Marshal(s.sample)
	if err != nil {
		return
	}
	// Activity-only windows have no result timestamp.
	key := ChannelTrafficWindow{s.sample.ChannelID, s.sample.Model, s.sample.UsedAt / trafficWindowSeconds}
	// EVAL also works in a pipeline on a cold Redis server, where Run
	// cannot see NOSCRIPT until after the commands have been sent.
	recordTrafficScript.Eval(ctx, target, []string{key.redisKey()}, trafficSource, s.sequence, payload, 3*trafficWindowSeconds)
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

func channelHealthModel(info *relaycommon.RelayInfo) string {
	if info == nil || info.ChannelMeta == nil || info.IsChannelTest || info.ChannelId <= 0 ||
		strings.TrimSpace(info.ChannelOtherSettings.HealthName) == "" {
		return ""
	}
	return strings.TrimSpace(info.ChannelOtherSettings.HealthModel)
}

// MarkChannelInUse suppresses idle probes without recording a result for
// in-progress or canceled generations.
func MarkChannelInUse(info *relaycommon.RelayInfo) {
	markChannelInUse(info, nil)
}

func (lease *HTTPRelayLease) MarkChannelInUse(info *relaycommon.RelayInfo) {
	markChannelInUse(info, lease)
}

func markChannelInUse(info *relaycommon.RelayInfo, lease *HTTPRelayLease) {
	if modelName := channelHealthModel(info); modelName != "" {
		recordChannelTraffic(info.ChannelId, modelName, time.Now().Unix(), 0, perfmetrics.OutcomeIgnored, lease)
	}
}

// WebSocket generations have no HTTP capacity lease. Mark the channel as
// in use until the call finishes, even if a response spans several checks.
// An idle Responses socket between calls does not keep the channel busy.
func BeginWebSocketChannelTraffic(ctx context.Context, info *relaycommon.RelayInfo) func(*types.NewAPIError) {
	modelName := channelHealthModel(info)
	if modelName == "" {
		return func(*types.NewAPIError) {}
	}
	id := info.ChannelId
	MarkChannelInUse(info)
	started := time.Now()
	done := make(chan struct{})
	go func() {
		ticker := time.NewTicker(ChannelHealthInterval / 2)
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				recordChannelTraffic(id, modelName, now.Unix(), 0, perfmetrics.OutcomeIgnored, nil)
			}
		}
	}()
	return func(apiErr *types.NewAPIError) {
		close(done)
		ObserveChannelTraffic(ctx, info, started, apiErr)
	}
}

// Record each attempted upstream separately, before the next retry reuses
// RelayInfo. A rejected user prompt is activity but is not an outage.
func ObserveChannelTraffic(ctx context.Context, info *relaycommon.RelayInfo, started time.Time, apiErr *types.NewAPIError) {
	observeChannelTraffic(ctx, info, started, apiErr, nil)
}

func (lease *HTTPRelayLease) ObserveChannelTraffic(ctx context.Context, info *relaycommon.RelayInfo, started time.Time, apiErr *types.NewAPIError) {
	observeChannelTraffic(ctx, info, started, apiErr, lease)
}

func observeChannelTraffic(ctx context.Context, info *relaycommon.RelayInfo, started time.Time, apiErr *types.NewAPIError, lease *HTTPRelayLease) {
	modelName := channelHealthModel(info)
	if modelName == "" || started.IsZero() {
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
	now := time.Now()
	recordChannelTraffic(info.ChannelId, modelName, now.Unix(), now.Sub(started).Milliseconds(), outcome, lease)
}

func recordChannelTraffic(channelID int, modelName string, at, latencyMS int64, outcome perfmetrics.Outcome, lease *HTTPRelayLease) {
	key := ChannelTrafficWindow{channelID, modelName, at / trafficWindowSeconds}
	localTraffic.Lock()
	if key.slot > localTraffic.lastCleanup {
		for window := range localTraffic.windows {
			if window.slot < key.slot-2 {
				delete(localTraffic.windows, window)
			}
		}
		localTraffic.lastCleanup = key.slot
	}
	entry := localTraffic.windows[key]
	entry.ChannelID, entry.Model = channelID, modelName
	entry.UsedAt = max(entry.UsedAt, at)
	if outcome != perfmetrics.OutcomeIgnored {
		entry.Total++
		if outcome == perfmetrics.OutcomeSuccess {
			entry.Passed++
		}
		if at >= entry.At {
			entry.At, entry.LatencyMS, entry.OK = at, latencyMS, outcome == perfmetrics.OutcomeSuccess
		}
	}
	localTraffic.windows[key] = entry
	localTraffic.sequence++
	snapshot := trafficSnapshot{sample: entry, sequence: localTraffic.sequence}
	localTraffic.Unlock()

	if lease != nil {
		// Publish with the lease release so another scheduler never sees
		// an idle channel between the last generation and its snapshot.
		if lease.client != nil {
			lease.traffic = &snapshot
		}
		return
	}
	if !common.RedisEnabled || common.RDB == nil {
		return
	}
	queueTrafficSnapshot(common.RDB, key, snapshot)
}

// WebSockets have no lease. Coalesce updates to each window while Redis
// is busy and bound both the backlog and the number of connections used.
const maxPendingTraffic = 1024

var trafficPublisher = struct {
	sync.Mutex
	pending map[ChannelTrafficWindow]trafficSnapshot
	running bool
}{pending: make(map[ChannelTrafficWindow]trafficSnapshot)}

func queueTrafficSnapshot(client *redis.Client, key ChannelTrafficWindow, snapshot trafficSnapshot) {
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

// A public refresh batches all the reads. The worker also checks the target
// immediately before its turn, rather than using a snapshot from queue time.
func RecentChannelTraffic(ctx context.Context, monitors map[int]string, now int64) (map[ChannelTrafficWindow]ChannelHealthSample, error) {
	entries := make(map[ChannelTrafficWindow]ChannelHealthSample)
	slot := now / trafficWindowSeconds
	localTraffic.Lock()
	for id, modelName := range monitors {
		for offset := range int64(3) {
			key := ChannelTrafficWindow{id, modelName, slot - offset}
			if sample, ok := localTraffic.windows[key]; ok {
				entries[key] = sample
			}
		}
	}
	localTraffic.Unlock()
	if !common.RedisEnabled || common.RDB == nil || len(monitors) == 0 {
		return entries, nil
	}

	readCtx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	commands := make(map[ChannelTrafficWindow]*redis.StringStringMapCmd, len(monitors)*3)
	_, err := common.RDB.Pipelined(readCtx, func(pipe redis.Pipeliner) error {
		for id, modelName := range monitors {
			for offset := range int64(3) {
				key := ChannelTrafficWindow{id, modelName, slot - offset}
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
			var snapshot ChannelHealthSample
			if !ok || common.UnmarshalJsonStr(payload, &snapshot) != nil ||
				snapshot.ChannelID != key.channelID || snapshot.Model != key.model || snapshot.UsedAt/trafficWindowSeconds != key.slot ||
				snapshot.Passed < 0 || snapshot.Passed > snapshot.Total || (snapshot.Total > 0 && snapshot.Window() != key) {
				return entries, errors.New("invalid channel traffic snapshot")
			}
			entry.ChannelID, entry.Model = key.channelID, key.model
			entry.UsedAt = max(entry.UsedAt, snapshot.UsedAt)
			entry.Total += snapshot.Total
			entry.Passed += snapshot.Passed
			if snapshot.At > entry.At || (snapshot.At == entry.At && !snapshot.OK) {
				entry.At, entry.OK, entry.LatencyMS = snapshot.At, snapshot.OK, snapshot.LatencyMS
			}
			entries[key] = entry
		}
	}
	return entries, nil
}
