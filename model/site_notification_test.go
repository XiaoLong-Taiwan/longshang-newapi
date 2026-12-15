package model

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSiteNotificationQueue(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var dsn string
			switch dialect {
			case "sqlite":
				previousPath := common.SQLitePath
				path := os.Getenv("TEST_SITE_NOTIFICATION_SQLITE_UPGRADE_PATH")
				if path == "" {
					path = filepath.Join(t.TempDir(), "site-notification.db")
				}
				common.SQLitePath = path + "?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_txlock=immediate"
				t.Cleanup(func() { common.SQLitePath = previousPath })
				dsn = "local"
			case "mysql":
				dsn = os.Getenv("TEST_MYSQL_DSN")
			case "postgres":
				dsn = os.Getenv("TEST_POSTGRES_DSN")
			}
			if dsn == "" {
				t.Skip("test database DSN is not configured")
			}
			t.Setenv("SITE_NOTIFICATION_TEST_DSN", dsn)
			db, dbType, err := chooseDB("SITE_NOTIFICATION_TEST_DSN", false)
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			t.Cleanup(func() { _ = sqlDB.Close() })
			previousDB, previousType := DB, common.MainDatabaseType()
			DB = db
			common.SetMainDatabaseType(dbType)
			initCol()
			t.Cleanup(func() {
				DB = previousDB
				common.SetMainDatabaseType(previousType)
				initCol()
			})
			ctx := t.Context()
			var version string
			versionQuery := "SELECT version()"
			if dbType == common.DatabaseTypeSQLite {
				versionQuery = "SELECT sqlite_version()"
			}
			require.NoError(t, sqlDB.QueryRowContext(ctx, versionQuery).Scan(&version))
			t.Log(version)
			require.NoError(t, migrateDB())

			now := time.Now().Truncate(time.Second)
			masterInfo := map[string]any{"role": map[string]bool{"is_master": true}}
			master := common.GetUUID()
			require.NoError(t, UpsertSystemInstance(master, masterInfo, now.Unix(), now.Unix()-90))
			t.Cleanup(func() { _ = db.Where("node_name = ?", master).Delete(&SystemInstance{}).Error })
			online, err := SiteNotificationMasterOnline(ctx, now)
			require.NoError(t, err)
			assert.True(t, online)
			online, err = SiteNotificationMasterOnline(ctx, now.Add(time.Second))
			require.NoError(t, err)
			assert.False(t, online)
			cancelled, cancel := context.WithCancel(ctx)
			cancel()
			_, err = SiteNotificationMasterOnline(cancelled, now)
			require.Error(t, err)

			id := strings.ReplaceAll(common.GetUUID()+common.GetUUID(), "-", "")
			delivery := SiteNotificationDelivery{ID: id, DestinationID: common.GetUUID(), Message: "original", CreatedAt: now.Unix()}
			t.Cleanup(func() {
				_ = db.Where("destination_id = ?", delivery.DestinationID).Delete(&SiteNotificationDelivery{}).Error
			})
			start := make(chan struct{})
			enqueueErrors := make([]error, 2)
			var workers sync.WaitGroup
			for i := range enqueueErrors {
				workers.Go(func() {
					<-start
					enqueueErrors[i] = EnqueueSiteNotificationDeliveries(ctx, []SiteNotificationDelivery{delivery, delivery})
				})
			}
			close(start)
			workers.Wait()
			for _, err := range enqueueErrors {
				require.NoError(t, err)
			}
			require.NoError(t, migrateDB())
			if os.Getenv("TEST_SITE_NOTIFICATION_UPGRADE") != "" {
				var saved Option
				require.NoError(t, db.Take(&saved, &Option{Key: "SiteNotificationSecret"}).Error)
				assert.JSONEq(t, `[{"id":"preserved","enabled":true}]`, saved.Value)
				assert.Error(t, db.Create(&Option{Key: saved.Key, Value: "duplicate"}).Error)
				var instance SystemInstance
				require.NoError(t, db.Take(&instance, "node_name = ?", "release-fixture").Error)
				assert.JSONEq(t, `{"role":{"is_master":false}}`, instance.Info)
				assert.True(t, db.Migrator().HasIndex(&SystemInstance{}, "LastSeenAt"))
			}

			start = make(chan struct{})
			owners := []string{common.GetUUID(), common.GetUUID()}
			claims := make([]*SiteNotificationDelivery, len(owners))
			claimErrors := make([]error, len(owners))
			for i, owner := range owners {
				workers.Go(func() {
					<-start
					claims[i], claimErrors[i] = ClaimSiteNotificationDelivery(ctx, owner, now)
				})
			}
			close(start)
			workers.Wait()
			for _, err := range claimErrors {
				require.NoError(t, err)
			}
			winner := 0
			if claims[1] != nil {
				winner = 1
			}
			require.Nil(t, claims[1-winner])
			require.NotNil(t, claims[winner])
			assert.Equal(t, delivery.ID, claims[winner].ID)
			assert.Equal(t, delivery.Message, claims[winner].Message)
			assert.Equal(t, 1, claims[winner].Attempts)

			next := delivery
			next.ID = "z-" + common.GetUUID()
			require.NoError(t, EnqueueSiteNotificationDeliveries(ctx, []SiteNotificationDelivery{next}))
			beforeExpiry, err := ClaimSiteNotificationDelivery(ctx, "early", now.Add(29*time.Second))
			require.NoError(t, err)
			assert.Nil(t, beforeExpiry)
			atExpiry := now.Add(30 * time.Second)
			reclaimed, err := ClaimSiteNotificationDelivery(ctx, "successor", atExpiry)
			require.NoError(t, err)
			require.NotNil(t, reclaimed)
			// The older lease's row is eligible again, but another delivery for
			// the same destination may win by readiness order.
			assert.Equal(t, next.ID, reclaimed.ID)
			require.NoError(t, FinishSiteNotificationDelivery(ctx, next.ID, "successor", atExpiry, false))
			reclaimed, err = ClaimSiteNotificationDelivery(ctx, "new-owner", atExpiry)
			require.NoError(t, err)
			require.NotNil(t, reclaimed)
			assert.Equal(t, delivery.ID, reclaimed.ID)
			assert.Equal(t, 2, reclaimed.Attempts)
			require.NoError(t, FinishSiteNotificationDelivery(ctx, delivery.ID, owners[winner], atExpiry, false))
			require.NoError(t, FinishSiteNotificationDelivery(ctx, delivery.ID, "new-owner", atExpiry, true))
			beforeRetry, err := ClaimSiteNotificationDelivery(ctx, "too-early", atExpiry.Add(9*time.Second))
			require.NoError(t, err)
			assert.Nil(t, beforeRetry)
			retryAt := atExpiry.Add(10 * time.Second)
			retrying, err := ClaimSiteNotificationDelivery(ctx, "retry", retryAt)
			require.NoError(t, err)
			require.NotNil(t, retrying)
			assert.Equal(t, delivery.ID, retrying.ID)
			assert.Equal(t, 3, retrying.Attempts)
			require.NoError(t, FinishSiteNotificationDelivery(ctx, delivery.ID, "retry", retryAt, false))

			delivery.Message = "replayed"
			require.NoError(t, EnqueueSiteNotificationDeliveries(ctx, []SiteNotificationDelivery{delivery}))
			replayed, err := ClaimSiteNotificationDelivery(ctx, "after-replay", retryAt)
			require.NoError(t, err)
			assert.Nil(t, replayed)
			var tombstone SiteNotificationDelivery
			require.NoError(t, db.Take(&tombstone, "id = ?", delivery.ID).Error)
			assert.Empty(t, tombstone.Message)

			firstError, secondError := delivery, delivery
			firstError.ID, secondError.ID = common.GetUUID(), common.GetUUID()
			firstError.RequestError, secondError.RequestError = true, true
			require.NoError(t, EnqueueSiteNotificationDeliveries(ctx, []SiteNotificationDelivery{firstError, secondError}))
			firstClaim, err := ClaimSiteNotificationDelivery(ctx, "error-one", retryAt)
			require.NoError(t, err)
			require.NotNil(t, firstClaim)
			require.NoError(t, FinishSiteNotificationDelivery(ctx, firstClaim.ID, "error-one", retryAt, false))
			secondClaim, err := ClaimSiteNotificationDelivery(ctx, "error-two", retryAt.Add(29*time.Second))
			require.NoError(t, err)
			assert.Nil(t, secondClaim)
			secondClaim, err = ClaimSiteNotificationDelivery(ctx, "error-three", retryAt.Add(30*time.Second))
			require.NoError(t, err)
			require.NotNil(t, secondClaim)
			assert.NotEqual(t, firstClaim.ID, secondClaim.ID)

			retentionEnd := retryAt.Add(7 * 24 * time.Hour)
			require.NoError(t, CleanupSiteNotificationDeliveries(ctx, retentionEnd.Add(-time.Second)))
			require.NoError(t, db.Take(&tombstone, "id = ?", delivery.ID).Error)
			require.NoError(t, CleanupSiteNotificationDeliveries(ctx, retentionEnd))
			var rows []SiteNotificationDelivery
			require.NoError(t, db.Where("id = ?", delivery.ID).Find(&rows).Error)
			assert.Empty(t, rows)
		})
	}
}
