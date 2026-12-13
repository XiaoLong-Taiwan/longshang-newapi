package model

import (
	"context"
	"errors"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	SiteNotificationDeliveryLease = 30 * time.Second

	siteNotificationErrorInterval = int64(30)
	siteNotificationPendingTTL    = int64(24 * 60 * 60)
	siteNotificationReplayTTL     = int64(7 * 24 * 60 * 60)
	siteNotificationMaxAttempts   = 8
	siteNotificationMaxPending    = 2048
	siteNotificationMaxRows       = 100000
)

var ErrSiteNotificationQueueFull = errors.New("site notification queue is full")

type SiteNotificationDelivery struct {
	ID            string `gorm:"size:64;primaryKey"`
	DestinationID string `gorm:"size:100;not null;index:idx_site_notification_destination,priority:1"`
	Message       string `gorm:"type:text;not null"`
	RequestError  bool   `gorm:"not null;index:idx_site_notification_error_claim,priority:1"`
	CreatedAt     int64  `gorm:"not null"`
	AvailableAt   int64  `gorm:"not null;index:idx_site_notification_ready,priority:2;index:idx_site_notification_destination,priority:3"`
	ExpiresAt     int64  `gorm:"not null;index"`
	FinishedAt    int64  `gorm:"not null;index:idx_site_notification_ready,priority:1;index:idx_site_notification_destination,priority:2"`
	ClaimedAt     int64  `gorm:"not null;index:idx_site_notification_error_claim,priority:2"`
	ClaimOwner    string `gorm:"size:128;not null"`
	Attempts      int    `gorm:"not null"`
}

// The singleton row serializes admission and destination-level claims across nodes.
type siteNotificationQueueLock struct {
	ID int `gorm:"primaryKey;autoIncrement:false"`
}

func lockSiteNotificationQueue(tx *gorm.DB) error {
	// Start with a write so SQLite never has to upgrade a read transaction.
	return tx.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "id"}},
		DoUpdates: clause.Assignments(map[string]any{"id": 1}),
	}).Create(&siteNotificationQueueLock{ID: 1}).Error
}

func retireSiteNotificationDeliveries(tx *gorm.DB, now int64) error {
	if err := tx.Model(&SiteNotificationDelivery{}).Where("finished_at = 0 AND (claim_owner = '' OR available_at <= ?) AND (expires_at <= ? OR attempts >= ?)",
		now, now, siteNotificationMaxAttempts).Updates(map[string]any{
		"finished_at": now, "expires_at": now + siteNotificationReplayTTL, "message": "", "claim_owner": "",
	}).Error; err != nil {
		return err
	}
	return tx.Where("finished_at <> 0 AND expires_at <= ?", now).Delete(&SiteNotificationDelivery{}).Error
}

// EnqueueSiteNotificationDeliveries inserts new deliveries in small batches. A
// replay succeeds even when the queue is full, including for terminal deliveries.
func EnqueueSiteNotificationDeliveries(ctx context.Context, items []SiteNotificationDelivery) error {
	if len(items) == 0 {
		return nil
	}
	now := time.Now().Unix()
	ids := make([]string, 0, len(items))
	byID := make(map[string]SiteNotificationDelivery, len(items))
	for _, item := range items {
		if item.ID == "" || len(item.ID) > 64 || item.DestinationID == "" || len(item.DestinationID) > 100 || len(item.Message) > 16*1024 {
			return errors.New("invalid site notification delivery")
		}
		if item.CreatedAt <= 0 || item.CreatedAt > now {
			item.CreatedAt = now
		}
		if item.CreatedAt+siteNotificationPendingTTL <= now {
			continue
		}
		if _, exists := byID[item.ID]; exists {
			continue
		}
		ids = append(ids, item.ID)
		byID[item.ID] = SiteNotificationDelivery{
			ID: item.ID, DestinationID: item.DestinationID, Message: item.Message, RequestError: item.RequestError,
			CreatedAt: item.CreatedAt, AvailableAt: item.CreatedAt, ExpiresAt: item.CreatedAt + siteNotificationPendingTTL,
		}
	}
	if len(ids) == 0 {
		return nil
	}
	return DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockSiteNotificationQueue(tx); err != nil {
			return err
		}
		if err := retireSiteNotificationDeliveries(tx, now); err != nil {
			return err
		}
		for start := 0; start < len(ids); start += 500 {
			var existing []string
			if err := tx.Model(&SiteNotificationDelivery{}).Where("id IN ?", ids[start:min(start+500, len(ids))]).Pluck("id", &existing).Error; err != nil {
				return err
			}
			for _, id := range existing {
				delete(byID, id)
			}
		}
		if len(byID) == 0 {
			return nil
		}
		var pending, total int64
		if err := tx.Model(&SiteNotificationDelivery{}).Where("finished_at = 0").Count(&pending).Error; err != nil {
			return err
		}
		if err := tx.Model(&SiteNotificationDelivery{}).Count(&total).Error; err != nil {
			return err
		}
		if pending+int64(len(byID)) > siteNotificationMaxPending || total+int64(len(byID)) > siteNotificationMaxRows {
			return ErrSiteNotificationQueueFull
		}
		insert := make([]SiteNotificationDelivery, 0, len(byID))
		for _, id := range ids {
			if item, exists := byID[id]; exists {
				insert = append(insert, item)
			}
		}
		return tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "id"}}, DoNothing: true}).CreateInBatches(insert, 64).Error
	})
}

// ClaimSiteNotificationDelivery leases one ready delivery. The caller must use
// a fresh owner token for each claim and finish within the lease.
func ClaimSiteNotificationDelivery(ctx context.Context, owner string, now time.Time) (*SiteNotificationDelivery, error) {
	if owner == "" || len(owner) > 128 {
		return nil, errors.New("invalid site notification claim owner")
	}
	var claimed *SiteNotificationDelivery
	claimedAt := now.Unix()
	leaseUntil := now.Add(SiteNotificationDeliveryLease).Unix()
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockSiteNotificationQueue(tx); err != nil {
			return err
		}
		active := tx.Model(&SiteNotificationDelivery{}).Select("1").Where(
			"destination_id = candidate.destination_id AND finished_at = 0 AND available_at > ? AND claim_owner <> ''", claimedAt)
		recentErrors := tx.Model(&SiteNotificationDelivery{}).Select("1").Where(
			"destination_id = candidate.destination_id AND request_error = ? AND claimed_at > ?", true, claimedAt-siteNotificationErrorInterval)
		var row SiteNotificationDelivery
		result := tx.Table("site_notification_deliveries AS candidate").
			Where("finished_at = 0 AND available_at <= ? AND expires_at > ? AND attempts < ?", claimedAt, claimedAt, siteNotificationMaxAttempts).
			Where("NOT EXISTS (?)", active).
			Where("(request_error = ? OR NOT EXISTS (?))", false, recentErrors).
			Order("available_at, id").Limit(1).Find(&row)
		if result.Error != nil || result.RowsAffected == 0 {
			return result.Error
		}
		result = tx.Model(&SiteNotificationDelivery{}).
			Where("id = ? AND finished_at = 0 AND available_at <= ? AND attempts = ?", row.ID, claimedAt, row.Attempts).
			Updates(map[string]any{"claim_owner": owner, "claimed_at": claimedAt, "available_at": leaseUntil, "attempts": row.Attempts + 1})
		if result.Error == nil && result.RowsAffected == 1 {
			row.ClaimOwner = owner
			row.ClaimedAt = claimedAt
			row.AvailableAt = leaseUntil
			row.Attempts++
			claimed = &row
		}
		return result.Error
	})
	if err != nil {
		return nil, err
	}
	return claimed, nil
}

func FinishSiteNotificationDelivery(ctx context.Context, id, owner string, now time.Time, retry bool) error {
	if id == "" || owner == "" {
		return nil
	}
	finishedAt := now.Unix()
	db := DB.WithContext(ctx)
	const activeClaim = "id = ? AND claim_owner = ? AND finished_at = 0 AND available_at > ?"
	var row SiteNotificationDelivery
	result := db.Select("attempts", "expires_at", "available_at").Where(activeClaim, id, owner, finishedAt).Find(&row)
	if result.Error != nil || result.RowsAffected == 0 {
		return result.Error
	}
	backoff := int64(5) << min(max(row.Attempts-1, 0), 6)
	updates := map[string]any{"claim_owner": "", "available_at": finishedAt + backoff}
	if !retry || row.Attempts >= siteNotificationMaxAttempts || row.ExpiresAt <= finishedAt+backoff {
		updates["finished_at"] = finishedAt
		updates["expires_at"] = finishedAt + siteNotificationReplayTTL
		updates["message"] = ""
	}
	return db.Model(&SiteNotificationDelivery{}).Where(activeClaim, id, owner, finishedAt).
		Where("attempts = ? AND available_at = ?", row.Attempts, row.AvailableAt).Updates(updates).Error
}

func CleanupSiteNotificationDeliveries(ctx context.Context, now time.Time) error {
	return DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockSiteNotificationQueue(tx); err != nil {
			return err
		}
		return retireSiteNotificationDeliveries(tx, now.Unix())
	})
}

func SiteNotificationMasterOnline(ctx context.Context, now time.Time) (bool, error) {
	var instances []SystemInstance
	if err := DB.WithContext(ctx).Select("info").Where("last_seen_at >= ?", now.Unix()-SystemInstanceStaleAfterSeconds).Find(&instances).Error; err != nil {
		return false, err
	}
	for _, instance := range instances {
		var info struct {
			Role struct {
				IsMaster bool `json:"is_master"`
			} `json:"role"`
		}
		if common.UnmarshalJsonStr(instance.Info, &info) == nil && info.Role.IsMaster {
			return true, nil
		}
	}
	return false, nil
}
