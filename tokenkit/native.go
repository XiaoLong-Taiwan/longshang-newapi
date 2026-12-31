//go:build rusttoken && cgo && linux && amd64

package tokenkit

/*
#cgo LDFLAGS: ${SRCDIR}/rust/libtokenkit.a -ldl -lpthread -lm
#cgo noescape tokenkit_estimate_v1
#include <stdint.h>
#include <stdbool.h>
#include <stddef.h>
int64_t tokenkit_count_v2(const uint8_t*, size_t, const uint32_t*, size_t, bool);
int64_t tokenkit_count_ascii_v1(const uint8_t*, size_t, size_t);
double tokenkit_estimate_v1(const uint8_t*, size_t, const double*, size_t);
*/
import "C"

import (
	"math"
	"os"
	"runtime"
	"sync"
	"unicode/utf8"
	"unsafe"

	"github.com/dlclark/regexp2/v2"
)

// Match the expressions and regexp2 options of tiktoken-go v0.8.1
// (codec/o200k_base.go and codec/cl100k_base.go).
const o200kPattern = `[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]*[\p{Ll}\p{Lm}\p{Lo}\p{M}]+(?i:'s|'t|'re|'ve|'m|'ll|'d)?|[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]+[\p{Ll}\p{Lm}\p{Lo}\p{M}]*(?i:'s|'t|'re|'ve|'m|'ll|'d)?|\p{N}{1,3}| ?[^\s\p{L}\p{N}]+[\r\n/]*|\s*[\r\n]+|\s+(?!\S)|\s+`
const cl100kPattern = `(?i:'s|'t|'re|'ve|'m|'ll|'d)|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}{1,3}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+`

var (
	// Read on first use so the host can load its .env before counting.
	nativeEnabled = sync.OnceValue(func() bool { return os.Getenv("TOKENKIT_RUST") == "1" })
	splitO200k    = sync.OnceValue(func() *regexp2.Regexp { return regexp2.MustCompile(o200kPattern, regexp2.None) })
	splitCl100k   = sync.OnceValue(func() *regexp2.Regexp { return regexp2.MustCompile(cl100kPattern, regexp2.None) })
	nativeSlots   = make(chan struct{}, runtime.GOMAXPROCS(0))
)

// Share the concurrency budget between exact counts and estimates.
func acquireNativeSlot(text string) bool {
	if len(text) < 4096 || len(text) > 1<<20 || !nativeEnabled() {
		return false
	}
	select {
	case nativeSlots <- struct{}{}:
		return true
	default:
		return false
	}
}

func nativeEstimate(text string, w weights) (float64, bool) {
	if !acquireNativeSlot(text) {
		return 0, false
	}
	defer func() { <-nativeSlots }()

	// Rust validates UTF-8 and borrows only scalar arrays for this call.
	n := C.tokenkit_estimate_v1(
		(*C.uint8_t)(unsafe.Pointer(unsafe.StringData(text))), C.size_t(len(text)),
		(*C.double)(unsafe.Pointer(&w[0])), C.size_t(len(w)),
	)
	// Zero is a real estimate for whitespace-only Gemini prompts.
	return float64(n), n >= 0 && n <= math.MaxInt32
}

func nativeCount(text string, cl100k bool) (int, bool) {
	if !acquireNativeSlot(text) {
		return 0, false
	}
	defer func() { <-nativeSlots }()
	if !utf8.ValidString(text) {
		return 0, false
	}
	if !cl100k {
		if n, ok := countNativeASCII(text); ok {
			return n, true
		}
	}
	return countNativePieces(text, cl100k)
}

// The ASCII path rejects inputs that require the Go tokenizer's Unicode,
// contraction, whitespace or long-run handling. Rust borrows text only for
// this call and never stores the input or piece offsets after it returns.
func countNativeASCII(text string) (int, bool) {
	n := C.tokenkit_count_ascii_v1((*C.uint8_t)(unsafe.Pointer(unsafe.StringData(text))), C.size_t(len(text)), maxRunBytes)
	if n <= 0 || n > C.int64_t(len(text)) {
		return 0, false
	}
	return int(n), true
}

func countNativePieces(text string, cl100k bool) (int, bool) {
	split := splitO200k
	if cl100k {
		split = splitCl100k
	}
	matcher := split()
	// Match in runes like the Go codec. Walk the matches once to convert
	// their ends to byte offsets, without building a Unicode lookup table.
	ends := make([]uint32, 0, len(text)/4)
	offset := 0
	for segment := range tokenRuns(text) {
		runes := []rune(segment)
		ascii := len(runes) == len(segment)
		// Bound match storage even for alternating letters and digits.
		// Resume at a complete match, with the full suffix for lookahead.
		for len(runes) > 0 {
			limit := min(4096, len(runes)/3+16)
			matches, err := matcher.FindAllRunesIndex(runes, limit)
			if err != nil || len(matches) == 0 {
				return 0, false
			}
			cursor := 0
			for _, span := range matches {
				if span[0] != cursor || span[1] <= cursor {
					return 0, false
				}
				if ascii {
					offset += span[1] - cursor
				} else {
					for _, r := range runes[cursor:span[1]] {
						offset += utf8.RuneLen(r)
					}
				}
				ends = append(ends, uint32(offset))
				cursor = span[1]
			}
			runes = runes[cursor:]
		}
	}
	if offset != len(text) || len(ends) == 0 {
		return 0, false
	}
	n := C.tokenkit_count_v2((*C.uint8_t)(unsafe.Pointer(unsafe.StringData(text))), C.size_t(len(text)), (*C.uint32_t)(unsafe.Pointer(unsafe.SliceData(ends))), C.size_t(len(ends)), C.bool(cl100k))
	if n < C.int64_t(len(ends)) || n > C.int64_t(len(text)) {
		return 0, false
	}
	return int(n), true
}
