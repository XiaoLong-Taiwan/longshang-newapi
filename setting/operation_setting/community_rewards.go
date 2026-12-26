package operation_setting

import (
	"errors"
	"math"
	"net/url"
	"regexp"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/shopspring/decimal"
)

const SocialBindingRewardsOptionKey = "SocialBindingRewards"

type SocialBindingRewardSetting struct {
	Quota int    `json:"-"`
	Name  string `json:"name,omitempty"`
	Logo  string `json:"logo,omitempty"`
}

var rewardProviderPattern = regexp.MustCompile(`^(github|discord|google|oidc|linuxdo|telegram|wechat|custom:[1-9][0-9]*)$`)
var rewardAmountPattern = regexp.MustCompile(`^[0-9]{1,16}(\.[0-9]{1,12})?$`)

// ParseSocialBindingRewards accepts legacy amount strings and configured cards.
// An offer's display fields and credit must come from the same settings snapshot.
func ParseSocialBindingRewards(value string) (map[string]SocialBindingRewardSetting, error) {
	var raw map[string]any
	if err := common.UnmarshalJsonStr(value, &raw); err != nil || raw == nil || len(raw) > 100 {
		return nil, errors.New("Invalid parameters")
	}
	rewards := make(map[string]SocialBindingRewardSetting, len(raw))
	if len(raw) == 0 {
		return rewards, nil
	}
	rate := common.QuotaPerUnit
	if !(rate > 0) || math.IsInf(rate, 0) {
		return nil, errors.New("Invalid parameters")
	}
	for provider, entry := range raw {
		var reward SocialBindingRewardSetting
		enabled := true
		var amount string
		switch item := entry.(type) {
		case string:
			amount = item
		case map[string]any:
			amount, _ = item["amount"].(string)
			reward.Name, _ = item["name"].(string)
			reward.Logo, _ = item["logo"].(string)
			if value, exists := item["enabled"]; exists {
				var ok bool
				enabled, ok = value.(bool)
				if !ok {
					return nil, errors.New("Invalid parameters")
				}
			}
			if logo := reward.Logo; logo != "" {
				parsed, err := url.Parse(logo)
				if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" || parsed.User != nil || len(logo) > 2048 {
					return nil, errors.New("Invalid parameters")
				}
			}
		default:
			return nil, errors.New("Invalid parameters")
		}
		amount = strings.TrimSpace(amount)
		if !rewardProviderPattern.MatchString(provider) || !rewardAmountPattern.MatchString(amount) {
			return nil, errors.New("Invalid parameters")
		}
		usd, err := decimal.NewFromString(amount)
		if err != nil {
			return nil, errors.New("Invalid parameters")
		}
		reward.Quota, err = common.WalletQuotaFromDecimalStrict(usd.Mul(decimal.NewFromFloat(rate)))
		if err != nil {
			return nil, errors.New("Invalid parameters")
		}
		if enabled {
			rewards[provider] = reward
		}
	}
	return rewards, nil
}

func GetSocialBindingRewards() (map[string]SocialBindingRewardSetting, error) {
	common.OptionMapRWMutex.RLock()
	value := common.OptionMap[SocialBindingRewardsOptionKey]
	common.OptionMapRWMutex.RUnlock()
	if value == "" {
		value = "{}"
	}
	return ParseSocialBindingRewards(value)
}
