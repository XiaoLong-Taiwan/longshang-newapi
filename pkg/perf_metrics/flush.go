package perfmetrics

import (
	"strconv"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/perf_metrics_setting"
)

func flushLoop() {
	for {
		interval := perf_metrics_setting.GetFlushIntervalMinutes()
		time.Sleep(time.Duration(interval) * time.Minute)
		setting := perf_metrics_setting.GetSetting()
		if !setting.Enabled {
			continue
		}
		flushCompletedBuckets()
		cleanupExpiredMetrics(setting.RetentionDays)
	}
}

func flushCompletedBuckets() {
	flushMu.Lock()
	defer flushMu.Unlock()
	currentBucket := bucketStart(time.Now().Unix())
	// Ten parameters per row, below SQLite's older 999 parameter limit.
	const batchSize = 64
	metrics := make([]*model.PerfMetric, 0, batchSize)
	hotBuckets.Range(func(key, value any) bool {
		k := key.(bucketKey)
		if k.bucketTs >= currentBucket {
			return true
		}

		bucket := value.(*atomicBucket)
		bucket.mu.Lock()
		drained := bucket.total
		bucket.retired = true
		hotBuckets.Delete(k)
		bucket.mu.Unlock()
		if drained.requestCount == 0 {
			return true
		}

		metrics = append(metrics, &model.PerfMetric{
			ModelName:      k.model,
			Group:          k.group,
			BucketTs:       k.bucketTs,
			RequestCount:   drained.requestCount,
			SuccessCount:   drained.successCount,
			TotalLatencyMs: drained.totalLatencyMs,
			TtftSumMs:      drained.ttftSumMs,
			TtftCount:      drained.ttftCount,
			OutputTokens:   drained.outputTokens,
			GenerationMs:   drained.generationMs,
		})
		if len(metrics) == batchSize {
			flushMetricBatch(metrics)
			metrics = metrics[:0]
		}
		return true
	})
	if len(metrics) > 0 {
		flushMetricBatch(metrics)
	}
}

func flushMetricBatch(metrics []*model.PerfMetric) {
	if err := model.UpsertPerfMetrics(metrics); err != nil {
		// Merge into any new bucket created by a late writer. The Redis mirror
		// already received these samples, so only restore the SQL counters.
		for _, row := range metrics {
			k := bucketKey{model: row.ModelName, group: row.Group, bucketTs: row.BucketTs}
			actual, _ := hotBuckets.LoadOrStore(k, &atomicBucket{})
			bucket := actual.(*atomicBucket)
			bucket.mu.Lock()
			bucket.total.add(counters{
				requestCount: row.RequestCount, successCount: row.SuccessCount, totalLatencyMs: row.TotalLatencyMs,
				ttftSumMs: row.TtftSumMs, ttftCount: row.TtftCount, outputTokens: row.OutputTokens, generationMs: row.GenerationMs,
			})
			bucket.mu.Unlock()
		}
		common.SysError(common.LogText("failed to flush %d performance metric buckets: %s", len(metrics), err.Error()))
	}
}

func cleanupExpiredMetrics(retentionDays int) {
	if retentionDays <= 0 {
		return
	}
	cutoff := time.Now().Add(-time.Duration(retentionDays) * 24 * time.Hour).Unix()
	if err := model.DeletePerfMetricsBefore(cutoff); err != nil {
		common.SysError(common.LogText("failed to cleanup expired perf metrics: %s", err.Error()))
	}
}

func redisCounters(values map[string]string) counters {
	return counters{
		requestCount:   parseRedisInt(values["req"]),
		successCount:   parseRedisInt(values["ok"]),
		totalLatencyMs: parseRedisInt(values["lat"]),
		ttftSumMs:      parseRedisInt(values["ttft"]),
		ttftCount:      parseRedisInt(values["ttft_n"]),
		outputTokens:   parseRedisInt(values["out"]),
		generationMs:   parseRedisInt(values["gen_ms"]),
	}
}

func parseRedisInt(value string) int64 {
	if value == "" {
		return 0
	}
	parsed, _ := strconv.ParseInt(value, 10, 64)
	return parsed
}
