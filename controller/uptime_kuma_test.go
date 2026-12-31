package controller

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func configureUptimeKuma(t *testing.T, groups string) {
	t.Helper()
	common.OptionMapRWMutex.Lock()
	settings := console_setting.GetConsoleSetting()
	old := settings.UptimeKumaGroups
	settings.UptimeKumaGroups = groups
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		settings.UptimeKumaGroups = old
		common.OptionMapRWMutex.Unlock()
	})
}

func uptimeKumaResponse(ctx context.Context) *httptest.ResponseRecorder {
	res := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(res)
	c.Request = httptest.NewRequestWithContext(ctx, http.MethodGet, "/api/uptime/status", nil)
	GetUptimeKumaStatus(c)
	return res
}

func TestUptimeKumaSharesSourcesAndRetriesOnlyFailedPages(t *testing.T) {
	var goodCalls, retryAttempts atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/status-page/good", "/api/status-page/heartbeat/good":
			goodCalls.Add(1)
		case "/api/status-page/heartbeat/retry":
			if retryAttempts.Add(1) == 1 {
				w.WriteHeader(http.StatusBadGateway)
				return
			}
		}
		if r.URL.Path == "/api/status-page/heartbeat/good" || r.URL.Path == "/api/status-page/heartbeat/retry" {
			_, _ = io.WriteString(w, `{"heartbeatList":{"7":[{"status":1},{"status":0}]},"uptimeList":{"7_24":0.98}}`)
			return
		}
		_, _ = io.WriteString(w, `{"publicGroupList":[{"name":"Hosts","monitorList":[{"id":7,"name":"Agent"}]}]}`)
	}))
	defer server.Close()
	configureUptimeKuma(t, fmt.Sprintf(`[
        {"url":"%[1]s","slug":"good","categoryName":"Z"},
        {"url":"%[1]s","slug":"retry","categoryName":"A"},
        {"url":"%[1]s/","slug":"good","categoryName":"B"}
    ]`, server.URL))
	const monitor = `[{"name":"Agent","uptime":0.98,"status":1,"group":"Hosts"}]`
	for _, second := range []string{"[]", monitor, monitor} {
		res := uptimeKumaResponse(t.Context())
		require.Equal(t, http.StatusOK, res.Code)
		assert.JSONEq(t, fmt.Sprintf(`{"success":true,"message":"","data":[
            {"categoryName":"Z","monitors":%s},
            {"categoryName":"A","monitors":%s},
            {"categoryName":"B","monitors":%s}
        ]}`, monitor, second, monitor), res.Body.String())
	}
	assert.Equal(t, int32(2), goodCalls.Load())
	assert.Equal(t, int32(2), retryAttempts.Load())

	// Expire the snapshots without sleeping through their real lifetimes.
	uptimeKumaCache.Lock()
	for _, page := range uptimeKumaCache.pages {
		page.expiresAt = time.Now().Add(-time.Minute)
	}
	uptimeKumaCache.Unlock()
	require.Equal(t, http.StatusOK, uptimeKumaResponse(t.Context()).Code)
	assert.Equal(t, int32(4), goodCalls.Load())
	assert.Equal(t, int32(3), retryAttempts.Load())

	configureUptimeKuma(t, fmt.Sprintf(`[{"url":"%s","slug":"good","categoryName":"New"}]`, server.URL))
	res := uptimeKumaResponse(t.Context())
	assert.JSONEq(t, fmt.Sprintf(`{"success":true,"message":"","data":[{"categoryName":"New","monitors":%s}]}`, monitor), res.Body.String())
	configureUptimeKuma(t, "[]")
	assert.JSONEq(t, `{"success":true,"message":"","data":[]}`, uptimeKumaResponse(t.Context()).Body.String())
}

func TestUptimeKumaCanceledCallerDoesNotCancelOtherReaders(t *testing.T) {
	var requests atomic.Int32
	started, release := make(chan struct{}, 2), make(chan struct{})
	unblock := sync.OnceFunc(func() { close(release) })
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if requests.Add(1) <= 2 {
			started <- struct{}{}
		}
		select {
		case <-release:
			if r.URL.Path == "/api/status-page/heartbeat/live" {
				_, _ = io.WriteString(w, `{"heartbeatList":{"1":[{"status":1}]},"uptimeList":{"1_24":1}}`)
				return
			}
			_, _ = io.WriteString(w, `{"publicGroupList":[{"monitorList":[{"id":1,"name":"Online"}]}]}`)
		case <-r.Context().Done():
		}
	}))
	defer server.Close()
	defer unblock()
	configureUptimeKuma(t, fmt.Sprintf(`[{"url":"%s","slug":"live","categoryName":"Live"}]`, server.URL))
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := make(chan struct{})
	go func() {
		defer close(done)
		uptimeKumaResponse(ctx)
	}()
	timeout := time.After(5 * time.Second)
	for range 2 {
		select {
		case <-started:
		case <-timeout:
			t.Fatal("both upstream requests should start")
		}
	}
	cancel()
	select {
	case <-done:
	case <-timeout:
		t.Fatal("the disconnected caller should return before the server replies")
	}
	waiters := make(chan *httptest.ResponseRecorder, 2)
	for range cap(waiters) {
		go func() { waiters <- uptimeKumaResponse(t.Context()) }()
	}
	unblock()
	for range cap(waiters) {
		res := <-waiters
		require.Equal(t, http.StatusOK, res.Code)
		assert.JSONEq(t, `{"success":true,"message":"","data":[{"categoryName":"Live","monitors":[{"name":"Online","uptime":1,"status":1}]}]}`, res.Body.String())
	}
	assert.Equal(t, int32(2), requests.Load())
}
