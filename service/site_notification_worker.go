package service

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"gorm.io/gorm"
)

const (
	siteNotificationIngressSize  = 1024
	siteNotificationIngressBatch = 16
	siteNotificationPoll         = 2 * time.Second
	siteNotificationClaimBatch   = 8
	siteNotificationCleanup      = 5 * time.Minute
)

var siteNotificationDispatch atomic.Pointer[siteNotificationDispatcher]

type siteNotificationDispatcher struct {
	outbox  *siteNotificationOutbox
	ingress chan []model.SiteNotificationDelivery
	wake    chan struct{}
	writes  sync.WaitGroup

	mu                    sync.Mutex
	lastOverflow          time.Time
	overflowSinceLastLog  int
	lastSpoolLog          time.Time
	spoolLossSinceLastLog int
}

func StartSiteNotificationWorker() (func(context.Context), error) {
	maxRows := common.GetEnvOrDefault("SITE_NOTIFICATION_OUTBOX_MAX", siteNotificationOutboxDefaultMax)
	initCtx, cancelInit := context.WithTimeout(context.Background(), siteNotificationDBTimeout)
	defer cancelInit()
	outbox, err := openSiteNotificationOutbox(initCtx, siteNotificationOutboxPath(), maxRows)
	ctx, cancel := context.WithCancel(context.Background())
	var workers sync.WaitGroup
	var dispatch *siteNotificationDispatcher
	if err == nil {
		ingress := make(chan []model.SiteNotificationDelivery, siteNotificationIngressSize)
		dispatch = &siteNotificationDispatcher{
			outbox:  outbox,
			ingress: ingress,
			wake:    make(chan struct{}, 1),
		}
		if !siteNotificationDispatch.CompareAndSwap(nil, dispatch) {
			cancel()
			_ = outbox.db.Close()
			return func(context.Context) {}, errors.New("site notification worker already started")
		}
		workers.Go(func() { dispatch.spoolRequestErrors(ingress) })
		workers.Go(func() { dispatch.replay(ctx) })
	}
	isMaster := common.IsMasterNode
	workers.Go(func() { deliverSiteNotifications(ctx, isMaster) })

	var stop sync.Once
	done := make(chan struct{})
	return func(shutdownCtx context.Context) {
		stop.Do(func() {
			if dispatch != nil {
				dispatch.mu.Lock()
				close(dispatch.ingress)
				dispatch.ingress = nil
				dispatch.mu.Unlock()
			}
			cancel()
			go func() {
				workers.Wait()
				if dispatch != nil {
					dispatch.writes.Wait()
					_ = outbox.db.Close()
					siteNotificationDispatch.CompareAndSwap(dispatch, nil)
				}
				close(done)
			}()
		})
		select {
		case <-done:
		case <-shutdownCtx.Done():
			common.SysError(common.LogText("site notification worker did not finish shutdown: %v", shutdownCtx.Err()))
		}
	}, err
}

func (dispatch *siteNotificationDispatcher) enqueueRequestErrors(deliveries []model.SiteNotificationDelivery) {
	dispatch.mu.Lock()
	if dispatch.ingress == nil {
		dispatch.mu.Unlock()
		return
	}
	var dropped int
	select {
	case dispatch.ingress <- deliveries:
	default:
		dispatch.overflowSinceLastLog += len(deliveries)
		if time.Since(dispatch.lastOverflow) >= time.Minute {
			dispatch.lastOverflow = time.Now()
			dropped = dispatch.overflowSinceLastLog
			dispatch.overflowSinceLastLog = 0
		}
	}
	dispatch.mu.Unlock()
	if dropped > 0 {
		common.SysError(common.LogText("site notification ingress is full (%d request slots); dropped %d request-error deliveries since the last warning", siteNotificationIngressSize, dropped))
	}
}

func (dispatch *siteNotificationDispatcher) spoolRequestErrors(ingress <-chan []model.SiteNotificationDelivery) {
	for first := range ingress {
		var batches [siteNotificationIngressBatch][]model.SiteNotificationDelivery
		batches[0] = first
		count := 1
	collect:
		for count < len(batches) {
			select {
			case batch, open := <-ingress:
				if !open {
					break collect
				}
				batches[count] = batch
				count++
			default:
				break collect
			}
		}
		if count == 1 {
			dispatch.persist(first)
			continue
		}
		var deliveries []model.SiteNotificationDelivery
		for _, batch := range batches[:count] {
			deliveries = append(deliveries, batch...)
		}
		err := dispatch.appendToOutbox(deliveries)
		if errors.Is(err, errSiteNotificationOutboxFull) {
			// Keep each request's fanout intact and use any remaining outbox space.
			for _, batch := range batches[:count] {
				dispatch.persist(batch)
			}
		} else if err != nil {
			dispatch.logOutboxLoss(err, len(deliveries))
		}
	}
}

func (dispatch *siteNotificationDispatcher) persist(deliveries []model.SiteNotificationDelivery) {
	if err := dispatch.appendToOutbox(deliveries); err != nil {
		dispatch.logOutboxLoss(err, len(deliveries))
	}
}

func (dispatch *siteNotificationDispatcher) appendToOutbox(deliveries []model.SiteNotificationDelivery) error {
	ctx, cancel := context.WithTimeout(context.Background(), siteNotificationDBTimeout)
	defer cancel()
	if err := dispatch.outbox.append(ctx, deliveries); err != nil {
		return err
	}
	select {
	case dispatch.wake <- struct{}{}:
	default:
	}
	return nil
}

func (dispatch *siteNotificationDispatcher) logOutboxLoss(err error, count int) {
	dispatch.mu.Lock()
	dispatch.spoolLossSinceLastLog += count
	var dropped int
	if time.Since(dispatch.lastSpoolLog) >= time.Minute {
		dispatch.lastSpoolLog = time.Now()
		dropped = dispatch.spoolLossSinceLastLog
		dispatch.spoolLossSinceLastLog = 0
	}
	dispatch.mu.Unlock()
	if dropped == 0 {
		return
	}
	if errors.Is(err, errSiteNotificationOutboxFull) {
		common.SysError(common.LogText("site notification outbox reached its %d-row capacity; dropped %d deliveries since the last outbox warning", dispatch.outbox.maxRows, dropped))
	} else {
		common.SysError(common.LogText("site notification outbox write failed; dropped %d deliveries since the last outbox warning", dropped))
	}
}

func (dispatch *siteNotificationDispatcher) replay(ctx context.Context) {
	ticker := time.NewTicker(siteNotificationPoll)
	defer ticker.Stop()
	var lastFullLog, lastFailureLog time.Time
	for ctx.Err() == nil {
		uploadCtx, cancel := context.WithTimeout(ctx, siteNotificationDBTimeout)
		count, err := dispatch.outbox.replay(uploadCtx, model.EnqueueSiteNotificationDeliveries)
		cancel()
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			if errors.Is(err, model.ErrSiteNotificationQueueFull) {
				if time.Since(lastFullLog) >= time.Minute {
					lastFullLog = time.Now()
					common.SysError(common.LogText("shared site notification queue is full; pending deliveries remain in the local outbox"))
				}
			} else if time.Since(lastFailureLog) >= time.Minute {
				lastFailureLog = time.Now()
				common.SysError(common.LogText("site notification outbox upload failed; pending deliveries will be retried"))
			}
			// New ingress cannot resolve a failed upload. Wait before trying again.
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				continue
			}
		}
		if count == siteNotificationOutboxBatch {
			continue
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		case <-dispatch.wake:
		}
	}
}

func deliverSiteNotifications(ctx context.Context, isMaster bool) {
	ticker := time.NewTicker(siteNotificationPoll)
	defer ticker.Stop()
	var lastLog, nextCleanup time.Time
	for ctx.Err() == nil {
		count, err := deliverSiteNotificationBatch(ctx, isMaster)
		if now := time.Now(); !now.Before(nextCleanup) && ctx.Err() == nil {
			nextCleanup = now.Add(siteNotificationCleanup)
			cleanupCtx, cancel := context.WithTimeout(ctx, siteNotificationDBTimeout)
			err = errors.Join(err, model.CleanupSiteNotificationDeliveries(cleanupCtx, now))
			cancel()
		}
		if err != nil && ctx.Err() == nil && time.Since(lastLog) >= time.Minute {
			lastLog = time.Now()
			common.SysError(common.LogText("site notification delivery worker could not process a batch"))
		}
		if err == nil && count == siteNotificationClaimBatch {
			continue
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func deliverSiteNotificationBatch(ctx context.Context, isMaster bool) (int, error) {
	claimCtx, cancelClaims := context.WithTimeout(ctx, siteNotificationDBTimeout)
	defer cancelClaims()
	if !isMaster {
		online, err := model.SiteNotificationMasterOnline(claimCtx, time.Now())
		if err != nil || online {
			return 0, err
		}
	}

	// Read shared settings so a lagging node cache cannot send to a removed
	// destination or one whose subscriptions have changed.
	var option model.Option
	err := model.DB.WithContext(claimCtx).Where(&model.Option{Key: SiteNotificationOptionKey}).Take(&option).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return 0, err
	}
	var saved []SiteNotificationDestination
	if option.Value != "" {
		if err := common.UnmarshalJsonStr(option.Value, &saved); err != nil || len(saved) > siteNotificationMaxDestinations {
			return 0, errors.New("invalid saved site notification settings")
		}
	}
	destinations := make(map[string]SiteNotificationDestination, len(saved))
	for _, destination := range saved {
		destinations[destination.ID] = destination
	}

	deliveries := make([]*model.SiteNotificationDelivery, 0, siteNotificationClaimBatch)
	var claimErr error
	for range siteNotificationClaimBatch {
		if claimErr = claimCtx.Err(); claimErr != nil {
			break
		}
		delivery, err := model.ClaimSiteNotificationDelivery(claimCtx, common.GetUUID(), time.Now())
		if err != nil || delivery == nil {
			claimErr = err
			break
		}
		deliveries = append(deliveries, delivery)
	}
	cancelClaims()

	var workers sync.WaitGroup
	var finishFailed atomic.Bool
	for _, delivery := range deliveries {
		workers.Go(func() {
			// The shared lease uses whole seconds. Reserve time for the finish
			// queries and cap both phases at the actual lease deadline.
			leaseEnd := time.Unix(delivery.AvailableAt, 0)
			retry := claimErr != nil || ctx.Err() != nil
			destination := destinations[delivery.DestinationID]
			if !retry && destination.accepts(delivery.RequestError) {
				event := decodeSiteNotificationEvent(delivery.Message, delivery.RequestError)
				if !delivery.RequestError || event.FromCommonLog && !event.isUnauthorized() {
					sendCtx, cancel := context.WithDeadline(ctx, leaseEnd.Add(-siteNotificationDBTimeout))
					retry = sendCtx.Err() != nil || sendSiteNotification(sendCtx, destination, event) != nil
					cancel()
				}
			}
			now := time.Now()
			finishDeadline := now.Add(siteNotificationDBTimeout)
			if leaseEnd.Before(finishDeadline) {
				finishDeadline = leaseEnd
			}
			finishCtx, cancel := context.WithDeadline(context.WithoutCancel(ctx), finishDeadline)
			defer cancel()
			if err := model.FinishSiteNotificationDelivery(finishCtx, delivery.ID, delivery.ClaimOwner, now, retry); err != nil {
				finishFailed.Store(true)
			}
		})
	}
	workers.Wait()
	if finishFailed.Load() {
		return len(deliveries), errors.Join(claimErr, errors.New("could not finish site notification delivery"))
	}
	return len(deliveries), claimErr
}
