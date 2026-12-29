package geoip

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"syscall"
	"time"

	"github.com/samber/hot"
)

// Control receives the actual resolved destination immediately before connect.
// No proxy, redirects, caller headers or gateway-wide TLS exceptions are used.
func checkDestination(_, address string, _ syscall.RawConn) error {
	target, err := netip.ParseAddrPort(address)
	if err != nil || target.Port() != 443 || !publicIP(target.Addr()) {
		return errors.New("invalid GeoIP destination")
	}
	return nil
}

var providerClient = &http.Client{
	Timeout:       2500 * time.Millisecond,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	Transport: &http.Transport{
		DialContext:            (&net.Dialer{Timeout: 3 * time.Second, Control: checkDestination}).DialContext,
		MaxConnsPerHost:        8,
		IdleConnTimeout:        30 * time.Second,
		MaxResponseHeaderBytes: 16 << 10,
	},
}

var remoteCache = hot.NewHotCache[string, Result](hot.LRU, 256).
	WithTTL(10 * time.Minute).
	WithCopyOnRead(func(r Result) Result {
		if r.Latitude != nil && r.Longitude != nil {
			r.Latitude, r.Longitude = new(*r.Latitude), new(*r.Longitude)
		}
		return r
	}).Build()

var (
	errRateLimited      = errors.New("GeoIP provider rate limit exceeded")
	errNotFound         = errors.New("no GeoIP data")
	errUnexpectedReport = errors.New("unexpected GeoIP response")
)

func (p *provider) lookup(ctx context.Context, ip netip.Addr, base Result) Result {
	base.Status = "unavailable"
	base.Provider = p.id
	target := fmt.Sprintf(p.endpoint, base.IP)

	// The URL identifies both the provider and the canonical IP. GetWithLoaders
	// coalesces concurrent requests and leaves transient errors uncached.
	result, found, err := remoteCache.GetWithLoaders(target, func([]string) (map[string]Result, error) {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Accept", "application/json")
		// Identify this service without sharing the caller's browser, site or version.
		req.Header.Set("User-Agent", "new-api/GeoIP")
		resp, err := providerClient.Do(req)
		if err != nil {
			return nil, err
		}
		defer resp.Body.Close()
		if resp.StatusCode == http.StatusTooManyRequests {
			return nil, errRateLimited
		}
		if resp.StatusCode != http.StatusOK {
			return nil, errors.New("GeoIP service unavailable")
		}
		const limit = 16 << 10
		body, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
		if err != nil || len(body) > limit {
			return nil, errors.New("invalid GeoIP response")
		}
		r, err := p.decodeReport(body, ip, base)
		if err != nil {
			return nil, err
		}
		return map[string]Result{target: r}, nil
	})
	if err != nil || !found {
		switch {
		case errors.Is(err, errNotFound):
			base.Status = "not_found"
		case errors.Is(err, errRateLimited):
			base.Status = "rate_limited"
		}
		return base
	}
	return result
}
