package middleware

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"errors"
	"io"
	"mime"
	"net/http"
	"path"
	"regexp"
	"strconv"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/common"
	ginGzip "github.com/gin-contrib/gzip"
	"github.com/gin-contrib/static"
	"github.com/gin-gonic/gin"
)

// Rsbuild appends a content hash before the extension, including on async
// chunks. Only the embedded, versioned build assets can be cached indefinitely.
var versionedFrontendAsset = regexp.MustCompile(`^/static/(?:[^/]+/)*[^/]+\.([0-9a-fA-F]{8,64})\.(?:js|mjs|css|woff2?|ttf|otf|svg|png|jpe?g|avif|webp)$`)

// precompressedFile is the gzip encoding of one frontend build file.
type precompressedFile struct {
	once        sync.Once
	body        []byte
	contentType string
	err         error
}

// ServeFrontendFiles serves files from the embedded frontend build. The build
// never changes while the process runs, so each file is gzip-compressed once
// and the bytes are reused, instead of recompressing multi-megabyte chunks on
// every request. The cache holds at most one entry per build file. Clients
// without gzip, the image types the gzip middleware skips, directories, and
// the index.html redirect keep using http.FileServer.
func ServeFrontendFiles(frontendFS static.ServeFileSystem) gin.HandlerFunc {
	fileServer := http.FileServer(frontendFS)
	var cache sync.Map // URL path -> *precompressedFile
	writers := sync.Pool{New: func() any { return gzip.NewWriter(io.Discard) }}
	return func(c *gin.Context) {
		urlPath := c.Request.URL.Path
		if !frontendFS.Exists("/", urlPath) {
			return
		}
		c.Abort()
		ext := path.Ext(urlPath)
		header := c.Writer.Header()
		if c.Request.Method == http.MethodGet || c.Request.Method == http.MethodHead {
			header.Add("Vary", "Accept-Encoding")
			if match := versionedFrontendAsset.FindStringSubmatch(urlPath); match != nil {
				// A weak validator is shared by gzip and identity encodings.
				etag := `W/"` + match[1] + `"`
				header.Set("Cache-Control", "public, max-age=31536000, immutable")
				header.Set("ETag", etag)
				if common.ETagMatches(c.GetHeader("If-None-Match"), etag) {
					c.Status(http.StatusNotModified)
					return
				}
			} else if ext != "" && ext != ".html" && ext != ".htm" {
				header.Set("Cache-Control", "max-age=604800")
			}
		}
		if ginGzip.DefaultExcludedExtentions.Contains(ext) || ext == ".woff2" || ext == ".woff" ||
			ext == ".avif" || ext == ".webp" || strings.HasSuffix(urlPath, "/index.html") ||
			!acceptsFrontendGzip(c.GetHeader("Accept-Encoding")) {
			fileServer.ServeHTTP(c.Writer, c.Request)
			return
		}

		value, ok := cache.Load(urlPath)
		if !ok {
			value, _ = cache.LoadOrStore(urlPath, &precompressedFile{})
		}
		file := value.(*precompressedFile)
		file.once.Do(func() {
			f, err := frontendFS.Open(urlPath)
			if err != nil {
				file.err = err
				return
			}
			defer f.Close()
			info, err := f.Stat()
			if err != nil {
				file.err = err
				return
			}
			if info.IsDir() {
				file.err = errors.New("directory")
				return
			}
			// Stream directly into the compressor so a cold request for a large
			// async chunk never needs a second uncompressed copy in memory.
			var source io.Reader = f
			file.contentType = mime.TypeByExtension(ext)
			if file.contentType == "" {
				buffered := bufio.NewReader(source)
				prefix, _ := buffered.Peek(512)
				file.contentType = http.DetectContentType(prefix)
				source = buffered
			}
			var compressed bytes.Buffer
			writer := writers.Get().(*gzip.Writer)
			writer.Reset(&compressed)
			_, err = io.Copy(writer, source)
			closeErr := writer.Close()
			writer.Reset(io.Discard)
			writers.Put(writer)
			if err := errors.Join(err, closeErr); err != nil {
				file.err = err
				return
			}
			file.body = bytes.Clone(compressed.Bytes())
		})
		if file.err != nil {
			fileServer.ServeHTTP(c.Writer, c.Request)
			return
		}

		// Range requests get the whole body; a server may ignore Range.
		header.Set("Content-Encoding", "gzip")
		header.Set("Content-Type", file.contentType)
		header.Set("Content-Length", strconv.Itoa(len(file.body)))
		c.Writer.WriteHeader(http.StatusOK)
		if c.Request.Method != http.MethodHead {
			_, _ = c.Writer.Write(file.body)
		}
	}
}

// Explicit coding weights take priority over a wildcard in Accept-Encoding.
func acceptsFrontendGzip(header string) bool {
	gzipQ, wildcardQ, identityQ := -1.0, -1.0, 0.0
	for item := range strings.SplitSeq(header, ",") {
		coding, weight, weighted := strings.Cut(item, ";")
		q := 1.0
		if weighted {
			key, value, _ := strings.Cut(weight, "=")
			n, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
			if !strings.EqualFold(strings.TrimSpace(key), "q") || err != nil || !(n >= 0 && n <= 1) {
				n = 0
			}
			q = n
		}
		switch strings.ToLower(strings.TrimSpace(coding)) {
		case "gzip":
			gzipQ = q
		case "*":
			wildcardQ = q
		case "identity":
			identityQ = q
		}
	}
	if gzipQ < 0 {
		gzipQ = wildcardQ
	}
	return gzipQ > 0 && gzipQ >= identityQ
}
