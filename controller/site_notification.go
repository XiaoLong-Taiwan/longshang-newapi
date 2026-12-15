package controller

import (
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

var (
	siteNotificationSettingsMu sync.Mutex
	announcementUpdateMu       sync.Mutex
)

func GetSiteNotificationSettings(c *gin.Context) {
	writeSiteNotificationSettings(c, service.SiteNotificationDestinations())
}

func UpdateSiteNotificationSettings(c *gin.Context) {
	var request struct {
		Destinations []service.SiteNotificationDestination `json:"destinations"`
	}
	// 30 destinations can each carry three full-size Unicode templates.
	body := http.MaxBytesReader(c.Writer, c.Request.Body, 3*1024*1024)
	if err := common.DecodeJson(body, &request); err != nil || request.Destinations == nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	siteNotificationSettingsMu.Lock()
	defer siteNotificationSettingsMu.Unlock()
	prepared, err := service.PrepareSiteNotificationDestinations(request.Destinations, service.SiteNotificationDestinations())
	if err != nil {
		common.ApiErrorT(c, err.Error())
		return
	}
	encoded, err := common.Marshal(prepared)
	if err != nil || model.UpdateOptionsBulk(map[string]string{service.SiteNotificationOptionKey: string(encoded)}) != nil {
		common.ApiErrorT(c, "Failed to save")
		return
	}
	recordManageAudit(c, "option.update", map[string]any{"key": service.SiteNotificationOptionKey})
	writeSiteNotificationSettings(c, prepared)
}

func TestSiteNotification(c *gin.Context) {
	var request struct {
		ID    string `json:"id"`
		Event string `json:"event"`
	}
	body := http.MaxBytesReader(c.Writer, c.Request.Body, 1024)
	if err := common.DecodeJson(body, &request); err != nil || request.ID == "" {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := service.SendSiteNotificationTest(c.Request.Context(), request.ID, request.Event); err != nil {
		common.ApiErrorT(c, err.Error())
		return
	}
	common.ApiSuccess(c, nil)
}

func writeSiteNotificationSettings(c *gin.Context, destinations []service.SiteNotificationDestination) {
	public := make([]service.SiteNotificationDestination, 0, len(destinations))
	for _, destination := range destinations {
		destination.HasSecret = destination.Secret != ""
		destination.Secret = ""
		public = append(public, destination)
	}
	c.Header("Cache-Control", "no-store")
	common.ApiSuccess(c, public)
}

func updateAnnouncementOption(key, value string) error {
	announcementUpdateMu.Lock()
	defer announcementUpdateMu.Unlock()
	common.OptionMapRWMutex.RLock()
	oldValue := common.OptionMap[key]
	common.OptionMapRWMutex.RUnlock()
	if err := model.UpdateOptionsBulk(map[string]string{key: value}); err != nil {
		return err
	}
	if oldValue == value {
		return nil
	}
	if key == "Notice" {
		service.QueueSiteAnnouncements([]string{value})
		return nil
	}
	service.QueueSiteAnnouncements(changedSiteAnnouncements(oldValue, value))
	return nil
}

func changedSiteAnnouncements(oldValue, value string) []string {
	// 舊版公告沒有穩定的 ID，使用對外顯示的欄位比對，避免重新排序時重送。
	type announcement struct {
		Content     string
		Extra       string
		Type        string
		PublishDate time.Time
	}
	byContent := func(raw string) []announcement {
		var items []struct {
			Content     string `json:"content"`
			Extra       any    `json:"extra"`
			Type        any    `json:"type"`
			PublishDate string `json:"publishDate"`
		}
		if common.UnmarshalJsonStr(raw, &items) != nil {
			return nil
		}
		announcements := make([]announcement, 0, len(items))
		for _, item := range items {
			extra, _ := item.Extra.(string)
			kind, _ := item.Type.(string)
			if kind == "default" {
				kind = ""
			}
			date, _ := time.Parse(time.RFC3339, item.PublishDate)
			announcements = append(announcements, announcement{item.Content, extra, kind, date.UTC()})
		}
		return announcements
	}
	previous := make(map[announcement]int)
	for _, item := range byContent(oldValue) {
		previous[item]++
	}
	var messages []string
	for _, item := range byContent(value) {
		if previous[item] > 0 {
			previous[item]--
			continue
		}
		if strings.TrimSpace(item.Extra) == "" {
			messages = append(messages, item.Content)
		} else {
			messages = append(messages, item.Content+"\n\n"+item.Extra)
		}
	}
	return messages
}
