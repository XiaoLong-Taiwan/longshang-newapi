package geoip

import (
	"context"
	"io"
	"net/http"
	"os"
	"path/filepath"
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
	for _, provider := range []string{"disabled", "ipwhois", "ipapi", "mmdb"} {
		assert.True(t, ValidProvider(provider))
	}
	for _, provider := range []string{"disabled", "", "https://example.com", "ipapi/path"} {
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
	assert.Equal(t, "https://ipapi.co/2606:4700:4700::1111/json/", fake.requests[2].URL.String())
}

func TestLookupFailuresDoNotLeakOrCacheProviderErrors(t *testing.T) {
	fake := useFakeProvider(t)
	for i, tc := range []struct {
		code int
		body string
	}{
		{302, "redirect"},
		{429, "private diagnostic"},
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

func TestLookupLocal(t *testing.T) {
	fake := useFakeProvider(t)
	// Minimal MMDB fixtures: one 24-bit node points 0.0.0.0/1 at the
	// supplied data record and leaves 128.0.0.0/1 empty.
	dir := t.TempDir()
	writeDB := func(name, record string) string {
		data := "\x00\x00\x11\x00\x00\x01" + strings.Repeat("\x00", 16) + record +
			"\xab\xcd\xefMaxMind.com\xe3\x4anode_count\xc1\x01\x4brecord_size\xa1\x18\x4aip_version\xa1\x04"
		path := filepath.Join(dir, name)
		require.NoError(t, os.WriteFile(path, []byte(data), 0600))
		return path
	}
	city := writeDB("city.mmdb", "\xe2\x44city\xe1\x45names\xe1\x42en\x44Town"+
		"\x48location\xe2\x48latitude\x68"+strings.Repeat("\x00", 8)+"\x49longitude\x68"+strings.Repeat("\x00", 8))
	asn := writeDB("asn.mmdb", "\xe2\x58autonomous_system_number\xc1\x7b\x5d\x01autonomous_system_organization\x43Org")
	bad := filepath.Join(dir, "corrupt.mmdb")
	require.NoError(t, os.WriteFile(bad, []byte("corrupt"), 0600))
	for _, tc := range []struct {
		cityPath, asnPath, ip, status, city, asn string
	}{
		{"", "", "8.8.8.8", "not_configured", "", ""},
		{bad, "", "8.8.8.8", "unavailable", "", ""},
		{city, "", "8.8.8.8", "ok", "Town", ""},
		{"", asn, "8.8.8.8", "ok", "", "AS123"},
		{bad, asn, "8.8.8.8", "ok", "", "AS123"},
		{city, asn, "8.8.8.8", "ok", "Town", "AS123"},
		{city, asn, "208.67.222.222", "not_found", "", ""},
		{city, asn, "2606:4700:4700::1111", "not_found", "", ""},
	} {
		t.Setenv("GEOIP_CITY_DB_PATH", tc.cityPath)
		t.Setenv("GEOIP_ASN_DB_PATH", tc.asnPath)
		r, err := Lookup(t.Context(), "mmdb", tc.ip)
		require.NoError(t, err)
		assert.Equal(t, tc.status, r.Status)
		assert.Equal(t, tc.city, r.City)
		assert.Equal(t, tc.asn, r.ASN)
		if tc.city != "" {
			assert.Equal(t, new(0.0), r.Latitude)
			assert.Equal(t, new(0.0), r.Longitude)
		}
		if tc.asn != "" {
			assert.Equal(t, "Org", r.Organization)
			assert.Equal(t, "0.0.0.0/1", r.Network)
		}
	}
	assert.Empty(t, fake.requests)
}
