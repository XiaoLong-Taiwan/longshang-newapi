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
	Amount  string `json:"amount"`
	Name    string `json:"name,omitempty"`
	Logo    string `json:"logo,omitempty"`
	Enabled bool   `json:"enabled"`
}

var rewardProviderPattern = regexp.MustCompile(`^(github|discord|google|oidc|linuxdo|telegram|wechat|custom:[1-9][0-9]*)$`)
var rewardAmountPattern = regexp.MustCompile(`^[0-9]{1,16}(\.[0-9]{1,12})?$`)

// ParseSocialBindingRewards converts configured USD amounts to wallet units.
func ParseSocialBindingRewards(value string) (map[string]int, error) {
	var raw map[string]any
	if err := common.UnmarshalJsonStr(value, &raw); err != nil || raw == nil || len(raw) > 100 {
		return nil, errors.New("Invalid parameters")
	}
	rewards := make(map[string]int, len(raw))
	for provider, entry := range raw {
		amount := ""
		if text, ok := entry.(string); ok {
			amount = text
		} else if object, ok := entry.(map[string]any); ok {
			if text, ok := object["amount"].(string); ok {
				amount = text
			}
			if logo, ok := object["logo"].(string); ok && logo != "" {
				parsed, parseErr := url.Parse(logo)
				if parseErr != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" || parsed.User != nil || len(logo) > 2048 {
					return nil, errors.New("Invalid parameters")
				}
			}
		} else {
			return nil, errors.New("Invalid parameters")
		}
		amount = strings.TrimSpace(amount)
		if !rewardProviderPattern.MatchString(provider) || !rewardAmountPattern.MatchString(amount) {
			return nil, errors.New("Invalid parameters")
		}
		usd, err := decimal.NewFromString(strings.TrimSpace(amount))
		if err != nil || usd.IsNegative() || common.QuotaPerUnit <= 0 || math.IsNaN(common.QuotaPerUnit) || math.IsInf(common.QuotaPerUnit, 0) {
			return nil, errors.New("Invalid parameters")
		}
		quota, err := common.WalletQuotaFromDecimalStrict(usd.Mul(decimal.NewFromFloat(common.QuotaPerUnit)))
		if err != nil {
			return nil, errors.New("Invalid parameters")
		}
		if object, ok := entry.(map[string]any); ok {
			enabled, exists := object["enabled"].(bool)
			if exists && !enabled {
				continue
			}
		}
		rewards[provider] = quota
	}
	return rewards, nil
}

func GetSocialBindingRewards() (map[string]int, error) {
	common.OptionMapRWMutex.RLock()
	value := common.OptionMap[SocialBindingRewardsOptionKey]
	common.OptionMapRWMutex.RUnlock()
	if value == "" {
		value = "{}"
	}
	return ParseSocialBindingRewards(value)
}

func GetSocialBindingRewardSettings() map[string]SocialBindingRewardSetting {
	common.OptionMapRWMutex.RLock()
	value := common.OptionMap[SocialBindingRewardsOptionKey]
	common.OptionMapRWMutex.RUnlock()
	var raw map[string]any
	if common.UnmarshalJsonStr(value, &raw) != nil {
		return map[string]SocialBindingRewardSetting{}
	}
	settings := make(map[string]SocialBindingRewardSetting, len(raw))
	for provider, entry := range raw {
		if text, ok := entry.(string); ok {
			settings[provider] = SocialBindingRewardSetting{Amount: text, Enabled: true}
			continue
		}
		if object, ok := entry.(map[string]any); ok {
			amount, _ := object["amount"].(string)
			name, _ := object["name"].(string)
			logo, _ := object["logo"].(string)
			enabled, exists := object["enabled"].(bool)
			if !exists {
				enabled = true
			}
			settings[provider] = SocialBindingRewardSetting{Amount: amount, Name: name, Logo: logo, Enabled: enabled}
		}
	}
	return settings
}
