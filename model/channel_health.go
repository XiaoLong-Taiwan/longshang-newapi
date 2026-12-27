package model

import (
	"context"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// Only the scheduled worker needs the connection settings and channel keys.
// The LIKE predicate is a prefilter. The caller validates the JSON and model.
func monitoredChannels(ctx context.Context) *gorm.DB {
	return DB.WithContext(ctx).Model(&Channel{}).Where("settings LIKE ?", `%"health_model"%`)
}

func HasActiveChannelMonitors(ctx context.Context) (bool, error) {
	var ids []int
	err := monitoredChannels(ctx).Where("status = ?", common.ChannelStatusEnabled).Limit(1).Pluck("id", &ids).Error
	return len(ids) > 0, err
}

func ChannelHealthTargets(ctx context.Context, forProbe bool) ([]*Channel, error) {
	query := monitoredChannels(ctx)
	if forProbe {
		query = query.Where("status = ?", common.ChannelStatusEnabled)
	} else {
		query = query.Select("id", "status", "models", "settings")
	}
	var channels []*Channel
	err := query.Order("id").Find(&channels).Error
	return channels, err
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
