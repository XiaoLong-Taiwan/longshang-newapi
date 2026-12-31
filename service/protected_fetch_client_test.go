package service

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	"image/png"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestBase64CacheDistinguishesEqualLengthFiles(t *testing.T) {
	previous := common.GetDiskCacheConfig()
	common.SetDiskCacheConfig(common.DiskCacheConfig{})
	t.Cleanup(func() { common.SetDiskCacheConfig(previous) })
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	t.Cleanup(func() { CleanupFileSources(c) })
	prefix := strings.Repeat("A", 32<<10)
	for _, suffix := range []string{"AAAA", "AQID", "AAAA"} {
		raw := prefix + suffix
		source := types.NewBase64FileSource(raw, "application/octet-stream")
		got, mime, err := GetBase64Data(c, source)
		require.NoError(t, err)
		assert.Equal(t, raw, got)
		assert.Equal(t, "application/octet-stream", mime)
	}
}

func TestDownloadedFileCachePreservesImageAndBase64(t *testing.T) {
	configureSSRFTestFetchSetting(t)
	prevCache, prevClient := common.GetDiskCacheConfig(), ssrfProtectedHTTPClient
	prevWorker, prevLimit := system_setting.WorkerUrl, constant.MaxFileDownloadMB
	t.Cleanup(func() {
		common.SetDiskCacheConfig(prevCache)
		ssrfProtectedHTTPClient = prevClient
		system_setting.WorkerUrl, constant.MaxFileDownloadMB = prevWorker, prevLimit
	})
	system_setting.WorkerUrl, constant.MaxFileDownloadMB = "", 1
	var buf bytes.Buffer
	require.NoError(t, png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 3, 5))))
	// The raw image is below the 1 MiB threshold. Its encoded payload exceeds
	// it, spans several writes and needs padding only in the final block.
	payload := make([]byte, 810001)
	copy(payload, buf.Bytes())
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/octet-stream")
		_, _ = w.Write(payload)
		if r.URL.Path == "/oversize" {
			_, _ = w.Write(payload)
		}
	}))
	t.Cleanup(server.Close)
	ssrfProtectedHTTPClient = server.Client()
	fetch := system_setting.GetFetchSetting()
	fetch.AllowPrivateIp = true
	fetch.AllowedPorts = []string{mustParseURL(t, server.URL).Port()}
	t.Run("stream image as base64", func(t *testing.T) {
		mime, data, err := GetImageFromURLContext(t.Context(), server.URL)
		require.NoError(t, err)
		assert.Equal(t, "image/png", mime)
		assert.Equal(t, base64.StdEncoding.EncodeToString(payload), data)
		_, data, err = GetImageFromURLContext(t.Context(), server.URL+"/oversize")
		require.ErrorContains(t, err, "exceeds maximum allowed size")
		assert.Empty(t, data)
		ctx, cancel := context.WithCancel(t.Context())
		cancel()
		_, data, err = GetImageFromURLContext(ctx, server.URL)
		require.ErrorIs(t, err, context.Canceled)
		assert.Empty(t, data)
	})
	for _, tc := range []struct {
		name string
		disk bool
	}{
		{"write to disk", true},
		{"unwritable cache falls back to memory", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			if !tc.disk {
				dir = filepath.Join(dir, "file")
				require.NoError(t, os.WriteFile(dir, nil, 0600))
			}
			common.SetDiskCacheConfig(common.DiskCacheConfig{Enabled: true, Path: dir, ThresholdMB: 1, MaxSizeMB: 4})
			before := common.GetDiskCacheStats()
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
			data, err := LoadFileSource(c, types.NewURLFileSource(server.URL))
			require.NoError(t, err)
			t.Cleanup(func() { require.NoError(t, data.Close()) })
			assert.Equal(t, tc.disk, data.IsDisk())
			assert.Equal(t, int64(len(payload)), data.Size)
			assert.Equal(t, "image/png", data.MimeType)
			require.NotNil(t, data.ImageConfig)
			assert.Equal(t, 3, data.ImageConfig.Width)
			assert.Equal(t, 5, data.ImageConfig.Height)
			encoded, err := data.GetBase64Data()
			require.NoError(t, err)
			assert.Equal(t, base64.StdEncoding.EncodeToString(payload), encoded)
			if tc.disk {
				assert.Equal(t, int64(len(encoded)), data.DiskSize)
				assert.Equal(t, before.CurrentDiskUsageBytes+data.DiskSize, common.GetDiskCacheStats().CurrentDiskUsageBytes)
				CleanupFileSources(c)
				files, _, err := common.GetDiskCacheInfo()
				require.NoError(t, err)
				assert.Zero(t, files)
			}
			after := common.GetDiskCacheStats()
			assert.Equal(t, before.CurrentDiskUsageBytes, after.CurrentDiskUsageBytes)
			assert.Equal(t, before.ActiveDiskFiles, after.ActiveDiskFiles)
		})
	}
}

func TestDownloadCacheSpillAndFailureCleanup(t *testing.T) {
	previous := common.GetDiskCacheConfig()
	t.Cleanup(func() { common.SetDiskCacheConfig(previous) })
	dir := t.TempDir()
	common.SetDiskCacheConfig(common.DiskCacheConfig{Path: dir})
	require.NoError(t, common.EnsureDiskCacheDir())
	before := common.GetDiskCacheStats()
	payload := bytes.Repeat([]byte("payload"), 160000)
	for _, tc := range []struct {
		name               string
		quota              int
		limit              int64
		cancel, fail, disk bool
	}{
		{"chunked", 4, int64(len(payload)), false, false, true},
		{"quota exhausted during write", 1, 2 << 20, false, false, false},
		{"over limit", 4, int64(len(payload) - 1), false, true, false},
		{"cancelled", 4, 2 << 20, true, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			common.SetDiskCacheConfig(common.DiskCacheConfig{Enabled: true, Path: dir, ThresholdMB: 1, MaxSizeMB: tc.quota})
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			if tc.cancel {
				cancel()
			}
			resp := &http.Response{Header: http.Header{}, Body: io.NopCloser(bytes.NewReader(payload)), ContentLength: -1}
			data, err := cacheDownload(ctx, resp, "https://cdn.example/sound.mp3", tc.limit)
			if tc.fail {
				require.Error(t, err)
				require.Nil(t, data)
				if tc.cancel {
					assert.ErrorIs(t, err, context.Canceled)
				}
			} else {
				require.NoError(t, err)
				assert.Equal(t, tc.disk, data.IsDisk())
				got, err := data.GetBase64Data()
				require.NoError(t, err)
				assert.Equal(t, base64.StdEncoding.EncodeToString(payload), got)
				require.NoError(t, data.Close())
				require.NoError(t, data.Close())
			}
			files, err := os.ReadDir(common.GetDiskCacheDir())
			require.NoError(t, err)
			assert.Empty(t, files)
			after := common.GetDiskCacheStats()
			assert.Equal(t, before.CurrentDiskUsageBytes, after.CurrentDiskUsageBytes)
			assert.Equal(t, before.ActiveDiskFiles, after.ActiveDiskFiles)
		})
	}
}

func TestInlineFileSharesDiskLimitWithRequestBody(t *testing.T) {
	previous := common.GetDiskCacheConfig()
	common.SetDiskCacheConfig(common.DiskCacheConfig{Enabled: true, Path: t.TempDir(), ThresholdMB: 1, MaxSizeMB: 1})
	t.Cleanup(func() { common.SetDiskCacheConfig(previous) })
	body, err := common.CreateBodyStorage(make([]byte, 1<<20))
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, body.Close()) })
	require.True(t, body.IsDisk())
	raw := strings.Repeat("AQID", 1<<18)
	for _, disk := range []bool{false, true} {
		if disk {
			require.NoError(t, body.Close())
		}
		data, err := LoadFileSource(nil, types.NewBase64FileSource(raw, "application/octet-stream"))
		require.NoError(t, err)
		t.Cleanup(func() { require.NoError(t, data.Close()) })
		assert.Equal(t, disk, data.IsDisk())
		got, err := data.GetBase64Data()
		require.NoError(t, err)
		assert.Equal(t, raw, got)
		assert.Equal(t, int64(1<<20), common.GetDiskCacheStats().CurrentDiskUsageBytes)
	}
}

type staticSSRFResolver map[string][]net.IPAddr

func (r staticSSRFResolver) LookupIPAddr(ctx context.Context, host string) ([]net.IPAddr, error) {
	if ips, ok := r[host]; ok {
		return ips, nil
	}
	return nil, fmt.Errorf("unexpected lookup for %s", host)
}

func staticProtection(protection *common.SSRFProtection) func() (*common.SSRFProtection, bool, error) {
	return func() (*common.SSRFProtection, bool, error) {
		return protection, true, nil
	}
}

func testConn(t *testing.T) net.Conn {
	t.Helper()
	clientConn, serverConn := net.Pipe()
	t.Cleanup(func() {
		clientConn.Close()
		serverConn.Close()
	})
	return clientConn
}

func configureSSRFTestFetchSetting(t *testing.T) {
	t.Helper()
	fetchSetting := system_setting.GetFetchSetting()
	original := *fetchSetting
	t.Cleanup(func() {
		*fetchSetting = original
	})

	fetchSetting.EnableSSRFProtection = true
	fetchSetting.AllowPrivateIp = false
	fetchSetting.DomainFilterMode = false
	fetchSetting.IpFilterMode = false
	fetchSetting.DomainList = nil
	fetchSetting.IpList = nil
	fetchSetting.AllowedPorts = []string{"80", "443"}
	fetchSetting.ApplyIPFilterForDomain = true
}

func mustParseURL(t *testing.T, rawURL string) *url.URL {
	t.Helper()
	parsedURL, err := url.Parse(rawURL)
	require.NoError(t, err)
	return parsedURL
}

func TestProtectedFetchDialerRejectsPrivateReboundAddress(t *testing.T) {
	dialer := &protectedFetchDialer{
		resolver: staticSSRFResolver{
			"safe.example": {{IP: net.ParseIP("127.0.0.1")}},
		},
		dialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
			t.Fatalf("dialContext should not be called for blocked address %s", address)
			return nil, nil
		},
		getProtection: staticProtection(&common.SSRFProtection{
			AllowPrivateIp:         false,
			DomainFilterMode:       false,
			IpFilterMode:           false,
			ApplyIPFilterForDomain: true,
		}),
	}

	conn, err := dialer.DialContext(context.Background(), "tcp", "safe.example:80")

	require.Error(t, err)
	require.Nil(t, conn)
	require.Contains(t, err.Error(), "private IP address not allowed")
}

func TestProtectedFetchDialerRejectsMixedResolvedIPs(t *testing.T) {
	var dialed []string
	dialer := &protectedFetchDialer{
		resolver: staticSSRFResolver{
			"safe.example": {
				{IP: net.ParseIP("10.0.0.1")},
				{IP: net.ParseIP("8.8.8.8")},
			},
		},
		dialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
			dialed = append(dialed, address)
			return testConn(t), nil
		},
		getProtection: staticProtection(&common.SSRFProtection{
			AllowPrivateIp:         false,
			DomainFilterMode:       false,
			IpFilterMode:           false,
			ApplyIPFilterForDomain: true,
		}),
	}

	conn, err := dialer.DialContext(context.Background(), "tcp", "safe.example:443")
	require.Error(t, err)
	require.Nil(t, conn)

	require.Empty(t, dialed)
	require.Contains(t, err.Error(), "private IP address not allowed")
}

func TestProtectedFetchDialerDialsWhenAllResolvedIPsAllowed(t *testing.T) {
	var dialed []string
	dialer := &protectedFetchDialer{
		resolver: staticSSRFResolver{
			"safe.example": {
				{IP: net.ParseIP("8.8.8.8")},
				{IP: net.ParseIP("1.1.1.1")},
			},
		},
		dialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
			dialed = append(dialed, address)
			return testConn(t), nil
		},
		getProtection: staticProtection(&common.SSRFProtection{
			AllowPrivateIp:         false,
			DomainFilterMode:       false,
			IpFilterMode:           false,
			ApplyIPFilterForDomain: true,
		}),
	}

	conn, err := dialer.DialContext(context.Background(), "tcp", "safe.example:443")
	require.NoError(t, err)
	require.NotNil(t, conn)

	require.Equal(t, []string{"8.8.8.8:443"}, dialed)
}

func TestProtectedFetchDialerAllowsPrivateIPWhenWhitelisted(t *testing.T) {
	var dialed []string
	dialer := &protectedFetchDialer{
		resolver: staticSSRFResolver{
			"internal.example": {{IP: net.ParseIP("10.1.2.3")}},
		},
		dialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
			dialed = append(dialed, address)
			return testConn(t), nil
		},
		getProtection: staticProtection(&common.SSRFProtection{
			AllowPrivateIp:         true,
			DomainFilterMode:       false,
			IpFilterMode:           true,
			IpList:                 []string{"10.0.0.0/8"},
			ApplyIPFilterForDomain: true,
		}),
	}

	conn, err := dialer.DialContext(context.Background(), "tcp", "internal.example:80")
	require.NoError(t, err)
	require.NotNil(t, conn)

	require.Equal(t, []string{"10.1.2.3:80"}, dialed)
}

func TestProtectedFetchDialerSkipsResolvedIPCheckWhenDisabled(t *testing.T) {
	var dialed []string
	dialer := &protectedFetchDialer{
		resolver: staticSSRFResolver{},
		dialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
			dialed = append(dialed, address)
			return testConn(t), nil
		},
		getProtection: staticProtection(&common.SSRFProtection{
			AllowPrivateIp:         false,
			DomainFilterMode:       false,
			IpFilterMode:           false,
			ApplyIPFilterForDomain: false,
		}),
	}

	conn, err := dialer.DialContext(context.Background(), "tcp", "safe.example:80")
	require.NoError(t, err)
	require.NotNil(t, conn)

	require.Equal(t, []string{"safe.example:80"}, dialed)
}

func TestGetSSRFProtectedHTTPClientFallsBackToDefaultClientWhenProtectionDisabled(t *testing.T) {
	fetchSetting := system_setting.GetFetchSetting()
	originalFetchSetting := *fetchSetting
	originalHTTPClient := httpClient
	originalProtectedClient := ssrfProtectedHTTPClient
	t.Cleanup(func() {
		*fetchSetting = originalFetchSetting
		httpClient = originalHTTPClient
		ssrfProtectedHTTPClient = originalProtectedClient
	})

	fetchSetting.EnableSSRFProtection = false
	expected := &http.Client{}
	httpClient = expected
	ssrfProtectedHTTPClient = &http.Client{}

	require.Same(t, expected, GetSSRFProtectedHTTPClient())
}

func TestProtectedFetchRoundTripperUsesConfiguredProxy(t *testing.T) {
	configureSSRFTestFetchSetting(t)
	proxyURL := mustParseURL(t, "http://127.0.0.1:3128")
	var dialed []string
	client := newProtectedFetchHTTPClientWithProxy(
		staticSSRFResolver{},
		func(ctx context.Context, network, address string) (net.Conn, error) {
			dialed = append(dialed, address)
			return nil, errors.New("stop after proxy dial")
		},
		staticProtection(&common.SSRFProtection{
			AllowPrivateIp:         false,
			DomainFilterMode:       false,
			IpFilterMode:           false,
			ApplyIPFilterForDomain: true,
		}),
		func(req *http.Request) (*url.URL, error) {
			return proxyURL, nil
		},
	)
	req, err := http.NewRequest(http.MethodGet, "http://93.184.216.34/resource", nil)
	require.NoError(t, err)

	resp, err := client.Do(req)
	require.Error(t, err)
	require.Nil(t, resp)
	require.Equal(t, []string{"127.0.0.1:3128"}, dialed)
}

func TestProtectedFetchRoundTripperRejectsPrivateTargetBeforeProxy(t *testing.T) {
	configureSSRFTestFetchSetting(t)
	proxyURL := mustParseURL(t, "http://127.0.0.1:3128")
	var dialed []string
	client := newProtectedFetchHTTPClientWithProxy(
		staticSSRFResolver{},
		func(ctx context.Context, network, address string) (net.Conn, error) {
			dialed = append(dialed, address)
			return nil, errors.New("proxy should not be dialed")
		},
		staticProtection(&common.SSRFProtection{
			AllowPrivateIp:         false,
			DomainFilterMode:       false,
			IpFilterMode:           false,
			ApplyIPFilterForDomain: true,
		}),
		func(req *http.Request) (*url.URL, error) {
			return proxyURL, nil
		},
	)
	req, err := http.NewRequest(http.MethodGet, "http://localhost/resource", nil)
	require.NoError(t, err)

	resp, err := client.Do(req)
	require.Error(t, err)
	require.Nil(t, resp)
	require.Contains(t, err.Error(), "private IP address not allowed")
	require.Empty(t, dialed)
}

func TestProtectedFetchRoundTripperNoProxyUsesProtectedDialer(t *testing.T) {
	configureSSRFTestFetchSetting(t)
	var dialed []string
	client := newProtectedFetchHTTPClientWithProxy(
		staticSSRFResolver{},
		func(ctx context.Context, network, address string) (net.Conn, error) {
			dialed = append(dialed, address)
			return nil, errors.New("unexpected direct dial")
		},
		staticProtection(&common.SSRFProtection{
			AllowPrivateIp:         false,
			DomainFilterMode:       false,
			IpFilterMode:           false,
			ApplyIPFilterForDomain: true,
		}),
		func(req *http.Request) (*url.URL, error) {
			return nil, nil
		},
	)
	req, err := http.NewRequest(http.MethodGet, "http://127.0.0.1/resource", nil)
	require.NoError(t, err)

	resp, err := client.Do(req)
	require.Error(t, err)
	require.Nil(t, resp)
	require.Contains(t, err.Error(), "private IP address not allowed")
	require.Empty(t, dialed)
}

func TestProtectedFetchRoundTripperReusesTransportPerProxy(t *testing.T) {
	client := newProtectedFetchHTTPClientWithDialer(nil, nil, nil)
	roundTripper, ok := client.Transport.(*ssrfProtectedRoundTripper)
	require.True(t, ok)

	direct := roundTripper.transportFor(nil)
	directAgain := roundTripper.transportFor(nil)
	proxied := roundTripper.transportFor(mustParseURL(t, "http://127.0.0.1:3128"))

	require.Same(t, direct, directAgain)
	require.NotSame(t, direct, proxied)
	require.True(t, direct.ForceAttemptHTTP2)
	require.False(t, direct.DisableKeepAlives)
}

func TestTokenMediaDownloadsOverlapAndShareRequestCache(t *testing.T) {
	configureSSRFTestFetchSetting(t)
	worker, limit, client := system_setting.WorkerUrl, constant.MaxFileDownloadMB, ssrfProtectedHTTPClient
	media := constant.GetMediaToken
	t.Cleanup(func() {
		system_setting.WorkerUrl, constant.MaxFileDownloadMB, ssrfProtectedHTTPClient = worker, limit, client
		constant.GetMediaToken = media
	})
	system_setting.WorkerUrl, constant.MaxFileDownloadMB, constant.GetMediaToken = "", 1, true
	started := make(chan struct{})
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.URL.Path == "/a" {
			select {
			case <-started:
			case <-r.Context().Done():
				return
			}
		} else {
			close(started)
		}
		w.Header().Set("Content-Type", "audio/mpeg")
		_, _ = w.Write([]byte("test media"))
	}))
	t.Cleanup(server.Close)
	ssrfProtectedHTTPClient = server.Client()
	fetch := system_setting.GetFetchSetting()
	fetch.AllowPrivateIp = true
	fetch.AllowedPorts = []string{mustParseURL(t, server.URL).Port()}
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequestWithContext(ctx, http.MethodPost, "/v1/chat/completions", nil)
	t.Cleanup(func() { CleanupFileSources(c) })
	meta := &types.TokenCountMeta{}
	for _, path := range []string{"/a", "/b", "/a"} {
		meta.Files = append(meta.Files, types.NewFileMeta(types.FileTypeFile, types.NewURLFileSource(server.URL+path)))
	}
	n, err := CountRequestToken(c, meta, &relaycommon.RelayInfo{IsStream: true})
	require.NoError(t, err)
	assert.Equal(t, 3*256, n)
	assert.Equal(t, int32(2), calls.Load())
	assert.Same(t, meta.Files[0].Source.GetCache(), meta.Files[2].Source.GetCache())
	cancel()
	meta.CombineText = "canceled"
	_, err = CountRequestToken(c, meta, &relaycommon.RelayInfo{IsStream: true})
	require.ErrorIs(t, err, context.Canceled)
}
