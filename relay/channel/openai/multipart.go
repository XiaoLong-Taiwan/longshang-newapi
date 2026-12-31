package openai

import (
	"bytes"
	"io"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"sync"
)

// multipartPlan keeps the fields, boundaries and headers in wire order.
// File contents stay in the original parsed form until the transport reads
// them. The form remains owned by the request, including across retries.
type multipartPlan struct {
	headers   bytes.Buffer
	files     []multipartFile
	fileBytes int64
}

type multipartFile struct {
	offset int
	header *multipart.FileHeader
}

func (p *multipartPlan) addFile(w *multipart.Writer, field string, file *multipart.FileHeader, contentType string) error {
	h := make(textproto.MIMEHeader)
	h.Set("Content-Disposition", multipart.FileContentDisposition(field, file.Filename))
	h.Set("Content-Type", contentType)
	if _, err := w.CreatePart(h); err != nil {
		return err
	}
	p.files = append(p.files, multipartFile{offset: p.headers.Len(), header: file})
	p.fileBytes += file.Size
	return nil
}

// MultipartBody has one cursor per HTTP attempt. A replay can be read while
// an earlier transport is still writing or closing its own file.
type MultipartBody struct {
	plan          *multipartPlan
	mu            sync.Mutex
	index, offset int
	file          multipart.File
	closed        bool
}

func (b *MultipartBody) Size() int64 {
	return int64(b.plan.headers.Len()) + b.plan.fileBytes
}

func (b *MultipartBody) NewReader() (io.ReadCloser, error) {
	return &MultipartBody{plan: b.plan}, nil
}

func (b *MultipartBody) Read(dst []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.closed {
		return 0, http.ErrBodyReadAfterClose
	}
	if len(dst) == 0 {
		return 0, nil
	}
	for {
		end := b.plan.headers.Len()
		if b.index < len(b.plan.files) {
			end = b.plan.files[b.index].offset
		}
		if b.offset < end {
			n := copy(dst, b.plan.headers.Bytes()[b.offset:end])
			b.offset += n
			return n, nil
		}
		if b.index == len(b.plan.files) {
			return 0, io.EOF
		}
		if b.file == nil {
			file, err := b.plan.files[b.index].header.Open()
			if err != nil {
				return 0, err
			}
			b.file = file
		}
		n, err := b.file.Read(dst)
		if err != io.EOF {
			return n, err
		}
		_ = b.file.Close()
		b.file = nil
		b.index++
		if n > 0 {
			return n, nil
		}
	}
}

func (b *MultipartBody) Close() error {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.closed = true
	if b.file != nil {
		file := b.file
		b.file = nil
		return file.Close()
	}
	return nil
}
