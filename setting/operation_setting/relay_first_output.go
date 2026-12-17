package operation_setting

import (
	"errors"
	"math"
	"time"

	"github.com/QuantumNous/new-api/common"
)

const RelayFirstOutputPolicyKey = "RelayFirstOutputPolicy"

// RelayFirstOutputPolicy is saved atomically so delay and window cannot disagree.
type RelayFirstOutputPolicy struct {
	Enabled               bool    `json:"enabled"`
	HedgeDelaySeconds     float64 `json:"hedge_delay_seconds"`
	RoundTimeoutSeconds   float64 `json:"round_timeout_seconds"`
	RequestTimeoutSeconds float64 `json:"request_timeout_seconds"`
}

func ParseRelayFirstOutputPolicy(value string) (RelayFirstOutputPolicy, error) {
	policy := RelayFirstOutputPolicy{true, 15, 25, 0}
	if value == "" {
		return policy, nil
	}
	if err := common.UnmarshalJsonStr(value, &policy); err != nil {
		return policy, err
	}
	maxSeconds := float64(math.MaxInt64) / float64(time.Second)
	if math.IsNaN(policy.HedgeDelaySeconds) || math.IsNaN(policy.RoundTimeoutSeconds) || math.IsNaN(policy.RequestTimeoutSeconds) || policy.HedgeDelaySeconds < 0.001 || policy.RoundTimeoutSeconds <= policy.HedgeDelaySeconds ||
		policy.RequestTimeoutSeconds < 0 || policy.RequestTimeoutSeconds > 0 && policy.RequestTimeoutSeconds < 0.001 || policy.RoundTimeoutSeconds >= maxSeconds || policy.RequestTimeoutSeconds >= maxSeconds {
		return policy, errors.New("Invalid first output timing settings")
	}
	return policy, nil
}

func CurrentRelayFirstOutputPolicy() RelayFirstOutputPolicy {
	common.OptionMapRWMutex.RLock()
	value := common.OptionMap[RelayFirstOutputPolicyKey]
	common.OptionMapRWMutex.RUnlock()
	policy, err := ParseRelayFirstOutputPolicy(value)
	if err != nil {
		return RelayFirstOutputPolicy{true, 15, 25, 0}
	}
	return policy
}

func (p RelayFirstOutputPolicy) RequestTimeout() time.Duration {
	if p.RequestTimeoutSeconds > 0 {
		return time.Duration(p.RequestTimeoutSeconds * float64(time.Second))
	}
	return time.Duration(max(common.RelayRequestTimeout, 1)) * time.Second
}
