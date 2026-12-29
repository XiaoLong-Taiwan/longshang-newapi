package geoip

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/QuantumNous/new-api/common"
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
	Timeout:       4 * time.Second,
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

var errRateLimited = errors.New("GeoIP provider rate limit exceeded")

func lookupRemote(ctx context.Context, ip netip.Addr, base Result) Result {
	base.Status = "unavailable"
	var target string
	switch base.Provider {
	case "ipwhois":
		target = "https://ipwho.is/" + base.IP
	case "ipapi":
		target = "https://ipapi.co/" + base.IP + "/json/"
	default:
		return base
	}

	// The URL identifies both the provider and the canonical IP. GetWithLoaders
	// coalesces concurrent requests and leaves transient errors uncached.
	result, found, err := remoteCache.GetWithLoaders(target, func([]string) (map[string]Result, error) {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Accept", "application/json")
		if base.Provider == "ipapi" {
			// ipapi.co may rate-limit Go's generic agent. Identify the application
			// without forwarding the caller's browser, site or version.
			req.Header.Set("User-Agent", "new-api/GeoIP")
		}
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
		r, err := decodeReport(body, ip, base)
		if err != nil {
			return nil, err
		}
		return map[string]Result{target: r}, nil
	})
	if err != nil || !found {
		if errors.Is(err, errRateLimited) {
			base.Status = "rate_limited"
		}
		return base
	}
	return result
}

func decodeReport(body []byte, ip netip.Addr, result Result) (Result, error) {
	var report struct {
		IP          string            `json:"ip"`
		Success     *bool             `json:"success"`
		Error       bool              `json:"error"`
		Reason      string            `json:"reason"`
		Country     string            `json:"country"`
		CountryCode string            `json:"country_code"`
		CountryName string            `json:"country_name"`
		Region      string            `json:"region"`
		City        string            `json:"city"`
		Latitude    *float64          `json:"latitude"`
		Longitude   *float64          `json:"longitude"`
		Timezone    common.RawMessage `json:"timezone"`
		Network     string            `json:"network"`
		ASN         string            `json:"asn"`
		Org         string            `json:"org"`
		Connection  struct {
			ASN uint32 `json:"asn"`
			Org string `json:"org"`
			ISP string `json:"isp"`
		} `json:"connection"`
	}
	if err := common.Unmarshal(body, &report); err != nil {
		return Result{}, err
	}
	if result.Provider == "ipapi" && report.Error && report.Reason == "RateLimited" {
		return Result{}, errRateLimited
	}
	if report.Error || (report.Success != nil && !*report.Success) {
		result.Status = "not_found"
		return result, nil
	}
	echo, err := netip.ParseAddr(report.IP)
	if err != nil || echo.Zone() != "" || echo.Unmap() != ip || (result.Provider == "ipwhois" && report.Success == nil) {
		return Result{}, errors.New("unexpected GeoIP response")
	}
	if result.Provider == "ipwhois" {
		result.Country = report.Country
		result.Organization, result.ISP = report.Connection.Org, report.Connection.ISP
		result.setASN(report.Connection.ASN)
		var timezone struct {
			ID string `json:"id"`
		}
		if common.Unmarshal(report.Timezone, &timezone) == nil {
			result.Timezone = timezone.ID
		}
	} else {
		result.Country, result.Organization = report.CountryName, report.Org
		if number, err := strconv.ParseUint(strings.TrimPrefix(report.ASN, "AS"), 10, 32); err == nil {
			result.setASN(uint32(number))
		}
		_ = common.Unmarshal(report.Timezone, &result.Timezone)
	}
	result.CountryCode, result.Region, result.City = report.CountryCode, report.Region, report.City
	result.setLocation(report.Latitude, report.Longitude)
	if network, err := netip.ParsePrefix(report.Network); err == nil && network.Contains(ip) {
		result.Network = network.Masked().String()
	}
	if result.Country == "" && result.CountryCode == "" && result.Region == "" && result.City == "" &&
		result.Latitude == nil && result.Timezone == "" && result.ASN == "" && result.Network == "" &&
		result.Organization == "" && result.ISP == "" {
		result.Status = "not_found"
		return result, nil
	}
	result.Status = "ok"
	return result, nil
}
