package geoip

import (
	"errors"
	"net/netip"
	"os"

	"github.com/oschwald/maxminddb-golang"
)

type place struct {
	Names map[string]string `maxminddb:"names"`
	Code  string            `maxminddb:"iso_code"`
}

func (r *Result) lookupLocal(ip netip.Addr) {
	cityPath, asnPath := os.Getenv("GEOIP_CITY_DB_PATH"), os.Getenv("GEOIP_ASN_DB_PATH")
	if cityPath == "" && asnPath == "" {
		r.Status = "not_configured"
		return
	}

	var city struct {
		Country      place   `maxminddb:"country"`
		Subdivisions []place `maxminddb:"subdivisions"`
		City         place   `maxminddb:"city"`
		Location     struct {
			Latitude  *float64 `maxminddb:"latitude"`
			Longitude *float64 `maxminddb:"longitude"`
			Timezone  string   `maxminddb:"time_zone"`
		} `maxminddb:"location"`
	}
	var asn struct {
		Number       uint32 `maxminddb:"autonomous_system_number"`
		Organization string `maxminddb:"autonomous_system_organization"`
		ISP          string `maxminddb:"isp"`
	}
	cityNetwork, cityErr := lookupNetwork(cityPath, ip, &city)
	asNetwork, asErr := lookupNetwork(asnPath, ip, &asn)
	r.Status = "not_found"
	if cityErr != nil || asErr != nil {
		r.Status = "unavailable"
	}
	if cityNetwork != "" {
		r.Status = "ok"
		r.Country, r.CountryCode = city.Country.Names["en"], city.Country.Code
		r.City = city.City.Names["en"]
		if len(city.Subdivisions) > 0 {
			r.Region = city.Subdivisions[0].Names["en"]
		}
		r.Timezone = city.Location.Timezone
		r.setLocation(city.Location.Latitude, city.Location.Longitude)
		r.Network = cityNetwork
	}
	if asNetwork != "" {
		r.Status = "ok"
		r.setASN(asn.Number)
		r.Organization, r.ISP = asn.Organization, asn.ISP
		r.Network = asNetwork
	}
}

// Open only the configured regular files. Short-lived read-only mappings pick
// up atomically replaced databases without retaining stale records or handles.
func lookupNetwork(path string, ip netip.Addr, record any) (string, error) {
	if path == "" {
		return "", nil
	}
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() {
		return "", errors.New("invalid GeoIP database file")
	}
	db, err := maxminddb.Open(path)
	if err != nil {
		return "", err
	}
	defer db.Close()
	if ip.Is6() && db.Metadata.IPVersion == 4 {
		return "", nil
	}
	network, found, err := db.LookupNetwork(ip.AsSlice(), record)
	if err != nil || !found {
		return "", err
	}
	return network.String(), nil
}
