//go:build rusttoken && cgo && linux && amd64

package tokenkit

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestNativeCountPreservesGoBoundaries(t *testing.T) {
	enc := o200kBase()
	for _, tc := range []struct{ name, text string }{
		{"contractions", strings.Repeat("We're CAN'T they've \tI'll C'est déjà fait.\r\n", 105)},
		{"chat", "user\n" + strings.Repeat("ReadHTTPHeader2   API: 34567.  ", 180)},
		{"indent", strings.Repeat("if ok:\n    x = 1\n    \n    y = 2\n", 180)},
		{"multilingual", strings.Repeat("請查看下列資料，cafe\u0301 한국어 👩‍💻 中国語。 \r\n", 100)},
		{"tool", strings.Repeat("{\"name\":\"tool\",\"args\":[0,false]} <|endoftext|> 1234\n", 95)},
		{"letters", strings.Repeat("a", 1023) + " " + strings.Repeat("b", 1024) + " " + strings.Repeat("c", 1025)},
		{"repeated cuts", strings.Repeat("臺灣", 1220)},
		{"dense matches", strings.Repeat("a1", 2047) + "字\r\n    \n   end" + strings.Repeat("b2", 5200)},
		{"binary", strings.Repeat("text\x00and 👨‍👩‍👧‍👦 ", 260)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			want := countRuns(enc, tc.text)
			got, ok := countNativePieces(tc.text, false)
			require.True(t, ok)
			assert.Equal(t, want, got)
			assert.Equal(t, want, Count("gpt-4o-mini", tc.text))
			legacy := countRuns(cl100kBase(), tc.text)
			got, ok = countNativePieces(tc.text, true)
			require.True(t, ok)
			assert.Equal(t, legacy, got)
			assert.Equal(t, legacy, Count("ft:gpt-4-0613:org", tc.text))
			assert.Equal(t, legacy, Count("gpt-3.5-turbo", tc.text))
		})
	}
}

func TestNativeASCIIPreservesO200k(t *testing.T) {
	for _, text := range []string{
		"system\nReviewCode\nuser\n" + strings.Repeat("HTTPServer.StatusCode   x01 -30003  !B../, ", 128),
		"user\n{" + strings.Repeat("\"name\":\"get_weather\",\"args\":[24, false],", 128) + "\"end\":true}",
		strings.Repeat("1234567890", 512),
		"word " + strings.Repeat("X", 1024) + strings.Repeat(".", 1024) + strings.Repeat(" ", 1024) + "end  ",
	} {
		got, ok := countNativeASCII(text)
		require.True(t, ok)
		assert.Equal(t, countRuns(o200kBase(), text), got)
	}
	for _, text := range []string{"we'll", "user\n中", "a\n\nb", "a\r\nb", "a\tb", "a!\nb", "a \nb", "a\n b", strings.Repeat("a", 1025)} {
		_, ok := countNativeASCII(text)
		assert.False(t, ok)
	}
}

func TestNativeFallback(t *testing.T) {
	for _, text := range []string{"hello", strings.Repeat("a", 4095) + "\xff", strings.Repeat("x", 1<<20+1)} {
		for _, cl100k := range []bool{false, true} {
			_, ok := nativeCount(text, cl100k)
			assert.False(t, ok)
		}
	}
}
