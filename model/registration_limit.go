package model

import (
	"errors"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const RegistrationWindowSeconds = int64(7 * 24 * 60 * 60)

var ErrRegistrationLimit = errors.New("registration limit reached for this IP and device")

// RegistrationLimit persists the five most recent successful registrations for
// an IP/device pair independently of account deletion.
type RegistrationLimit struct {
	PairHash      string `gorm:"type:varchar(64);primaryKey"`
	Registrations string `gorm:"type:text;not null"`
}

// WithRegistrationLimit locks the pair across application instances and commits
// a registration and its timestamp together. Failed registrations roll back.
func WithRegistrationLimit(pairHash string, create func(tx *gorm.DB) error) error {
	if len(pairHash) != 64 {
		return errors.New("registration fingerprint is invalid")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		entry := RegistrationLimit{PairHash: pairHash, Registrations: "[]"}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&entry).Error; err != nil {
			return err
		}
		if err := lockForUpdate(tx).First(&entry, "pair_hash = ?", pairHash).Error; err != nil {
			return err
		}
		var timestamps []int64
		if err := common.UnmarshalJsonStr(entry.Registrations, &timestamps); err != nil {
			return err
		}
		now := time.Now().Unix()
		recent := make([]int64, 0, 5)
		for _, timestamp := range timestamps {
			if timestamp > now-RegistrationWindowSeconds {
				recent = append(recent, timestamp)
			}
		}
		if len(recent) >= 5 {
			return ErrRegistrationLimit
		}
		if err := create(tx); err != nil {
			return err
		}
		encoded, err := common.Marshal(append(recent, now))
		if err != nil {
			return err
		}
		return tx.Model(&entry).Update("registrations", string(encoded)).Error
	})
}
