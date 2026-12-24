package operation_setting

import (
	"errors"
	"math"
	"regexp"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/shopspring/decimal"
)

const SocialBindingRewardsOptionKey = "SocialBindingRewards"

var rewardProviderPattern = regexp.MustCompile(`^(github|discord|google|oidc|linuxdo|telegram|wechat|custom:[1-9][0-9]*)$`)
var rewardAmountPattern = regexp.MustCompile(`^[0-9]{1,16}(\.[0-9]{1,12})?$`)

// ParseSocialBindingRewards converts configured USD amounts to wallet units.
func ParseSocialBindingRewards(value string) (map[string]int, error) {
	var amounts map[string]string
	if err := common.UnmarshalJsonStr(value, &amounts); err != nil || amounts == nil || len(amounts) > 100 {
		return nil, errors.New("Invalid parameters")
	}
	rewards := make(map[string]int, len(amounts))
	for provider, amount := range amounts {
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
