package service

import (
	"cmp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

// ModelSquareOrder lists model names for the model square sorts. Models
// missing from a list follow it by name. It holds no usage figures, because
// the model square can be public while the rankings page is off.
type ModelSquareOrder struct {
	Recommended []string `json:"recommended"`
	Requests    []string `json:"requests"`
	Tokens      []string `json:"tokens"`
}

type modelUsageSnapshot struct {
	totals   []model.ModelUsageTotal
	requests []string
	tokens   []string
}

var modelUsageCache rankingSnapshots[modelUsageSnapshot]

func modelUsageForPeriod(days int) (modelUsageSnapshot, error) {
	if !common.DataExportEnabled {
		return modelUsageSnapshot{}, nil
	}
	return modelUsageCache.load(strconv.Itoa(days), func(now time.Time) (modelUsageSnapshot, error) {
		totals, err := model.GetModelUsageTotals(now.AddDate(0, 0, -days).Unix(), now.Unix())
		if err != nil {
			return modelUsageSnapshot{}, err
		}
		return modelUsageSnapshot{
			totals:   totals,
			requests: modelNamesByUsage(totals, operation_setting.ModelSquareMetricRequests),
			tokens:   modelNamesByUsage(totals, operation_setting.ModelSquareMetricTokens),
		}, nil
	})
}

// GetModelUsageTotals returns each model's usage over the last days, cached
// like the rankings. Without dashboard data there is no usage.
func GetModelUsageTotals(days int) ([]model.ModelUsageTotal, error) {
	snapshot, err := modelUsageForPeriod(days)
	return snapshot.totals, err
}

// BuildModelSquareOrder orders the listed models for the model square sorts.
// Names that are not listed are left out.
func BuildModelSquareOrder(pricing []model.Pricing) ModelSquareOrder {
	listed := make(map[string]struct{}, len(pricing))
	for _, item := range pricing {
		listed[item.ModelName] = struct{}{}
	}
	setting := operation_setting.GetModelSquareSetting()
	snapshot, err := modelUsageForPeriod(setting.SortDays)
	if err != nil {
		common.SysError(common.LogText("failed to load model usage for the model square: %s", err.Error()))
	}
	order := ModelSquareOrder{
		Requests: listedModelNames(snapshot.requests, listed),
		Tokens:   listedModelNames(snapshot.tokens, listed),
	}
	byMetric := order.Tokens
	if setting.SortMetric == operation_setting.ModelSquareMetricRequests {
		byMetric = order.Requests
	}
	if setting.SortMode == operation_setting.ModelSquareSortUsage {
		order.Recommended = byMetric
		return order
	}

	order.Recommended = make([]string, 0, len(setting.SortModels))
	for _, name := range setting.SortModels {
		if _, ok := listed[name]; ok {
			order.Recommended = append(order.Recommended, name)
			delete(listed, name)
		}
	}
	if setting.SortMode == operation_setting.ModelSquareSortMixed {
		for _, name := range byMetric {
			if _, ok := listed[name]; ok {
				order.Recommended = append(order.Recommended, name)
			}
		}
	}
	return order
}

// Filter after sorting. A snapshot can serve users with different groups;
// no response may expose or modify the full, shared order.
func listedModelNames(names []string, listed map[string]struct{}) []string {
	visible := make([]string, 0, min(len(names), len(listed)))
	for _, name := range names {
		if _, ok := listed[name]; ok {
			visible = append(visible, name)
		}
	}
	return visible
}

// modelNamesByUsage lists all models that have usage of the metric,
// most used first and equal usage in byte order, as the web console does.
func modelNamesByUsage(totals []model.ModelUsageTotal, metric string) []string {
	usage := make(map[string]int64, len(totals))
	names := make([]string, 0, len(totals))
	for _, total := range totals {
		value := total.Tokens
		if metric == operation_setting.ModelSquareMetricRequests {
			value = total.Requests
		}
		if value > 0 {
			usage[total.ModelName] = value
			names = append(names, total.ModelName)
		}
	}
	slices.SortFunc(names, func(a, b string) int {
		return cmp.Or(cmp.Compare(usage[b], usage[a]), strings.Compare(a, b))
	})
	return names
}
