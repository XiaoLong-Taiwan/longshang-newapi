package controller

import (
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
	"github.com/samber/lo"
)

func usablePerfMetricGroups(c *gin.Context) []string {
	userGroup := common.GetContextKeyString(c, constant.ContextKeyUserGroup)
	usableGroups := service.GetUserUsableGroups(userGroup)
	// A non-nil empty list restricts the metrics query to zero groups.
	groups := make([]string, 0, len(usableGroups))
	for group := range usableGroups {
		if group == "auto" || ratio_setting.ContainsGroupRatio(group) {
			groups = append(groups, group)
		}
	}
	return groups
}

func GetPerfMetricsSummary(c *gin.Context) {
	result, ok := queryPerfMetricsSummary(c, usablePerfMetricGroups(c))
	if !ok {
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": result})
}

func GetDashboardPerfMetricsSummary(c *gin.Context) {
	result, ok := queryPerfMetricsSummary(c, append(lo.Keys(ratio_setting.GetGroupRatioCopy()), "auto"))
	if !ok {
		return
	}
	// Only this AdminAuth endpoint exposes traffic volumes for ranking models.
	// The public model catalog uses the original count-free representation.
	type dashboardModel struct {
		perfmetrics.ModelSummary
		RequestCount int64 `json:"request_count"`
	}
	data := struct {
		perfmetrics.SummaryAllResult
		Models []dashboardModel `json:"models"`
	}{SummaryAllResult: result, Models: make([]dashboardModel, len(result.Models))}
	for i, entry := range result.Models {
		data.Models[i] = dashboardModel{ModelSummary: entry, RequestCount: entry.RequestCount}
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": data})
}

func queryPerfMetricsSummary(c *gin.Context, groups []string) (perfmetrics.SummaryAllResult, bool) {
	hours := 24
	if rawHours := c.Query("hours"); rawHours != "" {
		if parsed, err := strconv.Atoi(rawHours); err == nil {
			hours = parsed
		}
	}

	recentModels := c.QueryArray("recent_model")
	if len(recentModels) > perfmetrics.MaxRecentModels {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return perfmetrics.SummaryAllResult{}, false
	}
	query := perfmetrics.QuerySummaryAll
	if c.Query("compact") == "1" {
		query = perfmetrics.QueryCompactSummary
	}
	result, err := query(hours, groups, recentModels...)
	if err != nil {
		common.ApiErrorStatus(c, http.StatusInternalServerError, err)
		return perfmetrics.SummaryAllResult{}, false
	}
	return result, true
}

func GetPerfMetrics(c *gin.Context) {
	modelName := c.Query("model")
	if modelName == "" {
		c.JSON(http.StatusBadRequest, gin.H{
			"success": false,
			"message": "model is required",
		})
		return
	}

	hours := 24
	if rawHours := c.Query("hours"); rawHours != "" {
		if parsed, err := strconv.Atoi(rawHours); err == nil {
			hours = parsed
		}
	}

	result, err := perfmetrics.Query(perfmetrics.QueryParams{
		Model:         modelName,
		Group:         c.Query("group"),
		Hours:         hours,
		AllowedGroups: usablePerfMetricGroups(c),
	})
	if err != nil {
		common.ApiErrorStatus(c, http.StatusInternalServerError, err)
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    result,
	})
}
