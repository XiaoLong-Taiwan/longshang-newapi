package tokenkit

import (
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/tokenkit/internal/rust"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tiktoken-go/tokenizer/codec"
)

func TestNativeRouting(t *testing.T) {
	// The former opt-out must no longer disable Rust, even on short text.
	t.Setenv("TOKENKIT_RUST", "0")
	require.True(t, RustEnabled())
	for _, model := range []string{"gpt-4o", "gpt-4"} {
		assert.Equal(t, 1, Count(model, "hello"), model)
		assert.Equal(t, 2048, Count(model, strings.Repeat("a123", 1024)), model)
		// More than 1 MiB, without a newline or an artificial byte cut.
		assert.Equal(t, 349526, Count(model, strings.Repeat("123", 349526)), model)
	}
	assert.Equal(t, 1, Estimate("gemini-3-flash", strings.Repeat("a", 1<<20+1)))
	assert.Equal(t, 2, Count("claude-sonnet-5", "hello"))
	assert.Zero(t, EstimateFamily(FamilyOpenAI, ""))
}

// The pinned Go codec is a test oracle only. The gateway never links it.
func referenceCount(t *testing.T, enc *codec.Codec, text string) int {
	t.Helper()
	total := 0
	for part := range tokenRuns(text) {
		n, err := enc.Count(part)
		require.NoError(t, err)
		total += n
	}
	return total
}

func TestNativeCountPreservesGoBoundaries(t *testing.T) {
	modern, legacy := codec.NewO200kBase(), codec.NewCl100kBase()
	for _, tc := range []struct{ name, text string }{
		{"contractions", strings.Repeat("We're CAN'T they've \tI'll C'est déjà fait.\r\n", 105)},
		{"chat", "user\n" + strings.Repeat("ReadHTTPHeader2   API: 34567.  ", 180)},
		{"indent", strings.Repeat("if ok:\n    x = 1\n    \n    y = 2\n", 180)},
		{"multilingual", strings.Repeat("請查看下列資料，cafe\u0301 한국어 👩‍💻 中国語。 \r\n", 100)},
		{"tool", strings.Repeat("{\"name\":\"tool\",\"args\":[0,false]} <|endoftext|> 1234\n", 95)},
		{"letters", strings.Repeat("a", 1023) + " " + strings.Repeat("b", 1024) + " " + strings.Repeat("c", 1025)},
		{"repeated cuts", strings.Repeat("臺灣", 1220)},
		{"dense matches", strings.Repeat("a1", 2047) + "字\r\n    \n   end" + strings.Repeat("b2", 5200)},
		{"invalid UTF-8", "bad\xff\xfe\xe2\x80text" + strings.Repeat("\xff", 1025) + "測試"},
		{"binary", strings.Repeat("text\x00and 👨‍👩‍👧‍👦 ", 260)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, referenceCount(t, modern, tc.text), Count("gpt-4o-mini", tc.text))
			want := referenceCount(t, legacy, tc.text)
			assert.Equal(t, want, Count("ft:gpt-4-0613:org", tc.text))
			assert.Equal(t, want, Count("gpt-3.5-turbo", tc.text))
		})
	}
}

func TestNativeCountsMixedRunsInOnePiece(t *testing.T) {
	// Different run classes can still form a single tokenizer match.
	// Check both sides of the heap/tree threshold without splitting the match.
	for _, n := range []int{2048, 8192, 8193, 16385} {
		assert.Equal(t, n, Count("gpt-4o", strings.Repeat("/\n", n)))
	}
	for _, n := range []int{1024, 4096, 4097} {
		assert.Equal(t, 2*n, Count("gpt-4", strings.Repeat("!\ufe0f", n)))
	}
}

func TestNativeASCIIPreservesO200k(t *testing.T) {
	enc := codec.NewO200kBase()
	for _, text := range []string{
		"system\nReviewCode\nuser\n" + strings.Repeat("HTTPServer.StatusCode   x01 -30003  !B../, ", 128),
		"user\n{" + strings.Repeat("\"name\":\"get_weather\",\"args\":[24, false],", 128) + "\"end\":true}",
		strings.Repeat("1234567890", 512),
		"word " + strings.Repeat("X", 1024) + strings.Repeat(".", 1024) + strings.Repeat(" ", 1024) + "end  ",
	} {
		got, ok := rust.CountASCII(text, maxRunBytes)
		require.True(t, ok)
		assert.Equal(t, referenceCount(t, enc, text), got)
	}
	for _, text := range []string{"we'll", "user\n中", "a\n\nb", "a\r\nb", "a\tb", "a!\nb", "a \nb", "a\n b", strings.Repeat("a", 1025)} {
		_, ok := rust.CountASCII(text, maxRunBytes)
		assert.False(t, ok)
	}
}
