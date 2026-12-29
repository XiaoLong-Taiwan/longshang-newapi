package geoip

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type fakeProvider struct {
	requests []*http.Request
	status   int
	body     string
}

func (p *fakeProvider) RoundTrip(req *http.Request) (*http.Response, error) {
	p.requests = append(p.requests, req)
	return &http.Response{
		StatusCode: p.status,
		Header:     http.Header{"Location": {"https://127.0.0.1/"}},
		Body:       io.NopCloser(strings.NewReader(p.body)),
	}, nil
}

func useFakeProvider(t *testing.T) *fakeProvider {
	t.Helper()
	original := providerClient.Transport
	fake := &fakeProvider{status: http.StatusOK}
	providerClient.Transport = fake
	remoteCache.Purge()
	t.Cleanup(func() {
		providerClient.Transport = original
		remoteCache.Purge()
	})
	return fake
}

func TestLookupPrivacy(t *testing.T) {
	fake := useFakeProvider(t)
	for _, provider := range []string{"disabled", "ipwhois", "ipapi"} {
		assert.True(t, ValidProvider(provider))
	}
	for _, provider := range []string{"disabled", "", "mmdb", "https://example.com", "ipapi/path"} {
		assert.Equal(t, provider == "disabled", ValidProvider(provider))
		r, err := Lookup(t.Context(), provider, "8.8.8.8")
		require.NoError(t, err)
		assert.Equal(t, "disabled", r.Status)
		assert.Equal(t, "disabled", r.Provider)
	}
	for _, raw := range []string{"", "example.com", "8.8.8.8:53", "8.8.8.8/?q", "8.8.8.8/32", "2606:4700::1%eth0"} {
		_, err := Lookup(t.Context(), "ipapi", raw)
		assert.Error(t, err, raw)
	}
	for _, raw := range []string{
		"0.0.0.0", "10.1.1.1", "127.0.0.1", "100.64.0.1", "169.254.169.254",
		"172.16.0.1", "192.168.1.1", "192.88.99.1", "198.18.0.1", "192.0.2.1",
		"198.51.100.1", "203.0.113.1", "224.0.0.1", "255.255.255.255",
		"::", "::1", "::ffff:127.0.0.1", "::10.0.0.1", "64:ff9b::a00:1",
		"fc00::1", "fe80::1", "ff02::1", "2001:db8::1", "2002:a00:1::1", "3fff::1",
	} {
		r, err := Lookup(t.Context(), "ipwhois", raw)
		require.NoError(t, err)
		assert.Equal(t, "non_public", r.Status, raw)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	r, err := Lookup(ctx, "ipapi", "8.8.8.8")
	require.NoError(t, err)
	assert.Equal(t, "unavailable", r.Status)
	assert.Empty(t, fake.requests)
}

func TestProviderDestination(t *testing.T) {
	for _, dest := range []string{"127.0.0.1:443", "169.254.169.254:443", "[::ffff:10.0.0.1]:443", "[fd00::1]:443", "8.8.8.8:80"} {
		assert.Error(t, checkDestination("tcp", dest, nil), dest)
	}
	assert.NoError(t, checkDestination("tcp", "[2606:4700:4700::1111]:443", nil))
}

func TestLookupProviders(t *testing.T) {
	fake := useFakeProvider(t)
	fake.body = `{"success":true,"ip":"8.8.8.8","country":"Example","country_code":"EX","region":"Region","city":"Town","latitude":0,"longitude":0,"timezone":{"id":"Etc/UTC"},"connection":{"asn":123,"org":"Org","isp":"ISP"}}`
	r, err := Lookup(t.Context(), "ipwhois", "::ffff:8.8.8.8")
	require.NoError(t, err)
	require.Equal(t, Result{
		IP: "8.8.8.8", Version: 4, Provider: "ipwhois", Status: "ok",
		Country: "Example", CountryCode: "EX", Region: "Region", City: "Town",
		Latitude: new(0.0), Longitude: new(0.0), Timezone: "Etc/UTC",
		ASN: "AS123", Organization: "Org", ISP: "ISP",
	}, r)
	body, err := common.Marshal(r)
	require.NoError(t, err)
	assert.Contains(t, string(body), `"latitude":0`)
	assert.Contains(t, string(body), `"longitude":0`)
	*r.Latitude = 10
	cached, err := Lookup(t.Context(), "ipwhois", "8.8.8.8")
	require.NoError(t, err)
	require.Equal(t, new(0.0), cached.Latitude)
	require.Len(t, fake.requests, 1)
	assert.Equal(t, "https://ipwho.is/8.8.8.8", fake.requests[0].URL.String())

	fake.body = `{"ip":"8.8.8.8","country_name":"Example","asn":"AS456","org":"Another","timezone":"Asia/Taipei","network":"8.8.8.0/24","latitude":25.5,"longitude":121}`
	r, err = Lookup(t.Context(), "ipapi", "8.8.8.8")
	require.NoError(t, err)
	assert.Equal(t, "AS456", r.ASN)
	assert.Equal(t, "Another", r.Organization)
	assert.Equal(t, "8.8.8.0/24", r.Network)
	assert.Equal(t, "Example", r.Country)
	assert.Equal(t, "Asia/Taipei", r.Timezone)
	assert.Equal(t, new(25.5), r.Latitude)
	fake.body = `{"ip":"2606:4700:4700::1111","network":"8.8.8.0/24","city":"Elsewhere","latitude":91,"longitude":11}`
	r, err = Lookup(t.Context(), "ipapi", "2606:4700:4700:0:0:0:0:1111")
	require.NoError(t, err)
	assert.Equal(t, 6, r.Version)
	assert.Empty(t, r.Network)
	assert.Nil(t, r.Latitude)
	assert.Nil(t, r.Longitude)
	require.Len(t, fake.requests, 3)
	assert.Equal(t, "new-api/GeoIP", fake.requests[1].UserAgent())
	assert.Equal(t, "https://ipapi.co/2606:4700:4700::1111/json/", fake.requests[2].URL.String())
}

func TestLookupRateLimitsAllowRetry(t *testing.T) {
	for _, tc := range []struct {
		provider string
		code     int
		body     string
	}{
		{"ipapi", http.StatusTooManyRequests, "private diagnostic"},
		{"ipapi", http.StatusOK, `{"error":true,"reason":"RateLimited","message":"private diagnostic"}`},
		{"ipwhois", http.StatusTooManyRequests, "private diagnostic"},
	} {
		t.Run(tc.provider+"/"+http.StatusText(tc.code), func(t *testing.T) {
			fake := useFakeProvider(t)
			fake.status, fake.body = tc.code, tc.body
			r, err := Lookup(t.Context(), tc.provider, "8.8.8.8")
			require.NoError(t, err)
			assert.Equal(t, Result{IP: "8.8.8.8", Version: 4, Provider: tc.provider, Status: "rate_limited"}, r)
			require.Len(t, fake.requests, 1)

			fake.status, fake.body = http.StatusOK, `{"ip":"8.8.8.8","success":true,"city":"Town"}`
			r, err = Lookup(t.Context(), tc.provider, "8.8.8.8")
			require.NoError(t, err)
			assert.Equal(t, "ok", r.Status)
			assert.Equal(t, "Town", r.City)
		})
	}
}

func TestLookupFailuresDoNotLeakOrCacheProviderErrors(t *testing.T) {
	fake := useFakeProvider(t)
	for i, tc := range []struct {
		code int
		body string
	}{
		{302, "redirect"},
		{503, "private diagnostic"},
		{200, "malformed"},
		{200, `{"ip":"1.1.1.1","city":"wrong address"}`},
		{200, `{"ip":"8.8.8.8","city":"` + strings.Repeat("a", 1<<16) + `"}`},
	} {
		fake.status, fake.body = tc.code, tc.body
		r, err := Lookup(t.Context(), "ipapi", "8.8.8.8")
		require.NoError(t, err)
		assert.Equal(t, Result{IP: "8.8.8.8", Version: 4, Provider: "ipapi", Status: "unavailable"}, r)
		require.Len(t, fake.requests, i+1)
	}
	fake.body = `{"error":true,"reason":"No record"}`
	r, err := Lookup(t.Context(), "ipapi", "8.8.8.8")
	require.NoError(t, err)
	assert.Equal(t, "not_found", r.Status)
	fake.body = `{"ip":"8.8.8.8","success":true}`
	r, err = Lookup(t.Context(), "ipwhois", "8.8.8.8")
	require.NoError(t, err)
	assert.Equal(t, "not_found", r.Status)
}
