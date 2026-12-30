//go:build rusttoken && cgo && linux && amd64

package tokenkit

/*
#cgo LDFLAGS: ${SRCDIR}/rust/libtokenkit.a -ldl -lpthread -lm
#include <stdint.h>
#include <stddef.h>
int64_t tokenkit_count_v1(const uint8_t*, size_t, const uint32_t*, size_t);
*/
import "C"

import (
	"os"
	"runtime"
	"sync"
	"unicode/utf8"
	"unsafe"

	"github.com/dlclark/regexp2/v2"
)

// Use the same regexp2 expression and compiled matcher as tiktoken-go v0.8.1
// (codec/o200k_base.go). Rust must not re-split whitespace or special strings.
const o200kPattern = `[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]*[\p{Ll}\p{Lm}\p{Lo}\p{M}]+(?i:'s|'t|'re|'ve|'m|'ll|'d)?|[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]+[\p{Ll}\p{Lm}\p{Lo}\p{M}]*(?i:'s|'t|'re|'ve|'m|'ll|'d)?|\p{N}{1,3}| ?[^\s\p{L}\p{N}]+[\r\n/]*|\s*[\r\n]+|\s+(?!\S)|\s+`

var (
	// Read on first use so the host can load its .env before counting.
	nativeEnabled = sync.OnceValue(func() bool { return os.Getenv("TOKENKIT_RUST") == "1" })
	splitO200k    = sync.OnceValue(func() *regexp2.Regexp { return regexp2.MustCompile(o200kPattern, regexp2.None) })
	nativeSlots   = make(chan struct{}, runtime.GOMAXPROCS(0))
)

func nativeCount(text string) (int, bool) {
	// Bound the temporary index buffers and outstanding synchronous cgo calls.
	if len(text) < 4096 || len(text) > 1<<20 || !nativeEnabled() || !utf8.ValidString(text) {
		return 0, false
	}
	select {
	case nativeSlots <- struct{}{}:
		defer func() { <-nativeSlots }()
	default:
		return 0, false
	}
	return countNativePieces(text)
}

func countNativePieces(text string) (int, bool) {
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
			matches, err := splitO200k().FindAllRunesIndex(runes, limit)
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
	n := C.tokenkit_count_v1((*C.uint8_t)(unsafe.Pointer(unsafe.StringData(text))), C.size_t(len(text)), (*C.uint32_t)(unsafe.Pointer(unsafe.SliceData(ends))), C.size_t(len(ends)))
	if n < C.int64_t(len(ends)) || n > C.int64_t(len(text)) {
		return 0, false
	}
	return int(n), true
}
