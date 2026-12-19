package operation_setting

import (
	"errors"
	"math"
	"net/url"
	"regexp"
	"strings"

	"github.com/Calcium-Ion/go-epay/epay"
	"github.com/QuantumNous/new-api/common"
)

const EpayGatewaysOptionKey = "payment_setting.epay_gateways"
const PayPalOptionKey = "payment_setting.paypal"

type EpayGateway struct {
	ID                 string              `json:"id"`
	Name               string              `json:"name"`
	Enabled            bool                `json:"enabled"`
	Address            string              `json:"address"`
	MerchantID         string              `json:"merchant_id"`
	Key                string              `json:"key"`
	SignType           string              `json:"sign_type"`
	MerchantPrivateKey string              `json:"merchant_private_key"`
	PlatformPublicKey  string              `json:"platform_public_key"`
	Methods            []map[string]string `json:"methods"`
}

type PayPalSetting struct {
	Enabled       bool    `json:"enabled"`
	Sandbox       bool    `json:"sandbox"`
	ClientID      string  `json:"client_id"`
	ClientSecret  string  `json:"client_secret"`
	WebhookID     string  `json:"webhook_id"`
	Currency      string  `json:"currency"`
	PriceCurrency string  `json:"price_currency"`
	UnitPrice     float64 `json:"unit_price"`
	MinTopUp      int64   `json:"min_topup"`
}

var gatewayIDPattern = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,32}$`)

// Snapshot settings under the lock used by the options update path.
func GetEpayGateways() []EpayGateway {
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	return append([]EpayGateway(nil), paymentSetting.EpayGateways...)
}

func GetPayPalSetting() PayPalSetting {
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	return paymentSetting.PayPal
}

// Empty secret inputs retain stored credentials, keyed by the stable gateway ID.
func PreparePaymentGatewayOption(key, value string) (string, error) {
	switch key {
	case EpayGatewaysOptionKey:
		var gateways []EpayGateway
		if err := common.UnmarshalJsonStr(value, &gateways); err != nil || gateways == nil {
			return "", errors.New("Invalid parameters")
		}
		saved := GetEpayGateways()
		ids := make(map[string]bool)
		for i := range gateways {
			gateway := &gateways[i]
			if !gatewayIDPattern.MatchString(gateway.ID) || ids[gateway.ID] || strings.TrimSpace(gateway.Name) == "" {
				return "", errors.New("Invalid parameters")
			}
			ids[gateway.ID] = true
			for _, previous := range saved {
				if previous.ID != gateway.ID {
					continue
				}
				if gateway.Key == "" {
					gateway.Key = previous.Key
				}
				if gateway.MerchantPrivateKey == "" {
					gateway.MerchantPrivateKey = previous.MerchantPrivateKey
				}
			}
			if gateway.SignType != EpaySignTypeMD5 && gateway.SignType != EpaySignTypeRSA {
				return "", errors.New("Epay signature type must be MD5 or RSA")
			}
			if !gateway.Enabled {
				continue
			}
			address, err := url.Parse(gateway.Address)
			if err != nil || (address.Scheme != "https" && address.Scheme != "http") || address.Host == "" || address.User != nil || address.RawQuery != "" || address.Fragment != "" || strings.TrimSpace(gateway.MerchantID) == "" {
				return "", errors.New("Invalid parameters")
			}
			if gateway.SignType == EpaySignTypeRSA {
				if _, err := epay.ParseRSAPrivateKey(gateway.MerchantPrivateKey); err != nil {
					return "", errors.New("The Epay merchant private key is missing or invalid")
				}
				if _, err := epay.ParseRSAPublicKey(gateway.PlatformPublicKey); err != nil {
					return "", errors.New("The Epay platform public key is missing or invalid")
				}
			} else if gateway.Key == "" {
				return "", errors.New("Invalid parameters")
			}
			methods := make(map[string]bool)
			if len(gateway.Methods) == 0 {
				return "", errors.New("Invalid parameters")
			}
			for _, method := range gateway.Methods {
				methodType := method["type"]
				if strings.TrimSpace(method["name"]) == "" || !gatewayIDPattern.MatchString(methodType) || methods[methodType] || len("epay:"+gateway.ID+":"+methodType) > 50 {
					return "", errors.New("Invalid parameters")
				}
				methods[methodType] = true
			}
		}
		encoded, err := common.Marshal(gateways)
		return string(encoded), err
	case PayPalOptionKey:
		var settings PayPalSetting
		if err := common.UnmarshalJsonStr(value, &settings); err != nil || strings.TrimSpace(value) == "null" {
			return "", errors.New("Invalid parameters")
		}
		if settings.ClientSecret == "" {
			settings.ClientSecret = GetPayPalSetting().ClientSecret
		}
		if settings.PriceCurrency == "" {
			settings.PriceCurrency = "USD"
		}
		if (settings.PriceCurrency != "USD" && settings.PriceCurrency != "CNY") || settings.Currency != "USD" || math.IsNaN(settings.UnitPrice) || math.IsInf(settings.UnitPrice, 0) || settings.UnitPrice <= 0 || settings.MinTopUp <= 0 {
			return "", errors.New("Invalid parameters")
		}
		if settings.Enabled && (strings.TrimSpace(settings.ClientID) == "" || strings.TrimSpace(settings.ClientSecret) == "" || strings.TrimSpace(settings.WebhookID) == "") {
			return "", errors.New("Invalid parameters")
		}
		encoded, err := common.Marshal(settings)
		return string(encoded), err
	}
	return value, nil
}

func RedactPaymentGatewayOption(key, value string) string {
	switch key {
	case EpayGatewaysOptionKey:
		var gateways []EpayGateway
		if common.UnmarshalJsonStr(value, &gateways) != nil {
			return "[]"
		}
		for i := range gateways {
			gateways[i].Key = ""
			gateways[i].MerchantPrivateKey = ""
		}
		encoded, err := common.Marshal(gateways)
		if err != nil {
			return "[]"
		}
		return string(encoded)
	case PayPalOptionKey:
		var settings PayPalSetting
		if common.UnmarshalJsonStr(value, &settings) != nil {
			return "{}"
		}
		settings.ClientSecret = ""
		encoded, err := common.Marshal(settings)
		if err != nil {
			return "{}"
		}
		return string(encoded)
	}
	return value
}
