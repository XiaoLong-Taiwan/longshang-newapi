package model

import (
	"cmp"
	"encoding/hex"
	"errors"
	"slices"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// SocialBindingReward survives unlinking and account deletion. Both the user
// and the external identity can receive a platform's reward only once.
type SocialBindingReward struct {
	ID           int    `gorm:"primaryKey"`
	UserID       int    `gorm:"uniqueIndex:idx_social_reward_user_provider"`
	Provider     string `gorm:"type:varchar(64);uniqueIndex:idx_social_reward_user_provider"`
	IdentityHash string `gorm:"type:char(64);uniqueIndex"`
	Quota        int    `gorm:"type:bigint;not null"`
	CreatedAt    int64
}

type SocialBindingRewardOffer struct {
	Provider string `json:"provider"`
	Name     string `json:"name"`
	Logo     string `json:"logo,omitempty"`
	Quota    int    `json:"quota"`
	Claimed  bool   `json:"claimed"`
}

func GetSocialBindingRewardOffers(userID int) ([]SocialBindingRewardOffer, error) {
	offers := []SocialBindingRewardOffer{}
	rewards, err := operation_setting.GetSocialBindingRewards()
	if err != nil || len(rewards) == 0 {
		return offers, err
	}
	var user User
	if err := DB.Select("registration_source", "status").First(&user, userID).Error; err != nil {
		return nil, err
	}
	if user.RegistrationSource != "email" || user.Status != common.UserStatusEnabled {
		return offers, nil
	}
	var claimed []SocialBindingReward
	if err := DB.Where("user_id = ?", userID).Find(&claimed).Error; err != nil {
		return nil, err
	}
	received := make(map[string]bool, len(claimed))
	for _, reward := range claimed {
		received[reward.Provider] = true
	}
	for provider, setting := range rewards {
		if setting.Quota > 0 {
			offers = append(offers, SocialBindingRewardOffer{Provider: provider, Name: setting.Name, Logo: setting.Logo, Quota: setting.Quota, Claimed: received[provider]})
		}
	}
	slices.SortFunc(offers, func(a, b SocialBindingRewardOffer) int { return cmp.Compare(a.Provider, b.Provider) })
	return offers, nil
}

// GrantSocialBindingRewardWithTx runs after the verified binding is written,
// inside the same transaction as the single-use binding flow.
func GrantSocialBindingRewardWithTx(tx *gorm.DB, userID int, provider, subject string) (int, error) {
	rewards, err := operation_setting.GetSocialBindingRewards()
	if err != nil {
		return 0, err
	}
	quota := rewards[provider].Quota
	if quota <= 0 || subject == "" {
		return 0, nil
	}
	if common.UsingMainDatabase(common.DatabaseTypeSQLite) {
		// Reserve the SQLite writer before reading eligibility. Concurrent
		// deferred readers cannot both upgrade to writers for the reward insert.
		if err := tx.Model(&User{}).Where("id = ?", userID).UpdateColumn("quota", gorm.Expr("quota")).Error; err != nil {
			return 0, err
		}
	}
	var user User
	if err := lockForUpdate(tx).Select("id", "registration_source", "status").First(&user, userID).Error; err != nil {
		return 0, err
	}
	if user.RegistrationSource != "email" || user.Status != common.UserStatusEnabled {
		return 0, nil
	}
	entry := SocialBindingReward{UserID: userID, Provider: provider, IdentityHash: hex.EncodeToString(common.Sha256Raw([]byte(provider + "/" + subject))), Quota: quota, CreatedAt: time.Now().Unix()}
	result := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&entry)
	if result.Error != nil {
		return 0, result.Error
	}
	if result.RowsAffected == 0 {
		return 0, nil
	}
	if err := creditTopUpQuota(tx, userID, quota, nil); err != nil {
		if errors.Is(err, ErrTopUpQuotaLimitExceeded) {
			return 0, ErrWalletQuotaLimitExceeded
		}
		return 0, err
	}
	return quota, nil
}

func FinishSocialBindingReward(userID, quota int, provider string) {
	if quota <= 0 {
		return
	}
	syncCreditUserQuotaCache(userID, quota, "social binding reward")
	RecordLog(userID, LogTypeSystem, common.NewMessage("Social account binding reward for {{provider}}: {{quota}}", map[string]any{"provider": provider, "quota": quota}))
}
