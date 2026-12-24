package controller

import (
	"encoding/hex"
	"errors"
	"net"
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

// registrationPairHash combines the server-resolved IP with the browser's
// fingerprint. Older clients use their user agent as a compatibility fallback.
func registrationPairHash(c *gin.Context) (string, error) {
	if c.Request == nil {
		return "", errors.New("registration request is missing")
	}
	fingerprint := strings.TrimSpace(c.GetHeader("X-Device-Fingerprint"))
	if len(fingerprint) > 256 {
		return "", common.NewMessage("Invalid parameters")
	}
	if fingerprint == "" {
		fingerprint = c.Request.UserAgent()
	}
	ip := net.ParseIP(c.ClientIP())
	if ip == nil {
		return "", common.NewMessage("Invalid parameters")
	}
	return hex.EncodeToString(common.Sha256Raw([]byte("registration/v1/" + ip.String() + "/" + fingerprint))), nil
}

func writeRegistrationLimitError(c *gin.Context, err error) bool {
	if !errors.Is(err, model.ErrRegistrationLimit) {
		return false
	}
	c.Header("Retry-After", "604800")
	common.ApiErrorStatus(c, http.StatusTooManyRequests, common.NewMessage("This IP address and device have reached the registration limit. Try again after seven days."))
	return true
}
