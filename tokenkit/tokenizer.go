package tokenkit

import (
	"iter"
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"

	"github.com/tiktoken-go/tokenizer"
	"github.com/tiktoken-go/tokenizer/codec"
)

var (
	o200kBase  = sync.OnceValue(func() tokenizer.Codec { return codec.NewO200kBase() })
	cl100kBase = sync.OnceValue(func() tokenizer.Codec { return codec.NewCl100kBase() })
)

// maxRunBytes bounds a run of letters, whitespace, or symbols passed to the
// encoder in one piece. BPE cost grows with the square of a pre-tokenized
// piece: 100,000 Chinese characters without punctuation take about 20 s in one
// piece. Cutting longer runs keeps counting linear; ordinary text has no such
// runs, and a cut changes the count only inside the run (under 0.5% for CJK).
const maxRunBytes = 1024

// RustEnabled reports whether this build can use Rust for eligible long
// texts and TOKENKIT_RUST was set to 1 when first checked.
func RustEnabled() bool {
	return nativeEnabled()
}

// Count returns the token count of text for model. GPT and o-series models
// are counted with their tiktoken encoding; other models use Estimate.
func Count(model, text string) int {
	if text == "" {
		return 0
	}
	model = strings.ToLower(model)
	if ModelFamily(model) != FamilyOpenAI {
		return Estimate(model, text)
	}
	cl100k := usesCl100k(model)
	if n, ok := nativeCount(text, cl100k); ok {
		return n
	}
	if cl100k {
		return countRuns(cl100kBase(), text)
	}
	return countRuns(o200kBase(), text)
}

func countRuns(encoder tokenizer.Codec, text string) int {
	total := 0
	var last string
	var n int
	for segment := range tokenRuns(text) {
		// Adjacent cuts of long padding and repeated text often coincide.
		// Never cache client text outside this call.
		if segment != last {
			n, _ = encoder.Count(segment)
			last = segment
		}
		total += n
	}
	return total
}

// tokenRuns defines the exact same BPE cut points for both implementations.
func tokenRuns(text string) iter.Seq[string] {
	return func(yield func(string) bool) {
		start := 0
		class, runStart := runNone, 0
		for i, r := range text {
			next := runClassOf(r)
			if next != class {
				class, runStart = next, i
				continue
			}
			if next != runNumber && i-runStart >= maxRunBytes {
				if !yield(text[start:i]) {
					return
				}
				start, runStart = i, i
			}
		}
		yield(text[start:])
	}
}

type runClass int

const (
	runNone runClass = iota
	runLetter
	runNumber
	runSpace
	runSymbol
)

// runClassOf groups runes the way tiktoken's pre-tokenizer joins them into
// pieces. Digits are split into groups of three by the encoder itself.
func runClassOf(r rune) runClass {
	if r < utf8.RuneSelf {
		switch {
		case 'a' <= r && r <= 'z' || 'A' <= r && r <= 'Z':
			return runLetter
		case '0' <= r && r <= '9':
			return runNumber
		case r == ' ' || '\t' <= r && r <= '\r':
			return runSpace
		default:
			return runSymbol
		}
	}
	switch {
	case unicode.IsLetter(r) || unicode.IsMark(r):
		return runLetter
	case unicode.IsNumber(r):
		return runNumber
	case unicode.IsSpace(r):
		return runSpace
	default:
		return runSymbol
	}
}

// usesCl100k reports whether an OpenAI model predates o200k_base: GPT-4 (but
// not GPT-4o, GPT-4.1, or GPT-4.5) and GPT-3.5. Every later model, including
// GPT-5, GPT-6, and the o-series, uses o200k_base.
func usesCl100k(model string) bool {
	// A provider path is not part of the model's encoding name.
	if i := strings.LastIndexByte(model, '/'); i >= 0 {
		model = model[i+1:]
	}
	model = strings.TrimPrefix(model, "ft:")
	return model == "gpt-4" || strings.HasPrefix(model, "gpt-4-") ||
		strings.HasPrefix(model, "gpt-3.5") || strings.HasPrefix(model, "gpt-35")
}
