package model

import "gorm.io/gorm"

type TopUpFilter struct {
	TradeNo       string
	Status        string
	Provider      string
	PendingBefore int64
}

func (filter TopUpFilter) Apply(query *gorm.DB) *gorm.DB {
	if filter.TradeNo != "" {
		query = query.Where("trade_no = ?", filter.TradeNo)
	}
	if filter.Status != "" {
		query = query.Where("status = ?", filter.Status)
	}
	if filter.Provider != "" {
		query = query.Where("payment_provider = ?", filter.Provider)
	}
	if filter.PendingBefore > 0 {
		query = query.Where("status = ? AND create_time < ?", "pending", filter.PendingBefore)
	}
	return query
}
