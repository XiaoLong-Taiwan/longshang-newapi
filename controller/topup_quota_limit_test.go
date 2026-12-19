package controller

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestPayPalPricingCurrencyPreservesWalletUnits(t *testing.T) {
	previousDisplay := operation_setting.GetGeneralSetting().QuotaDisplayType
	previousDiscount := operation_setting.GetPaymentSetting().AmountDiscount
	previousDate, previousRate := paypalFXCache.date, paypalFXCache.rate
	previousQuota := common.QuotaPerUnit
	previousGroups := common.TopupGroupRatio2JSONString()
	common.QuotaPerUnit = 500000
	operation_setting.GetPaymentSetting().AmountDiscount = map[int]float64{}
	require.NoError(t, common.UpdateTopupGroupRatioByJSONString("{}"))
	paypalFXCache.date, paypalFXCache.rate = time.Now().UTC().Format("2006-01-02"), decimal.RequireFromString("7.0123")
	t.Cleanup(func() {
		operation_setting.GetGeneralSetting().QuotaDisplayType = previousDisplay
		operation_setting.GetPaymentSetting().AmountDiscount = previousDiscount
		paypalFXCache.date, paypalFXCache.rate = previousDate, previousRate
		common.QuotaPerUnit = previousQuota
		require.NoError(t, common.UpdateTopupGroupRatioByJSONString(previousGroups))
	})
	for _, display := range []string{operation_setting.QuotaDisplayTypeUSD, operation_setting.QuotaDisplayTypeCNY, operation_setting.QuotaDisplayTypeTokens} {
		t.Run(display, func(t *testing.T) {
			operation_setting.GetGeneralSetting().QuotaDisplayType = display
			amount := int64(100)
			if display == operation_setting.QuotaDisplayTypeTokens {
				amount *= 500000
			}
			for _, currency := range []string{"", "USD", "CNY"} {
				price := 1.0
				if currency == "CNY" {
					price = 7.0123
				}
				money := getPayPalMoney(context.Background(), amount, "default", operation_setting.PayPalSetting{UnitPrice: price, PriceCurrency: currency})
				assert.Equal(t, "100.00", money.StringFixed(2), currency)
			}
		})
	}
	operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeCNY
	operation_setting.GetPaymentSetting().AmountDiscount = map[int]float64{100: 0.9}
	require.NoError(t, common.UpdateTopupGroupRatioByJSONString(`{"vip":1.2}`))
	assert.Equal(t, "108.00", getPayPalMoney(context.Background(), 100, "vip", operation_setting.PayPalSetting{UnitPrice: 7.0123, PriceCurrency: "CNY"}).StringFixed(2))
}

func TestPayPalReferenceRateValidationAndFallback(t *testing.T) {
	previousClient := paypalHTTPClient
	previousDate, previousRate := paypalFXCache.date, paypalFXCache.rate
	previousFallback := operation_setting.USDExchangeRate
	t.Cleanup(func() {
		paypalHTTPClient = previousClient
		paypalFXCache.date, paypalFXCache.rate = previousDate, previousRate
		operation_setting.USDExchangeRate = previousFallback
	})
	today := time.Now().UTC().Format("2006-01-02")
	for _, test := range []struct {
		name, body string
		valid      bool
	}{
		{"latest", fmt.Sprintf(`{"base":"USD","date":%q,"rates":{"CNY":7.0123}}`, today), true},
		{"weekend", fmt.Sprintf(`{"base":"USD","date":%q,"rates":{"CNY":7.0123}}`, time.Now().UTC().AddDate(0, 0, -2).Format("2006-01-02")), true},
		{"wrong base", fmt.Sprintf(`{"base":"EUR","date":%q,"rates":{"CNY":7}}`, today), false},
		{"missing date", `{"base":"USD","rates":{"CNY":7}}`, false},
		{"stale", `{"base":"USD","date":"2000-01-01","rates":{"CNY":7}}`, false},
		{"negative", fmt.Sprintf(`{"base":"USD","date":%q,"rates":{"CNY":-7}}`, today), false},
		{"future", fmt.Sprintf(`{"base":"USD","date":%q,"rates":{"CNY":7}}`, time.Now().UTC().AddDate(0, 0, 1).Format("2006-01-02")), false},
	} {
		t.Run(test.name, func(t *testing.T) {
			paypalFXCache.date = ""
			calls := 0
			paypalHTTPClient = &http.Client{Transport: emailHTTPTransport(func(request *http.Request) (*http.Response, error) {
				calls++
				assert.Equal(t, paypalFXEndpoint, request.URL.String())
				_, bounded := request.Context().Deadline()
				assert.True(t, bounded)
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(test.body))}, nil
			})}
			rate, err := getPayPalUSDToCNY(context.Background())
			if test.valid {
				require.NoError(t, err)
				assert.Equal(t, "7.0123", rate.String())
				_, err = getPayPalUSDToCNY(context.Background())
				require.NoError(t, err)
				assert.Equal(t, 1, calls)
			} else {
				require.Error(t, err)
				operation_setting.USDExchangeRate = 7.5
				assert.Equal(t, "7.5", getPayPalExchangeRate(context.Background()).String())
			}
		})
	}
}

func TestPayPalTokenCacheSeparatesCredentialsAndEnvironment(t *testing.T) {
	previousClient := paypalHTTPClient
	paypalTokenCache.Lock()
	previousToken, previousExpiry := paypalTokenCache.token, paypalTokenCache.expiresAt
	previousID, previousSecret, previousSandbox := paypalTokenCache.clientID, paypalTokenCache.clientSecret, paypalTokenCache.sandbox
	paypalTokenCache.token = ""
	paypalTokenCache.Unlock()
	t.Cleanup(func() {
		paypalHTTPClient = previousClient
		paypalTokenCache.Lock()
		defer paypalTokenCache.Unlock()
		paypalTokenCache.token, paypalTokenCache.expiresAt = previousToken, previousExpiry
		paypalTokenCache.clientID, paypalTokenCache.clientSecret, paypalTokenCache.sandbox = previousID, previousSecret, previousSandbox
	})
	calls := 0
	paypalHTTPClient = &http.Client{Transport: emailHTTPTransport(func(request *http.Request) (*http.Response, error) {
		calls++
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(fmt.Sprintf(`{"access_token":"token-%d","expires_in":3600}`, calls)))}, nil
	})}
	settings := operation_setting.PayPalSetting{ClientID: "one", ClientSecret: "secret"}
	token, err := paypalAccessToken(context.Background(), settings)
	require.NoError(t, err)
	assert.Equal(t, "token-1", token)
	token, err = paypalAccessToken(context.Background(), settings)
	require.NoError(t, err)
	assert.Equal(t, "token-1", token)
	settings.Sandbox = true
	token, err = paypalAccessToken(context.Background(), settings)
	require.NoError(t, err)
	assert.Equal(t, "token-2", token)
	settings.ClientID = "two"
	token, err = paypalAccessToken(context.Background(), settings)
	require.NoError(t, err)
	assert.Equal(t, "token-3", token)
	settings.ClientSecret = "rotated"
	token, err = paypalAccessToken(context.Background(), settings)
	require.NoError(t, err)
	assert.Equal(t, "token-4", token)
}

func TestPayPalCompletionAcceptsServerCreatedCustomID(t *testing.T) {
	previousDB, previousClient := model.DB, paypalHTTPClient
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.TopUp{}))
	model.DB = db
	t.Cleanup(func() {
		model.DB = previousDB
		paypalHTTPClient = previousClient
		sqlDB, err := db.DB()
		require.NoError(t, err)
		require.NoError(t, sqlDB.Close())
	})
	orderID := "server-created-order"
	// Completed records exercise canonical validation and the settlement replay path.
	require.NoError(t, db.Create(&model.TopUp{UserId: 42, Amount: 100, Money: 100, TradeNo: paypalTradeNo(orderID, true), PaymentMethod: "paypal", PaymentProvider: model.PaymentProviderPayPal, Status: common.TopUpStatusSuccess}).Error)
	order := fmt.Sprintf(`{"id":%q,"status":"COMPLETED","purchase_units":[{"custom_id":"PPS-original-random-id","amount":{"currency_code":"USD","value":"100.00"},"payments":{"captures":[{"status":"COMPLETED","amount":{"currency_code":"USD","value":"100.00"}}]}}]}`, orderID)
	paypalHTTPClient = &http.Client{Transport: emailHTTPTransport(func(request *http.Request) (*http.Response, error) {
		body := order
		if request.URL.Path == "/v1/oauth2/token" {
			body = `{"access_token":"completion-token","expires_in":0}`
		} else {
			assert.Equal(t, http.MethodGet, request.Method)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	settings := operation_setting.PayPalSetting{Sandbox: true, Currency: "USD", ClientID: "completion", ClientSecret: "completion"}
	require.NoError(t, completePayPalOrder(context.Background(), settings, orderID, "127.0.0.1"))
	order = strings.ReplaceAll(order, "100.00", "99.00")
	require.EqualError(t, completePayPalOrder(context.Background(), settings, orderID, "127.0.0.1"), "payment amount mismatch")
	order = strings.ReplaceAll(order, "99.00", "100.00")
	order = strings.ReplaceAll(order, "USD", "CNY")
	require.EqualError(t, completePayPalOrder(context.Background(), settings, orderID, "127.0.0.1"), "payment amount mismatch")
}

func TestTopUpQuotaValidation(t *testing.T) {
	oldQuotaPerUnit := common.QuotaPerUnit
	oldDisplayType := operation_setting.GetGeneralSetting().QuotaDisplayType
	common.QuotaPerUnit = 500000
	t.Cleanup(func() {
		common.QuotaPerUnit = oldQuotaPerUnit
		operation_setting.GetGeneralSetting().QuotaDisplayType = oldDisplayType
	})

	testCases := []struct {
		name        string
		displayType string
		amount      int64
		wantQuota   int
		wantErr     bool
	}{
		{
			name:        "currency amount below limit",
			displayType: operation_setting.QuotaDisplayTypeUSD,
			amount:      4294,
			wantQuota:   2_147_000_000,
		},
		{
			name:        "currency amount above limit",
			displayType: operation_setting.QuotaDisplayTypeUSD,
			amount:      4295,
			wantQuota:   2_147_500_000,
		},
		{
			name:        "token amount preserves settlement truncation",
			displayType: operation_setting.QuotaDisplayTypeTokens,
			amount:      2_147_500_000,
			wantQuota:   2_147_500_000,
		},
		{
			name:        "token amount above legacy int32 range",
			displayType: operation_setting.QuotaDisplayTypeTokens,
			amount:      4_294_500_000,
			wantQuota:   4_294_500_000,
		},
	}

	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			operation_setting.GetGeneralSetting().QuotaDisplayType = tc.displayType
			quota, err := getTopUpQuota(tc.amount)
			if tc.wantErr {
				require.Error(t, err)
				return
			}
			require.NoError(t, err)
			assert.Equal(t, tc.wantQuota, quota)
		})
	}
}

func TestValidateTopUpQuotaReturnsMaximumAmount(t *testing.T) {
	oldQuotaPerUnit := common.QuotaPerUnit
	oldDisplayType := operation_setting.GetGeneralSetting().QuotaDisplayType
	common.QuotaPerUnit = 500000
	operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeUSD
	t.Cleanup(func() {
		common.QuotaPerUnit = oldQuotaPerUnit
		operation_setting.GetGeneralSetting().QuotaDisplayType = oldDisplayType
	})

	maxAmount := decimal.NewFromInt(common.MaxWalletQuota).
		Div(decimal.NewFromFloat(common.QuotaPerUnit)).
		Floor().IntPart()

	_, err := validateTopUpQuota(maxAmount)
	require.NoError(t, err)
	_, err = validateTopUpQuota(maxAmount + 1)
	require.EqualError(t, err, fmt.Sprintf("Top-up amount cannot exceed %d", maxAmount))
}

func TestRequestAmountRejectsTopUpThatCannotBeSettled(t *testing.T) {
	oldQuotaPerUnit := common.QuotaPerUnit
	oldDisplayType := operation_setting.GetGeneralSetting().QuotaDisplayType
	common.QuotaPerUnit = 500000
	operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeUSD
	t.Cleanup(func() {
		common.QuotaPerUnit = oldQuotaPerUnit
		operation_setting.GetGeneralSetting().QuotaDisplayType = oldDisplayType
	})

	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	maxAmount := decimal.NewFromInt(common.MaxWalletQuota).
		Div(decimal.NewFromFloat(common.QuotaPerUnit)).
		Floor().IntPart()
	ctx.Request = httptest.NewRequest(
		http.MethodPost,
		"/api/user/amount",
		strings.NewReader(fmt.Sprintf(`{"amount":%d}`, maxAmount+1)),
	)
	ctx.Request.Header.Set("Content-Type", "application/json")

	RequestAmount(ctx)

	assert.Equal(t, http.StatusOK, recorder.Code)
	assert.JSONEq(t, fmt.Sprintf(`{"message":"error","data":"Top-up amount cannot exceed %d","message_key":"Top-up amount cannot exceed {{max}}","message_params":{"max":%d}}`, maxAmount, maxAmount), recorder.Body.String())
}

func TestRequestAmountRejectsTopUpThatWouldOverflowWallet(t *testing.T) {
	oldQuotaPerUnit := common.QuotaPerUnit
	oldDisplayType := operation_setting.GetGeneralSetting().QuotaDisplayType
	oldDB := model.DB
	common.QuotaPerUnit = 500000
	operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeUSD

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.User{}))
	model.DB = db
	t.Cleanup(func() {
		common.QuotaPerUnit = oldQuotaPerUnit
		operation_setting.GetGeneralSetting().QuotaDisplayType = oldDisplayType
		model.DB = oldDB
		sqlDB, dbErr := db.DB()
		if dbErr == nil {
			require.NoError(t, sqlDB.Close())
		}
	})

	require.NoError(t, model.DB.Create(&model.User{
		Id:       42,
		Username: "topup_capacity_user",
		Quota:    common.MaxWalletQuota - 100_000,
		Status:   common.UserStatusEnabled,
	}).Error)

	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Set("id", 42)
	ctx.Request = httptest.NewRequest(
		http.MethodPost,
		"/api/user/amount",
		strings.NewReader(`{"amount":1}`),
	)
	ctx.Request.Header.Set("Content-Type", "application/json")

	RequestAmount(ctx)

	assert.Equal(t, http.StatusOK, recorder.Code)
	assert.JSONEq(t, `{"message":"error","data":"Top-up quota limit exceeded","message_key":"Top-up quota limit exceeded"}`, recorder.Body.String())
}

func TestValidateCreditedQuotaRejectsOverflow(t *testing.T) {
	_, err := validateCreditedQuota(decimal.NewFromInt(int64(common.MaxWalletQuota / 2)))
	require.NoError(t, err)
	_, err = validateCreditedQuota(decimal.Zero)
	require.EqualError(t, err, "Top-up quota must be greater than 0")
	_, err = validateCreditedQuota(decimal.NewFromInt(common.MaxWalletQuota + 1))
	require.EqualError(
		t,
		err,
		"Top-up quota exceeds the range the system can represent",
	)
}

func TestStripeCreditedQuotaIncludesGroupRatio(t *testing.T) {
	oldQuotaPerUnit := common.QuotaPerUnit
	oldTopupGroupRatio := common.TopupGroupRatio2JSONString()
	common.QuotaPerUnit = 500000
	require.NoError(t, common.UpdateTopupGroupRatioByJSONString(`{"vip":2}`))
	t.Cleanup(func() {
		common.QuotaPerUnit = oldQuotaPerUnit
		require.NoError(t, common.UpdateTopupGroupRatioByJSONString(oldTopupGroupRatio))
	})

	_, err := validateCreditedQuota(getStripeCreditedQuota(2147, "vip"))
	require.NoError(t, err)
	_, err = validateCreditedQuota(getStripeCreditedQuota(2148, "vip"))
	require.NoError(t, err)
	_, err = validateCreditedQuota(getStripeCreditedQuota(int64(common.MaxWalletQuota), "vip"))
	require.Error(t, err)

	require.NoError(t, common.UpdateTopupGroupRatioByJSONString(`{"free":0}`))
	assert.True(t, decimal.NewFromInt(500000).Equal(getStripeCreditedQuota(1, "free")))
}
