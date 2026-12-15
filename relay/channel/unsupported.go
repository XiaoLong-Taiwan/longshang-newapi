package channel

import (
	"fmt"
	"net/http"

	"github.com/QuantumNous/new-api/relaykit/types"
)

// UnsupportedOperation classifies missing provider conversions consistently.
func UnsupportedOperation(operation string) *types.NewAPIError {
	return types.NewErrorWithStatusCode(
		fmt.Errorf("the selected provider does not support %s", operation),
		types.ErrorCode("unsupported_operation"),
		http.StatusNotImplemented,
		types.ErrOptionWithSkipRetry(),
	)
}
