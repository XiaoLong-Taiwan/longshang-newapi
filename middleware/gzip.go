package middleware

import (
	"bufio"
	"compress/gzip"
	"io"
	"net/http"
	"sync"

	"github.com/QuantumNous/new-api/constant"
	"github.com/andybalholm/brotli"
	"github.com/gin-gonic/gin"
	"github.com/klauspost/compress/zstd"
)

// Bound idle decoders across all routes. A burst may create more decoders,
// but must not keep a large window for every concurrent request afterwards.
var (
	idleGzip   = make(chan *gzipDecoder, 8)
	idleBrotli = make(chan *brotli.Reader, 2)
	idleZstd   = make(chan zstdDecoder, 2)
)

type gzipDecoder struct {
	gzip.Reader
	input bufio.Reader
}

type zstdDecoder struct {
	*zstd.Decoder
	limit int64
}

type decodedBody struct {
	source    io.ReadCloser
	mu        sync.Mutex
	reader    io.Reader
	closeOnce sync.Once
	closeErr  error
}

func (b *decodedBody) Read(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.reader == nil {
		return 0, http.ErrBodyReadAfterClose
	}
	return b.reader.Read(p)
}

func (b *decodedBody) Close() error {
	b.closeOnce.Do(func() {
		// Unblock an outstanding Read before waiting for exclusive access.
		b.closeErr = b.source.Close()
		b.mu.Lock()
		reader := b.reader
		b.reader = nil
		b.mu.Unlock()
		switch d := reader.(type) {
		case *gzipDecoder:
			_ = d.Close()
			// The flate reader only holds the input adapter, never the request.
			d.input.Reset(nil)
			select {
			case idleGzip <- d:
			default:
			}
		case *brotli.Reader:
			_ = d.Reset(nil)
			select {
			case idleBrotli <- d:
			default:
			}
		case zstdDecoder:
			if d.Reset(nil) == nil {
				select {
				case idleZstd <- d:
					return
				default:
				}
			}
			d.Close()
		}
	})
	return b.closeErr
}

func DecompressRequestMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.Request.Body == nil || c.Request.Method == http.MethodGet {
			c.Next()
			return
		}
		maxMB := constant.MaxRequestBodyMB
		if maxMB <= 0 {
			maxMB = 32
		}
		maxBytes := int64(maxMB) << 20
		src := c.Request.Body
		var reader io.Reader
		var err error
		switch c.GetHeader("Content-Encoding") {
		case "gzip":
			var d *gzipDecoder
			select {
			case d = <-idleGzip:
			default:
				d = new(gzipDecoder)
			}
			d.input.Reset(src)
			err = d.Reset(&d.input)
			reader = d
		case "br":
			select {
			case d := <-idleBrotli:
				err = d.Reset(src)
				reader = d
			default:
				reader = brotli.NewReader(src)
			}
		case "zstd":
			var d zstdDecoder
			select {
			case d = <-idleZstd:
				if d.limit != maxBytes {
					d.Close()
					d.Decoder = nil
				}
			default:
			}
			if d.Decoder == nil {
				// Cap both the frame window and memory before any output exists.
				// Synchronous decoding avoids reading a rejected request's body.
				d.limit = maxBytes
				d.Decoder, err = zstd.NewReader(src,
					zstd.WithDecoderMaxWindow(8<<20),
					zstd.WithDecoderMaxMemory(uint64(maxBytes)),
					zstd.WithDecoderConcurrency(1),
				)
			} else {
				err = d.Reset(src)
			}
			reader = d
		default:
			c.Request.Body = http.MaxBytesReader(c.Writer, src, maxBytes)
			c.Next()
			return
		}
		if err != nil {
			_ = src.Close()
			c.AbortWithStatus(http.StatusBadRequest)
			return
		}

		body := &decodedBody{source: src, reader: reader}
		defer body.Close()
		c.Request.Body = http.MaxBytesReader(c.Writer, body, maxBytes)
		c.Request.Header.Del("Content-Encoding")
		// The wire length does not describe the decoded bytes used for spill.
		c.Request.Header.Del("Content-Length")
		c.Request.ContentLength = -1
		c.Next()
	}
}
