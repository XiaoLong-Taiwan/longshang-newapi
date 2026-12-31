package tokenkit

import (
	"context"
	"math/bits"
	"runtime"
	"sync/atomic"
	"time"

	"golang.org/x/sync/semaphore"
)

const (
	operationO200k = iota
	operationCl100k
	operationEstimate

	largeInput = 1 << 20
)

// NativeSnapshot reports process-wide capacity and cumulative activity. The
// large-input budget limits simultaneous work, not the size of a single prompt.
type NativeSnapshot struct {
	Slots              int            `json:"slots"`
	Running            int            `json:"running"`
	Waiting            int64          `json:"waiting"`
	LargeBudgetBytes   int64          `json:"large_budget_bytes"`
	LargeReservedBytes int64          `json:"large_reserved_bytes"`
	Buckets            []NativeBucket `json:"buckets"`
}

// NativeBucket contains aggregates only. No client identifiers, text, or
// unbounded model names are collected. General counts use Go cuts and Rust BPE.
type NativeBucket struct {
	Operation string        `json:"operation"`
	Size      string        `json:"size"`
	General   uint64        `json:"general"`
	Canceled  uint64        `json:"canceled"`
	Queue     NativeTimings `json:"queue"`
	Execution NativeTimings `json:"execution"`
}

// NativeTimings reports histogram upper bounds in microseconds. Queue samples
// include only calls that encountered contention, including canceled waits.
type NativeTimings struct {
	Count uint64 `json:"count"`
	P95Us uint64 `json:"p95_us"`
	P99Us uint64 `json:"p99_us"`
}

type durations [32]atomic.Uint64

func (d *durations) observe(elapsed time.Duration) {
	d[min(bits.Len64(uint64(elapsed.Microseconds())), len(d)-1)].Add(1)
}

func (d *durations) snapshot() NativeTimings {
	var result NativeTimings
	var cumulative [len(d)]uint64
	for i := range d {
		result.Count += d[i].Load()
		cumulative[i] = result.Count
	}
	if result.Count > 0 {
		for i, n := range cumulative {
			if result.P95Us == 0 && n >= result.Count-result.Count/20 {
				result.P95Us = 1 << i
			}
			if n >= result.Count-result.Count/100 {
				result.P99Us = 1 << i
				break
			}
		}
	}
	return result
}

type nativeMeter struct {
	general, canceled atomic.Uint64
	queue, execution  durations
}

type nativeQueue struct {
	slots             chan struct{}
	large             *semaphore.Weighted
	budget            int64
	reserved, waiting atomic.Int64
	meters            [3][3]nativeMeter
}

func newNativeQueue(slots int) *nativeQueue {
	// Charge at least 4 MiB per large input. This leaves one CPU slot for
	// ordinary requests on multicore machines. Cap the aggregate input budget
	// at 16 MiB since regex and BPE scratch can be several times input size.
	budget := int64(min(4, max(1, slots-1))) * (4 << 20)
	return &nativeQueue{slots: make(chan struct{}, slots), large: semaphore.NewWeighted(budget), budget: budget}
}

var workers = newNativeQueue(runtime.GOMAXPROCS(0))

// NativeStats snapshots the three bounded size groups for each engine.
func NativeStats() NativeSnapshot {
	q := workers
	s := NativeSnapshot{
		Slots: cap(q.slots), Running: len(q.slots), Waiting: q.waiting.Load(),
		LargeBudgetBytes: q.budget, LargeReservedBytes: q.reserved.Load(),
		Buckets: make([]NativeBucket, 0, 9),
	}
	for i, operation := range [...]string{"o200k", "cl100k", "estimate"} {
		for j, size := range [...]string{"lt_4k", "4k_to_1m", "gte_1m"} {
			m := &q.meters[i][j]
			s.Buckets = append(s.Buckets, NativeBucket{Operation: operation, Size: size,
				General: m.general.Load(), Canceled: m.canceled.Load(), Queue: m.queue.snapshot(), Execution: m.execution.snapshot()})
		}
	}
	return s
}

type nativeJob struct {
	q      *nativeQueue
	meter  *nativeMeter
	weight int64
	start  time.Time
}

func (q *nativeQueue) acquire(ctx context.Context, op, bytes int) (nativeJob, error) {
	size := 0
	var weight int64
	switch {
	case bytes >= largeInput:
		size = 2
		weight = min(q.budget, max(4<<20, int64(bytes)))
	case bytes >= 4096:
		size = 1
	}
	meter := &q.meters[op][size]
	if err := ctx.Err(); err != nil {
		meter.canceled.Add(1)
		return nativeJob{}, err
	}
	// Acquire memory before CPU so queued large inputs never occupy slots.
	reserved := weight == 0 || q.large.TryAcquire(weight)
	if reserved {
		if weight != 0 {
			// Reserved input bytes include jobs waiting for a CPU slot.
			q.reserved.Add(weight)
		}
		select {
		case q.slots <- struct{}{}:
			return nativeJob{q, meter, weight, time.Now()}, nil
		default:
		}
	}
	start := time.Now()
	q.waiting.Add(1)
	defer func() {
		q.waiting.Add(-1)
		meter.queue.observe(time.Since(start))
	}()
	if !reserved {
		if err := q.large.Acquire(ctx, weight); err != nil {
			meter.canceled.Add(1)
			return nativeJob{}, err
		}
		q.reserved.Add(weight)
	}
	select {
	case q.slots <- struct{}{}:
		if err := ctx.Err(); err == nil {
			return nativeJob{q, meter, weight, time.Now()}, nil
		}
		<-q.slots
	case <-ctx.Done():
	}
	if weight != 0 {
		q.reserved.Add(-weight)
		q.large.Release(weight)
	}
	meter.canceled.Add(1)
	return nativeJob{}, ctx.Err()
}

func (j nativeJob) release() {
	j.meter.execution.observe(time.Since(j.start))
	<-j.q.slots
	if j.weight != 0 {
		j.q.reserved.Add(-j.weight)
		j.q.large.Release(j.weight)
	}
}
