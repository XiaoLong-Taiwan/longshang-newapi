package tokenkit

import (
	"context"
	"iter"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Preserve the original byte-based cuts for long runs of letters, spaces,
// or symbols, so switching engines does not change token counts.
const maxRunBytes = 1024

// Count returns the token count of text for model. GPT and o-series models
// are counted with their tiktoken encoding; other models use Estimate.
func Count(model, text string) int {
	n, _ := CountContext(context.Background(), model, text)
	return n
}

// CountContext is Count with cancelable admission. A started native call
// runs to completion so partial counts never reach the caller.
func CountContext(ctx context.Context, model, text string) (int, error) {
	if text == "" {
		return 0, ctx.Err()
	}
	model = strings.ToLower(model)
	if family := lowerModelFamily(model); family != FamilyOpenAI {
		return estimateContext(ctx, family, text)
	}
	cl100k := usesCl100k(model)
	op := operationO200k
	if cl100k {
		op = operationCl100k
	}
	job, err := workers.acquire(ctx, op, len(text))
	if err != nil {
		return 0, err
	}
	defer job.release()
	return nativeCount(text, cl100k, job.meter), nil
}

// tokenRuns preserves the original run boundaries before pre-tokenization.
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
