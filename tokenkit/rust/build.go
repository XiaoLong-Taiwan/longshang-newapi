//go:build ignore

// Run on the build host, even for cross-compiles. The target applies only
// to rustc, not to the Go program generating the vocabulary.
package main

import (
	"encoding/binary"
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
	// See Vocab::rank. All numbers are little-endian, including in archives
	// generated for a different target. Each entry packs the token length
	// into the top byte of its rank. Single bytes are always one token.
	const slots = 1 << 16
	if size > 1<<24 {
		panic("vocabulary rank exceeds 24 bits")
	}
	index := make([]byte, 4*(slots+slots+1))
	buckets := make([][]byte, slots)
	for id := range size {
		piece, err := enc.Decode([]uint{id})
		if err != nil || len(piece) == 0 || len(piece) > 255 {
			panic(fmt.Sprintf("unexpected %s rank %d: %v", enc.GetName(), id, err))
		}
		switch len(piece) {
		case 1:
			continue
		case 2:
			// Zero denotes a missing pair.
			pair := int(piece[0]) | int(piece[1])<<8
			binary.LittleEndian.PutUint32(index[pair*4:], uint32(id)+1)
			continue
		}
		// FNV-1a, folded to 16 bits. Rust compares the full token on lookup.
		h := uint32(2166136261)
		for i := range len(piece) {
			h = (h ^ uint32(piece[i])) * 16777619
		}
		slot := uint16(h ^ (h >> 16))
		bucket := binary.LittleEndian.AppendUint32(buckets[slot], uint32(id)|uint32(len(piece))<<24)
		buckets[slot] = append(bucket, piece...)
	}
	// The second table gives the start and end offsets of each bucket.
	for i, bucket := range buckets {
		binary.LittleEndian.PutUint32(index[4*(slots+i):], uint32(len(index)))
		index = append(index, bucket...)
	}
	binary.LittleEndian.PutUint32(index[8*slots:], uint32(len(index)))
	if err := os.WriteFile(file, index, 0o600); err != nil {
		panic(err)
	}
}

// splitClass encodes the character classes in native.go for rust/split.rs.
// Long s can case-fold inside a contraction. Marks are letters for run
// boundaries, but cl100k matches them as symbols in the actual pattern.
func splitClass(r rune) byte {
	switch {
	case r == 'ſ':
		return 0
	case unicode.IsMark(r):
		return 7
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
