package model

import (
	"context"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"gorm.io/gorm/clause"
)

const (
	GroupHealthOption              = "GroupHealthMonitors"
	groupHealthIntervalOption      = "GroupHealthIntervalMinutes"
	groupHealthRetryCountOption    = "GroupHealthRetryCount"
	groupHealthRetryIntervalOption = "GroupHealthRetryIntervalSeconds"
	MinGroupHealthInterval         = time.Minute
	MaxGroupHealthInterval         = time.Hour
)

// GroupHealthSchedule controls only idle checks, independently of relay retries.
type GroupHealthSchedule struct {
	Interval      time.Duration
	RetryCount    int
	RetryInterval time.Duration
}

func parseGroupHealthSchedule(options map[string]string) (GroupHealthSchedule, error) {
	minutes, intervalErr := strconv.ParseUint(options[groupHealthIntervalOption], 10, 8)
	retries, countErr := strconv.ParseUint(options[groupHealthRetryCountOption], 10, 8)
	seconds, delayErr := strconv.ParseUint(options[groupHealthRetryIntervalOption], 10, 8)
	interval := time.Duration(minutes) * time.Minute
	if intervalErr != nil || countErr != nil || delayErr != nil ||
		interval < MinGroupHealthInterval || interval > MaxGroupHealthInterval || retries > 5 || seconds > 60 {
		return GroupHealthSchedule{}, common.NewMessage("Invalid group monitoring settings")
	}
	return GroupHealthSchedule{
		Interval: interval, RetryCount: int(retries), RetryInterval: time.Duration(seconds) * time.Second,
	}, nil
}

// Only Name and Model can be published. Group is the exact routing key.
type GroupHealthMonitor struct {
	Group string `json:"group"`
	Name  string `json:"name"`
	Model string `json:"model"`
}

func (m *GroupHealthMonitor) normalize() bool {
	m.Group = strings.TrimSpace(m.Group)
	m.Name = strings.TrimSpace(m.Name)
	m.Model = strings.TrimSpace(m.Model)
	return m.Group != "" && m.Group != "auto" && !strings.Contains(m.Group, ",") &&
		utf8.RuneCountInString(m.Group) <= 64 && m.Name != "" && utf8.RuneCountInString(m.Name) <= 80 &&
		m.Model != "" && !strings.Contains(m.Model, ",") && utf8.RuneCountInString(m.Model) <= 255
}

// GroupHealthTargets is for the administrator's picker and validation only.
// No channel names, connection details, or credentials are needed.
func GroupHealthTargets(ctx context.Context) (map[string][]string, error) {
	var routes []Ability
	if err := DB.WithContext(ctx).Distinct("group", "model").Where("enabled = ?", true).Order("model").Find(&routes).Error; err != nil {
		return nil, err
	}
	targets := make(map[string][]string)
	for _, route := range routes {
		if route.Group != "" && route.Group != "auto" && route.Model != "" {
			targets[route.Group] = append(targets[route.Group], route.Model)
		}
	}
	return targets, nil
}

// Validate new pairs on save. A temporarily unavailable route must not
// invalidate the entire request policy on reload or prevent its removal.
func validateGroupHealthTargets(next *RequestPolicySnapshot) error {
	previous := CurrentRequestPolicy()
	var targets map[string][]string
	for _, monitor := range next.GroupMonitors {
		if previous.GroupHealthModels[monitor.Group] == monitor.Model {
			continue
		}
		if targets == nil {
			var err error
			targets, err = GroupHealthTargets(context.Background())
			if err != nil {
				return err
			}
		}
		if !slices.Contains(targets[monitor.Group], monitor.Model) {
			return common.NewMessage("Select an enabled model for this group.")
		}
	}
	return nil
}

// MigrateGroupHealthMonitors imports unambiguous opt-ins once. Never
// multiply one paid check across several groups or use an internal name
// as a label. The first enabled declaration wins per group.
func MigrateGroupHealthMonitors() error {
	var existing Option
	result := DB.Where(&Option{Key: GroupHealthOption}).Limit(1).Find(&existing)
	if result.Error != nil || result.RowsAffected > 0 {
		return result.Error
	}
	var channels []Channel
	err := DB.Select("group", "models", "settings").Where("status = ? AND settings LIKE ?", common.ChannelStatusEnabled, `%"health_model"%`).Order("id").Find(&channels).Error
	if err != nil {
		return err
	}
	monitors := make([]GroupHealthMonitor, 0, len(channels))
	seen := make(map[string]bool)
	for _, ch := range channels {
		groups := ch.GetGroups()
		var settings dto.ChannelOtherSettings
		if len(groups) != 1 || seen[groups[0]] || common.UnmarshalJsonStr(ch.OtherSettings, &settings) != nil {
			continue
		}
		m := GroupHealthMonitor{Group: groups[0], Name: settings.HealthName, Model: settings.HealthModel}
		if !m.normalize() || !slices.Contains(ch.GetModels(), m.Model) {
			continue
		}
		seen[m.Group] = true
		monitors = append(monitors, m)
	}
	encoded, err := common.Marshal(monitors)
	if err != nil {
		return err
	}
	// A concurrent startup or an administrator's saved list (including [])
	// always takes precedence over these defaults.
	result = DB.Clauses(clause.OnConflict{DoNothing: true}).Create(&Option{Key: GroupHealthOption, Value: string(encoded)})
	if result.Error == nil && result.RowsAffected > 0 {
		BumpSyncTopic(SyncTopicOptions)
	}
	return result.Error
}

// GroupHealthLastStart is a conservative watermark. A previous worker could
// have read any group as early as its start, before the task was finished.
func GroupHealthLastStart(ctx context.Context) (int64, error) {
	var task SystemTask
	err := DB.WithContext(ctx).Select("created_at").
		Where("type = ? AND status = ?", SystemTaskTypeChannelHealth, SystemTaskStatusSucceeded).
		Order("id DESC").Limit(1).Find(&task).Error
	return task.CreatedAt, err
}

// Each completed monitoring cycle has one result. The normal task retention
// policy applies, and a failed or interrupted cycle supplies no observations.
func ChannelHealthResults(ctx context.Context, since int64, limit int) ([]string, error) {
	var results []string
	err := DB.WithContext(ctx).Model(&SystemTask{}).
		Where("type = ? AND status = ? AND updated_at >= ?", SystemTaskTypeChannelHealth, SystemTaskStatusSucceeded, since).
		Order("id DESC").Limit(limit).Pluck("result", &results).Error
	return results, err
}
