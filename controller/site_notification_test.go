package controller

import (
	"net/http"
	"os"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

func TestSiteNotificationSettingsDatabaseMatrix(t *testing.T) {
	for _, dialect := range []struct {
		kind  common.DatabaseType
		env   string
		open  func(string) gorm.Dialector
		query string
	}{
		{common.DatabaseTypeSQLite, "", func(string) gorm.Dialector { return sqlite.Open(":memory:") }, "SELECT sqlite_version()"},
		{common.DatabaseTypeMySQL, "TEST_MYSQL_DSN", mysql.Open, "SELECT version()"},
		{common.DatabaseTypePostgreSQL, "TEST_POSTGRES_DSN", postgres.Open, "SELECT version()"},
	} {
		t.Run(string(dialect.kind), func(t *testing.T) {
			dsn := os.Getenv(dialect.env)
			if dialect.env != "" && dsn == "" {
				t.Skip(dialect.env + " is not configured")
			}
			db, err := gorm.Open(dialect.open(dsn), &gorm.Config{
				NamingStrategy: schema.NamingStrategy{TablePrefix: "site_notify_" + common.GetUUID()[:12] + "_"},
			})
			require.NoError(t, err)
			connection, err := db.DB()
			require.NoError(t, err)
			connection.SetMaxOpenConns(1)
			t.Cleanup(func() { assert.NoError(t, connection.Close()) })
			tables := []any{&model.Option{}, &model.SystemTask{}, &model.User{}}
			t.Cleanup(func() { assert.NoError(t, db.Migrator().DropTable(tables...)) })
			require.NoError(t, db.AutoMigrate(tables...))

			// The audit writer uses a fixed table name, so give it a private log database.
			logDB, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
			require.NoError(t, err)
			logConnection, err := logDB.DB()
			require.NoError(t, err)
			logConnection.SetMaxOpenConns(1)
			t.Cleanup(func() { assert.NoError(t, logConnection.Close()) })
			require.NoError(t, logDB.AutoMigrate(&model.AuditLog{}))

			var version string
			require.NoError(t, db.Raw(dialect.query).Scan(&version).Error)
			t.Logf("database version: %s", version)

			previousDB, previousLogDB := model.DB, model.LOG_DB
			previousMain, previousLog := common.MainDatabaseType(), common.LogDatabaseType()
			previousRedis := common.RedisEnabled
			common.OptionMapRWMutex.Lock()
			previousOptions := common.OptionMap
			common.OptionMap = map[string]string{}
			common.OptionMapRWMutex.Unlock()
			model.DB, model.LOG_DB = db, logDB
			common.SetDatabaseTypes(dialect.kind, common.DatabaseTypeSQLite)
			common.RedisEnabled = false
			t.Cleanup(func() {
				model.DB, model.LOG_DB = previousDB, previousLogDB
				common.SetDatabaseTypes(previousMain, previousLog)
				common.RedisEnabled = previousRedis
				common.OptionMapRWMutex.Lock()
				common.OptionMap = previousOptions
				common.OptionMapRWMutex.Unlock()
			})

			const discordSecret = "https://discord.com/api/webhooks/123456789/fixture-discord-secret"
			const telegramSecret = "123456:fixture_telegram_token_123456789012"
			type destination = service.SiteNotificationDestination
			request := func(handler gin.HandlerFunc, method string, body any) []destination {
				t.Helper()
				var response struct {
					Success bool          `json:"success"`
					Data    []destination `json:"data"`
				}
				recorder := modelManagementRequest(t, handler, method, "/api/site-notifications/", body, &response)
				require.Equal(t, http.StatusOK, recorder.Code)
				require.True(t, response.Success, recorder.Body.String())
				assert.Equal(t, "no-store", recorder.Header().Get("Cache-Control"))
				assert.NotContains(t, recorder.Body.String(), `"secret"`)
				assert.NotContains(t, recorder.Body.String(), discordSecret)
				assert.NotContains(t, recorder.Body.String(), telegramSecret)
				return response.Data
			}
			get := func() []destination {
				t.Helper()
				return request(GetSiteNotificationSettings, http.MethodGet, nil)
			}
			put := func(destinations []destination) []destination {
				t.Helper()
				return request(UpdateSiteNotificationSettings, http.MethodPut, map[string][]destination{"destinations": destinations})
			}
			stored := func() []destination {
				t.Helper()
				var option model.Option
				require.NoError(t, db.First(&option, &model.Option{Key: service.SiteNotificationOptionKey}).Error)
				var destinations []destination
				require.NoError(t, common.UnmarshalJsonStr(option.Value, &destinations))
				return destinations
			}

			assert.Equal(t, []destination{}, get())
			input := []destination{
				{Name: "Release notices", Platform: "discord", Enabled: true, Announcements: true, Secret: discordSecret, Templates: map[string]service.SiteNotificationTemplate{
					service.SiteNotificationKindAnnouncement: {Title: "Release", Body: "{{content}}"},
					service.SiteNotificationKindTest:         {Title: "Discord test", Body: "{{content}}"},
				}},
				{Name: "Relay alerts", Platform: "telegram", RequestErrors: true, ChatID: "-1001234", Secret: telegramSecret, Templates: map[string]service.SiteNotificationTemplate{
					service.SiteNotificationKindRequestError: {Title: "Error {{status}}", Body: "{{channel_name}} {{model}} {{error_code}}"},
					service.SiteNotificationKindTest:         {Title: "Telegram test", Body: "{{content}}"},
				}},
			}
			created := put(input)
			require.Len(t, created, len(input))
			require.NotEmpty(t, created[0].ID)
			require.NotEmpty(t, created[1].ID)
			assert.NotEqual(t, created[0].ID, created[1].ID)
			for i := range input {
				input[i].ID = created[i].ID
				input[i].HasSecret = true
			}
			assert.Equal(t, input, stored())
			for i := range input {
				input[i].Secret = ""
			}
			assert.Equal(t, input, created)
			loaded := get()
			require.Equal(t, input, loaded)

			edited := []destination{loaded[1], loaded[0]}
			edited[0].Name = "Updated relay alerts"
			edited[0].Enabled = true
			edited[0].Secret = "  "
			edited[0].Templates[service.SiteNotificationKindRequestError] = service.SiteNotificationTemplate{Title: "Updated {{status}}", Body: "{{request_id}} {{upstream_status}}"}
			edited[1].Templates = nil
			updated := put(edited)
			edited[0].Secret = ""
			assert.Equal(t, edited, updated)
			assert.Equal(t, edited, get())
			edited[0].Secret = telegramSecret
			edited[1].Secret = discordSecret
			assert.Equal(t, edited, stored())

			for _, tc := range []struct {
				kind, body, message string
			}{
				{service.SiteNotificationKindAnnouncement, "{{unknown}}", "Unknown site notification template variable"},
				{service.SiteNotificationKindAnnouncement, "{{content", "Invalid site notification template"},
				{"invalid", "{{content}}", "Invalid site notification template"},
			} {
				invalid := updated[0]
				invalid.Templates = map[string]service.SiteNotificationTemplate{tc.kind: {Body: tc.body}}
				var response struct {
					Success bool
					Message string
				}
				recorder := modelManagementRequest(t, UpdateSiteNotificationSettings, http.MethodPut, "/api/site-notifications/", map[string][]destination{"destinations": {invalid}}, &response)
				require.Equal(t, http.StatusOK, recorder.Code)
				assert.False(t, response.Success)
				assert.Equal(t, tc.message, response.Message)
				assert.Equal(t, edited, stored())
				assert.Equal(t, updated, get())
			}

			var testResponse struct {
				Success bool
				Message string
			}
			recorder := modelManagementRequest(t, TestSiteNotification, http.MethodPost, "/api/site-notifications/test", map[string]string{"id": updated[0].ID, "event": "invalid"}, &testResponse)
			require.Equal(t, http.StatusOK, recorder.Code)
			assert.False(t, testResponse.Success)
			assert.Equal(t, "Invalid site notification test event", testResponse.Message)

			assert.Equal(t, []destination{}, put([]destination{}))
			assert.Equal(t, []destination{}, get())
			assert.Equal(t, []destination{}, stored())
		})
	}
}

func TestChangedSiteAnnouncements(t *testing.T) {
	const previous = `[{"content":"Planned maintenance","extra":"Starts at noon","type":"default","publishDate":"2026-12-13T04:00:00Z"},{"content":"Service restored"}]`
	for _, tc := range []struct {
		name string
		next string
		want []string
	}{
		{
			name: "addition",
			next: `[{"content":"Planned maintenance","extra":"Starts at noon","type":"default","publishDate":"2026-12-13T04:00:00Z"},{"content":"Service restored"},{"content":"New region available"}]`,
			want: []string{"New region available"},
		},
		{
			name: "edit",
			next: `[{"content":"Planned maintenance","extra":"Starts at 1 p.m.","type":"default","publishDate":"2026-12-13T04:00:00Z"},{"content":"Service restored"}]`,
			want: []string{"Planned maintenance\n\nStarts at 1 p.m."},
		},
		{
			name: "deletion",
			next: `[{"content":"Service restored"}]`,
		},
		{
			name: "reorder with equivalent date and type",
			next: `[{"content":"Service restored"},{"content":"Planned maintenance","extra":"Starts at noon","publishDate":"2026-12-13T12:00:00+08:00"}]`,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, changedSiteAnnouncements(previous, tc.next))
		})
	}
}
