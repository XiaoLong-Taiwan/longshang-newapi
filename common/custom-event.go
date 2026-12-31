// Copyright 2014 Manu Martinez-Almeida.  All rights reserved.
// Use of this source code is governed by a MIT style
// license that can be found in the LICENSE file.

package common

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
)

// Server-Sent Events
// W3C Working Draft 29 October 2009
// http://www.w3.org/TR/2009/WD-eventsource-20091029/

var writeContentType = []string{"text/event-stream"}
var noCache = []string{"no-cache"}

// CustomEvent does not synchronize writes to the response writer. Streaming
// callers must serialize event writes at the stream level.
type CustomEvent struct {
	Event string
	Id    string
	Retry uint
	Data  any
}

// ResponseWriter.Write consumes the bytes before returning. Only small
// frames get reusable storage, so large tool results cannot grow the pool.
type sseFrame [4096]byte

var sseFrames = sync.Pool{New: func() any { return new(sseFrame) }}

// WriteSSEData sends an optional event name, data and terminator together.
// The caller retains control of flushing and write deadlines.
func WriteSSEData(w http.ResponseWriter, name *string, payload string) error {
	CustomEvent{}.WriteContentType(w)
	size := len("data: ") + len(payload) + len("\n\n")
	if name != nil {
		size += len("event: \n") + len(*name)
	}
	var frame []byte
	var scratch *sseFrame
	if size <= len(sseFrame{}) {
		scratch = sseFrames.Get().(*sseFrame)
		frame = scratch[:0]
	} else {
		frame = make([]byte, 0, size)
	}
	if name != nil {
		frame = append(frame, "event: "...)
		frame = append(frame, strings.ReplaceAll(*name, "\r", `\r`)...)
		frame = append(frame, '\n')
	}
	start := len(frame)
	frame = append(frame, "data: "...)
	frame = append(frame, payload...)
	if mayContainEventError(frame[start:]) {
		frame = append(frame[:start], clientErrorLine(frame[start:])...)
	}
	frame = append(frame, '\n', '\n')
	err := writeEvent(w, frame)
	if scratch != nil {
		// Clear the original frame even if translation shortened or moved it.
		clear(scratch[:])
		sseFrames.Put(scratch)
	}
	return err
}

func writeEvent(w http.ResponseWriter, frame []byte) error {
	if bytes.IndexByte(frame, '\r') >= 0 {
		frame = bytes.ReplaceAll(frame, []byte{'\r'}, []byte(`\r`))
	}
	n, err := w.Write(frame)
	if err == nil && n != len(frame) {
		return io.ErrShortWrite
	}
	return err
}

func (r CustomEvent) Render(w http.ResponseWriter) error {
	data, ok := r.Data.(string)
	if !ok {
		data = fmt.Sprint(r.Data)
	}
	if payload, ok := strings.CutPrefix(data, "data: "); ok {
		return WriteSSEData(w, nil, payload)
	}
	r.WriteContentType(w)
	data = ClientErrorEvent(data)
	if strings.HasPrefix(data, "data") {
		data += "\n\n"
	}
	return writeEvent(w, []byte(data))
}

func (r CustomEvent) WriteContentType(w http.ResponseWriter) {
	header := w.Header()
	header["Content-Type"] = writeContentType

	if _, exist := header["Cache-Control"]; !exist {
		header["Cache-Control"] = noCache
	}
}
