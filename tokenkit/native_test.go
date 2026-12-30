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
			got, ok := countNativePieces(tc.text)
			require.True(t, ok)
			assert.Equal(t, want, got)
			assert.Equal(t, want, Count("gpt-4o-mini", tc.text))
			assert.Equal(t, countRuns(cl100kBase(), tc.text), Count("ft:gpt-4-0613:org", tc.text))
		})
	}
}

func TestNativeFallback(t *testing.T) {
	for _, text := range []string{"hello", strings.Repeat("a", 4095) + "\xff", strings.Repeat("x", 1<<20+1)} {
		_, ok := nativeCount(text)
		assert.False(t, ok)
	}
}
