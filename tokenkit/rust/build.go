//go:build ignore

// Run on the build host, even for cross-compiles. The target applies only
// to rustc, not to the Go program generating the vocabulary.
package main

import (
	"bufio"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"unicode"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/tokenkit/internal/feature"
	"github.com/tiktoken-go/tokenizer/codec"
)

func writeRanks(file string, enc *codec.Codec, size uint) {
	f, err := os.Create(file)
	if err != nil {
		panic(err)
	}
	w := bufio.NewWriter(f)
	for id := range size {
		piece, err := enc.Decode([]uint{id})
		if err != nil || len(piece) == 0 || len(piece) > 255 {
			panic(fmt.Sprintf("unexpected %s rank %d: %v", enc.GetName(), id, err))
		}
		if err = w.WriteByte(byte(len(piece))); err != nil {
			panic(err)
		}
		if _, err = w.WriteString(piece); err != nil {
			panic(err)
		}
	}
	if err = w.Flush(); err != nil {
		panic(err)
	}
	if err = f.Close(); err != nil {
		panic(err)
	}
}

// splitClass encodes the character classes in native.go for rust/split.rs.
// Marks and long s require the general regex (a mark can match an optional
// prefix and long s can case-fold inside a contraction).
func splitClass(r rune) byte {
	switch {
	case unicode.IsMark(r), r == 'ſ':
		return 0
	case unicode.Is(unicode.Lu, r), unicode.Is(unicode.Lt, r):
		return 1
	case unicode.Is(unicode.Ll, r):
		return 2
	case unicode.IsLetter(r):
		return 3
	case unicode.IsNumber(r):
		return 4
	case unicode.IsSpace(r):
		return 5
	default:
		return 6
	}
}

func main() {
	target := flag.String("target", "", "Rust target triple (defaults to the host)")
	flag.Parse()
	if *target == "" && runtime.GOOS == "windows" && runtime.GOARCH == "amd64" {
		// cgo uses MinGW, whereas rustup on Windows defaults to MSVC.
		*target = "x86_64-pc-windows-gnu"
	}
	compiler, err := exec.LookPath("rustc")
	if err != nil {
		fmt.Fprintln(os.Stderr, "tokenkit requires rustc on PATH to build its Rust library")
		os.Exit(1)
	}
	// Keep simultaneous builds isolated. Publish the archive only after
	// rustc succeeds, on the same filesystem as the destination.
	dir, err := os.MkdirTemp(".", ".build-")
	if err != nil {
		panic(err)
	}
	defer os.RemoveAll(dir)
	writeRanks(filepath.Join(dir, "o200k.bin"), codec.NewO200kBase(), 199998)
	writeRanks(filepath.Join(dir, "cl100k.bin"), codec.NewCl100kBase(), 100256)

	// Use the host Go version's Unicode data and the same classification
	// order for every target, independent of the Rust compiler version.
	// Share one table with the estimator without doubling the binary size.
	if feature.Count > 16 {
		panic("feature kinds must fit in the low nibble")
	}
	classes := make([]byte, utf8.MaxRune+1)
	for r := range classes {
		classes[r] = splitClass(rune(r))<<4 | byte(feature.Classify(rune(r)))
	}
	if err := os.WriteFile(filepath.Join(dir, "features.bin"), classes, 0o600); err != nil {
		panic(err)
	}
	archive := filepath.Join(dir, "libtokenkit.a")
	args := []string{"--edition=2021", "--crate-type=staticlib", "-O", "-o", archive}
	if *target != "" {
		args = append(args, "--target", *target)
	}
	cmd := exec.Command(compiler, append(args, "count.rs")...)
	cmd.Env = append(os.Environ(), "OUT_DIR="+dir)
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if err := cmd.Run(); err != nil {
		panic(err)
	}
	if err := os.Rename(archive, "libtokenkit.a"); err != nil {
		panic(err)
	}
}
