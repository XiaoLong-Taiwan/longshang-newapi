//go:build ignore

// Run in tokenkit/rust with go run build.go. Only the optional native build
// needs the Rust compiler. Generate ranks from the module's pinned Go codec.
package main

import (
	"bufio"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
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

func main() {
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
	// order as the Go estimator, independent of the Rust compiler version.
	classes := make([]byte, utf8.MaxRune+1)
	for r := range classes {
		classes[r] = byte(feature.Classify(rune(r)))
	}
	if err := os.WriteFile(filepath.Join(dir, "features.bin"), classes, 0o600); err != nil {
		panic(err)
	}
	archive := filepath.Join(dir, "libtokenkit.a")
	cmd := exec.Command("rustc", "--edition=2021", "--crate-type=staticlib", "-O", "-o", archive, "count.rs")
	cmd.Env = append(os.Environ(), "OUT_DIR="+dir)
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if err := cmd.Run(); err != nil {
		panic(err)
	}
	if err := os.Rename(archive, "libtokenkit.a"); err != nil {
		panic(err)
	}
}
