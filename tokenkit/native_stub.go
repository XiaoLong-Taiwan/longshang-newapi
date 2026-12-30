//go:build !rusttoken || !cgo || !linux || !amd64

package tokenkit

func nativeCount(string) (int, bool) { return 0, false }
