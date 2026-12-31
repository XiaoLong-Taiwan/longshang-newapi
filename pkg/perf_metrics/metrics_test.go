package perfmetrics

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/alicebob/miniredis/v2"
	"github.com/go-redis/redis/v8"
	"github.com/samber/lo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestClassifyRelayOutcome(t *testing.T) {
	canceled, cancel := context.WithCancel(context.Background())
	cancel()
	for _, tc := range []struct {
		name string
		ctx  context.Context
		err  *types.NewAPIError
		want Outcome
	}{
		{"success", context.Background(), nil, OutcomeSuccess},
		{"upstream bad request", context.Background(), types.InitOpenAIError("unknown", 400), OutcomeIgnored},
		{"upstream credentials returned as 400", context.Background(), types.InitOpenAIError("invalid_api_key", 400), OutcomeFailure},
		{"wrapped credentials keep their cause", context.Background(), types.NewErrorWithStatusCode(types.InitOpenAIError("invalid_api_key", 400), types.ErrorCodeInvalidRequest, 400), OutcomeFailure},
		{"upstream context limit returned as 500", context.Background(), types.InitOpenAIError("context_length_exceeded", 500), OutcomeIgnored},
		{"local rate limit", context.Background(), types.NewErrorWithStatusCode(errors.New("limited"), types.ErrorCodeInvalidRequest, 429), OutcomeIgnored},
		{"upstream rate limit", context.Background(), types.InitOpenAIError("rate_limit_exceeded", 429), OutcomeFailure},
		{"local quota", context.Background(), types.NewError(errors.New("quota"), types.ErrorCodeInsufficientUserQuota), OutcomeIgnored},
		{"local violation fee", context.Background(), types.NewError(errors.New("csam"), types.ErrorCodeViolationFeeGrokCSAM), OutcomeIgnored},
		{"upstream quota", context.Background(), types.InitOpenAIError("insufficient_quota", 429), OutcomeFailure},
		{"upstream gateway quota", context.Background(), types.InitOpenAIError(types.ErrorCodeInsufficientUserQuota, 403), OutcomeFailure},
		{"unavailable channel", context.Background(), types.NewErrorWithStatusCode(errors.New("disabled"), types.ErrorCodeGetChannelFailed, 403), OutcomeFailure},
		{"empty upstream response", context.Background(), types.NewError(errors.New("empty"), types.ErrorCodeEmptyResponse), OutcomeFailure},
		{"network failure", context.Background(), types.NewOpenAIError(errors.New("connection refused"), types.ErrorCodeDoRequestFailed, 500), OutcomeFailure},
		{"connection closed after non-stream response", canceled, nil, OutcomeSuccess},
		{"client cancellation", canceled, types.NewOpenAIError(errors.New("context canceled"), types.ErrorCodeDoRequestFailed, 500), OutcomeIgnored},
		{"upstream deadline", context.Background(), types.NewOpenAIError(context.DeadlineExceeded, types.ErrorCodeDoRequestFailed, 504), OutcomeFailure},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, ClassifyRelayOutcome(tc.ctx, &relaycommon.RelayInfo{}, tc.err))
		})
	}
	assert.Equal(t, OutcomeIgnored, ClassifyRelayOutcome(context.Background(), &relaycommon.RelayInfo{PerformanceBusinessRejection: true}, nil))
}

func TestStreamOutcomeClassification(t *testing.T) {
	for _, tc := range []struct {
		name string
		mark func(*relaycommon.StreamStatus)
		end  relaycommon.StreamEndReason
		want Outcome
	}{
		{"completed", (*relaycommon.StreamStatus).MarkCompleted, relaycommon.StreamEndReasonEOF, OutcomeSuccess},
		{"business rejection", func(s *relaycommon.StreamStatus) { s.MarkFailed("context_length_exceeded", "", 0) }, relaycommon.StreamEndReasonEOF, OutcomeIgnored},
		{"service error", func(s *relaycommon.StreamStatus) { s.MarkFailed("server_error", "", 0) }, relaycommon.StreamEndReasonEOF, OutcomeFailure},
		{"error after completion", func(s *relaycommon.StreamStatus) { s.MarkCompleted(); s.MarkFailed("", "server_error", 0) }, relaycommon.StreamEndReasonEOF, OutcomeFailure},
		{"output limit", func(s *relaycommon.StreamStatus) { s.MarkIncomplete("max_output_tokens") }, relaycommon.StreamEndReasonEOF, OutcomeSuccess},
		{"content filter", func(s *relaycommon.StreamStatus) { s.MarkIncomplete("content_filter") }, relaycommon.StreamEndReasonEOF, OutcomeIgnored},
		{"client cancel", (*relaycommon.StreamStatus).MarkCancelled, relaycommon.StreamEndReasonEOF, OutcomeIgnored},
		{"client gone", nil, relaycommon.StreamEndReasonClientGone, OutcomeIgnored},
		{"timeout", nil, relaycommon.StreamEndReasonTimeout, OutcomeFailure},
		{"missing terminal", nil, relaycommon.StreamEndReasonEOF, OutcomeFailure},
		{"done marker without terminal", nil, relaycommon.StreamEndReasonDone, OutcomeSuccess},
	} {
		t.Run(tc.name, func(t *testing.T) {
			stream := relaycommon.NewStreamStatus()
			stream.RequireTerminal()
			if tc.mark != nil {
				tc.mark(stream)
			}
			stream.SetEndReason(tc.end, nil)
			assert.Equal(t, tc.want, ClassifyRelayOutcome(context.Background(), &relaycommon.RelayInfo{StreamStatus: stream}, nil))
		})
	}
}

func TestClientCancellationDuringUpstreamRead(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	stream := relaycommon.NewStreamStatus()
	stream.RequireTerminal()
	stream.SetEndReason(relaycommon.StreamEndReasonScannerErr, errors.New("reader closed"))
	assert.Equal(t, OutcomeIgnored, ClassifyRelayOutcome(ctx, &relaycommon.RelayInfo{StreamStatus: stream}, nil))

	deadline := relaycommon.NewStreamStatus()
	deadline.SetEndReason(relaycommon.StreamEndReasonClientGone, context.DeadlineExceeded)
	assert.Equal(t, OutcomeFailure, ClassifyRelayOutcome(context.Background(), &relaycommon.RelayInfo{StreamStatus: deadline}, nil))
}

func TestPerformanceWindowIncludesCurrentHour(t *testing.T) {
	now := time.Date(2026, 9, 14, 12, 37, 0, 0, time.UTC)
	start, end := queryWindow(now, 24)
	assert.Equal(t, time.Date(2026, 9, 13, 13, 0, 0, 0, time.UTC).Unix(), start)
	assert.Equal(t, now.Unix(), end)
}

func TestHourlySuccessSeriesWeightsSmallerBuckets(t *testing.T) {
	points := recentSuccessSeries(map[int64]counters{
		3600: {requestCount: 100, successCount: 100},
		3900: {requestCount: 1},
		7200: {requestCount: 1, successCount: 1},
	})
	assert.Equal(t, []SuccessRatePoint{{Ts: 3600, SuccessRate: 99.01}, {Ts: 7200, SuccessRate: 100}}, points)
}

func TestRecentHistoryRejectsOversizedModelLists(t *testing.T) {
	_, err := QuerySummaryAll(24, nil, make([]string, 51)...)
	require.EqualError(t, err, "Invalid parameters")
}

// Terminal task sampling: success/failure counts, end-to-end latency, and
// token throughput only for successful tasks that report tokens.
func TestRecordTaskResultSamplesTerminalTasks(t *testing.T) {
	hotBuckets.Clear()
	t.Cleanup(func() { hotBuckets.Clear() })
	now := time.Now().Unix()
	RecordTaskResult(&model.Task{
		Status:     model.TaskStatusSuccess,
		Group:      "a",
		SubmitTime: now - 120,
		StartTime:  now - 100,
		FinishTime: now,
		Properties: model.Properties{OriginModelName: "video-model"},
	}, &relaycommon.TaskInfo{TotalTokens: 5000})
	RecordTaskResult(&model.Task{
		Status:     model.TaskStatusFailure,
		Group:      "a",
		SubmitTime: now - 60,
		FinishTime: now,
		Properties: model.Properties{OriginModelName: "video-model"},
	}, relaycommon.FailTaskInfo("boom"))
	RecordTaskResult(&model.Task{Status: model.TaskStatusSuccess, FinishTime: now}, nil)

	assert.Equal(t, map[bucketKey]counters{
		{model: "video-model", group: "a"}: {
			requestCount:   2,
			successCount:   1,
			totalLatencyMs: 180000,
			outputTokens:   5000,
			generationMs:   100000,
		},
	}, mergedHotBuckets())
}

// Immediate submit results: only successes are sampled, timed from relay start.
func TestRecordImmediateTaskResultSamplesSuccessOnly(t *testing.T) {
	hotBuckets.Clear()
	t.Cleanup(func() { hotBuckets.Clear() })
	info := &relaycommon.RelayInfo{OriginModelName: "image-model", UsingGroup: "a", StartTime: time.Now().Add(-2 * time.Second)}
	RecordImmediateTaskResult(info, &relaycommon.TaskInfo{Status: model.TaskStatusSuccess, TotalTokens: 4096})
	RecordImmediateTaskResult(info, relaycommon.FailTaskInfo("boom"))
	RecordImmediateTaskResult(info, &relaycommon.TaskInfo{Status: model.TaskStatusInProgress})
	RecordImmediateTaskResult(info, nil)

	merged := mergedHotBuckets()
	require.Len(t, merged, 1)
	got := merged[bucketKey{model: "image-model", group: "a"}]
	assert.GreaterOrEqual(t, got.totalLatencyMs, int64(2000))
	assert.Equal(t, counters{
		requestCount:   1,
		successCount:   1,
		totalLatencyMs: got.totalLatencyMs,
		outputTokens:   4096,
		generationMs:   got.totalLatencyMs,
	}, got)
}

func mergedHotBuckets() map[bucketKey]counters {
	merged := map[bucketKey]counters{}
	hotBuckets.Range(func(key, value any) bool {
		k := key.(bucketKey)
		k.bucketTs = 0
		mergeCounters(merged, k, value.(*atomicBucket).snapshot())
		return true
	})
	return merged
}

func TestRedisMetricBatchRetainsAllCounters(t *testing.T) {
	server := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: server.Addr()})
	t.Cleanup(func() { require.NoError(t, client.Close()) })
	key := redisBucketKey(bucketKey{model: "chat", group: "default", bucketTs: 3600})
	var pending counters
	pending.record(Sample{Success: true, LatencyMs: 70, HasTtft: true, TtftMs: 0, OutputTokens: 11, GenerationMs: 70})
	pending.record(Sample{Success: true, LatencyMs: 80, HasTtft: true, TtftMs: 12, OutputTokens: 3, GenerationMs: 68})
	pending.record(Sample{LatencyMs: 45})
	recordRedis(client, key, pending)
	recordRedis(client, key, counters{requestCount: 1})
	values, err := client.HGetAll(t.Context(), key).Result()
	require.NoError(t, err)
	assert.Equal(t, map[string]string{"req": "4", "ok": "2", "lat": "195", "ttft": "12", "ttft_n": "2", "out": "14", "gen_ms": "138"}, values)
	assert.Equal(t, time.Hour, server.TTL(key))
}

// TEST_PERF_MYSQL_DSN / TEST_PERF_POSTGRES_DSN optionally run the aggregation
// against isolated real MySQL/PostgreSQL databases.
func TestPerformanceAggregationAndFlush(t *testing.T) {
	for _, dialect := range []struct{ name, env string }{
		{"sqlite", ""}, {"mysql", "TEST_PERF_MYSQL_DSN"}, {"postgres", "TEST_PERF_POSTGRES_DSN"},
	} {
		t.Run(dialect.name, func(t *testing.T) {
			dsn := ""
			if dialect.env != "" {
				dsn = os.Getenv(dialect.env)
				if dsn == "" {
					t.Skip("isolated test database DSN is not configured")
				}
			}
			t.Setenv("SQL_DSN", dsn)
			oldDB, oldPath, oldMaster, oldRedis := model.DB, common.SQLitePath, common.IsMasterNode, common.RedisEnabled
			oldType, oldLogType := common.MainDatabaseType(), common.LogDatabaseType()
			common.SQLitePath, common.IsMasterNode, common.RedisEnabled = filepath.Join(t.TempDir(), "perf.db"), false, false
			hotBuckets.Clear()
			t.Cleanup(func() {
				model.DB, common.SQLitePath, common.IsMasterNode, common.RedisEnabled = oldDB, oldPath, oldMaster, oldRedis
				common.SetDatabaseTypes(oldType, oldLogType)
				hotBuckets.Clear()
			})
			require.NoError(t, model.InitDB())
			db := model.DB
			sqlDB, err := db.DB()
			require.NoError(t, err)
			t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
			require.NoError(t, db.Migrator().DropTable(&model.PerfMetric{}))
			require.NoError(t, db.AutoMigrate(&model.PerfMetric{}))
			versionQuery := "SELECT version()"
			if dialect.name == "sqlite" {
				versionQuery = "SELECT sqlite_version()"
			}
			var version string
			require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
			t.Logf("database version: %s", version)

			now := time.Now()
			start, _ := queryWindow(now, 24)
			hour := now.Unix() - now.Unix()%3600 - 3600
			// Historical counters remain usable without reclassification or migration.
			for _, row := range []model.PerfMetric{
				{ModelName: "test-model", Group: "a", BucketTs: hour, RequestCount: 100, SuccessCount: 100, TotalLatencyMs: 100000, TtftCount: 100, TtftSumMs: 10000, OutputTokens: 200, GenerationMs: 40000},
				{ModelName: "test-model", Group: "inactive", BucketTs: hour, RequestCount: 100},
				{ModelName: "test-model", Group: "a", BucketTs: start - 3600, RequestCount: 100},
			} {
				require.NoError(t, model.UpsertPerfMetric(&row))
			}
			groups := []string{"a", "b"}

			RecordRelayResult(context.Background(), &relaycommon.RelayInfo{OriginModelName: "test-model", UsingGroup: "b", StartTime: now}, types.InitOpenAIError("unknown", 400))
			businessRejected, err := QuerySummaryAll(24, groups)
			require.NoError(t, err)
			require.NotNil(t, businessRejected.Summary)
			assert.Equal(t, 100.0, businessRejected.Summary.SuccessRate)

			failure := &atomicBucket{}
			failure.add(Sample{LatencyMs: 2000})
			hotBuckets.Store(bucketKey{model: "test-model", group: "b", bucketTs: hour}, failure)
			before, err := Query(QueryParams{Model: "test-model", Hours: 24, AllowedGroups: groups})
			require.NoError(t, err)
			require.NotNil(t, before.Summary)
			assert.Equal(t, Summary{SuccessRate: 99.01, AvgLatencyMs: 1009, AvgTps: 5}, *before.Summary)
			assert.Equal(t, start, before.WindowStart)
			require.Len(t, before.Series, 1)
			assert.Equal(t, hour, before.Series[0].Ts)
			assert.InDelta(t, 99.01, before.Series[0].SuccessRate, 0.01)
			require.Len(t, before.Groups, 2)

			summary, err := QuerySummaryAll(24, groups)
			require.NoError(t, err)
			assert.Equal(t, before.Summary, summary.Summary)
			require.Len(t, summary.Models, 1)
			assert.Equal(t, 99.01, summary.Models[0].SuccessRate)
			assert.Equal(t, 99.01, summary.Models[0].RecentSuccessSeries[0].SuccessRate)
			encoded, err := common.Marshal(summary)
			require.NoError(t, err)
			assert.NotContains(t, string(encoded), "request_count")
			assert.NotContains(t, string(encoded), "success_count")

			flushCompletedBuckets()
			flushCompletedBuckets()
			after, err := Query(QueryParams{Model: "test-model", Hours: 24, AllowedGroups: groups})
			require.NoError(t, err)
			assert.Equal(t, before.Summary, after.Summary)
			assert.Equal(t, before.Series, after.Series)

			RecordRelayResult(context.Background(), &relaycommon.RelayInfo{OriginModelName: "test-model", UsingGroup: "a", StartTime: now}, types.InitOpenAIError("context_length_exceeded", 400))
			after, err = Query(QueryParams{Model: "test-model", Hours: 24, AllowedGroups: groups})
			require.NoError(t, err)
			assert.Equal(t, before.Summary, after.Summary)
			onlyA, err := Query(QueryParams{Model: "test-model", Group: "a", Hours: 24, AllowedGroups: groups})
			require.NoError(t, err)
			assert.Equal(t, 100.0, onlyA.Summary.SuccessRate)
			empty, err := Query(QueryParams{Model: "missing", Hours: 24, AllowedGroups: groups})
			require.NoError(t, err)
			assert.Nil(t, empty.Summary)
			assert.Empty(t, empty.Series)

			require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{ModelName: "second-model", Group: "a", BucketTs: hour, RequestCount: 1}))
			combined, err := QuerySummaryAll(24, groups)
			require.NoError(t, err)
			assert.Equal(t, 98.04, combined.Summary.SuccessRate)
			assert.Equal(t, 99.01, combined.Models[0].SuccessRate)

			t.Run("detail reads only allowed groups", func(t *testing.T) {
				readRows := int64(0)
				const callback = "test:detail_read_rows"
				require.NoError(t, db.Callback().Query().After("gorm:query").Register(callback, func(tx *gorm.DB) { readRows += tx.RowsAffected }))
				t.Cleanup(func() { require.NoError(t, db.Callback().Query().Remove(callback)) })
				detail, err := Query(QueryParams{Model: "test-model", Hours: 24, AllowedGroups: []string{"a"}})
				require.NoError(t, err)
				assert.Equal(t, onlyA.Groups, detail.Groups)
				assert.Equal(t, onlyA.Summary, detail.Summary)
				assert.Equal(t, int64(1), readRows)
				for _, request := range []QueryParams{
					{Model: "test-model", Hours: 24, AllowedGroups: []string{}},
					{Model: "test-model", Hours: 24, Group: "inactive", AllowedGroups: []string{"a"}},
				} {
					hidden, err := Query(request)
					require.NoError(t, err)
					assert.Empty(t, hidden.Series)
					assert.Nil(t, hidden.Summary)
				}
				assert.Equal(t, int64(1), readRows)
				all, err := Query(QueryParams{Model: "test-model", Hours: 24})
				require.NoError(t, err)
				assert.Len(t, all.Groups, 3)
			})

			t.Run("batched flush preserves late samples and retries a failed write", func(t *testing.T) {
				keys := []bucketKey{
					{model: "batch-a", group: "batch", bucketTs: hour},
					{model: "batch-b", group: "batch", bucketTs: hour},
				}
				for i, key := range keys {
					b := &atomicBucket{}
					b.add(Sample{Success: true, LatencyMs: int64(i + 2), HasTtft: true, TtftMs: int64(i + 3), OutputTokens: 2, GenerationMs: 4})
					hotBuckets.Store(key, b)
				}
				writes := 0
				const callback = "test:flush_retry"
				require.NoError(t, db.Callback().Create().Before("gorm:create").Register(callback, func(tx *gorm.DB) {
					writes++
					if writes == 1 {
						late := &atomicBucket{}
						late.add(Sample{LatencyMs: 8})
						hotBuckets.Store(keys[1], late)
						tx.AddError(errors.New("temporary flush failure"))
					}
				}))
				t.Cleanup(func() { require.NoError(t, db.Callback().Create().Remove(callback)) })
				flushCompletedBuckets()
				flushCompletedBuckets()
				flushCompletedBuckets()
				assert.Equal(t, 2, writes)
				for i, key := range keys {
					late := &atomicBucket{}
					late.add(Sample{LatencyMs: int64(20 + i)})
					hotBuckets.Store(key, late)
				}
				flushCompletedBuckets()
				assert.Equal(t, 3, writes)
				for i, key := range keys {
					rows, err := model.GetPerfMetrics(key.model, key.group, hour, hour)
					require.NoError(t, err)
					require.Len(t, rows, 1)
					row := rows[0]
					assert.Equal(t, int64(2+i), row.RequestCount)
					assert.Equal(t, int64(1), row.SuccessCount)
					assert.Equal(t, int64(22+i*10), row.TotalLatencyMs)
					assert.Equal(t, int64(i+3), row.TtftSumMs)
					assert.Equal(t, int64(1), row.TtftCount)
					assert.Equal(t, int64(2), row.OutputTokens)
					assert.Equal(t, int64(4), row.GenerationMs)
				}
				require.NoError(t, db.Where("model_name IN ?", []string{"batch-a", "batch-b"}).Delete(&model.PerfMetric{}).Error)
			})

			t.Run("recent models are summarized over their status sample hours", func(t *testing.T) {
				for i := range 26 {
					require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{
						ModelName: "history-model", Group: "a", BucketTs: hour - int64(i+1)*6*3600,
						RequestCount: 1, SuccessCount: 1,
					}))
				}
				for _, row := range []model.PerfMetric{
					{ModelName: "history-model", Group: "a", BucketTs: hour + 60, RequestCount: 100, SuccessCount: 100},
					{ModelName: "history-model", Group: "inactive", BucketTs: hour + 120, RequestCount: 100},
					{ModelName: "history-model", Group: "a", BucketTs: hour + 2*3600, RequestCount: 1},
					{ModelName: "history-idle", Group: "a", BucketTs: hour - 3*24*3600, RequestCount: 1},
					{ModelName: "history-hidden", Group: "inactive", BucketTs: hour - 3*24*3600, RequestCount: 1},
				} {
					require.NoError(t, model.UpsertPerfMetric(&row))
				}
				require.NoError(t, db.Create(&model.PerfMetric{ModelName: "history-model", Group: "a", BucketTs: hour - 3600}).Error)
				hotFailure := &atomicBucket{}
				hotFailure.add(Sample{})
				hotBuckets.Store(bucketKey{model: "history-model", group: "b", bucketTs: hour + 120}, hotFailure)
				hotSuccess := &atomicBucket{}
				hotSuccess.add(Sample{Success: true})
				hotBuckets.Store(bucketKey{model: "history-hot", group: "a", bucketTs: hour}, hotSuccess)
				hiddenFailure := &atomicBucket{}
				hiddenFailure.add(Sample{})
				hotBuckets.Store(bucketKey{model: "history-hidden", group: "inactive", bucketTs: hour}, hiddenFailure)

				window, err := QuerySummaryAll(24, groups)
				require.NoError(t, err)
				history, err := QuerySummaryAll(24, groups, "history-model", "history-idle", "history-hidden", "history-hot", "missing")
				require.NoError(t, err)
				assert.Equal(t, window.WindowStart, history.WindowStart)
				summaries := lo.KeyBy(history.Models, func(m ModelSummary) string { return m.ModelName })
				assert.Equal(t, int64(124), summaries["history-model"].RequestCount)
				assert.Equal(t, 99.19, summaries["history-model"].SuccessRate)
				assert.Equal(t, int64(1), summaries["history-idle"].RequestCount)
				assert.Equal(t, 0.0, summaries["history-idle"].SuccessRate)
				assert.NotContains(t, summaries, "history-hidden")
				points := history.RecentSuccessSeries["history-model"]
				require.Len(t, points, 24)
				expected := make([]SuccessRatePoint, 0, 24)
				for i := 23; i > 0; i-- {
					expected = append(expected, SuccessRatePoint{Ts: hour - int64(i)*6*3600, SuccessRate: 100})
				}
				expected = append(expected, SuccessRatePoint{Ts: hour, SuccessRate: 99.01})
				assert.Equal(t, expected, points)
				assert.Equal(t, []SuccessRatePoint{{Ts: hour - 3*24*3600, SuccessRate: 0}}, history.RecentSuccessSeries["history-idle"])
				assert.Equal(t, []SuccessRatePoint{{Ts: hour, SuccessRate: 100}}, history.RecentSuccessSeries["history-hot"])
				assert.Empty(t, history.RecentSuccessSeries["history-hidden"])
				assert.Empty(t, history.RecentSuccessSeries["missing"])

				denied, err := QuerySummaryAll(24, []string{}, "history-model", "history-hidden")
				require.NoError(t, err)
				assert.Nil(t, denied.Summary)
				assert.Empty(t, denied.Models)
				assert.Empty(t, denied.RecentSuccessSeries)
				flushCompletedBuckets()
				persisted, err := QuerySummaryAll(24, groups, "history-model", "history-hot")
				require.NoError(t, err)
				assert.Equal(t, points, persisted.RecentSuccessSeries["history-model"])
				assert.Equal(t, history.RecentSuccessSeries["history-hot"], persisted.RecentSuccessSeries["history-hot"])
			})

			t.Run("recent history stops at the 7 day boundary even with fewer than 24 samples", func(t *testing.T) {
				historyStart, _ := queryWindow(now, 7*24)
				for _, row := range []model.PerfMetric{
					{ModelName: "history-boundary", Group: "a", BucketTs: historyStart, RequestCount: 1, SuccessCount: 1},
					{ModelName: "history-boundary", Group: "a", BucketTs: historyStart - 3600, RequestCount: 1},
					{ModelName: "history-expired", Group: "a", BucketTs: historyStart - 3600, RequestCount: 1},
				} {
					require.NoError(t, model.UpsertPerfMetric(&row))
				}
				hotExpired := &atomicBucket{}
				hotExpired.add(Sample{Success: true})
				hotBuckets.Store(bucketKey{model: "history-hot-expired", group: "a", bucketTs: historyStart - 3600}, hotExpired)
				hotBoundary := &atomicBucket{}
				hotBoundary.add(Sample{Success: true})
				hotBuckets.Store(bucketKey{model: "history-hot-boundary", group: "a", bucketTs: historyStart}, hotBoundary)

				history, err := QuerySummaryAll(24, groups, "history-boundary", "history-expired", "history-hot-expired", "history-hot-boundary")
				require.NoError(t, err)
				assert.Equal(t, []SuccessRatePoint{{Ts: historyStart, SuccessRate: 100}}, history.RecentSuccessSeries["history-boundary"])
				assert.Equal(t, []SuccessRatePoint{{Ts: historyStart, SuccessRate: 100}}, history.RecentSuccessSeries["history-hot-boundary"])
				assert.Empty(t, history.RecentSuccessSeries["history-expired"])
				assert.Empty(t, history.RecentSuccessSeries["history-hot-expired"])
				summaries := lo.KeyBy(history.Models, func(m ModelSummary) string { return m.ModelName })
				assert.Equal(t, int64(1), summaries["history-hot-boundary"].RequestCount)
			})

			t.Run("hourly summaries keep case-distinct models separate", func(t *testing.T) {
				groups := []string{"case-a", "case-b"}
				older := hour - 72*3600
				rows := []model.PerfMetric{
					{ModelName: "ABC", Group: "case-a", BucketTs: hour + 60, RequestCount: 1, SuccessCount: 1},
					{ModelName: "abc", Group: "case-a", BucketTs: hour + 120, RequestCount: 2},
					{ModelName: "ABC", Group: "case-a", BucketTs: older, RequestCount: 3},
					{ModelName: "abc", Group: "case-b", BucketTs: older, RequestCount: 4, SuccessCount: 4},
				}
				require.NoError(t, db.Create(&rows).Error)
				both, err := QuerySummaryAll(24, groups, "ABC", "abc")
				require.NoError(t, err)
				require.Len(t, both.Models, 2)
				summaries := lo.KeyBy(both.Models, func(m ModelSummary) string { return m.ModelName })
				assert.Equal(t, int64(4), summaries["ABC"].RequestCount)
				assert.Equal(t, int64(6), summaries["abc"].RequestCount)
				assert.Equal(t, []SuccessRatePoint{{Ts: older, SuccessRate: 0}, {Ts: hour, SuccessRate: 100}}, both.RecentSuccessSeries["ABC"])
				assert.Equal(t, []SuccessRatePoint{{Ts: older, SuccessRate: 100}, {Ts: hour, SuccessRate: 0}}, both.RecentSuccessSeries["abc"])

				upper, err := QuerySummaryAll(24, groups, "ABC")
				require.NoError(t, err)
				upperModels := lo.KeyBy(upper.Models, func(m ModelSummary) string { return m.ModelName })
				assert.Equal(t, summaries["ABC"], upperModels["ABC"])
				assert.Equal(t, int64(2), upperModels["abc"].RequestCount)
				assert.NotContains(t, upper.RecentSuccessSeries, "abc")
			})

			t.Run("catalog loads only missing history in a bounded number of queries", func(t *testing.T) {
				groups := []string{"catalog", "catalog-secondary"}
				names := make([]string, 20)
				var rows []model.PerfMetric
				for i := range names {
					names[i] = fmt.Sprintf("catalog-%d", i)
					if i > 0 {
						rows = append(rows, model.PerfMetric{ModelName: names[i], Group: "catalog", BucketTs: hour,
							RequestCount: 2, SuccessCount: 1, TotalLatencyMs: 2000, OutputTokens: 20, GenerationMs: 2000})
					}
				}
				for i := range 24 {
					rows = append(rows, model.PerfMetric{ModelName: names[0], Group: "catalog", BucketTs: start + int64(i)*3600,
						RequestCount: 1, SuccessCount: 1, TotalLatencyMs: 1000, OutputTokens: 10, GenerationMs: 1000})
				}
				older := hour - 72*3600
				rows = append(rows,
					model.PerfMetric{ModelName: names[0], Group: "catalog", BucketTs: older, RequestCount: 100},
					model.PerfMetric{ModelName: names[1], Group: "catalog", BucketTs: older + 60, RequestCount: 4, SuccessCount: 2, TotalLatencyMs: 12000, OutputTokens: 40, GenerationMs: 8000},
					model.PerfMetric{ModelName: names[1], Group: "catalog-secondary", BucketTs: older + 120, RequestCount: 1, SuccessCount: 1, TotalLatencyMs: 1000, OutputTokens: 5, GenerationMs: 1000},
					model.PerfMetric{ModelName: names[1], Group: "hidden", BucketTs: older, RequestCount: 100},
					model.PerfMetric{ModelName: names[1], Group: "catalog", BucketTs: hour - 8*24*3600, RequestCount: 100},
					model.PerfMetric{ModelName: "ordinary", Group: "catalog", BucketTs: hour, RequestCount: 1, SuccessCount: 1, TotalLatencyMs: 1000, OutputTokens: 10, GenerationMs: 1000},
					model.PerfMetric{ModelName: "ordinary", Group: "catalog", BucketTs: older, RequestCount: 100},
					model.PerfMetric{ModelName: "older-only", Group: "catalog", BucketTs: hour - 8*24*3600, RequestCount: 3},
					model.PerfMetric{ModelName: "CASE-MODEL", Group: "case-sensitive", BucketTs: older, RequestCount: 1},
				)
				require.NoError(t, db.Create(&rows).Error)
				hot := &atomicBucket{}
				hot.add(Sample{Success: true, LatencyMs: 1000, OutputTokens: 5, GenerationMs: 1000})
				hotBuckets.Store(bucketKey{model: names[1], group: "catalog", bucketTs: older + 180}, hot)

				queries, readRows := 0, int64(0)
				const callback = "test:catalog_summary_queries"
				require.NoError(t, db.Callback().Query().After("gorm:query").Register(callback, func(tx *gorm.DB) {
					queries++
					readRows += tx.RowsAffected
				}))
				t.Cleanup(func() { require.NoError(t, db.Callback().Query().Remove(callback)) })

				result, err := QuerySummaryAll(24, groups, names...)
				require.NoError(t, err)
				t.Logf("20 requested models: %d queries, %d hourly rows", queries, readRows)
				// 24 dense hours, 19 sparse hours, one ordinary hour and one older hour.
				assert.LessOrEqual(t, queries, 2)
				assert.Equal(t, int64(45), readRows)
				assert.Equal(t, &Summary{SuccessRate: 69.57, AvgLatencyMs: 1115, AvgTps: 9.32}, result.Summary)
				require.Len(t, result.RecentSuccessSeries, 20)
				require.Len(t, result.Models, 21)
				summaries := lo.KeyBy(result.Models, func(m ModelSummary) string { return m.ModelName })
				assert.Equal(t, int64(24), summaries[names[0]].RequestCount)
				assert.Equal(t, int64(1), summaries["ordinary"].RequestCount)
				expected := []SuccessRatePoint{{Ts: older, SuccessRate: 66.67}, {Ts: hour, SuccessRate: 50}}
				assert.Equal(t, expected, result.RecentSuccessSeries[names[1]])
				assert.Equal(t, ModelSummary{ModelName: names[1], RequestCount: 8, SuccessRate: 62.5, AvgLatencyMs: 2000, AvgTps: 5.83, RecentSuccessSeries: expected}, summaries[names[1]])

				queries = 0
				wide, err := QuerySummaryAll(30*24, groups, names[1], names[1], "", "older-only")
				require.NoError(t, err)
				assert.Equal(t, 1, queries)
				wideModels := lo.KeyBy(wide.Models, func(m ModelSummary) string { return m.ModelName })
				assert.Equal(t, summaries[names[1]], wideModels[names[1]])
				assert.Equal(t, int64(101), wideModels["ordinary"].RequestCount)
				assert.Equal(t, int64(3), wideModels["older-only"].RequestCount)
				assert.NotContains(t, wide.RecentSuccessSeries, "older-only")

				narrow, err := QuerySummaryAll(1, groups, names[1])
				require.NoError(t, err)
				narrowModels := lo.KeyBy(narrow.Models, func(m ModelSummary) string { return m.ModelName })
				assert.Equal(t, summaries[names[1]], narrowModels[names[1]])
				assert.NotContains(t, narrowModels, "ordinary")

				queries = 0
				dense, err := QuerySummaryAll(24, groups, names[0])
				require.NoError(t, err)
				assert.Equal(t, 1, queries)
				assert.Equal(t, result.RecentSuccessSeries[names[0]], dense.RecentSuccessSeries[names[0]])

				mismatched, err := QuerySummaryAll(24, []string{"case-sensitive"}, "case-model")
				require.NoError(t, err)
				assert.Nil(t, mismatched.Summary)
				assert.Empty(t, mismatched.Models)
				assert.Empty(t, mismatched.RecentSuccessSeries)
				unrestricted, err := QuerySummaryAll(24, nil, "CASE-MODEL")
				require.NoError(t, err)
				assert.Equal(t, []SuccessRatePoint{{Ts: older, SuccessRate: 0}}, unrestricted.RecentSuccessSeries["CASE-MODEL"])
			})
		})
	}
}
