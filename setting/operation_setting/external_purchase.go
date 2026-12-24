package operation_setting

import (
	"errors"
	"net/url"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

const ExternalPurchasePlatformsOptionKey = "ExternalPurchasePlatforms"

type ExternalPurchasePlatform struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	URL     string `json:"url"`
	Logo    string `json:"logo"`
	Fee     string `json:"fee"`
	Enabled bool   `json:"enabled"`
}

func ParseExternalPurchasePlatforms(value string) ([]ExternalPurchasePlatform, error) {
	var platforms []ExternalPurchasePlatform
	if err := common.UnmarshalJsonStr(value, &platforms); err != nil || platforms == nil || len(platforms) > 50 {
		return nil, errors.New("Invalid parameters")
	}
	seen := make(map[string]bool)
	for i := range platforms {
		platform := &platforms[i]
		platform.Name = strings.TrimSpace(platform.Name)
		if !gatewayIDPattern.MatchString(platform.ID) || seen[platform.ID] || platform.Name == "" || len(platform.Name) > 100 || len(platform.Fee) > 200 {
			return nil, errors.New("Invalid parameters")
		}
		seen[platform.ID] = true
		for _, address := range []string{platform.URL, platform.Logo} {
			if address == "" && address == platform.Logo {
				continue
			}
			parsed, err := url.Parse(address)
			if err != nil || (parsed.Scheme != "https" && parsed.Scheme != "http") || parsed.Host == "" || parsed.User != nil || len(address) > 2048 {
				return nil, errors.New("Invalid parameters")
			}
		}
		if platform.URL == "" {
			return nil, errors.New("Invalid parameters")
		}
	}
	return platforms, nil
}

func GetExternalPurchasePlatforms() []ExternalPurchasePlatform {
	common.OptionMapRWMutex.RLock()
	value := common.OptionMap[ExternalPurchasePlatformsOptionKey]
	common.OptionMapRWMutex.RUnlock()
	if value == "" {
		return []ExternalPurchasePlatform{}
	}
	platforms, err := ParseExternalPurchasePlatforms(value)
	if err != nil {
		return []ExternalPurchasePlatform{}
	}
	enabled := make([]ExternalPurchasePlatform, 0, len(platforms))
	for _, platform := range platforms {
		if platform.Enabled {
			enabled = append(enabled, platform)
		}
	}
	return enabled
}
