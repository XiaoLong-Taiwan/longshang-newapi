package model

import (
	"fmt"
	"maps"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// QuotaData 柱状图数据
type QuotaData struct {
	Id                  int    `json:"id"`
	UserID              int    `json:"user_id" gorm:"index;index:idx_quota_data_lookup,priority:1"`
	Username            string `json:"username" gorm:"index:idx_qdt_model_user_name,priority:2;size:64;default:''"`
	ModelName           string `json:"model_name" gorm:"index:idx_qdt_model_user_name,priority:1;size:64;default:''"`
	CreatedAt           int64  `json:"created_at" gorm:"bigint;index:idx_qdt_created_at,priority:2;index:idx_quota_data_lookup,priority:2"`
	UseGroup            string `json:"use_group" gorm:"index;size:64;default:''"`
	TokenID             int    `json:"token_id" gorm:"index;index:idx_quota_data_lookup,priority:3;default:0"`
	ChannelID           int    `json:"channel_id" gorm:"index;index:idx_quota_data_lookup,priority:4;default:0"`
	NodeName            string `json:"node_name" gorm:"index;size:64;default:''"`
	TokenUsed           int    `json:"token_used" gorm:"default:0"`
	Count               int    `json:"count" gorm:"default:0"`
	Quota               int    `json:"quota" gorm:"default:0"`
	CacheReadTokens     int64  `json:"cache_read_tokens" gorm:"default:0"`
	CacheCreationTokens int64  `json:"cache_creation_tokens" gorm:"default:0"`
}

type QuotaDataLogParams struct {
	UserID              int
	Username            string
	ModelName           string
	Quota               int
	CreatedAt           int64
	TokenUsed           int
	CacheReadTokens     int64
	CacheCreationTokens int64
	UseGroup            string
	TokenID             int
	ChannelID           int
	NodeName            string
}

func UpdateQuotaData() {
	for {
		if common.DataExportEnabled {
			common.SysLog(common.LogText("updating dashboard data..."))
			SaveQuotaDataCache()
		}
		time.Sleep(time.Duration(common.DataExportInterval) * time.Minute)
	}
}

// Keep dimensions separate, including NUL bytes in names, without formatting
// or allocating a composite string on each dashboard update.
type quotaDataKey struct {
	userID              int
	username, modelName string
	createdAt           int64
	useGroup            string
	tokenID, channelID  int
	nodeName            string
}

var CacheQuotaData = make(map[quotaDataKey]*QuotaData)
var CacheQuotaDataLock = sync.Mutex{}
var quotaDataFlushLock sync.Mutex

func (q *QuotaData) addUsage(delta *QuotaData) {
	q.Count += delta.Count
	q.Quota += delta.Quota
	q.TokenUsed += delta.TokenUsed
	q.CacheReadTokens += delta.CacheReadTokens
	q.CacheCreationTokens += delta.CacheCreationTokens
}

func logQuotaDataCache(delta QuotaData) {
	key := quotaDataKey{
		userID: delta.UserID, username: delta.Username, modelName: delta.ModelName,
		createdAt: delta.CreatedAt, useGroup: delta.UseGroup, tokenID: delta.TokenID,
		channelID: delta.ChannelID, nodeName: delta.NodeName,
	}
	if cached := CacheQuotaData[key]; cached != nil {
		cached.addUsage(&delta)
		return
	}
	CacheQuotaData[key] = new(delta)
}

func LogQuotaData(params QuotaDataLogParams) {
	// 只精确到小时
	createdAt := params.CreatedAt - (params.CreatedAt % 3600)
	quotaData := QuotaData{
		UserID:              params.UserID,
		Username:            params.Username,
		ModelName:           params.ModelName,
		CreatedAt:           createdAt,
		UseGroup:            params.UseGroup,
		TokenID:             params.TokenID,
		ChannelID:           params.ChannelID,
		NodeName:            params.NodeName,
		Count:               1,
		Quota:               params.Quota,
		TokenUsed:           params.TokenUsed,
		CacheReadTokens:     max(0, params.CacheReadTokens),
		CacheCreationTokens: max(0, params.CacheCreationTokens),
	}

	CacheQuotaDataLock.Lock()
	defer CacheQuotaDataLock.Unlock()
	logQuotaDataCache(quotaData)
}

func SaveQuotaDataCache() {
	// A shutdown flush must wait for any periodic flush to requeue failed batches.
	quotaDataFlushLock.Lock()
	defer quotaDataFlushLock.Unlock()

	CacheQuotaDataLock.Lock()
	pending := CacheQuotaData
	CacheQuotaData = make(map[quotaDataKey]*QuotaData)
	CacheQuotaDataLock.Unlock()

	// At most 13 parameters per insert row, below SQLite's 999-variable limit.
	const batchSize = 64
	saved := 0
	for batch := range slices.Chunk(slices.Collect(maps.Values(pending)), batchSize) {
		err := DB.Transaction(func(tx *gorm.DB) error {
			return saveQuotaDataBatch(tx, batch)
		})
		if err != nil {
			CacheQuotaDataLock.Lock()
			for _, delta := range batch {
				logQuotaDataCache(*delta)
			}
			CacheQuotaDataLock.Unlock()
			common.SysError(common.LogText("failed to save dashboard data, queued %d records for retry: %s", len(batch), err))
			continue
		}
		saved += len(batch)
	}
	common.SysLog(common.LogText("saved dashboard data, %d records", saved))
}

func saveQuotaDataBatch(tx *gorm.DB, batch []*QuotaData) error {
	// Match using the database's collation, keeping the input position because
	// different spellings can match the same row. Historical duplicates must
	// receive the increment only once, so pick the oldest matching ID.
	table := clause.Table{Name: tx.NamingStrategy.TableName("QuotaData")}
	var lookup strings.Builder
	args := make([]any, 0, 9*len(batch))
	for i, q := range batch {
		if i > 0 {
			lookup.WriteString(" UNION ALL ")
		}
		fmt.Fprintf(&lookup, "SELECT %d AS pos, COALESCE(MIN(id), 0) AS id FROM ? "+
			"WHERE user_id = ? AND username = ? AND model_name = ? AND created_at = ? "+
			"AND use_group = ? AND token_id = ? AND channel_id = ? AND node_name = ?", i)
		args = append(args, table, q.UserID, q.Username, q.ModelName, q.CreatedAt, q.UseGroup, q.TokenID, q.ChannelID, q.NodeName)
	}
	var matches []struct{ Pos, ID int }
	if err := tx.Raw(lookup.String(), args...).Scan(&matches).Error; err != nil {
		return err
	}
	if len(matches) != len(batch) {
		return fmt.Errorf("incomplete dashboard lookup: got %d of %d records", len(matches), len(batch))
	}

	var inserts []QuotaData
	increments := make(map[int]*QuotaData)
	for _, match := range matches {
		delta := batch[match.Pos]
		if match.ID == 0 {
			// GORM assigns IDs on insert. Keep the original clean for rollback.
			inserts = append(inserts, *delta)
			continue
		}
		if increments[match.ID] == nil {
			increments[match.ID] = &QuotaData{}
		}
		increments[match.ID].addUsage(delta)
	}
	if len(inserts) > 0 {
		if err := tx.Create(&inserts).Error; err != nil {
			return err
		}
	}
	if len(increments) == 0 {
		return nil
	}

	// Add to the current database values so concurrent nodes cannot overwrite
	// each other's counters. CASE works on all three supported databases.
	ids := slices.Sorted(maps.Keys(increments))
	columns := [...]string{"count", "quota", "token_used", "cache_read_tokens", "cache_creation_tokens"}
	var values [len(columns)][]any
	for _, id := range ids {
		q := increments[id]
		for i, amount := range [...]any{q.Count, q.Quota, q.TokenUsed, q.CacheReadTokens, q.CacheCreationTokens} {
			values[i] = append(values[i], id, amount)
		}
	}
	updates := make(map[string]any, len(columns))
	for i, column := range columns {
		expr := "CASE id " + strings.Repeat("WHEN ? THEN COALESCE("+column+", 0) + ? ", len(ids)) + "END"
		updates[column] = gorm.Expr(expr, values[i]...)
	}
	result := tx.Model(&QuotaData{}).Where("id IN ?", ids).Updates(updates)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != int64(len(ids)) {
		return fmt.Errorf("incomplete dashboard update: wrote %d of %d records", result.RowsAffected, len(ids))
	}
	return nil
}

func GetQuotaDataByUsername(username string, startTime int64, endTime int64) (quotaData []*QuotaData, err error) {
	var quotaDatas []*QuotaData
	// 从quota_data表中查询数据
	err = DB.Table("quota_data").
		Select("user_id, username, model_name, created_at, sum(count) as count, sum(quota) as quota, sum(token_used) as token_used, sum(cache_read_tokens) as cache_read_tokens, sum(cache_creation_tokens) as cache_creation_tokens").
		Where("username = ? and created_at >= ? and created_at <= ?", username, startTime, endTime).
		Group("user_id, username, model_name, created_at").
		Find(&quotaDatas).Error
	return quotaDatas, err
}

func GetQuotaDataByUserId(userId int, startTime int64, endTime int64) (quotaData []*QuotaData, err error) {
	var quotaDatas []*QuotaData
	// 从quota_data表中查询数据
	err = DB.Table("quota_data").
		Select("user_id, username, model_name, created_at, sum(count) as count, sum(quota) as quota, sum(token_used) as token_used, sum(cache_read_tokens) as cache_read_tokens, sum(cache_creation_tokens) as cache_creation_tokens").
		Where("user_id = ? and created_at >= ? and created_at <= ?", userId, startTime, endTime).
		Group("user_id, username, model_name, created_at").
		Find(&quotaDatas).Error
	return quotaDatas, err
}

func GetQuotaDataGroupByUser(startTime int64, endTime int64) (quotaData []*QuotaData, err error) {
	var quotaDatas []*QuotaData
	err = DB.Table("quota_data").
		Select("username, created_at, sum(count) as count, sum(quota) as quota, sum(token_used) as token_used, sum(cache_read_tokens) as cache_read_tokens, sum(cache_creation_tokens) as cache_creation_tokens").
		Where("created_at >= ? and created_at <= ?", startTime, endTime).
		Group("username, created_at").
		Find(&quotaDatas).Error
	return quotaDatas, err
}

func GetAllQuotaDates(startTime int64, endTime int64, username string) (quotaData []*QuotaData, err error) {
	if username != "" {
		return GetQuotaDataByUsername(username, startTime, endTime)
	}
	var quotaDatas []*QuotaData
	// 从quota_data表中查询数据
	// only select model_name, sum(count) as count, sum(quota) as quota, model_name, created_at from quota_data group by model_name, created_at;
	//err = DB.Table("quota_data").Where("created_at >= ? and created_at <= ?", startTime, endTime).Find(&quotaDatas).Error
	err = DB.Table("quota_data").Select("model_name, sum(count) as count, sum(quota) as quota, sum(token_used) as token_used, sum(cache_read_tokens) as cache_read_tokens, sum(cache_creation_tokens) as cache_creation_tokens, created_at").Where("created_at >= ? and created_at <= ?", startTime, endTime).Group("model_name, created_at").Find(&quotaDatas).Error
	return quotaDatas, err
}
