package geoip

import (
	"net/netip"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

type provider struct {
	id       string
	endpoint string
	// Each decoder returns the IP echoed by the provider for validation.
	decode func([]byte, *Result) (string, error)
}

// An explicit failure always wins over any partial location fields in the payload.
type reportStatus struct {
	Success *bool `json:"success"`
	Error   bool  `json:"error"`
}

func (s reportStatus) failed() bool {
	return s.Error || (s.Success != nil && !*s.Success)
}

// Only these HTTPS destinations receive IPs. Keep the order in sync with
// geoIpProviders in web/src/lib/geoip.ts, skipping the selected source.
var providers = []provider{
	{"ipwhois", "https://ipwho.is/%s", decodeIPWhois},
	{"ipapi", "https://ipapi.co/%s/json/", decodeIPAPI},
	{"ipquery", "https://api.ipquery.io/%s", decodeIPQuery},
	{"freeipapi", "https://free.freeipapi.com/api/v1/json/%s", decodeFreeIPAPI},
	{"ipguide", "https://ip.guide/%s", decodeIPGuide},
}

func findProvider(id string) *provider {
	for i := range providers {
		if providers[i].id == id {
			return &providers[i]
		}
	}
	return nil
}

func (p *provider) decodeReport(body []byte, ip netip.Addr, result Result) (Result, error) {
	address, err := p.decode(body, &result)
	if err != nil {
		return Result{}, err
	}
	echo, err := netip.ParseAddr(address)
	if err != nil || echo.Zone() != "" || echo.Unmap() != ip {
		return Result{}, errUnexpectedReport
	}

	if network, err := netip.ParsePrefix(result.Network); err == nil && network.Contains(ip) {
		result.Network = network.Masked().String()
	} else {
		result.Network = ""
	}
	hasData := result.Latitude != nil || result.ASN != "" || result.Network != ""
	for _, field := range []*string{&result.Country, &result.CountryCode, &result.Region, &result.City,
		&result.Timezone, &result.Organization, &result.ISP} {
		*field = strings.TrimSpace(*field)
		switch strings.ToLower(*field) {
		case "", "-", "--", "unknown", "n/a", "null":
			*field = ""
		default:
			hasData = true
		}
	}
	if !hasData {
		return Result{}, errNotFound
	}
	result.Status = "ok"
	return result, nil
}

func decodeIPWhois(body []byte, r *Result) (string, error) {
	var report struct {
		reportStatus
		IP          string   `json:"ip"`
		Country     string   `json:"country"`
		CountryCode string   `json:"country_code"`
		Region      string   `json:"region"`
		City        string   `json:"city"`
		Latitude    *float64 `json:"latitude"`
		Longitude   *float64 `json:"longitude"`
		Network     string   `json:"network"`
		Timezone    struct {
			ID string `json:"id"`
		} `json:"timezone"`
		Connection struct {
			ASN uint32 `json:"asn"`
			Org string `json:"org"`
			ISP string `json:"isp"`
		} `json:"connection"`
	}
	if err := common.Unmarshal(body, &report); err != nil {
		return "", err
	}
	if report.Success == nil {
		return "", errUnexpectedReport
	}
	if report.failed() {
		return "", errNotFound
	}
	r.Country, r.CountryCode = report.Country, report.CountryCode
	r.Region, r.City, r.Timezone = report.Region, report.City, report.Timezone.ID
	r.Organization, r.ISP, r.Network = report.Connection.Org, report.Connection.ISP, report.Network
	r.setASN(report.Connection.ASN)
	r.setLocation(report.Latitude, report.Longitude)
	return report.IP, nil
}

func decodeIPAPI(body []byte, r *Result) (string, error) {
	var report struct {
		reportStatus
		IP          string   `json:"ip"`
		Reason      string   `json:"reason"`
		CountryName string   `json:"country_name"`
		CountryCode string   `json:"country_code"`
		Region      string   `json:"region"`
		City        string   `json:"city"`
		Latitude    *float64 `json:"latitude"`
		Longitude   *float64 `json:"longitude"`
		Timezone    string   `json:"timezone"`
		Network     string   `json:"network"`
		ASN         string   `json:"asn"`
		Org         string   `json:"org"`
	}
	if err := common.Unmarshal(body, &report); err != nil {
		return "", err
	}
	if report.failed() {
		if report.Reason == "RateLimited" {
			return "", errRateLimited
		}
		return "", errNotFound
	}
	r.Country, r.CountryCode = report.CountryName, report.CountryCode
	r.Region, r.City, r.Timezone = report.Region, report.City, report.Timezone
	r.Network, r.Organization = report.Network, report.Org
	r.setASNString(report.ASN)
	r.setLocation(report.Latitude, report.Longitude)
	return report.IP, nil
}

func decodeIPQuery(body []byte, r *Result) (string, error) {
	var report struct {
		reportStatus
		IP  string `json:"ip"`
		ISP struct {
			ASN string `json:"asn"`
			Org string `json:"org"`
			ISP string `json:"isp"`
		} `json:"isp"`
		Location struct {
			Country     string   `json:"country"`
			CountryCode string   `json:"country_code"`
			State       string   `json:"state"`
			City        string   `json:"city"`
			Latitude    *float64 `json:"latitude"`
			Longitude   *float64 `json:"longitude"`
			Timezone    string   `json:"timezone"`
		} `json:"location"`
	}
	if err := common.Unmarshal(body, &report); err != nil {
		return "", err
	}
	if report.failed() {
		return "", errNotFound
	}
	loc := report.Location
	r.Country, r.CountryCode = loc.Country, loc.CountryCode
	r.Region, r.City, r.Timezone = loc.State, loc.City, loc.Timezone
	r.Organization, r.ISP = report.ISP.Org, report.ISP.ISP
	r.setASNString(report.ISP.ASN)
	r.setLocation(loc.Latitude, loc.Longitude)
	return report.IP, nil
}

func decodeFreeIPAPI(body []byte, r *Result) (string, error) {
	var report struct {
		reportStatus
		IP           string   `json:"ipAddress"`
		Country      string   `json:"countryName"`
		CountryCode  string   `json:"countryCode"`
		Region       string   `json:"regionName"`
		City         string   `json:"cityName"`
		Latitude     *float64 `json:"latitude"`
		Longitude    *float64 `json:"longitude"`
		ASN          string   `json:"asn"`
		Organization string   `json:"asnOrganization"`
	}
	if err := common.Unmarshal(body, &report); err != nil {
		return "", err
	}
	if report.failed() {
		return "", errNotFound
	}
	// timeZones lists all zones in the country, not the zone for this IP.
	r.Country, r.CountryCode = report.Country, report.CountryCode
	r.Region, r.City, r.Organization = report.Region, report.City, report.Organization
	r.setASNString(report.ASN)
	r.setLocation(report.Latitude, report.Longitude)
	return report.IP, nil
}

func decodeIPGuide(body []byte, r *Result) (string, error) {
	var report struct {
		reportStatus
		IP      string `json:"ip"`
		Network struct {
			CIDR             string `json:"cidr"`
			AutonomousSystem struct {
				ASN          uint32 `json:"asn"`
				Organization string `json:"organization"`
				Name         string `json:"name"`
			} `json:"autonomous_system"`
		} `json:"network"`
		Location struct {
			Country   string   `json:"country"`
			City      string   `json:"city"`
			Latitude  *float64 `json:"latitude"`
			Longitude *float64 `json:"longitude"`
			Timezone  string   `json:"timezone"`
		} `json:"location"`
	}
	if err := common.Unmarshal(body, &report); err != nil {
		return "", err
	}
	if report.failed() {
		return "", errNotFound
	}
	loc, as := report.Location, report.Network.AutonomousSystem
	r.Country, r.City, r.Timezone = loc.Country, loc.City, loc.Timezone
	r.Network, r.Organization = report.Network.CIDR, as.Organization
	if r.Organization == "" {
		r.Organization = as.Name
	}
	r.setASN(as.ASN)
	r.setLocation(loc.Latitude, loc.Longitude)
	return report.IP, nil
}
