// Package rust links the required TokenKit library. Keeping the bridge in
// its own cgo-only package makes unsupported builds fail at import time.
package rust

/*
#cgo LDFLAGS: ${SRCDIR}/../../rust/libtokenkit.a
#cgo linux LDFLAGS: -ldl -lpthread -lm
#cgo darwin LDFLAGS: -framework Security -framework CoreFoundation -liconv -lSystem
#cgo windows LDFLAGS: -lws2_32 -luserenv -lbcrypt -lntdll -ladvapi32 -lkernel32 -luser32 -ldbghelp -lsynchronization
#cgo nocallback tokenkit_estimate_v2
#cgo nocallback tokenkit_count_direct_v1
#cgo nocallback tokenkit_count_v3
#cgo noescape tokenkit_estimate_v2
#cgo noescape tokenkit_count_direct_v1
#cgo noescape tokenkit_count_v3
#include <stdint.h>
#include <stdbool.h>
#include <stddef.h>
int64_t tokenkit_count_v3(const uint8_t*, size_t, const size_t*, size_t, bool);
int64_t tokenkit_count_direct_v1(const uint8_t*, size_t, size_t, bool);
double tokenkit_estimate_v2(const uint8_t*, size_t, const double*, size_t);
*/
import "C"

import (
	"math"
	"unsafe"

	"github.com/QuantumNous/new-api/tokenkit/internal/feature"
)

// All three calls borrow Go buffers synchronously. An invalid result means
// the engine violated its contract. Never report it as a zero token charge.
func Estimate(text string, weights [feature.Count]float64) float64 {
	n := C.tokenkit_estimate_v2(
		(*C.uint8_t)(unsafe.Pointer(unsafe.StringData(text))), C.size_t(len(text)),
		(*C.double)(unsafe.Pointer(&weights[0])), C.size_t(len(weights)),
	)
	// Zero is valid for whitespace-only Gemini prompts.
	if !(n >= 0 && n < C.double(math.MaxInt)) {
		panic("tokenkit: invalid Rust token estimate")
	}
	return float64(n)
}

// CountDirect returns false only when general pre-tokenization is required.
func CountDirect(text string, maxRun int, cl100k bool) (int, bool) {
	n := C.tokenkit_count_direct_v1((*C.uint8_t)(unsafe.Pointer(unsafe.StringData(text))), C.size_t(len(text)), C.size_t(maxRun), C.bool(cl100k))
	if n < 0 || n > C.int64_t(len(text)) {
		panic("tokenkit: invalid direct Rust count")
	}
	return int(n), n != 0
}

// CountPieces counts one batch of complete matches with relative byte offsets.
func CountPieces(text string, ends []uintptr, cl100k bool) int {
	n := C.tokenkit_count_v3(
		(*C.uint8_t)(unsafe.Pointer(unsafe.StringData(text))), C.size_t(len(text)),
		(*C.size_t)(unsafe.Pointer(unsafe.SliceData(ends))), C.size_t(len(ends)), C.bool(cl100k),
	)
	if n < C.int64_t(len(ends)) || n > C.int64_t(len(text)) {
		panic("tokenkit: invalid Rust BPE count")
	}
	return int(n)
}
