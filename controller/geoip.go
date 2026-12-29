package controller

import (
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/geoip"
	"github.com/gin-gonic/gin"
)

const geoIPProviderOption = "GeoIPProvider"

func LookupGeoIP(c *gin.Context) {
	var request struct {
		IP               string `json:"ip"`
		ExpectedProvider string `json:"expected_provider"`
	}
	body := http.MaxBytesReader(c.Writer, c.Request.Body, 1024)
	if err := common.DecodeJsonBody(body, &request); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}

	common.OptionMapRWMutex.RLock()
	provider := common.OptionMap[geoIPProviderOption]
	common.OptionMapRWMutex.RUnlock()

	// A setting change may still be propagating between nodes. The caller can
	// require a match, but cannot override this node's configured provider.
	if request.ExpectedProvider != "" && request.ExpectedProvider != geoip.EffectiveProvider(provider) {
		common.ApiErrorStatus(c, http.StatusConflict, common.NewMessage("The selected GeoIP source is not active yet. Please try again."))
		return
	}

	result, err := geoip.Lookup(c.Request.Context(), provider, request.IP)
	if err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	common.ApiSuccess(c, result)
}
