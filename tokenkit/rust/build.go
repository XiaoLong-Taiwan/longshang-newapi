//go:build ignore

// Run in tokenkit/rust with go run build.go. Only the optional native build
// needs the Rust compiler. Generate ranks from the module's pinned Go codec.
package main

import (
	"bufio"
	"fmt"
	"os"
	"os/exec"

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
	defer os.Remove("o200k.bin")
	defer os.Remove("cl100k.bin")
	writeRanks("o200k.bin", codec.NewO200kBase(), 199998)
	writeRanks("cl100k.bin", codec.NewCl100kBase(), 100256)
	cmd := exec.Command("rustc", "--edition=2021", "--crate-type=staticlib", "-O", "-o", "libtokenkit.a", "count.rs")
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if err := cmd.Run(); err != nil {
		panic(err)
	}
}
