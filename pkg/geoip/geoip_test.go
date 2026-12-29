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
	respond  func(*http.Request) (int, string, error)
}

func (p *fakeProvider) RoundTrip(req *http.Request) (*http.Response, error) {
	p.requests = append(p.requests, req)
	status, body := p.status, p.body
	if p.respond != nil {
		var err error
		status, body, err = p.respond(req)
		if err != nil {
			return nil, err
		}
	}
	return &http.Response{
		StatusCode: status,
		Header:     http.Header{"Location": {"https://127.0.0.1/"}},
		Body:       io.NopCloser(strings.NewReader(body)),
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
	for _, provider := range []string{"disabled", "ipwhois", "ipapi", "ipquery", "freeipapi", "ipguide"} {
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

func TestLookupFallsBackUntilDataAndPreservesTheConfiguredSource(t *testing.T) {
	fake := useFakeProvider(t)
	fake.respond = func(req *http.Request) (int, string, error) {
		switch req.URL.Hostname() {
		case "ipapi.co":
			return http.StatusTooManyRequests, "", nil
		case "ipwho.is":
			return http.StatusOK, `{"ip":"8.8.8.8","success":true,"city":"  ","region":"N/A"}`, nil
		case "api.ipquery.io":
			return http.StatusOK, `{"ip":"8.8.8.8","isp":{"asn":"AS15169","org":"Google LLC","isp":"Google"},"location":{"country":"United States","country_code":"US","city":"Mountain View","state":"California","latitude":37.4,"longitude":-122.1,"timezone":"America/Los_Angeles"}}`, nil
		}
		t.Errorf("unnecessary request to %s", req.URL)
		return http.StatusInternalServerError, "", nil
	}
	r, err := Lookup(t.Context(), "ipapi", "::ffff:8.8.8.8")
	require.NoError(t, err)
	require.Equal(t, "ok", r.Status)
	assert.Equal(t, "ipapi", r.Provider)
	assert.Equal(t, "Mountain View", r.City)
	assert.Equal(t, "California", r.Region)
	assert.Equal(t, "US", r.CountryCode)
	assert.Equal(t, "America/Los_Angeles", r.Timezone)
	assert.Equal(t, new(37.4), r.Latitude)
	assert.Equal(t, new(-122.1), r.Longitude)
	assert.Equal(t, "AS15169", r.ASN)
	assert.Equal(t, "Google LLC", r.Organization)
	assert.Equal(t, "Google", r.ISP)
	assert.Equal(t, []string{"ipapi", "ipwhois", "ipquery"}, r.AttemptedProviders)
	data, err := common.Marshal(r)
	require.NoError(t, err)
	assert.Contains(t, string(data), `"fallback_provider":"ipquery"`)
	require.Len(t, fake.requests, 3)
	assert.Equal(t, "https://ipapi.co/8.8.8.8/json/", fake.requests[0].URL.String())
	assert.Equal(t, "https://ipwho.is/8.8.8.8", fake.requests[1].URL.String())
	assert.Equal(t, "https://api.ipquery.io/8.8.8.8", fake.requests[2].URL.String())

	cached, err := Lookup(t.Context(), "ipquery", "8.8.8.8")
	require.NoError(t, err)
	assert.Equal(t, "ipquery", cached.Provider)
	assert.Equal(t, "Mountain View", cached.City)
	assert.Empty(t, cached.AttemptedProviders)
	data, err = common.Marshal(cached)
	require.NoError(t, err)
	assert.NotContains(t, string(data), "fallback_provider")
	assert.Len(t, fake.requests, 3)

	fake.respond = nil
	fake.body = `{"ip":"8.8.8.8","success":true,"city":"Recovered"}`
	for _, name := range []string{"ipapi", "ipwhois"} {
		recovered, err := Lookup(t.Context(), name, "8.8.8.8")
		require.NoError(t, err)
		assert.Equal(t, "Recovered", recovered.City)
		assert.Empty(t, recovered.FallbackProvider)
	}
	assert.Len(t, fake.requests, 5)
}

func TestLookupUsesLastSourceAfterTimeoutWrongIPAndInvalidRecords(t *testing.T) {
	fake := useFakeProvider(t)
	fake.respond = func(req *http.Request) (int, string, error) {
		switch req.URL.Hostname() {
		case "api.ipquery.io":
			return 0, "", context.DeadlineExceeded
		case "ipwho.is":
			return http.StatusOK, `{"ip":"8.8.8.8","success":true,"country":"Wrong"}`, nil
		case "ipapi.co":
			return http.StatusOK, `{"ip":"2606:4700:4700::1111","network":"8.8.8.0/24","latitude":91,"longitude":0}`, nil
		case "free.freeipapi.com":
			return http.StatusServiceUnavailable, "diagnostic", nil
		}
		return http.StatusOK, `{"ip":"2606:4700:4700:0000:0000:0000:0000:1111","network":{"cidr":"2606:4700:4700::/48","autonomous_system":{"asn":13335,"organization":"Cloudflare","country":"US"}},"location":null}`, nil
	}
	r, err := Lookup(t.Context(), "ipquery", "2606:4700:4700::1111")
	require.NoError(t, err)
	assert.Equal(t, Result{
		IP: "2606:4700:4700::1111", Version: 6, Status: "ok",
		Provider: "ipquery", FallbackProvider: "ipguide",
		AttemptedProviders: []string{"ipquery", "ipwhois", "ipapi", "freeipapi", "ipguide"},
		Network:            "2606:4700:4700::/48", ASN: "AS13335", Organization: "Cloudflare",
	}, r)
	require.Len(t, fake.requests, 5)
	assert.Equal(t, "https://ip.guide/2606:4700:4700::1111", fake.requests[4].URL.String())
	assert.Equal(t, "application/json", fake.requests[4].Header.Get("Accept"))
}

func TestLookupFreeIPAPIUsesAddressFieldsOnly(t *testing.T) {
	fake := useFakeProvider(t)
	fake.body = `{"ipAddress":"8.8.8.8","ipVersion":4,"countryCode":"US","countryName":"United States","regionName":"California","cityName":"Mountain View","latitude":37.4,"longitude":-122.1,"asn":"15169","asnOrganization":"Google LLC","timeZones":["America/New_York","America/Los_Angeles"]}`
	r, err := Lookup(t.Context(), "freeipapi", "8.8.8.8")
	require.NoError(t, err)
	assert.Equal(t, Result{
		IP: "8.8.8.8", Version: 4, Provider: "freeipapi", Status: "ok",
		CountryCode: "US", Country: "United States", Region: "California", City: "Mountain View",
		Latitude: new(37.4), Longitude: new(-122.1), ASN: "AS15169", Organization: "Google LLC",
	}, r)
	require.Len(t, fake.requests, 1)
	assert.Equal(t, "https://free.freeipapi.com/api/v1/json/8.8.8.8", fake.requests[0].URL.String())
}

func TestLookupCancellationStopsBeforeNextProvider(t *testing.T) {
	fake := useFakeProvider(t)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	fake.respond = func(req *http.Request) (int, string, error) {
		if req.URL.Hostname() == "ipwho.is" {
			cancel()
			return 0, "", ctx.Err()
		}
		return http.StatusBadGateway, "", nil
	}
	r, err := Lookup(ctx, "ipguide", "8.8.8.8")
	require.NoError(t, err)
	assert.Equal(t, "unavailable", r.Status)
	require.Len(t, fake.requests, 2)
	assert.Equal(t, "ip.guide", fake.requests[0].URL.Hostname())
	assert.Equal(t, "ipwho.is", fake.requests[1].URL.Hostname())
}

func TestLookupIgnoresDataInFailedReports(t *testing.T) {
	fake := useFakeProvider(t)
	fake.respond = func(req *http.Request) (int, string, error) {
		switch req.URL.Hostname() {
		case "ipwho.is":
			return http.StatusOK, `{"ip":"8.8.8.8","success":true,"error":true,"city":"Invalid"}`, nil
		case "ipapi.co":
			return http.StatusOK, `{"ip":"8.8.8.8","success":false,"city":"Invalid"}`, nil
		case "api.ipquery.io":
			return http.StatusOK, `{"ip":"8.8.8.8","error":true,"location":{"city":"Invalid"}}`, nil
		default:
			return http.StatusOK, `{"ipAddress":"8.8.8.8","cityName":"Town"}`, nil
		}
	}
	r, err := Lookup(t.Context(), "ipwhois", "8.8.8.8")
	require.NoError(t, err)
	assert.Equal(t, "Town", r.City)
	assert.Equal(t, "freeipapi", r.FallbackProvider)
	assert.Equal(t, []string{"ipwhois", "ipapi", "ipquery", "freeipapi"}, r.AttemptedProviders)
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
		code int
		body string
	}{
		{http.StatusTooManyRequests, "private diagnostic"},
		{http.StatusOK, `{"error":true,"reason":"RateLimited","message":"private diagnostic"}`},
	} {
		t.Run(http.StatusText(tc.code), func(t *testing.T) {
			fake := useFakeProvider(t)
			fake.respond = func(req *http.Request) (int, string, error) {
				if req.URL.Hostname() == "ipapi.co" {
					return tc.code, tc.body, nil
				}
				return http.StatusTooManyRequests, "", nil
			}
			r, err := Lookup(t.Context(), "ipapi", "8.8.8.8")
			require.NoError(t, err)
			assert.Equal(t, Result{
				IP: "8.8.8.8", Version: 4, Provider: "ipapi", Status: "rate_limited",
				AttemptedProviders: []string{"ipapi", "ipwhois", "ipquery", "freeipapi", "ipguide"},
			}, r)
			require.Len(t, fake.requests, 5)

			fake.respond = nil
			fake.body = `{"ip":"8.8.8.8","city":"Town"}`
			r, err = Lookup(t.Context(), "ipapi", "8.8.8.8")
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
		assert.Equal(t, Result{
			IP: "8.8.8.8", Version: 4, Provider: "ipapi", Status: "unavailable",
			AttemptedProviders: []string{"ipapi", "ipwhois", "ipquery", "freeipapi", "ipguide"},
		}, r)
		require.Len(t, fake.requests, (i+1)*5)
	}
	fake.respond = func(req *http.Request) (int, string, error) {
		switch req.URL.Hostname() {
		case "ipapi.co":
			return http.StatusOK, `{"error":true,"reason":"No record"}`, nil
		case "ipwho.is":
			return http.StatusOK, `{"ip":"8.8.8.8","success":false}`, nil
		default:
			return http.StatusOK, `{"ip":"8.8.8.8","ipAddress":"8.8.8.8"}`, nil
		}
	}
	r, err := Lookup(t.Context(), "ipapi", "8.8.8.8")
	require.NoError(t, err)
	assert.Equal(t, "not_found", r.Status)
	assert.Empty(t, r.FallbackProvider)
}
