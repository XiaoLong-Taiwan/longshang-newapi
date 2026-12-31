package tokenkit

import (
	"runtime"
	"sync"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/tokenkit/internal/rust"
	"github.com/dlclark/regexp2/v2"
)

// Match the expressions and regexp2 options of tiktoken-go v0.8.1
// (codec/o200k_base.go and codec/cl100k_base.go).
const o200kPattern = `[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]*[\p{Ll}\p{Lm}\p{Lo}\p{M}]+(?i:'s|'t|'re|'ve|'m|'ll|'d)?|[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]+[\p{Ll}\p{Lm}\p{Lo}\p{M}]*(?i:'s|'t|'re|'ve|'m|'ll|'d)?|\p{N}{1,3}| ?[^\s\p{L}\p{N}]+[\r\n/]*|\s*[\r\n]+|\s+(?!\S)|\s+`
const cl100kPattern = `(?i:'s|'t|'re|'ve|'m|'ll|'d)|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}{1,3}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+`

var (
	splitO200k  = sync.OnceValue(func() *regexp2.Regexp { return regexp2.MustCompile(o200kPattern, regexp2.None) })
	splitCl100k = sync.OnceValue(func() *regexp2.Regexp { return regexp2.MustCompile(cl100kPattern, regexp2.None) })
	// Bound simultaneous work, including pre-tokenization. When all slots
	// are in use the next caller waits instead of switching implementations.
	nativeSlots = make(chan struct{}, runtime.GOMAXPROCS(0))
)

func nativeEstimate(text string, w weights) float64 {
	nativeSlots <- struct{}{}
	defer func() { <-nativeSlots }()

	// A Go range loop consumes one byte per decoding error, even for
	// consecutive malformed bytes. Preserve that behavior before crossing FFI.
	if !utf8.ValidString(text) {
		text = string([]rune(text))
	}
	return rust.Estimate(text, w)
}

func nativeCount(text string, cl100k bool) int {
	nativeSlots <- struct{}{}
	defer func() { <-nativeSlots }()

	split := splitO200k
	if cl100k {
		split = splitCl100k
	} else if n, ok := rust.CountASCII(text, maxRunBytes); ok {
		return n
	}

	// The general pre-tokenizer supplies cuts only. Rust always performs BPE.
	matcher := split()
	ends := make([]uintptr, 0, min(4096, len(text)/4+1))
	total, lastCount := 0, 0
	var last string
	for segment := range tokenRuns(text) {
		// Adjacent cuts of long runs often coincide. Reuse the Rust result
		// only within this request, never across callers.
		if segment == last {
			total += lastCount
			continue
		}
		last = segment
		lastCount = 0
		runes := []rune(segment)
		// Cut before normalizing so byte-based run boundaries stay stable.
		if !utf8.ValidString(segment) {
			segment = string(runes)
		}
		ascii := len(runes) == len(segment)
		for len(runes) > 0 {
			// Match against the full suffix for lookahead. Submit only complete
			// matches, bounding offset storage even for multi-megabyte inputs.
			limit := min(4096, len(runes)/3+16)
			matches, err := matcher.FindAllRunesIndex(runes, limit)
			if err != nil || len(matches) == 0 {
				panic("tokenkit: text pre-tokenization failed")
			}
			ends = ends[:0]
			cursor, offset := 0, 0
			for _, span := range matches {
				if span[0] != cursor || span[1] <= cursor {
					panic("tokenkit: invalid pre-tokenization boundary")
				}
				if ascii {
					offset = span[1]
				} else {
					for _, r := range runes[cursor:span[1]] {
						offset += utf8.RuneLen(r)
					}
				}
				ends = append(ends, uintptr(offset))
				cursor = span[1]
			}
			lastCount += rust.CountPieces(segment[:offset], ends, cl100k)
			segment = segment[offset:]
			runes = runes[cursor:]
		}
		total += lastCount
	}
	return total
}
