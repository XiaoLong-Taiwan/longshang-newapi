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

func main() {
	const file = "o200k.bin"
	f, err := os.Create(file)
	if err != nil {
		panic(err)
	}
	defer os.Remove(file)
	w := bufio.NewWriter(f)
	enc := codec.NewO200kBase()
	for id := range uint(199998) {
		piece, err := enc.Decode([]uint{id})
		if err != nil || len(piece) == 0 || len(piece) > 255 {
			panic(fmt.Sprintf("unexpected o200k rank %d: %v", id, err))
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
	cmd := exec.Command("rustc", "--edition=2021", "--crate-type=staticlib", "-O", "-o", "libtokenkit.a", "count.rs")
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if err := cmd.Run(); err != nil {
		panic(err)
	}
}
