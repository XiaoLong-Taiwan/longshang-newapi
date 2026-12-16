package middleware

import (
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
)

// clientErrorWriter translates complete JSON responses at the client boundary.
// SSE data frames and WebSocket messages use their own presentation boundaries.
type clientErrorWriter struct {
	gin.ResponseWriter
}

// ClientErrors must run after compression middleware so it receives JSON
// before the response is compressed.
func ClientErrors() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Writer = &clientErrorWriter{ResponseWriter: c.Writer}
		c.Next()
	}
}

func (w *clientErrorWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *clientErrorWriter) Write(data []byte) (int, error) {
	contentType := w.Header().Get("Content-Type")
	var translated []byte
	switch {
	case strings.Contains(contentType, "json"):
		translated = common.ClientErrorJSON(data, w.Status())
	case strings.HasPrefix(contentType, "text/event-stream"):
		var events strings.Builder
		for line := range strings.SplitAfterSeq(string(data), "\n") {
			events.WriteString(common.ClientErrorEvent(line))
		}
		translated = []byte(events.String())
	case w.Status() >= http.StatusBadRequest && strings.HasPrefix(contentType, "text/plain"):
		translated = []byte(common.TranslateClientError(string(data), "", w.Status()))
	default:
		return w.ResponseWriter.Write(data)
	}
	if len(translated) != len(data) {
		w.Header().Del("Content-Length")
	}
	n, err := w.ResponseWriter.Write(translated)
	if err != nil {
		return min(n, len(data)), err
	}
	return len(data), nil
}

func (w *clientErrorWriter) WriteString(data string) (int, error) {
	return w.Write([]byte(data))
}
