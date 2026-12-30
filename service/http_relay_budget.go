package service

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/relaykit/types"
)

type httpRelayBudgetKey struct{}

// HTTPRelayBudget is shared by the controller and every generation request
// dispatched through the HTTP adaptor, including provider continuation steps.
type HTTPRelayBudget struct {
	limit      int
	calls      *atomic.Int32
	bodies     []io.Closer
	bytes      int64
	retryAfter time.Time
}

func WithHTTPRelayBudget(ctx context.Context, limit int) (context.Context, *HTTPRelayBudget) {
	budget := &HTTPRelayBudget{limit: limit, calls: new(atomic.Int32)}
	return context.WithValue(ctx, httpRelayBudgetKey{}, budget), budget
}

// WithAttempt keeps response ownership local while sharing the real call counter.
func (b *HTTPRelayBudget) WithAttempt(ctx context.Context) (context.Context, *HTTPRelayBudget) {
	attempt := &HTTPRelayBudget{calls: b.calls}
	return context.WithValue(ctx, httpRelayBudgetKey{}, attempt), attempt
}

func HTTPRelayBudgetFromContext(ctx context.Context) *HTTPRelayBudget {
	budget, _ := ctx.Value(httpRelayBudgetKey{}).(*HTTPRelayBudget)
	return budget
}

func HTTPRelayBudgetFromRequest(req *http.Request) *HTTPRelayBudget {
	if req == nil {
		return nil
	}
	return HTTPRelayBudgetFromContext(req.Context())
}

func (b *HTTPRelayBudget) Calls() int { return int(b.calls.Load()) }

// CanAttempt applies the request's original limit across relay modes. An
// attempt can fail before making a call, or make several continuation calls.
func (b *HTTPRelayBudget) CanAttempt(attempts int) bool {
	return b.limit == 0 || attempts < b.limit && b.Calls() < b.limit
}

func (b *HTTPRelayBudget) StartCall(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	for {
		calls := b.calls.Load()
		if b.limit > 0 && int(calls) >= b.limit {
			return types.NewErrorWithStatusCode(errors.New("upstream call budget exhausted"),
				types.ErrorCodeChannelCandidatesExhausted, http.StatusServiceUnavailable, types.ErrOptionWithSkipRetry())
		}
		if b.calls.CompareAndSwap(calls, calls+1) {
			return nil
		}
	}
}

const maxRelayResponseBytes = 64 << 20
const maxRelayBufferedBytes = 256 << 20

var relayBufferedBytes atomic.Int64
var ErrHTTPRelayResponseLimit = errors.New("upstream response exceeds relay buffer limit")

// TrackResponse also gives the attempt a last-resort owner for bodies returned
// by an adaptor that exits before its response handler runs.
func (b *HTTPRelayBudget) TrackResponse(resp *http.Response, streaming bool) {
	if resp.Body == nil {
		return
	}
	b.retryAfter = time.Time{}
	if resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode == http.StatusServiceUnavailable {
		b.retryAfter = relayRetryAfter(resp.Header.Get("Retry-After"), time.Now())
	}
	body := &relayResponseBody{ReadCloser: resp.Body}
	if !streaming {
		body.budget = b
		if resp.StatusCode == http.StatusOK {
			body.call = RelayCallFromRequest(resp.Request)
		}
	}
	resp.Body = body
	b.bodies = append(b.bodies, body)
}

func (b *HTTPRelayBudget) FinishAttempt() time.Time {
	for _, body := range b.bodies {
		_ = body.Close()
	}
	clear(b.bodies)
	b.bodies = b.bodies[:0]
	relayBufferedBytes.Add(-b.bytes)
	b.bytes = 0
	retryAfter := b.retryAfter
	b.retryAfter = time.Time{}
	return retryAfter
}

// A winning non-stream attempt has already read and validated the complete
// response under the relay budget. Keep a normal reader for adaptors that
// stream or replace the body, and transfer the remaining bytes to JSON readers.
type validatedRelayBody struct{ *bytes.Buffer }

func NewValidatedRelayBody(data []byte) io.ReadCloser {
	return validatedRelayBody{bytes.NewBuffer(data)}
}

func (validatedRelayBody) Close() error { return nil }

func ReadRelayResponseBody(body io.Reader) ([]byte, error) {
	if buffered, ok := body.(validatedRelayBody); ok {
		return buffered.Next(buffered.Len()), nil
	}
	data, err := io.ReadAll(body)
	if upstream, ok := body.(*relayResponseBody); ok && err == nil && len(data) > 0 {
		upstream.call.OutputReady()
	}
	return data, err
}

type relayResponseBody struct {
	io.ReadCloser
	budget *HTTPRelayBudget
	call   *RelayCallTiming
	closed sync.Once
}

func (r *relayResponseBody) Close() (err error) {
	r.closed.Do(func() { err = r.ReadCloser.Close() })
	return err
}

func (r *relayResponseBody) Read(p []byte) (int, error) {
	if r.budget == nil {
		return r.ReadCloser.Read(p)
	}
	b := r.budget
	for {
		used := relayBufferedBytes.Load()
		size := min(int64(len(p)), maxRelayResponseBytes-b.bytes, maxRelayBufferedBytes-used)
		if size <= 0 {
			var extra [1]byte
			if n, err := r.ReadCloser.Read(extra[:]); n == 0 && err != nil {
				return 0, err
			}
			return 0, ErrHTTPRelayResponseLimit
		}
		if relayBufferedBytes.CompareAndSwap(used, used+size) {
			n, err := r.ReadCloser.Read(p[:size])
			relayBufferedBytes.Add(int64(n) - size)
			b.bytes += int64(n)
			return n, err
		}
	}
}

func relayRetryAfter(value string, now time.Time) time.Time {
	value = strings.TrimSpace(value)
	if seconds, err := strconv.ParseUint(value, 10, 64); err == nil {
		return now.Add(time.Duration(min(seconds, 300)) * time.Second)
	}
	if date, err := http.ParseTime(value); err == nil && date.After(now) {
		return now.Add(min(date.Sub(now), 5*time.Minute))
	}
	return time.Time{}
}
