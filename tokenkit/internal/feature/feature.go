// Package feature defines the classes used to generate Rust's Unicode table.
package feature

import (
	"strings"
	"unicode"
)

type Kind uint8

const (
	Word   Kind = iota // Each run of letters outside CJK
	Number             // Each run of numbers
	CJK
	Symbol
	MathSymbol
	URLDelim
	AtSign
	Emoji
	Newline // Newline or tab
	Space   // All other whitespace
	Count
)

// Classify preserves precedence for overlapping classes such as superscripts.
func Classify(r rune) Kind {
	switch {
	case r == '\n' || r == '\t':
		return Newline
	case unicode.IsSpace(r):
		return Space
	case isCJK(r):
		return CJK
	case isEmoji(r):
		return Emoji
	case unicode.IsLetter(r):
		return Word
	case unicode.IsNumber(r):
		return Number
	case isMathSymbol(r):
		return MathSymbol
	case r == '@':
		return AtSign
	case isURLDelim(r):
		return URLDelim
	default:
		return Symbol
	}
}

func isCJK(r rune) bool {
	return unicode.Is(unicode.Han, r) ||
		(r >= 0x3040 && r <= 0x30FF) || // Japanese kana
		(r >= 0xAC00 && r <= 0xD7A3) // Korean Hangul syllables
}

func isEmoji(r rune) bool {
	return (r >= 0x1F300 && r <= 0x1F9FF) || // pictographs, emoticons, supplemental symbols
		(r >= 0x2600 && r <= 0x26FF) || // miscellaneous symbols
		(r >= 0x2700 && r <= 0x27BF) || // dingbats
		(r >= 0x1FA00 && r <= 0x1FAFF) // symbols and pictographs extended-A
}

func isMathSymbol(r rune) bool {
	if strings.ContainsRune("∑∫∂√∞≤≥≠≈±×÷∈∉∋∌⊂⊃⊆⊇∪∩∧∨¬∀∃∄∅∆∇∝∟∠∡∢°′″‴⁺⁻⁼⁽⁾ⁿ₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎²³¹⁴⁵⁶⁷⁸⁹⁰", r) {
		return true
	}
	return (r >= 0x2200 && r <= 0x22FF) || // mathematical operators
		(r >= 0x2A00 && r <= 0x2AFF) || // supplemental mathematical operators
		(r >= 0x1D400 && r <= 0x1D7FF) // mathematical alphanumeric symbols
}

func isURLDelim(r rune) bool {
	return strings.ContainsRune("/:?&=;#%", r)
}
