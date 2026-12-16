package web

import _ "embed"

// TraditionalChineseMessages is shared with client-facing management API errors.
//
//go:embed src/i18n/locales/zh-TW.json
var TraditionalChineseMessages []byte
