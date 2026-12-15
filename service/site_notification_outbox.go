package service

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	_ "github.com/glebarez/go-sqlite"
)

const (
	siteNotificationOutboxDefaultMax = 10_000
	siteNotificationOutboxHardMax    = 20_000
	siteNotificationOutboxBatch      = 100
	siteNotificationDBTimeout        = 5 * time.Second
	// Keep the local retention window aligned with the shared pending queue.
	siteNotificationOutboxTTL = 24 * time.Hour
)

var errSiteNotificationOutboxFull = errors.New("site notification outbox is full")

type siteNotificationOutbox struct {
	db      *sql.DB
	maxRows int
}

func siteNotificationOutboxPath() string {
	if path := os.Getenv("SITE_NOTIFICATION_OUTBOX_PATH"); path != "" {
		return path
	}
	// In Docker the working directory is the persistent /data volume. Use a
	// stable suffix when operators explicitly distinguish nodes on one volume.
	identity := common.GetNodeIdentity()
	if identity.ManuallyConfigured {
		hash := sha256.Sum256([]byte(identity.Name))
		return fmt.Sprintf("site-notification-outbox-%x.sqlite3", hash[:8])
	}
	return "site-notification-outbox.sqlite3"
}

func openSiteNotificationOutbox(ctx context.Context, path string, maxRows int) (*siteNotificationOutbox, error) {
	absolutePath, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(absolutePath), 0o700); err != nil {
		return nil, err
	}
	file, err := os.OpenFile(absolutePath, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0o600)
	if errors.Is(err, os.ErrExist) {
		info, statErr := os.Lstat(absolutePath)
		if statErr != nil {
			return nil, statErr
		}
		if !info.Mode().IsRegular() {
			return nil, errors.New("site notification outbox path must be a regular file")
		}
		file, err = os.OpenFile(absolutePath, os.O_RDWR, 0o600)
	}
	if err != nil {
		return nil, err
	}
	chmodErr := file.Chmod(0o600)
	closeErr := file.Close()
	if err := errors.Join(chmodErr, closeErr); err != nil {
		return nil, err
	}
	uri := url.URL{Scheme: "file", Path: filepath.ToSlash(absolutePath)}
	uri.RawQuery = "_txlock=immediate&_pragma=busy_timeout(2000)&_pragma=synchronous(FULL)"
	db, err := sql.Open("sqlite", uri.String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	_, err = db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS pending_site_notifications (
		id TEXT PRIMARY KEY NOT NULL,
		destination_id TEXT NOT NULL,
		text TEXT NOT NULL,
		request_error BOOLEAN NOT NULL,
		created_at INTEGER NOT NULL
	)`)
	if err != nil {
		_ = db.Close()
		return nil, err
	}
	if _, err := db.ExecContext(ctx, `CREATE INDEX IF NOT EXISTS idx_pending_site_notifications_created_at
		ON pending_site_notifications (created_at)`); err != nil {
		_ = db.Close()
		return nil, err
	}
	if maxRows <= 0 {
		maxRows = siteNotificationOutboxDefaultMax
	}
	return &siteNotificationOutbox{db: db, maxRows: min(maxRows, siteNotificationOutboxHardMax)}, nil
}

const deleteExpiredSiteNotifications = "DELETE FROM pending_site_notifications WHERE created_at <= ?"

func (outbox *siteNotificationOutbox) append(ctx context.Context, deliveries []model.SiteNotificationDelivery) error {
	if len(deliveries) == 0 {
		return nil
	}
	tx, err := outbox.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	if _, err := tx.ExecContext(ctx, deleteExpiredSiteNotifications, time.Now().Add(-siteNotificationOutboxTTL).Unix()); err != nil {
		return err
	}
	var count int
	if err := tx.QueryRowContext(ctx, "SELECT COUNT(*) FROM pending_site_notifications").Scan(&count); err != nil {
		return err
	}
	if len(deliveries) > outbox.maxRows-count {
		return errSiteNotificationOutboxFull
	}
	stmt, err := tx.PrepareContext(ctx, `INSERT INTO pending_site_notifications
		(id, destination_id, text, request_error, created_at) VALUES (?, ?, ?, ?, ?)`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	for _, delivery := range deliveries {
		if _, err := stmt.ExecContext(ctx, delivery.ID, delivery.DestinationID, delivery.Message, delivery.RequestError, delivery.CreatedAt); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (outbox *siteNotificationOutbox) pending(ctx context.Context) ([]model.SiteNotificationDelivery, error) {
	rows, err := outbox.db.QueryContext(ctx, `SELECT id, destination_id, text, request_error, created_at
		FROM pending_site_notifications ORDER BY rowid LIMIT ?`, siteNotificationOutboxBatch)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var deliveries []model.SiteNotificationDelivery
	for rows.Next() {
		var delivery model.SiteNotificationDelivery
		if err := rows.Scan(&delivery.ID, &delivery.DestinationID, &delivery.Message, &delivery.RequestError, &delivery.CreatedAt); err != nil {
			return nil, err
		}
		deliveries = append(deliveries, delivery)
	}
	return deliveries, rows.Err()
}

func (outbox *siteNotificationOutbox) replay(ctx context.Context, enqueue func(context.Context, []model.SiteNotificationDelivery) error) (int, error) {
	if _, err := outbox.db.ExecContext(ctx, deleteExpiredSiteNotifications, time.Now().Add(-siteNotificationOutboxTTL).Unix()); err != nil {
		return 0, err
	}
	deliveries, err := outbox.pending(ctx)
	if err != nil || len(deliveries) == 0 {
		return 0, err
	}
	if err := enqueue(ctx, deliveries); err != nil {
		return 0, err
	}
	ids := make([]any, 0, len(deliveries))
	for _, delivery := range deliveries {
		ids = append(ids, delivery.ID)
	}
	parameters := strings.Repeat("?,", len(ids)-1) + "?"
	_, err = outbox.db.ExecContext(ctx, "DELETE FROM pending_site_notifications WHERE id IN ("+parameters+")", ids...)
	return len(deliveries), err
}
