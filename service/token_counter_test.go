package service

import (
	"testing"

	"github.com/MoeForge/moego/base64"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRealtimeAudioValidatedSampleCount(t *testing.T) {
	for _, tc := range []struct {
		format      string
		bytes       int
		wantSeconds float64
	}{
		{"pcm16", 48001, 1},
		{"g711_ulaw", 8000, 1},
		{"g711_alaw", 4000, 0.5},
		{"other", 8000, 1},
	} {
		raw := base64.StdEncoding.EncodeToString(make([]byte, tc.bytes))
		duration, err := parseAudio(raw[:7]+"\r\n"+raw[7:], tc.format)
		require.NoError(t, err)
		assert.Equal(t, tc.wantSeconds, duration)
	}
	for _, count := range []func(string, string) (int, error){CountAudioTokenInput, CountAudioTokenOutput} {
		for _, encoded := range []string{"AQ=", "AA==AA==", "AAAA!AAA"} {
			_, err := count(encoded, "pcm16")
			require.ErrorContains(t, err, "base64 decode error")
		}
	}
}
