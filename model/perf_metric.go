package model

import (
	"time"

	"github.com/QuantumNous/new-api/common"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// PerfMetric stores aggregated relay performance metrics for the model square.
type PerfMetric struct {
	Id             int    `json:"id" gorm:"primaryKey"`
	ModelName      string `json:"model_name" gorm:"size:128;uniqueIndex:idx_perf_model_group_bucket,priority:1"`
	Group          string `json:"group" gorm:"column:group;size:64;uniqueIndex:idx_perf_model_group_bucket,priority:2"`
	BucketTs       int64  `json:"bucket_ts" gorm:"uniqueIndex:idx_perf_model_group_bucket,priority:3;index:idx_perf_bucket_ts"`
	RequestCount   int64  `json:"-" gorm:"default:0"`
	SuccessCount   int64  `json:"-" gorm:"default:0"`
	TotalLatencyMs int64  `json:"-" gorm:"default:0"`
	TtftSumMs      int64  `json:"-" gorm:"default:0"`
	TtftCount      int64  `json:"-" gorm:"default:0"`
	OutputTokens   int64  `json:"-" gorm:"default:0"`
	GenerationMs   int64  `json:"-" gorm:"default:0"`
}

func (PerfMetric) TableName() string {
	return "perf_metrics"
}

func UpsertPerfMetric(metric *PerfMetric) error {
	if metric == nil || metric.RequestCount == 0 {
		return nil
	}
	return UpsertPerfMetrics([]*PerfMetric{metric})
}

// UpsertPerfMetrics persists one batch atomically. Each conflict must add the
// counters of its own incoming row, including on a retry of a failed flush.
func UpsertPerfMetrics(metrics []*PerfMetric) error {
	if len(metrics) == 0 {
		return nil
	}
	updates := make(map[string]any, 7)
	for _, column := range []string{"request_count", "success_count", "total_latency_ms", "ttft_sum_ms", "ttft_count", "output_tokens", "generation_ms"} {
		incoming := "excluded." + column
		if common.UsingMainDatabase(common.DatabaseTypeMySQL) {
			incoming = "VALUES(" + column + ")"
		}
		updates[column] = gorm.Expr("perf_metrics." + column + " + " + incoming)
	}
	return DB.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "model_name"}, {Name: "group"}, {Name: "bucket_ts"}},
		DoUpdates: clause.Assignments(updates),
	}).Create(&metrics).Error
}

func GetPerfMetrics(modelName string, group string, startTs int64, endTs int64) ([]PerfMetric, error) {
	var groups []string
	if group != "" {
		groups = []string{group}
	}
	return GetPerfMetricsForGroups(modelName, groups, startTs, endTs)
}

// GetPerfMetricsForGroups limits the rows read for a detail query. Nil allows
// all groups. An explicit empty set must never become an unrestricted query.
func GetPerfMetricsForGroups(modelName string, groups []string, startTs, endTs int64) ([]PerfMetric, error) {
	if groups != nil && len(groups) == 0 {
		return nil, nil
	}
	var metrics []PerfMetric
	query := DB.Model(&PerfMetric{}).
		Where("model_name = ? AND bucket_ts >= ? AND bucket_ts <= ?", modelName, startTs, endTs)
	if groups != nil {
		query = query.Where(commonGroupCol+" IN ?", groups)
	}
	err := query.Order("bucket_ts ASC").Find(&metrics).Error
	return metrics, err
}

type PerfMetricSummary struct {
	ModelName      string `json:"model_name"`
	RequestCount   int64  `json:"request_count"`
	SuccessCount   int64  `json:"success_count"`
	TotalLatencyMs int64  `json:"total_latency_ms"`
	OutputTokens   int64  `json:"output_tokens"`
	GenerationMs   int64  `json:"generation_ms"`
}

type PerfMetricSummaryBucket struct {
	ModelName      string `json:"model_name"`
	BucketTs       int64  `json:"bucket_ts"`
	RequestCount   int64  `json:"request_count"`
	SuccessCount   int64  `json:"success_count"`
	TotalLatencyMs int64  `json:"total_latency_ms"`
	OutputTokens   int64  `json:"output_tokens"`
	GenerationMs   int64  `json:"generation_ms"`
}

func GetPerfMetricsSummaryAll(startTs int64, endTs int64, groups []string) ([]PerfMetricSummary, error) {
	var summaries []PerfMetricSummary
	query := DB.Model(&PerfMetric{}).
		Select("model_name, SUM(request_count) as request_count, SUM(success_count) as success_count, SUM(total_latency_ms) as total_latency_ms, SUM(output_tokens) as output_tokens, SUM(generation_ms) as generation_ms").
		Where("bucket_ts >= ? AND bucket_ts <= ?", startTs, endTs)
	if groups != nil {
		if len(groups) == 0 {
			return summaries, nil
		}
		query = query.Where(commonGroupCol+" IN ?", groups)
	}
	err := query.
		Group("model_name").
		Having("SUM(request_count) > 0").
		Find(&summaries).Error
	return summaries, err
}

// GetHourlyPerfMetricSummaries combines all visible groups and sub-hour buckets.
// A nil filter allows all values, while an empty filter allows none.
func GetHourlyPerfMetricSummaries(startTs, endTs int64, groups, models []string) ([]PerfMetricSummaryBucket, error) {
	if (groups != nil && len(groups) == 0) || (models != nil && len(models) == 0) {
		return nil, nil
	}
	const hourBucket = "bucket_ts - (bucket_ts % 3600)"
	modelExpr := "model_name"
	if common.UsingMainDatabase(common.DatabaseTypeMySQL) {
		// Preserve the exact model names before aggregating across minutes
		// and groups, even when the column's collation ignores case.
		modelExpr = "CAST(model_name AS BINARY)"
	}
	query := DB.Model(&PerfMetric{}).
		Select(modelExpr+" AS model_name, "+hourBucket+" AS bucket_ts, "+
			"SUM(request_count) AS request_count, SUM(success_count) AS success_count, "+
			"SUM(total_latency_ms) AS total_latency_ms, SUM(output_tokens) AS output_tokens, SUM(generation_ms) AS generation_ms").
		Where("bucket_ts >= ? AND bucket_ts <= ? AND request_count > 0", startTs, endTs)
	if groups != nil {
		query = query.Where(commonGroupCol+" IN ?", groups)
	}
	if models != nil {
		query = query.Where("model_name IN ?", models)
	}
	var buckets []PerfMetricSummaryBucket
	err := query.Group(modelExpr + ", " + hourBucket).Find(&buckets).Error
	return buckets, err
}

func DeletePerfMetricsBefore(cutoffTs int64) error {
	if cutoffTs <= 0 {
		return nil
	}
	return DB.Where("bucket_ts < ?", cutoffTs).Delete(&PerfMetric{}).Error
}

func PerfMetricStartTime(hours int) int64 {
	if hours <= 0 {
		hours = 24
	}
	return time.Now().Add(-time.Duration(hours) * time.Hour).Unix()
}
