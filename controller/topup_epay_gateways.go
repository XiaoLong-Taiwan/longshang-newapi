package controller

import (
	"errors"
	"strings"

	"github.com/Calcium-Ion/go-epay/epay"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/shopspring/decimal"
)

// Wallet method IDs bind the selected gateway and its upstream payment type.
func resolveEpayMethod(method string) (*epay.Client, string, string) {
	if !strings.HasPrefix(method, "epay:") {
		if !operation_setting.ContainsPayMethod(method) {
			return nil, "", ""
		}
		switch method {
		case "stripe", "creem", "paypal", "waffo", "waffo_pancake":
			return nil, "", ""
		}
		return GetEpayClient(), method, ""
	}
	parts := strings.Split(method, ":")
	if len(parts) != 3 {
		return nil, "", ""
	}
	for _, gateway := range operation_setting.GetEpayGateways() {
		if gateway.ID != parts[1] || !gateway.Enabled {
			continue
		}
		for _, candidate := range gateway.Methods {
			if candidate["type"] == parts[2] {
				return newEpayGatewayClient(gateway), parts[2], gateway.ID
			}
		}
	}
	return nil, "", ""
}

func newEpayGatewayClient(gateway operation_setting.EpayGateway) *epay.Client {
	config := &epay.Config{PartnerID: gateway.MerchantID, Key: gateway.Key}
	if gateway.SignType == operation_setting.EpaySignTypeRSA {
		config.SignType = epay.SignTypeRSA
		config.MerchantPrivateKey = gateway.MerchantPrivateKey
		config.PlatformPublicKey = gateway.PlatformPublicKey
	}
	client, err := epay.NewClient(config, gateway.Address)
	if err != nil {
		return nil
	}
	return client
}

// Callback routing is checked against the stored order before any credit is issued.
func epayCallbackClient(gatewayID string, params map[string]string, subscription bool) *epay.Client {
	if gatewayID == "" {
		return GetEpayClient()
	}
	var method string
	var expectedMoney float64
	if subscription {
		order := model.GetSubscriptionOrderByTradeNo(params["out_trade_no"])
		if order == nil || order.PaymentProvider != model.PaymentProviderEpay {
			return nil
		}
		method, expectedMoney = order.PaymentMethod, order.Money
	} else {
		order := model.GetTopUpByTradeNo(params["out_trade_no"])
		if order == nil || order.PaymentProvider != model.PaymentProviderEpay {
			return nil
		}
		method, expectedMoney = order.PaymentMethod, order.Money
	}
	parts := strings.Split(method, ":")
	if len(parts) != 3 || parts[0] != "epay" || parts[1] != gatewayID || parts[2] != params["type"] {
		return nil
	}
	money, err := decimal.NewFromString(params["money"])
	if err != nil || !money.Equal(decimal.NewFromFloat(expectedMoney).Round(2)) {
		return nil
	}
	// A disabled gateway can still settle orders created before it was disabled.
	for _, gateway := range operation_setting.GetEpayGateways() {
		if gateway.ID == gatewayID && params["pid"] == gateway.MerchantID {
			return newEpayGatewayClient(gateway)
		}
	}
	return nil
}

func validateEpayCallbackGateway(gatewayID, method string) error {
	if gatewayID == "" && strings.HasPrefix(method, "epay:") {
		return errors.New("payment gateway mismatch")
	}
	return nil
}
