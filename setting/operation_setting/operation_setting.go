package operation_setting

import "strings"

var DemoSiteEnabled = false
var SelfUseModeEnabled = false

// AcceptUnsetModelRatioModel controls whether requests may use models without
// a configured price. It is managed globally from the administrator settings.
var AcceptUnsetModelRatioModel = false

// AllowUnpricedModels applies the site policy to both discovery and relay.
// The legacy per-user preference is retained only for DTO compatibility.
func AllowUnpricedModels() bool {
	return SelfUseModeEnabled || AcceptUnsetModelRatioModel
}

var AutomaticDisableKeywords = []string{
	"Your credit balance is too low",
	"This organization has been disabled.",
	"You exceeded your current quota",
	"Permission denied",
	"The security token included in the request is invalid",
	"Operation not allowed",
	"Your account is not authorized",
}

func AutomaticDisableKeywordsToString() string {
	return strings.Join(AutomaticDisableKeywords, "\n")
}

func AutomaticDisableKeywordsFromString(s string) {
	AutomaticDisableKeywords = []string{}
	ak := strings.SplitSeq(s, "\n")
	for k := range ak {
		k = strings.TrimSpace(k)
		k = strings.ToLower(k)
		if k != "" {
			AutomaticDisableKeywords = append(AutomaticDisableKeywords, k)
		}
	}
}
