package helper

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/bytedance/gopkg/util/gopool"

	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
)

const (
	InitialScannerBufferSize    = 64 << 10  // 64KB (64*1024)
	DefaultMaxScannerBufferSize = 128 << 20 // 64MB (64*1024*1024) default SSE buffer size
	DefaultPingInterval         = 10 * time.Second
	// streamWriteTimeout bounds a write blocked on a client that stopped
	// reading so the unconditional wg.Wait() in cleanup can always finish.
	// Without it, a connected client with a full TCP buffer (no server
	// WriteTimeout) could hang the handler forever. StreamWriteBudget adds the
	// time a client reading at streamMinClientRate needs for the data.
	streamWriteTimeout  = 30 * time.Second
	streamMinClientRate = 8 << 10 // bytes per second
	// maxNonEventText bounds what is kept of upstream text sent outside SSE
	// events in a stream that carries none.
	maxNonEventText = 2 << 10
)

// StreamReadErrorBeforeOutput lets an adaptor report a failure before finalizing a stream.
func StreamReadErrorBeforeOutput(c *gin.Context, info *relaycommon.RelayInfo) *types.NewAPIError {
	status := info.StreamStatus
	if status == nil || c.Request.Context().Err() != nil || StreamResponseStarted(c) ||
		status.ResponseOutcome() != string(relaycommon.ResponseOutcomeUnknown) {
		return nil
	}
	switch status.EndReason {
	case relaycommon.StreamEndReasonScannerErr:
		return types.NewErrorWithStatusCode(status.EndError, types.ErrorCodeFirstStreamOutputMissing, http.StatusBadGateway)
	case relaycommon.StreamEndReasonTimeout:
		return types.NewErrorWithStatusCode(context.DeadlineExceeded, types.ErrorCodeChannelResponseTimeExceeded, http.StatusGatewayTimeout)
	case relaycommon.StreamEndReasonEOF:
		// A rejected streaming request can receive a plain JSON error.
		// Only inspect complete JSON when there were no data events.
		if status.EndedWithoutEvent() && service.HTTPRelayBudgetFromRequest(c.Request) != nil {
			if text := status.NonEventText(); gjson.Valid(text) {
				return service.HTTPRelayPayloadError("", text)
			}
		}
	}
	return nil
}

// SSEJSONData joins a JSON event spanning multiple data lines. Complete
// single-line frames are accepted immediately for compatible providers that
// omit the blank separator between frames.
type SSEJSONData struct {
	pending strings.Builder
}

func (s *SSEJSONData) Data(line string) (string, bool) {
	if value, ok := strings.CutPrefix(line, "data:"); ok {
		value = strings.TrimSpace(value)
		if s.pending.Len() > 0 {
			s.pending.WriteByte('\n')
			s.pending.WriteString(value)
			if gjson.Valid(s.pending.String()) || s.pending.Len() >= getScannerBufferSize() {
				data := s.pending.String()
				s.pending.Reset()
				return data, true
			}
			return "", true
		}
		if (strings.HasPrefix(value, "{") || strings.HasPrefix(value, "[")) && value != "[DONE]" && !gjson.Valid(value) {
			s.pending.WriteString(value)
			return "", true
		}
		return value, true
	}
	if line == "" && s.pending.Len() > 0 {
		data := s.pending.String()
		s.pending.Reset()
		return data, true
	}
	return "", false
}

// HTTPStreamFailure keeps the adaptor's terminal semantics and reports
// incomplete transport separately from provider-declared terminal outcomes.
func HTTPStreamFailure(c *gin.Context, info *relaycommon.RelayInfo) *types.NewAPIError {
	if service.HTTPRelayBudgetFromRequest(c.Request) == nil || info.StreamStatus == nil || info.PerformanceBusinessRejection {
		return nil
	}
	outcome := info.StreamStatus.OutcomeSnapshot()
	if (outcome.Response == relaycommon.ResponseOutcomeCompleted || outcome.Response == relaycommon.ResponseOutcomeIncomplete) &&
		!outcome.HasErrors && info.StreamStatus.IsNormalEnd() {
		return nil
	}
	if outcome.EndReason == relaycommon.StreamEndReasonTimeout {
		return types.NewErrorWithStatusCode(context.DeadlineExceeded, types.ErrorCodeChannelResponseTimeExceeded, http.StatusGatewayTimeout)
	}
	if outcome.EndReason == relaycommon.StreamEndReasonEOF && info.StreamStatus.EndedWithoutEvent() {
		if err := StreamReadErrorBeforeOutput(c, info); err != nil {
			return err
		}
	}
	if outcome.HasErrors || (outcome.ExpectsTerminal && outcome.Response == relaycommon.ResponseOutcomeUnknown) ||
		!info.StreamStatus.IsNormalEnd() || outcome.Response == relaycommon.ResponseOutcomeFailed || outcome.Response == relaycommon.ResponseOutcomeCancelled {
		return types.NewErrorWithStatusCode(errors.New("upstream stream did not complete"), types.ErrorCodeFirstStreamOutputMissing, http.StatusBadGateway)
	}
	return nil
}

func getScannerBufferSize() int {
	if constant.StreamScannerMaxBufferMB > 0 {
		return constant.StreamScannerMaxBufferMB << 20
	}
	return DefaultMaxScannerBufferSize
}

// NewStreamScanner shares relay scanner configuration. Callers buffering bounded
// task state may additionally cap a line without increasing the configured limit.
func NewStreamScanner(reader io.Reader, maxBytes ...int) *bufio.Scanner {
	limit := getScannerBufferSize()
	if len(maxBytes) > 0 && maxBytes[0] > 0 {
		limit = min(limit, maxBytes[0])
	}
	scanner := bufio.NewScanner(reader)
	scanner.Buffer(make([]byte, min(InitialScannerBufferSize, limit)), limit)
	return scanner
}

func copyCodexSSEHeaders(c *gin.Context, resp *http.Response) {
	if c == nil || c.Writer == nil || resp == nil {
		return
	}
	// codex
	for _, name := range []string{"X-Reasoning-Included", "X-Codex-Turn-State"} {
		values := resp.Header.Values(name)
		if service.IsConnectionHeader(resp.Header, name) || !service.ShouldCopyUpstreamHeader(c, name, values) {
			continue
		}
		for _, value := range values {
			if value != "" {
				c.Writer.Header().Add(name, value)
			}
		}
	}
}

// StreamWriteBudget gives the writes of one stream a deadline of
// streamWriteTimeout past the time a client reading at streamMinClientRate
// needs for everything written so far. A fixed deadline per write cut slow
// clients off in the middle of a multi-megabyte image event, and the timeout
// looked like a client disconnect. The budget carries over between writes
// because the kernel can still hold megabytes of earlier writes and wakes a
// blocked writer only after a large part of them drains. A client that stops
// reading is still cut off once the budget runs out. Callers serialize writes.
type StreamWriteBudget struct {
	drainBy time.Time
}

// Deadline returns the write deadline for n more bytes written at now.
func (b *StreamWriteBudget) Deadline(now time.Time, n int) time.Time {
	if b.drainBy.Before(now) {
		b.drainBy = now
	}
	b.drainBy = b.drainBy.Add(time.Duration(n) * time.Second / streamMinClientRate)
	return b.drainBy.Add(streamWriteTimeout)
}

// streamResponseWriter sets the connection write deadline from its budget
// before every write. Writers that don't support deadlines (e.g. httptest
// recorders) are silently ignored.
type streamResponseWriter struct {
	gin.ResponseWriter
	budget StreamWriteBudget
}

func (w *streamResponseWriter) Write(p []byte) (int, error) {
	_ = http.NewResponseController(w.ResponseWriter).SetWriteDeadline(w.budget.Deadline(time.Now(), len(p)))
	return w.ResponseWriter.Write(p)
}

func (w *streamResponseWriter) WriteString(s string) (int, error) {
	_ = http.NewResponseController(w.ResponseWriter).SetWriteDeadline(w.budget.Deadline(time.Now(), len(s)))
	return w.ResponseWriter.WriteString(s)
}

// Unwrap lets http.ResponseController reach the connection.
func (w *streamResponseWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}

// StreamScannerOption customizes StreamScannerHandler behavior.
type StreamScannerOption func(*streamScannerConfig)

type streamScannerConfig struct {
	isFirstResponse func(data string) bool
}

func streamCancellationEndReason(received, receivedBefore int, deadline, now time.Time) (relaycommon.StreamEndReason, error) {
	if received == receivedBefore && !now.Before(deadline) {
		return relaycommon.StreamEndReasonTimeout, context.DeadlineExceeded
	}
	return relaycommon.StreamEndReasonClientGone, context.Canceled
}

// WithFirstResponsePredicate delays info.SetFirstResponseTime until a
// non-[DONE] SSE data frame satisfies pred. A nil predicate preserves the
// default behavior of recording the first non-[DONE] data frame.
func WithFirstResponsePredicate(pred func(data string) bool) StreamScannerOption {
	return func(cfg *streamScannerConfig) {
		cfg.isFirstResponse = pred
	}
}

func StreamScannerHandler(c *gin.Context, resp *http.Response, info *relaycommon.RelayInfo, dataHandler func(data string, sr *StreamResult), opts ...StreamScannerOption) {

	if resp == nil || dataHandler == nil {
		return
	}

	var cfg streamScannerConfig
	for _, opt := range opts {
		if opt != nil {
			opt(&cfg)
		}
	}

	// Finish the request keepalive before changing headers. The scanner owns
	// subsequent ping and data writes through its shared write mutex.
	if writer := keepAliveWriter(c); writer != nil {
		writer.stop()
	}

	// 无条件新建 StreamStatus
	info.StreamStatus = relaycommon.NewStreamStatus()
	// Text the upstream sends outside SSE events before its first event, such
	// as a JSON error body returned with status 200, explains a stream that
	// never produces one. Only the scanner goroutine writes it, and it is read
	// after that goroutine has exited.
	receivedBefore := info.ReceivedResponseCount
	var received atomic.Int64
	var nonEventText strings.Builder
	managed := service.HTTPRelayBudgetFromRequest(c.Request) != nil

	ctx, cancel := context.WithCancel(context.Background())

	streamingTimeout := time.Duration(constant.StreamingTimeout) * time.Second
	streamDeadline := time.Now().Add(streamingTimeout)

	var (
		stopChan    = make(chan bool, 3) // 增加缓冲区避免阻塞
		scanner     = NewStreamScanner(resp.Body)
		ticker      = time.NewTicker(streamingTimeout)
		pingTicker  *time.Ticker
		writeMutex  sync.Mutex     // Mutex to protect concurrent writes
		wg          sync.WaitGroup // 用于等待所有 goroutine 退出
		cleanupOnce sync.Once
		stopOnce    sync.Once
	)

	stop := func() {
		stopOnce.Do(func() {
			close(stopChan)
		})
	}

	generalSettings := operation_setting.GetGeneralSetting()
	pingEnabled := generalSettings.PingIntervalEnabled && !info.DisablePing
	pingInterval := time.Duration(generalSettings.PingIntervalSeconds) * time.Second
	if pingInterval <= 0 {
		pingInterval = DefaultPingInterval
	}

	if pingEnabled {
		pingTicker = time.NewTicker(pingInterval)
	}

	logger.LogDebug(c, "relay timeout seconds: %d", common.RelayTimeout)
	logger.LogDebug(c, "relay max idle conns: %d", common.RelayMaxIdleConns)
	logger.LogDebug(c, "relay max idle conns per host: %d", common.RelayMaxIdleConnsPerHost)
	logger.LogDebug(c, "streaming timeout seconds: %d", int64(streamingTimeout.Seconds()))
	logger.LogDebug(c, "ping interval seconds: %d", int64(pingInterval.Seconds()))

	cleanup := func() {
		cleanupOnce.Do(func() {
			cancel()
			stop()
			if resp.Body != nil {
				_ = resp.Body.Close()
			}

			ticker.Stop()
			if pingTicker != nil {
				pingTicker.Stop()
			}

			wg.Wait()
		})
	}
	// Ensure gin.Context is not returned to Gin's pool while any stream goroutine can still use it.
	defer cleanup()

	scanner.Split(bufio.ScanLines)
	copyCodexSSEHeaders(c, resp)
	SetEventStreamHeaders(c)

	ctx = context.WithValue(ctx, "stop_chan", stopChan)

	// Handle ping data sending with improved error handling
	if pingEnabled && pingTicker != nil {
		wg.Add(1)
		gopool.Go(func() {
			defer func() {
				if r := recover(); r != nil {
					logger.LogError(c, common.LogText("ping goroutine panic: %v", r))
					info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonPanic, fmt.Errorf("ping panic: %v", r))
					stop()
				}
				logger.LogDebug(c, "ping goroutine exited")
				wg.Done()
			}()

			// 添加超时保护，防止 goroutine 无限运行
			maxPingDuration := 30 * time.Minute // 最大 ping 持续时间
			pingTimeout := time.NewTimer(maxPingDuration)
			defer pingTimeout.Stop()

			for {
				select {
				case <-pingTicker.C:
					var err error
					func() {
						writeMutex.Lock()
						defer writeMutex.Unlock()
						if managed && !StreamResponseStarted(c) {
							if writer := keepAliveWriter(c); writer != nil {
								err = writer.ping()
								return
							}
						}
						err = PingData(c)
					}()
					if err != nil {
						logger.LogError(c, common.LogText("ping data error: %s", err.Error()))
						info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonPingFail, err)
						return
					}
					logger.LogDebug(c, "ping data sent")
				case <-ctx.Done():
					return
				case <-stopChan:
					return
				case <-c.Request.Context().Done():
					// 监听客户端断开连接
					return
				case <-pingTimeout.C:
					logger.LogError(c, common.LogText("ping goroutine max duration reached"))
					return
				}
			}
		})
	}

	dataChan := make(chan string, 10)
	sr := newStreamResult(info.StreamStatus)

	wg.Add(1)
	gopool.Go(func() {
		defer func() {
			if r := recover(); r != nil {
				logger.LogError(c, common.LogText("data handler goroutine panic: %v", r))
				info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonPanic, fmt.Errorf("handler panic: %v", r))
			}
			stop()
			wg.Done()
		}()
		for data := range dataChan {
			sr.reset()
			func() {
				writeMutex.Lock()
				defer writeMutex.Unlock()
				dataHandler(data, sr)
			}()
			if sr.IsStopped() {
				return
			}
		}
	})

	// Scanner goroutine with improved error handling
	wg.Add(1)
	common.RelayCtxGo(ctx, func() {
		defer func() {
			close(dataChan)
			if r := recover(); r != nil {
				logger.LogError(c, common.LogText("scanner goroutine panic: %v", r))
				info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonPanic, fmt.Errorf("scanner panic: %v", r))
			}
			stop()
			logger.LogDebug(c, "scanner goroutine exited")
			wg.Done()
		}()

		var fragments SSEJSONData
		for scanner.Scan() {
			// 检查是否需要停止
			select {
			case <-stopChan:
				return
			case <-ctx.Done():
				return
			default:
			}

			ticker.Reset(streamingTimeout)
			line := scanner.Text()
			logger.LogDebug(c, "stream scanner data: %s", line)

			var data string
			var hasDataPrefix bool
			if managed {
				data, hasDataPrefix = fragments.Data(line)
				if !hasDataPrefix {
					data = line
				}
			} else {
				data, hasDataPrefix = strings.CutPrefix(line, "data:")
			}
			data = strings.TrimSpace(data)
			if !hasDataPrefix && data != "[DONE]" {
				field, _, _ := strings.Cut(data, ":")
				sseField := field == "" || field == "event" || field == "id" || field == "retry"
				if received.Load() == 0 && !sseField && nonEventText.Len() < maxNonEventText {
					if nonEventText.Len() > 0 {
						nonEventText.WriteByte('\n')
					}
					nonEventText.WriteString(data[:min(len(data), maxNonEventText-nonEventText.Len())])
				}
				continue
			}
			if data == "" {
				continue
			}
			if data != "[DONE]" {
				if info.IsFirstResponsePending() && (cfg.isFirstResponse == nil || cfg.isFirstResponse(data)) {
					info.SetFirstResponseTime()
				}
				received.Add(1)

				select {
				case dataChan <- data:
				case <-ctx.Done():
					return
				case <-stopChan:
					return
				}
			} else {
				info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonDone, nil)
				logger.LogDebug(c, "received [DONE], stopping scanner")
				return
			}
		}

		// Closing the upstream body is part of stopping the scanner. Its EOF or
		// read error must not replace the actual stop reason or add a false error.
		if ctx.Err() != nil {
			return
		}
		if err := scanner.Err(); err != nil {
			if err != io.EOF {
				logger.LogError(c, common.LogText("scanner error: %s", err.Error()))
				info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonScannerErr, err)
			}
		}
		info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonEOF, nil)
	})

	// 主循环等待完成或超时
	select {
	case <-ticker.C:
		info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonTimeout, context.DeadlineExceeded)
	case <-stopChan:
		// EndReason already set by the goroutine that triggered stopChan
	case <-c.Request.Context().Done():
		// A client cancellation racing the no-output deadline must remain a
		// timeout. Reverse proxies and SDKs commonly cancel their request just
		// after the gateway's first-output budget expires, and classifying that
		// race as client_gone hides the retryable upstream failure.
		reason, reasonErr := streamCancellationEndReason(int(received.Load()), 0, streamDeadline, time.Now())
		if reason == relaycommon.StreamEndReasonClientGone {
			// 客户端断开：立即 cleanup 关闭上游 resp.Body，解除 scanner 阻塞并让上游停止生成，
			// 避免为已放弃的请求继续消费上游 token。
			reasonErr = c.Request.Context().Err()
		}
		info.StreamStatus.SetEndReason(reason, reasonErr)
	}

	cleanup()
	info.ReceivedResponseCount = receivedBefore + int(received.Load())
	if info.ReceivedResponseCount == receivedBefore {
		info.StreamStatus.MarkNoEvent(strings.ToValidUTF8(nonEventText.String(), ""), c.Writer.Size())
	}
	// All stream goroutines have joined. Done from a successfully delivered
	// protocol completion can now correct a cancellation that won while its
	// callback was still running. Bare EOF and failed writes never qualify.
	clientErr := c.Request.Context().Err()
	if sr.done && info.StreamStatus.ResponseOutcome() == string(relaycommon.ResponseOutcomeCompleted) &&
		info.StreamStatus.EndReason == relaycommon.StreamEndReasonClientGone &&
		errors.Is(info.StreamStatus.EndError, context.Canceled) && !info.StreamStatus.HasErrors() {
		info.StreamStatus.EndReason = relaycommon.StreamEndReasonDone
		info.StreamStatus.EndError = nil
	} else if clientErr != nil {
		reason, reasonErr := streamCancellationEndReason(info.ReceivedResponseCount, receivedBefore, streamDeadline, time.Now())
		if reason == relaycommon.StreamEndReasonTimeout {
			info.StreamStatus.EndReason = reason
			info.StreamStatus.EndError = reasonErr
		} else if info.StreamStatus.EndReason == relaycommon.StreamEndReasonScannerErr ||
			info.StreamStatus.EndReason == relaycommon.StreamEndReasonEOF {
			info.StreamStatus.EndReason = relaycommon.StreamEndReasonClientGone
			info.StreamStatus.EndError = clientErr
		}
	}
	if info.StreamStatus.EndReason == relaycommon.StreamEndReasonClientGone {
		logger.LogInfo(c, common.LogText("stream client disconnected: %s, received=%d", info.StreamStatus.Summary(), info.ReceivedResponseCount))
	} else if info.StreamStatus.IsNormalEnd() && !info.StreamStatus.HasErrors() {
		logger.LogInfo(c, common.LogText("stream ended: %s", info.StreamStatus.Summary()))
	} else {
		logger.LogError(c, common.LogText("stream ended: %s, received=%d", info.StreamStatus.Summary(), info.ReceivedResponseCount))
	}
}
