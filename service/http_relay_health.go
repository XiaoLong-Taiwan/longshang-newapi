package service

import (
	"context"
	"crypto/sha256"
	"fmt"
	"math/rand/v2"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/go-redis/redis/v8"
)

type httpRelayCircuit struct {
	until    time.Time
	failures int
	probe    string
}

var httpRelayHealth = struct {
	sync.Mutex
	active map[int]int
	rest   map[[32]byte]*httpRelayCircuit
	probes int
}{active: make(map[int]int), rest: make(map[[32]byte]*httpRelayCircuit)}

// All keys share a Redis Cluster hash slot so admission and recovery are atomic.
const httpRelayRedisPrefix = "relay:{http-relay}:"

var httpRelayAcquire = redis.NewScript(`
local clock = redis.call('TIME')
local now = clock[1]*1000 + math.floor(clock[2]/1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
redis.call('ZREMRANGEBYSCORE', KEYS[3], '-inf', now)
if tonumber(redis.call('ZSCORE', KEYS[1], ARGV[1]) or '0') > now then
 if redis.call('HGET', KEYS[2], 'probe') == ARGV[1] then return 2 end
 return 1
end
if tonumber(redis.call('HGET', KEYS[2], 'until') or '0') > now then return -1 end
if tonumber(ARGV[2]) > 0 and redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then return 0 end
local probe = redis.call('EXISTS', KEYS[2])
if probe == 1 then
 if tonumber(redis.call('HGET', KEYS[2], 'probe_until') or '0') > now then return -2 end
 if redis.call('ZCARD', KEYS[3]) >= tonumber(ARGV[4]) then return -3 end
 redis.call('HSET', KEYS[2], 'probe', ARGV[1], 'probe_until', now+tonumber(ARGV[3]), 'probe_generation', redis.call('HGET', KEYS[2], 'failures') or '0')
 redis.call('ZADD', KEYS[3], now+tonumber(ARGV[3]), ARGV[1])
 redis.call('PEXPIRE', KEYS[3], ARGV[3])
end
redis.call('ZADD', KEYS[1], now+tonumber(ARGV[3]), ARGV[1])
redis.call('PEXPIRE', KEYS[1], ARGV[3])
return 1+probe
`)

var httpRelayRenew = redis.NewScript(`
local clock = redis.call('TIME')
local now = clock[1]*1000 + math.floor(clock[2]/1000)
if tonumber(redis.call('ZSCORE', KEYS[1], ARGV[1]) or '0') <= now then return 0 end
if ARGV[3] == '1' then
 if redis.call('HGET', KEYS[2], 'probe') ~= ARGV[1] or tonumber(redis.call('HGET', KEYS[2], 'probe_until') or '0') <= now then return 0 end
 redis.call('HSET', KEYS[2], 'probe_until', now+tonumber(ARGV[2]))
 redis.call('ZADD', KEYS[3], now+tonumber(ARGV[2]), ARGV[1])
 redis.call('PEXPIRE', KEYS[3], ARGV[2])
end
redis.call('ZADD', KEYS[1], now+tonumber(ARGV[2]), ARGV[1])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1
`)

var httpRelayFinish = redis.NewScript(`
local clock = redis.call('TIME')
local now = clock[1]*1000 + math.floor(clock[2]/1000)
local valid = tonumber(redis.call('ZSCORE', KEYS[1], ARGV[1]) or '0') > now
redis.call('ZREM', KEYS[1], ARGV[1])
redis.call('ZREM', KEYS[3], ARGV[1])
local ownsProbe = redis.call('HGET', KEYS[2], 'probe') == ARGV[1]
local generationMatches = redis.call('HGET', KEYS[2], 'probe_generation') == redis.call('HGET', KEYS[2], 'failures')
if ownsProbe then redis.call('HDEL', KEYS[2], 'probe', 'probe_until', 'probe_generation') end
if not valid then return 0 end
if ARGV[2] == 'success' and ownsProbe and generationMatches then redis.call('DEL', KEYS[2]) end
if ARGV[2] ~= 'failure' then return 0 end
local failures = tonumber(redis.call('HGET', KEYS[2], 'failures') or '0')+1
local delay = math.max(tonumber(ARGV[3]), math.min(100*2^math.min(failures, 8), 30000)+tonumber(ARGV[4]))
local untilTime = math.max(tonumber(redis.call('HGET', KEYS[2], 'until') or '0'), now+delay)
redis.call('HSET', KEYS[2], 'failures', failures, 'until', untilTime)
redis.call('PEXPIRE', KEYS[2], math.max(86400000, delay+60000))
return untilTime-now
`)

// HTTPRelayLease owns one generation slot. Redis renewal failure cancels work.
type HTTPRelayLease struct {
	ctx        context.Context
	cancel     context.CancelFunc
	once       sync.Once
	done       chan struct{}
	renewed    chan struct{}
	client     *redis.Client
	traffic    *trafficSnapshot
	keys       []string
	owner      string
	id         int
	source     [32]byte
	probe      bool
	until      time.Time
	generation int
}

// HTTPRelayChannelBusy checks the existing generation leases without
// acquiring a slot or changing the channel's recovery circuit.
func HTTPRelayChannelBusy(ctx context.Context, id int) (bool, error) {
	if common.RedisEnabled && common.RDB != nil {
		ctx, cancel := context.WithTimeout(ctx, time.Second)
		defer cancel()
		key := fmt.Sprintf("%schannel:%d", httpRelayRedisPrefix, id)
		count, err := common.RDB.ZCount(ctx, key, fmt.Sprintf("(%d", time.Now().UnixMilli()), "+inf").Result()
		return count > 0, err
	}
	httpRelayHealth.Lock()
	defer httpRelayHealth.Unlock()
	return httpRelayHealth.active[id] > 0, nil
}

func HTTPRelaySource(endpoint, model, key string) [32]byte {
	return sha256.Sum256([]byte(endpoint + "\x00" + model + "\x00" + key))
}

// AcquireHTTPRelayChannel never queues. Saturated candidates yield immediately.
func AcquireHTTPRelayChannel(ctx context.Context, id int, source [32]byte) (*HTTPRelayLease, string) {
	if ctx.Err() != nil {
		return nil, "request_context_done"
	}
	lease := &HTTPRelayLease{id: id, source: source, owner: common.NewRequestId(), done: make(chan struct{}), renewed: make(chan struct{})}
	lease.ctx, lease.cancel = context.WithCancel(ctx)
	if common.RedisEnabled {
		lease.client = common.RDB
		if lease.client == nil {
			lease.cancel()
			return nil, "channel_coordination_unavailable"
		}
		lease.keys = []string{fmt.Sprintf("%schannel:%d", httpRelayRedisPrefix, id), fmt.Sprintf("%ssource:%x", httpRelayRedisPrefix, source), httpRelayRedisPrefix + "probes"}
		callCtx, cancel := context.WithTimeout(ctx, time.Second)
		result, err := httpRelayAcquire.Run(callCtx, lease.client, lease.keys, lease.owner, common.RelayChannelConcurrency, max(common.RelayCapacityLeaseSeconds, 3)*1000, max(common.RelayRecoveryConcurrency, 1)).Int()
		cancel()
		if err != nil {
			lease.cancel()
			return nil, "channel_coordination_unavailable"
		}
		if result <= 0 {
			lease.cancel()
			switch result {
			case 0:
				return nil, "channel_at_capacity"
			case -1:
				return nil, "channel_cooling_down"
			case -2:
				return nil, "channel_recovery_in_progress"
			default:
				return nil, "channel_recovery_at_capacity"
			}
		}
		lease.probe = result == 2
		go lease.renew()
		return lease, ""
	}
	close(lease.renewed)
	httpRelayHealth.Lock()
	defer httpRelayHealth.Unlock()
	circuit := httpRelayHealth.rest[source]
	reason := ""
	switch {
	case circuit != nil && time.Now().Before(circuit.until):
		reason = "channel_cooling_down"
	case common.RelayChannelConcurrency > 0 && httpRelayHealth.active[id] >= common.RelayChannelConcurrency:
		reason = "channel_at_capacity"
	case circuit != nil && circuit.probe != "":
		reason = "channel_recovery_in_progress"
	case circuit != nil && httpRelayHealth.probes >= max(common.RelayRecoveryConcurrency, 1):
		reason = "channel_recovery_at_capacity"
	}
	if reason != "" {
		lease.cancel()
		return nil, reason
	}
	if circuit != nil {
		lease.probe = true
		lease.generation = circuit.failures
		circuit.probe = lease.owner
		httpRelayHealth.probes++
	}
	httpRelayHealth.active[id]++
	return lease, ""
}

func (lease *HTTPRelayLease) Context() context.Context { return lease.ctx }
func (lease *HTTPRelayLease) IsProbe() bool            { return lease.probe }

func (lease *HTTPRelayLease) renew() {
	defer close(lease.renewed)
	ttl := time.Duration(max(common.RelayCapacityLeaseSeconds, 3)) * time.Second
	ticker := time.NewTicker(ttl / 3)
	defer ticker.Stop()
	for {
		select {
		case <-lease.done:
			return
		case <-lease.ctx.Done():
			return
		case <-ticker.C:
			ctx, cancel := context.WithTimeout(lease.ctx, min(ttl/6, time.Second))
			probe := 0
			if lease.probe {
				probe = 1
			}
			result, err := httpRelayRenew.Run(ctx, lease.client, lease.keys, lease.owner, ttl.Milliseconds(), probe).Int()
			cancel()
			if err != nil || result != 1 {
				lease.cancel()
				return
			}
		}
	}
}

// Finish is idempotent. Only a validated recovery generation closes the circuit.
func (lease *HTTPRelayLease) Finish(outcome string, retryAfter time.Time) time.Time {
	lease.once.Do(func() {
		close(lease.done)
		<-lease.renewed
		defer lease.cancel()
		if lease.client != nil {
			ctx, cancel := context.WithTimeout(context.Background(), time.Second)
			defer cancel()
			args := []any{lease.owner, outcome, max(time.Until(retryAfter).Milliseconds(), 0), rand.N(100)}
			var finish *redis.Cmd
			if lease.traffic == nil {
				finish = httpRelayFinish.Run(ctx, lease.client, lease.keys, args...)
			} else {
				// One round trip, in order. Read the release result separately:
				// a Redis error on the monitor key must not mask the cooldown.
				_, _ = lease.client.Pipelined(ctx, func(pipe redis.Pipeliner) error {
					lease.traffic.publish(ctx, pipe)
					finish = httpRelayFinish.Eval(ctx, pipe, lease.keys, args...)
					return nil
				})
			}
			delay, err := finish.Int64()
			if err == nil && delay > 0 {
				lease.until = time.Now().Add(time.Duration(delay) * time.Millisecond)
			}
			return
		}
		httpRelayHealth.Lock()
		defer httpRelayHealth.Unlock()
		httpRelayHealth.active[lease.id]--
		if httpRelayHealth.active[lease.id] == 0 {
			delete(httpRelayHealth.active, lease.id)
		}
		circuit := httpRelayHealth.rest[lease.source]
		ownsProbe := circuit != nil && circuit.probe == lease.owner
		if lease.probe {
			httpRelayHealth.probes--
		}
		if ownsProbe {
			circuit.probe = ""
		}
		if outcome == "success" && ownsProbe && lease.generation == circuit.failures {
			delete(httpRelayHealth.rest, lease.source)
			return
		}
		if outcome != "failure" {
			return
		}
		if circuit == nil {
			if len(httpRelayHealth.rest) >= 4096 {
				return
			}
			circuit = &httpRelayCircuit{}
			httpRelayHealth.rest[lease.source] = circuit
		}
		circuit.failures++
		delay := min(100*time.Millisecond<<min(circuit.failures, 8), 30*time.Second) + time.Duration(rand.N(100))*time.Millisecond
		until := time.Now().Add(delay)
		if retryAfter.After(until) {
			until = retryAfter
		}
		if until.After(circuit.until) {
			circuit.until = until
		}
		lease.until = circuit.until
	})
	return lease.until
}
