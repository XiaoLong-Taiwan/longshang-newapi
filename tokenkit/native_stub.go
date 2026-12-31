//go:build !rusttoken || !cgo || !linux || !amd64

package tokenkit

func nativeEnabled() bool { return false }

func nativeCount(string, bool) (int, bool) { return 0, false }

func nativeEstimate(string, weights) (float64, bool) { return 0, false }
