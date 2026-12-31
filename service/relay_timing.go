package service

import (
	"bytes"
	"context"
	"crypto/tls"
	"errors"
	"net/http"
	"net/http/httptrace"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/tidwall/gjson"
)

type relayTimingKey struct{}
type relayCallKey struct{}

// Offsets are microseconds since ingress. A missing phase was never reached.
// Only timings, counts, numeric channel IDs and fixed outcomes belong here.
type RelayTiming struct {
	mu            sync.Mutex
	start         time.Time
	Authenticated int64              `json:"auth,omitempty"`
	Selected      int64              `json:"selected,omitempty"`
	Metered       int64              `json:"metered,omitempty"`
	Prepared      int64              `json:"billing_ready,omitempty"`
	HedgeWinner   int64              `json:"hedge_winner,omitempty"`
	HedgeStopped  int64              `json:"hedge_stopped,omitempty"`
	HedgePermit   int64              `json:"hedge_permit,omitempty"`
	FirstWrite    int64              `json:"first_write,omitempty"`
	LastWrite     int64              `json:"last_write,omitempty"`
	Settlement    int64              `json:"settlement_end,omitempty"`
	Finished      int64              `json:"finished"`
	Status        int                `json:"status"`
	Canceled      string             `json:"cancel,omitempty"`
	Calls         int                `json:"calls"`
	Attempts      []*RelayCallTiming `json:"attempts,omitempty"`
}

type RelayCallTiming struct {
	trace        *RelayTiming
	Channel      int    `json:"channel"`
	Start        int64  `json:"start"`
	GetConn      int64  `json:"get_conn,omitempty"`
	GotConn      int64  `json:"got_conn,omitempty"`
	Reused       bool   `json:"reused"`
	DNSStart     int64  `json:"dns_start,omitempty"`
	DNSEnd       int64  `json:"dns_end,omitempty"`
	ConnectStart int64  `json:"connect_start,omitempty"`
	ConnectEnd   int64  `json:"connect_end,omitempty"`
	TLSStart     int64  `json:"tls_start,omitempty"`
	TLSEnd       int64  `json:"tls_end,omitempty"`
	Sent         int64  `json:"sent,omitempty"`
	FirstByte    int64  `json:"first_byte,omitempty"`
	Headers      int64  `json:"headers,omitempty"`
	Ready        int64  `json:"ready,omitempty"`
	Status       int    `json:"status,omitempty"`
	Protocol     int    `json:"http_major,omitempty"`
	Failure      string `json:"failure,omitempty"`
}

func WithRelayTiming(req *http.Request, start time.Time) (*http.Request, *RelayTiming) {
	if start.IsZero() {
		start = time.Now()
	}
	t := &RelayTiming{start: start}
	return req.WithContext(context.WithValue(req.Context(), relayTimingKey{}, t)), t
}

func RelayTimingFromRequest(req *http.Request) *RelayTiming {
	if req == nil {
		return nil
	}
	t, _ := req.Context().Value(relayTimingKey{}).(*RelayTiming)
	return t
}

func (t *RelayTiming) mark(field *int64) {
	t.mu.Lock()
	*field = time.Since(t.start).Microseconds()
	t.mu.Unlock()
}

func (t *RelayTiming) AuthDone() {
	if t != nil {
		t.mark(&t.Authenticated)
	}
}

func (t *RelayTiming) ChannelSelected() {
	if t != nil {
		t.mark(&t.Selected)
	}
}

func (t *RelayTiming) MeteringDone() {
	if t != nil {
		t.mark(&t.Metered)
	}
}

func (t *RelayTiming) BillingReady() {
	if t != nil {
		t.mark(&t.Prepared)
	}
}

// These offsets describe the last round with competing live candidates.
// Their differences isolate cancellation and writer handoff from provider time.
func (t *RelayTiming) HedgeWinnerSelected() {
	if t != nil {
		t.mark(&t.HedgeWinner)
	}
}

func (t *RelayTiming) HedgeContendersStopped() {
	if t != nil {
		t.mark(&t.HedgeStopped)
	}
}

func (t *RelayTiming) HedgeWinnerPermitted() {
	if t != nil {
		t.mark(&t.HedgePermit)
	}
}

func (t *RelayTiming) SettlementDone() {
	if t != nil {
		t.mark(&t.Settlement)
	}
}

// ObserveWrite runs only after a complete write. Comments and keepalives
// never count as the first delivery. The final [DONE] still counts as a write.
func (t *RelayTiming) ObserveWrite(data []byte, stream bool) {
	if len(data) == 0 {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	now := time.Since(t.start).Microseconds()
	t.LastWrite = now
	if t.FirstWrite != 0 {
		return
	}
	if stream {
		ping := false
		for line := range bytes.SplitSeq(data, []byte{'\n'}) {
			if len(bytes.TrimSpace(line)) == 0 {
				ping = false
				continue
			}
			if name, ok := bytes.CutPrefix(line, []byte("event:")); ok {
				ping = bytes.EqualFold(bytes.TrimSpace(name), []byte("ping"))
				continue
			}
			payload, ok := bytes.CutPrefix(line, []byte("data:"))
			payload = bytes.TrimSpace(payload)
			if ping || !ok || len(payload) == 0 || bytes.Equal(payload, []byte("[DONE]")) || bytes.EqualFold(payload, []byte("ping")) || gjson.GetBytes(payload, "type").Str == "ping" {
				continue
			}
			t.FirstWrite = now
			return
		}
		return
	}
	t.FirstWrite = now
}

// StartCall attaches a trace to this outbound request only. The same relay
// may hedge or retry indefinitely. Never retain an unbounded attempt list.
func (t *RelayTiming) StartCall(req *http.Request, channel int) (*http.Request, *RelayCallTiming) {
	t.mu.Lock()
	t.Calls++
	if len(t.Attempts) >= 16 {
		t.mu.Unlock()
		return req, nil
	}
	a := &RelayCallTiming{trace: t, Channel: channel, Start: time.Since(t.start).Microseconds()}
	t.Attempts = append(t.Attempts, a)
	t.mu.Unlock()
	// net/http can invoke callbacks concurrently, including after Do returns.
	hooks := &httptrace.ClientTrace{
		GetConn: func(string) { t.mark(&a.GetConn) },
		GotConn: func(info httptrace.GotConnInfo) {
			t.mu.Lock()
			a.GotConn, a.Reused = time.Since(t.start).Microseconds(), info.Reused
			t.mu.Unlock()
		},
		DNSStart:          func(httptrace.DNSStartInfo) { t.mark(&a.DNSStart) },
		DNSDone:           func(httptrace.DNSDoneInfo) { t.mark(&a.DNSEnd) },
		ConnectStart:      func(string, string) { t.mark(&a.ConnectStart) },
		ConnectDone:       func(string, string, error) { t.mark(&a.ConnectEnd) },
		TLSHandshakeStart: func() { t.mark(&a.TLSStart) },
		TLSHandshakeDone:  func(tls.ConnectionState, error) { t.mark(&a.TLSEnd) },
		WroteRequest: func(info httptrace.WroteRequestInfo) {
			if info.Err == nil {
				t.mark(&a.Sent)
			}
		},
		GotFirstResponseByte: func() { t.mark(&a.FirstByte) },
	}
	ctx := context.WithValue(req.Context(), relayCallKey{}, a)
	return req.WithContext(httptrace.WithClientTrace(ctx, hooks)), a
}

func RelayCallFromRequest(req *http.Request) *RelayCallTiming {
	if req == nil {
		return nil
	}
	a, _ := req.Context().Value(relayCallKey{}).(*RelayCallTiming)
	return a
}

func (a *RelayCallTiming) GotHeaders(resp *http.Response) {
	if a == nil || resp == nil {
		return
	}
	a.trace.mu.Lock()
	a.Headers = time.Since(a.trace.start).Microseconds()
	a.Status, a.Protocol = resp.StatusCode, resp.ProtoMajor
	a.trace.mu.Unlock()
}

func (a *RelayCallTiming) OutputReady() {
	if a != nil {
		a.trace.mark(&a.Ready)
	}
}

func relayCancellation(err error) string {
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		return "deadline"
	case errors.Is(err, context.Canceled):
		return "canceled"
	}
	return ""
}

func (a *RelayCallTiming) Failed(ctx context.Context, err error) {
	if a == nil || err == nil {
		return
	}
	reason := relayCancellation(ctx.Err())
	if reason == "" {
		reason = relayCancellation(err)
	}
	if reason == "" {
		reason = "upstream"
		var apiErr *types.NewAPIError
		if errors.As(err, &apiErr) && IsFirstStreamOutputTimeout(apiErr) {
			reason = "first_output_timeout"
		}
	}
	a.trace.mu.Lock()
	a.Failure = reason
	a.trace.mu.Unlock()
}

func (t *RelayTiming) Finish(ctx context.Context, status int) {
	t.mu.Lock()
	t.Finished = time.Since(t.start).Microseconds()
	t.Status = status
	t.Canceled = relayCancellation(ctx.Err())
	data, err := common.Marshal(t)
	t.mu.Unlock()
	if err == nil {
		logger.LogInfo(ctx, common.LogText("relay timing (us): %s", string(data)))
	}
}
