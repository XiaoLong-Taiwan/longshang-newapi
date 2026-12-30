package middleware

import (
	"io"
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

// clientErrorWriter translates complete JSON responses at the client boundary.
// SSE data frames and WebSocket messages use their own presentation boundaries.
type clientErrorWriter struct {
	gin.ResponseWriter
	timing *service.RelayTiming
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
		translated = common.ClientErrorEvents(data)
	case w.Status() >= http.StatusBadRequest && strings.HasPrefix(contentType, "text/plain"):
		translated = []byte(common.TranslateClientError(string(data), "", w.Status()))
	default:
		translated = data
	}
	if len(translated) != len(data) {
		w.Header().Del("Content-Length")
	}
	n, err := w.ResponseWriter.Write(translated)
	if err == nil && n != len(translated) {
		err = io.ErrShortWrite
	}
	if err != nil {
		return min(n, len(data)), err
	}
	if w.timing != nil {
		w.timing.ObserveWrite(translated, strings.HasPrefix(contentType, "text/event-stream"))
	}
	return len(data), nil
}

func (w *clientErrorWriter) WriteString(data string) (int, error) {
	return w.Write([]byte(data))
}
