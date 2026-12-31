package service

import (
	"fmt"
	"strings"

	"github.com/MoeForge/moego/base64"
)

func parseAudio(audioBase64 string, format string) (duration float64, err error) {
	// Realtime audio billing needs only the validated byte count.
	decodedLen, err := base64.StdEncoding.ValidateString(audioBase64)
	if err != nil {
		return 0, fmt.Errorf("base64 decode error: %v", err)
	}

	if format == "pcm16" {
		// Keep only complete 16-bit samples, as in the original PCM decoder.
		return float64(decodedLen/2) / 24000, nil
	}
	// G.711 and the existing unknown-format fallback use 8-bit samples.
	return float64(decodedLen) / 8000, nil
}

func DecodeBase64AudioData(audioBase64 string) (string, error) {
	// 检查并移除 data:audio/xxx;base64, 前缀
	idx := strings.Index(audioBase64, ",")
	if idx != -1 {
		audioBase64 = audioBase64[idx+1:]
	}

	// 校验 Base64 数据
	_, err := base64.StdEncoding.ValidateString(audioBase64)
	if err != nil {
		return "", fmt.Errorf("base64 decode error: %v", err)
	}

	return audioBase64, nil
}
