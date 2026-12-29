package operation_setting

import (
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/config"
)

const (
	ModelSquareSortManual = "manual"
	ModelSquareSortUsage  = "usage"
	ModelSquareSortMixed  = "mixed"

	ModelSquareMetricRequests = "requests"
	ModelSquareMetricTokens   = "tokens"
)

// ModelSquareGroupCategory is a display section, not a grant of group access.
type ModelSquareGroupCategory struct {
	Name   string   `json:"name"`
	Icon   string   `json:"icon"`
	Groups []string `json:"groups"`
}

// ModelSquareSetting holds the model square's recommended order and filters.
type ModelSquareSetting struct {
	SortMode        string                     `json:"sort_mode"`   // manual, usage or mixed
	SortMetric      string                     `json:"sort_metric"` // usage metric: requests or tokens
	SortDays        int                        `json:"sort_days"`   // usage period in days: 1, 7 or 30
	SortModels      []string                   `json:"sort_models"` // manual order, or the pinned models in mixed mode
	GroupCategories []ModelSquareGroupCategory `json:"group_categories"`
}

// An empty manual list keeps the model square in name order.
var modelSquareSetting = ModelSquareSetting{
	SortMode:        ModelSquareSortManual,
	SortMetric:      ModelSquareMetricTokens,
	SortDays:        7,
	SortModels:      []string{},
	GroupCategories: []ModelSquareGroupCategory{},
}

func init() {
	config.GlobalConfig.Register("model_square_setting", &modelSquareSetting)
}

func GetModelSquareSetting() *ModelSquareSetting {
	return &modelSquareSetting
}

// ModelSquareCategoriesForGroups returns nil for automatic categories and an
// empty list if the administrator's categories are all hidden from this viewer.
func ModelSquareCategoriesForGroups(usable map[string]string) []ModelSquareGroupCategory {
	// Option updates can reuse slice storage. Copy the visible groups under
	// the same lock so neither filtering nor response encoding shares it.
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	if len(modelSquareSetting.GroupCategories) == 0 {
		return nil
	}
	visible := make([]ModelSquareGroupCategory, 0, len(modelSquareSetting.GroupCategories))
	for _, category := range modelSquareSetting.GroupCategories {
		var groups []string
		for _, group := range category.Groups {
			if _, ok := usable[group]; ok {
				groups = append(groups, group)
			}
		}
		if len(groups) > 0 {
			category.Groups = groups
			visible = append(visible, category)
		}
	}
	return visible
}

var modelSquareIcon = regexp.MustCompile(`^[A-Za-z0-9_]{1,64}(\.Color)?$`)

func validModelSquareCategories(value string) bool {
	// The editor reads the original JSON, so require the exact field names
	// and distinguish a blank icon from a missing or null one.
	var categories []map[string]any
	if common.UnmarshalJsonStr(value, &categories) != nil || categories == nil {
		return false
	}
	names := make(map[string]bool, len(categories))
	assigned := make(map[string]bool)
	for _, category := range categories {
		name, _ := category["name"].(string)
		if len(category) != 3 || name == "" || name != strings.TrimSpace(name) || utf8.RuneCountInString(name) > 48 {
			return false
		}
		key := strings.ToLower(name)
		if names[key] {
			return false
		}
		names[key] = true
		icon, ok := category["icon"].(string)
		if !ok || (icon != "" && !modelSquareIcon.MatchString(icon)) {
			return false
		}
		groups, ok := category["groups"].([]any)
		if !ok {
			return false
		}
		for _, id := range groups {
			group, _ := id.(string)
			if strings.TrimSpace(group) == "" || group == "auto" || group == "all" || assigned[group] {
				return false
			}
			assigned[group] = true
		}
	}
	return true
}

// ValidateModelSquareOption rejects settings the model square cannot use.
func ValidateModelSquareOption(key, value string) error {
	setting, ok := strings.CutPrefix(key, "model_square_setting.")
	if !ok {
		return nil
	}
	valid := false
	switch setting {
	case "group_categories":
		if !validModelSquareCategories(value) {
			return common.NewMessage("Invalid model square group categories")
		}
		return nil
	case "sort_mode":
		valid = slices.Contains([]string{ModelSquareSortManual, ModelSquareSortUsage, ModelSquareSortMixed}, value)
	case "sort_metric":
		valid = value == ModelSquareMetricRequests || value == ModelSquareMetricTokens
	case "sort_days":
		valid = slices.Contains([]string{"1", "7", "30"}, value)
	case "sort_models":
		var names []string
		valid = common.UnmarshalJsonStr(value, &names) == nil
	}
	if !valid {
		return common.NewMessage("Invalid model square order setting")
	}
	return nil
}
