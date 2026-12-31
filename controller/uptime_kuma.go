package controller

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/console_setting"

	"github.com/gin-gonic/gin"
	"golang.org/x/sync/errgroup"
)

const (
	requestTimeout   = 30 * time.Second
	httpTimeout      = 10 * time.Second
	uptimeCacheTTL   = 15 * time.Second
	uptimeKeySuffix  = "_24"
	apiStatusPath    = "/api/status-page/"
	apiHeartbeatPath = "/api/status-page/heartbeat/"
)

type Monitor struct {
	Name   string  `json:"name"`
	Uptime float64 `json:"uptime"`
	Status int     `json:"status"`
	Group  string  `json:"group,omitempty"`
}

type UptimeGroupResult struct {
	CategoryName string    `json:"categoryName"`
	Monitors     []Monitor `json:"monitors"`
}

func getAndDecode(ctx context.Context, client *http.Client, url string, dest any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}

	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return errors.New("non-200 status")
	}

	return common.DecodeJson(resp.Body, dest)
}

type uptimeSource struct {
	baseURL string
	slug    string
}

type uptimePage struct {
	ready     chan struct{}
	expiresAt time.Time
	monitors  []Monitor
}

type pendingUptimeGroup struct {
	categoryName string
	page         *uptimePage
}

var uptimeKumaCache struct {
	sync.Mutex
	config string
	groups []map[string]any
	pages  map[uptimeSource]*uptimePage
}

var uptimeKumaClient = &http.Client{Timeout: httpTimeout}

func fetchGroupData(source uptimeSource) ([]Monitor, error) {
	var statusData struct {
		PublicGroupList []struct {
			ID          int    `json:"id"`
			Name        string `json:"name"`
			MonitorList []struct {
				ID   int    `json:"id"`
				Name string `json:"name"`
			} `json:"monitorList"`
		} `json:"publicGroupList"`
	}

	var heartbeatData struct {
		HeartbeatList map[string][]struct {
			Status int `json:"status"`
		} `json:"heartbeatList"`
		UptimeList map[string]float64 `json:"uptimeList"`
	}

	// The two requests share a timeout-bounded client, independent of any
	// one browser's cancellation. A failure still cancels the sibling request.
	g, gCtx := errgroup.WithContext(context.Background())
	g.Go(func() error {
		return getAndDecode(gCtx, uptimeKumaClient, source.baseURL+apiStatusPath+source.slug, &statusData)
	})
	g.Go(func() error {
		return getAndDecode(gCtx, uptimeKumaClient, source.baseURL+apiHeartbeatPath+source.slug, &heartbeatData)
	})

	if err := g.Wait(); err != nil {
		return []Monitor{}, err
	}
	monitors := make([]Monitor, 0)

	for _, pg := range statusData.PublicGroupList {
		if len(pg.MonitorList) == 0 {
			continue
		}

		for _, m := range pg.MonitorList {
			monitor := Monitor{
				Name:  m.Name,
				Group: pg.Name,
			}

			monitorID := strconv.Itoa(m.ID)

			if uptime, exists := heartbeatData.UptimeList[monitorID+uptimeKeySuffix]; exists {
				monitor.Uptime = uptime
			}

			if heartbeats, exists := heartbeatData.HeartbeatList[monitorID]; exists && len(heartbeats) > 0 {
				monitor.Status = heartbeats[0].Status
			}

			monitors = append(monitors, monitor)
		}
	}

	return monitors, nil
}

func (page *uptimePage) refresh(source uptimeSource) {
	monitors, err := fetchGroupData(source)
	uptimeKumaCache.Lock()
	defer uptimeKumaCache.Unlock()
	// Publish only to the original page. An older request finishing after
	// settings change cannot replace a newer entry for the same source.
	page.monitors = monitors
	page.expiresAt = time.Now()
	if err == nil {
		page.expiresAt = page.expiresAt.Add(uptimeCacheTTL)
	}
	close(page.ready)
}

func pendingUptimeGroups() []pendingUptimeGroup {
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	uptimeKumaCache.Lock()
	defer uptimeKumaCache.Unlock()

	// Bound the cache to the current configured sources, preserving the
	// display order and each category name even when two share a status page.
	config := console_setting.GetConsoleSetting().UptimeKumaGroups
	if uptimeKumaCache.config != config {
		uptimeKumaCache.config = config
		uptimeKumaCache.groups = console_setting.GetUptimeKumaGroups()
		uptimeKumaCache.pages = make(map[uptimeSource]*uptimePage)
	}

	pending := make([]pendingUptimeGroup, len(uptimeKumaCache.groups))
	now := time.Now()
	for i, group := range uptimeKumaCache.groups {
		pending[i].categoryName, _ = group["categoryName"].(string)
		baseURL, _ := group["url"].(string)
		slug, _ := group["slug"].(string)
		if baseURL == "" || slug == "" {
			continue
		}
		source := uptimeSource{baseURL: strings.TrimSuffix(baseURL, "/"), slug: slug}
		page := uptimeKumaCache.pages[source]
		// Zero expiry means the upstream requests are still in flight.
		if page == nil || (!page.expiresAt.IsZero() && !now.Before(page.expiresAt)) {
			page = &uptimePage{ready: make(chan struct{})}
			uptimeKumaCache.pages[source] = page
			go page.refresh(source)
		}
		pending[i].page = page
	}
	return pending
}

func GetUptimeKumaStatus(c *gin.Context) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), requestTimeout)
	defer cancel()
	if ctx.Err() != nil {
		return
	}
	groups := pendingUptimeGroups()
	results := make([]UptimeGroupResult, len(groups))
	for i, group := range groups {
		results[i] = UptimeGroupResult{CategoryName: group.categoryName, Monitors: []Monitor{}}
		if group.page == nil {
			continue
		}
		select {
		case <-ctx.Done():
			return
		case <-group.page.ready:
			results[i].Monitors = group.page.monitors
		}
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": results})
}
