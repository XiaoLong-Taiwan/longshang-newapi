package controller

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/shopspring/decimal"
)

type paypalAmount struct {
	Currency string `json:"currency_code"`
	Value    string `json:"value"`
}

type paypalCapture struct {
	Status string       `json:"status"`
	Amount paypalAmount `json:"amount"`
}

type paypalOrder struct {
	ID     string `json:"id"`
	Status string `json:"status"`
	Units  []struct {
		CustomID string       `json:"custom_id"`
		Amount   paypalAmount `json:"amount"`
		Payments struct {
			Captures []paypalCapture `json:"captures"`
		} `json:"payments"`
	} `json:"purchase_units"`
	Links []struct {
		Rel  string `json:"rel"`
		Href string `json:"href"`
	} `json:"links"`
}

var paypalHTTPClient = &http.Client{
	Timeout:       30 * time.Second,
	CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse },
}

const paypalFXEndpoint = "https://api.frankfurter.dev/v1/latest?base=USD&symbols=CNY"

var paypalFXCache struct {
	sync.Mutex
	date string
	rate decimal.Decimal
}

var paypalTokenCache struct {
	sync.Mutex
	token        string
	expiresAt    time.Time
	clientID     string
	clientSecret string
	sandbox      bool
}

func getPayPalUSDToCNY(ctx context.Context) (decimal.Decimal, error) {
	today := time.Now().UTC().Format("2006-01-02")
	paypalFXCache.Lock()
	if paypalFXCache.date == today && paypalFXCache.rate.IsPositive() {
		rate := paypalFXCache.rate
		paypalFXCache.Unlock()
		return rate, nil
	}
	defer paypalFXCache.Unlock()
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, paypalFXEndpoint, nil)
	if err != nil {
		return decimal.Zero, err
	}
	response, err := paypalHTTPClient.Do(request)
	if err != nil {
		return decimal.Zero, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return decimal.Zero, errors.New("PayPal exchange-rate request failed")
	}
	var payload struct {
		Base  string                     `json:"base"`
		Date  string                     `json:"date"`
		Rates map[string]decimal.Decimal `json:"rates"`
	}
	if err := common.DecodeJson(io.LimitReader(response.Body, 1<<20), &payload); err != nil {
		return decimal.Zero, err
	}
	rate, ok := payload.Rates["CNY"]
	published, dateErr := time.Parse("2006-01-02", payload.Date)
	todayDate, _ := time.Parse("2006-01-02", today)
	if !ok || !rate.IsPositive() || rate.GreaterThan(decimal.NewFromInt(1000)) || payload.Base != "USD" || dateErr != nil || published.After(todayDate) || todayDate.Sub(published) > 7*24*time.Hour {
		return decimal.Zero, errors.New("invalid PayPal exchange rate")
	}
	paypalFXCache.date, paypalFXCache.rate = today, rate
	return rate, nil
}

func getPayPalExchangeRate(ctx context.Context) decimal.Decimal {
	rate, err := getPayPalUSDToCNY(ctx)
	if err == nil {
		return rate
	}
	fallback := operation_setting.USDExchangeRate
	if fallback <= 0 || fallback > 1000 || math.IsNaN(fallback) || math.IsInf(fallback, 0) {
		fallback = 7.3
	}
	common.SysError(common.LogText("PayPal daily exchange rate unavailable, using configured fallback"))
	return decimal.NewFromFloat(fallback)
}

func isPayPalTopUpEnabled() bool {
	settings := operation_setting.GetPayPalSetting()
	return isPaymentComplianceConfirmed() && settings.Enabled && settings.ClientID != "" && settings.ClientSecret != "" && settings.WebhookID != ""
}

func paypalAPIBase(settings operation_setting.PayPalSetting) string {
	if settings.Sandbox {
		return "https://api-m.sandbox.paypal.com"
	}
	return "https://api-m.paypal.com"
}

func paypalAccessToken(ctx context.Context, settings operation_setting.PayPalSetting) (string, error) {
	paypalTokenCache.Lock()
	if paypalTokenCache.clientID == settings.ClientID && paypalTokenCache.clientSecret == settings.ClientSecret && paypalTokenCache.sandbox == settings.Sandbox && paypalTokenCache.token != "" && time.Until(paypalTokenCache.expiresAt) > time.Minute {
		token := paypalTokenCache.token
		paypalTokenCache.Unlock()
		return token, nil
	}
	defer paypalTokenCache.Unlock()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, paypalAPIBase(settings)+"/v1/oauth2/token", strings.NewReader("grant_type=client_credentials"))
	if err != nil {
		return "", err
	}
	request.SetBasicAuth(settings.ClientID, settings.ClientSecret)
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	response, err := paypalHTTPClient.Do(request)
	if err != nil {
		return "", errors.New("PayPal request failed")
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return "", errors.New("PayPal authorization failed")
	}
	var token struct {
		AccessToken string `json:"access_token"`
		ExpiresIn   int    `json:"expires_in"`
	}
	if err := common.DecodeJson(io.LimitReader(response.Body, 1<<20), &token); err != nil || token.AccessToken == "" {
		return "", errors.New("PayPal authorization failed")
	}
	if token.ExpiresIn > 0 && token.ExpiresIn <= 86400 {
		paypalTokenCache.token, paypalTokenCache.expiresAt = token.AccessToken, time.Now().Add(time.Duration(token.ExpiresIn)*time.Second)
		paypalTokenCache.clientID, paypalTokenCache.clientSecret, paypalTokenCache.sandbox = settings.ClientID, settings.ClientSecret, settings.Sandbox
	}
	return token.AccessToken, nil
}

func paypalAPIRequest(ctx context.Context, settings operation_setting.PayPalSetting, method, path, requestID string, payload, target any) error {
	token, err := paypalAccessToken(ctx, settings)
	if err != nil {
		return err
	}
	var body []byte
	if payload != nil {
		body, err = common.Marshal(payload)
		if err != nil {
			return err
		}
	}
	request, err := http.NewRequestWithContext(ctx, method, paypalAPIBase(settings)+path, bytes.NewReader(body))
	if err != nil {
		return err
	}
	request.Header.Set("Authorization", "Bearer "+token)
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Accept", "application/json")
	if method == http.MethodPost {
		request.Header.Set("Prefer", "return=representation")
	}
	if requestID != "" {
		request.Header.Set("PayPal-Request-Id", requestID)
	}
	response, err := paypalHTTPClient.Do(request)
	if err != nil {
		return errors.New("PayPal request failed")
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return errors.New("PayPal request failed")
	}
	return common.DecodeJson(io.LimitReader(response.Body, 2<<20), target)
}

func getPayPalMinTopup(settings operation_setting.PayPalSetting) int64 {
	if operation_setting.GetQuotaDisplayType() != operation_setting.QuotaDisplayTypeTokens {
		return settings.MinTopUp
	}
	quota, err := common.WalletQuotaFromDecimalStrict(decimal.NewFromInt(settings.MinTopUp).Mul(decimal.NewFromFloat(common.QuotaPerUnit)))
	if err != nil {
		return common.MaxWalletQuota
	}
	return int64(quota)
}

func getPayPalMoney(ctx context.Context, amount int64, group string, settings operation_setting.PayPalSetting) decimal.Decimal {
	units := decimal.NewFromInt(amount)
	if operation_setting.GetQuotaDisplayType() == operation_setting.QuotaDisplayTypeTokens {
		units = units.Div(decimal.NewFromFloat(common.QuotaPerUnit))
	}
	unitPrice := decimal.NewFromFloat(settings.UnitPrice)
	if settings.PriceCurrency == "CNY" {
		unitPrice = unitPrice.Div(getPayPalExchangeRate(ctx))
	}
	ratio := common.GetTopupGroupRatio(group)
	if ratio == 0 {
		ratio = 1
	}
	discount := 1.0
	if configured := operation_setting.GetPaymentSetting().AmountDiscount[int(amount)]; configured > 0 {
		discount = configured
	}
	return units.Mul(unitPrice).Mul(decimal.NewFromFloat(ratio)).Mul(decimal.NewFromFloat(discount)).Round(2)
}

func RequestPayPalAmount(c *gin.Context) {
	if !isPayPalTopUpEnabled() {
		paymentError(c, common.NewMessage("Payment information has not been configured by administrator"))
		return
	}
	var request AmountRequest
	settings := operation_setting.GetPayPalSetting()
	if c.ShouldBindJSON(&request) != nil || request.Amount < getPayPalMinTopup(settings) {
		paymentError(c, common.NewMessage("Invalid top-up amount"))
		return
	}
	if rejectInvalidTopUpQuota(c, c.GetInt("id"), request.Amount) {
		return
	}
	group, err := model.GetUserGroup(c.GetInt("id"), true)
	if err != nil {
		paymentError(c, common.NewMessage("Failed to get the user group"))
		return
	}
	money := getPayPalMoney(c.Request.Context(), request.Amount, group, settings)
	if !money.IsPositive() {
		paymentError(c, common.NewMessage("Payment amount is too low"))
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "success", "data": money.StringFixed(2)})
}

func RequestPayPalPay(c *gin.Context) {
	if !isPayPalTopUpEnabled() {
		paymentError(c, common.NewMessage("Payment information has not been configured by administrator"))
		return
	}
	var request AmountRequest
	settings := operation_setting.GetPayPalSetting()
	if c.ShouldBindJSON(&request) != nil || request.Amount < getPayPalMinTopup(settings) {
		paymentError(c, common.NewMessage("Invalid top-up amount"))
		return
	}
	userID := c.GetInt("id")
	if rejectInvalidTopUpQuota(c, userID, request.Amount) {
		return
	}
	group, err := model.GetUserGroup(userID, true)
	if err != nil {
		paymentError(c, common.NewMessage("Failed to get the user group"))
		return
	}
	money := getPayPalMoney(c.Request.Context(), request.Amount, group, settings)
	if !money.IsPositive() {
		paymentError(c, common.NewMessage("Payment amount is too low"))
		return
	}
	prefix := "PPL"
	if settings.Sandbox {
		prefix = "PPS"
	}
	tradeNo := prefix + common.GetRandomString(30)
	amount := request.Amount
	if operation_setting.GetQuotaDisplayType() == operation_setting.QuotaDisplayTypeTokens {
		amount = decimal.NewFromInt(amount).Div(decimal.NewFromFloat(common.QuotaPerUnit)).IntPart()
	}
	var order paypalOrder
	payload := gin.H{
		"intent":         "CAPTURE",
		"purchase_units": []gin.H{{"custom_id": tradeNo, "amount": paypalAmount{Currency: settings.Currency, Value: money.StringFixed(2)}}},
		"payment_source": gin.H{"paypal": gin.H{"experience_context": gin.H{
			"user_action": "PAY_NOW",
			"return_url":  service.GetCallbackAddress() + "/api/user/paypal/return",
			"cancel_url":  paymentReturnPath("/wallet?pay=cancel"),
		}}},
	}
	if err := paypalAPIRequest(c.Request.Context(), settings, http.MethodPost, "/v2/checkout/orders", tradeNo, payload, &order); err != nil {
		paymentError(c, common.NewMessage("Failed to start payment"))
		return
	}
	if order.ID == "" || len(order.ID) > 64 {
		paymentError(c, common.NewMessage("Failed to start payment"))
		return
	}
	// Bind the credit to the remote order created by this server.
	topUp := &model.TopUp{UserId: userID, Amount: amount, Money: money.InexactFloat64(), TradeNo: paypalTradeNo(order.ID, settings.Sandbox), PaymentMethod: "paypal", PaymentProvider: model.PaymentProviderPayPal, CreateTime: time.Now().Unix(), Status: common.TopUpStatusPending}
	if err := topUp.Insert(); err != nil {
		paymentError(c, common.NewMessage("Failed to create order"))
		return
	}
	for _, link := range order.Links {
		if link.Rel != "approve" && link.Rel != "payer-action" {
			continue
		}
		parsed, err := url.Parse(link.Href)
		host := "www.paypal.com"
		if settings.Sandbox {
			host = "www.sandbox.paypal.com"
		}
		if err != nil || parsed.Scheme != "https" || parsed.Host != host || parsed.User != nil {
			continue
		}
		c.JSON(http.StatusOK, gin.H{"message": "success", "data": gin.H{"pay_link": link.Href}})
		return
	}
	paymentError(c, common.NewMessage("Failed to start payment"))
}

func paypalTradeNo(orderID string, sandbox bool) string {
	prefix := "PPL"
	if sandbox {
		prefix = "PPS"
	}
	return fmt.Sprintf("%s%x", prefix, common.Sha256Raw([]byte(orderID))[:16])
}

// Always fetch canonical order details from PayPal before settling. Browser and
// webhook data only supply the remote order ID and never supply credited quota.
func completePayPalOrder(ctx context.Context, settings operation_setting.PayPalSetting, orderID, callerIP string) error {
	if orderID == "" || len(orderID) > 64 {
		return errors.New("invalid PayPal order")
	}
	var order paypalOrder
	path := "/v2/checkout/orders/" + url.PathEscape(orderID)
	if err := paypalAPIRequest(ctx, settings, http.MethodGet, path, "", nil, &order); err != nil {
		return err
	}
	if order.ID != orderID || len(order.Units) != 1 {
		return errors.New("invalid PayPal order")
	}
	unit := order.Units[0]
	topUp := model.GetTopUpByTradeNo(paypalTradeNo(orderID, settings.Sandbox))
	if topUp == nil || topUp.PaymentProvider != model.PaymentProviderPayPal || topUp.PaymentMethod != "paypal" {
		return errors.New("payment gateway mismatch")
	}
	if unit.CustomID == "" {
		return errors.New("invalid PayPal order")
	}
	expected := decimal.NewFromFloat(topUp.Money).Round(2)
	total, err := decimal.NewFromString(unit.Amount.Value)
	if err != nil || !total.Equal(expected) || unit.Amount.Currency != settings.Currency {
		return errors.New("payment amount mismatch")
	}
	if order.Status == "APPROVED" {
		var captured paypalOrder
		// A timeout can happen after PayPal has captured. Fetching the order below
		// also recovers that case, and PayPal-Request-Id makes retries idempotent.
		_ = paypalAPIRequest(ctx, settings, http.MethodPost, path+"/capture", topUp.TradeNo+"-capture", gin.H{}, &captured)
		if err := paypalAPIRequest(ctx, settings, http.MethodGet, path, "", nil, &order); err != nil {
			return err
		}
	}
	if order.ID != orderID || order.Status != "COMPLETED" || len(order.Units) != 1 {
		return errors.New("payment is not completed")
	}
	unit = order.Units[0]
	if len(unit.Payments.Captures) != 1 {
		return errors.New("invalid PayPal capture")
	}
	capture := unit.Payments.Captures[0]
	capturedMoney, err := decimal.NewFromString(capture.Amount.Value)
	if err != nil || capture.Status != "COMPLETED" || capture.Amount.Currency != settings.Currency || !capturedMoney.Equal(expected) {
		return errors.New("payment amount mismatch")
	}
	_, err = model.RechargePayPal(topUp.TradeNo, callerIP)
	return err
}

func PayPalReturn(c *gin.Context) {
	if !isPayPalTopUpEnabled() {
		c.Redirect(http.StatusFound, paymentReturnPath("/wallet?pay=fail"))
		return
	}
	if err := completePayPalOrder(c.Request.Context(), operation_setting.GetPayPalSetting(), c.Query("token"), c.ClientIP()); err != nil {
		c.Redirect(http.StatusFound, paymentReturnPath("/wallet?pay=fail"))
		return
	}
	c.Redirect(http.StatusFound, paymentReturnPath("/wallet?pay=success"))
}

func PayPalWebhook(c *gin.Context) {
	if !isPayPalTopUpEnabled() {
		c.Status(http.StatusForbidden)
		return
	}
	raw, err := io.ReadAll(io.LimitReader(c.Request.Body, (2<<20)+1))
	if err != nil || len(raw) > 2<<20 {
		c.Status(http.StatusBadRequest)
		return
	}
	var event struct {
		Type     string `json:"event_type"`
		Resource struct {
			ID            string `json:"id"`
			Supplementary struct {
				Related struct {
					OrderID string `json:"order_id"`
				} `json:"related_ids"`
			} `json:"supplementary_data"`
		} `json:"resource"`
	}
	if common.Unmarshal(raw, &event) != nil {
		c.Status(http.StatusBadRequest)
		return
	}
	settings := operation_setting.GetPayPalSetting()
	verification := gin.H{
		"auth_algo":         c.GetHeader("PAYPAL-AUTH-ALGO"),
		"cert_url":          c.GetHeader("PAYPAL-CERT-URL"),
		"transmission_id":   c.GetHeader("PAYPAL-TRANSMISSION-ID"),
		"transmission_sig":  c.GetHeader("PAYPAL-TRANSMISSION-SIG"),
		"transmission_time": c.GetHeader("PAYPAL-TRANSMISSION-TIME"),
		"webhook_id":        settings.WebhookID,
		"webhook_event":     json.RawMessage(raw),
	}
	var result struct {
		Status string `json:"verification_status"`
	}
	if err := paypalAPIRequest(c.Request.Context(), settings, http.MethodPost, "/v1/notifications/verify-webhook-signature", "", verification, &result); err != nil || result.Status != "SUCCESS" {
		c.Status(http.StatusBadRequest)
		return
	}
	c.Set("payment_webhook_verified", true)
	c.Set("payment_webhook_event", event.Type)
	orderID := event.Resource.Supplementary.Related.OrderID
	switch event.Type {
	case "CHECKOUT.ORDER.APPROVED":
		orderID = event.Resource.ID
	case "PAYMENT.CAPTURE.COMPLETED":
	default:
		c.Status(http.StatusOK)
		return
	}
	if err := completePayPalOrder(c.Request.Context(), settings, orderID, c.ClientIP()); err != nil {
		c.Status(http.StatusServiceUnavailable)
		return
	}
	c.Status(http.StatusOK)
}
