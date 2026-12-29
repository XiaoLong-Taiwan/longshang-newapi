// Package geoip looks up public IP addresses with a preferred source and ordered fallbacks.
package geoip

import (
	"context"
	"errors"
	"math"
	"net/netip"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

type Result struct {
	IP      string `json:"ip"`
	Version int    `json:"version"`
	// Provider remains the site preference even when a fallback supplies the data.
	Provider           string   `json:"provider"`
	FallbackProvider   string   `json:"fallback_provider,omitempty"`
	AttemptedProviders []string `json:"attempted_providers,omitempty"`
	Status             string   `json:"status"`
	Country            string   `json:"country,omitempty"`
	CountryCode        string   `json:"country_code,omitempty"`
	Region             string   `json:"region,omitempty"`
	City               string   `json:"city,omitempty"`
	Latitude           *float64 `json:"latitude,omitempty"`
	Longitude          *float64 `json:"longitude,omitempty"`
	Timezone           string   `json:"timezone,omitempty"`
	ASN                string   `json:"asn,omitempty"`
	Organization       string   `json:"organization,omitempty"`
	ISP                string   `json:"isp,omitempty"`
	Network            string   `json:"network,omitempty"`
}

func ValidProvider(provider string) bool {
	return provider == "disabled" || findProvider(provider) != nil
}

// EffectiveProvider never opts a site into sharing IPs when a saved source is retired.
func EffectiveProvider(provider string) string {
	if !ValidProvider(provider) {
		return "disabled"
	}
	return provider
}

// Restrict IPv6 to global unicast allocations. Exclude transition, documentation
// and special-use prefixes in addition to the gateway's private address policy.
var globalIPv6 = netip.MustParsePrefix("2000::/3")
var publicPolicy = common.SSRFProtection{IpList: []string{
	"192.31.196.0/24", "192.52.193.0/24", "192.88.99.0/24", "192.175.48.0/24",
	"2002::/16", "2620:4f:8000::/48", "3fff::/20",
}}

func publicIP(ip netip.Addr) bool {
	ip = ip.Unmap()
	return ip.Zone() == "" && (ip.Is4() || globalIPv6.Contains(ip)) &&
		publicPolicy.IsIPAccessAllowed(ip.AsSlice())
}

// Lookup returns an error only for invalid input. Remote failures are reported as statuses.
func Lookup(ctx context.Context, provider, rawIP string) (Result, error) {
	ip, err := netip.ParseAddr(rawIP)
	if err != nil || ip.Zone() != "" {
		return Result{}, errors.New("invalid IP address")
	}
	ip = ip.Unmap()
	result := Result{IP: ip.String(), Version: 4, Provider: EffectiveProvider(provider)}
	if ip.Is6() {
		result.Version = 6
	}
	switch {
	case !publicIP(ip):
		result.Status = "non_public"
	case result.Provider == "disabled":
		result.Status = "disabled"
	case ctx.Err() != nil:
		result.Status = "unavailable"
	default:
		result = lookupWithFallback(ctx, ip, result)
	}
	return result, nil
}

func lookupWithFallback(ctx context.Context, ip netip.Addr, base Result) Result {
	primary := findProvider(base.Provider)
	result := primary.lookup(ctx, ip, base)
	if result.Status == "ok" || ctx.Err() != nil {
		return result
	}

	attempts := []string{base.Provider}
	for i := range providers {
		source := &providers[i]
		if source == primary {
			continue
		}
		if ctx.Err() != nil {
			result.Status = "unavailable"
			break
		}
		attempts = append(attempts, source.id)
		next := source.lookup(ctx, ip, base)
		if next.Status == "ok" {
			// Only annotate this request's copy, never the cached provider response.
			next.Provider = base.Provider
			next.FallbackProvider = source.id
			next.AttemptedProviders = attempts
			return next
		}
		// Only report no records or rate limiting when all sources agree.
		if next.Status != result.Status {
			result.Status = "unavailable"
		}
	}
	result.AttemptedProviders = attempts
	return result
}

func (r *Result) setLocation(lat, lon *float64) {
	if lat != nil && lon != nil && math.Abs(*lat) <= 90 && math.Abs(*lon) <= 180 {
		r.Latitude, r.Longitude = lat, lon
	}
}

func (r *Result) setASN(number uint32) {
	if number != 0 {
		r.ASN = "AS" + strconv.FormatUint(uint64(number), 10)
	}
}

func (r *Result) setASNString(asn string) {
	number, err := strconv.ParseUint(strings.TrimPrefix(strings.TrimSpace(asn), "AS"), 10, 32)
	if err == nil {
		r.setASN(uint32(number))
	}
}
