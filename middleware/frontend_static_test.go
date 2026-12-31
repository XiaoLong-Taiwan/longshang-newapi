package middleware

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/gin-contrib/static"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type countingFrontendFS struct {
	static.ServeFileSystem
	opens atomic.Int32
}

func (f *countingFrontendFS) Open(name string) (http.File, error) {
	f.opens.Add(1)
	return f.ServeFileSystem.Open(name)
}

func performFrontendRequest(router http.Handler, method, target, acceptEncoding string) *httptest.ResponseRecorder {
	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(method, target, nil)
	if acceptEncoding != "" {
		request.Header.Set("Accept-Encoding", acceptEncoding)
	}
	router.ServeHTTP(recorder, request)
	return recorder
}

func TestServeFrontendFilesCompressesEachFileOnce(t *testing.T) {
	gin.SetMode(gin.TestMode)
	frontendDir := t.TempDir()
	script := []byte(strings.Repeat("export const answer = 42;\n", 400))
	image := []byte("\x89PNG\r\n\x1a\nnot-really-an-image")
	require.NoError(t, os.MkdirAll(filepath.Join(frontendDir, "static", "js"), 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(frontendDir, "static", "js", "app.js"), script, 0o644))
	require.NoError(t, os.WriteFile(filepath.Join(frontendDir, "logo.png"), image, 0o644))
	require.NoError(t, os.WriteFile(filepath.Join(frontendDir, "index.html"), []byte("<html></html>"), 0o644))
	frontendFS := &countingFrontendFS{ServeFileSystem: static.LocalFile(frontendDir, false)}

	router := gin.New()
	router.NoRoute(ServeFrontendFiles(frontendFS), func(c *gin.Context) {
		c.String(http.StatusTeapot, "fallback")
	})

	plain := performFrontendRequest(router, http.MethodGet, "/static/js/app.js", "")
	require.Equal(t, http.StatusOK, plain.Code)
	assert.Empty(t, plain.Header().Get("Content-Encoding"))
	assert.Equal(t, script, plain.Body.Bytes())
	frontendFS.opens.Store(0)

	responses := make([]*httptest.ResponseRecorder, 8)
	var wg sync.WaitGroup
	for i := range responses {
		wg.Go(func() {
			responses[i] = performFrontendRequest(router, http.MethodGet, "/static/js/app.js", "gzip, deflate, br")
		})
	}
	wg.Wait()
	for _, response := range responses {
		require.Equal(t, http.StatusOK, response.Code)
		assert.Equal(t, "gzip", response.Header().Get("Content-Encoding"))
		assert.Equal(t, "Accept-Encoding", response.Header().Get("Vary"))
		assert.Equal(t, plain.Header().Get("Content-Type"), response.Header().Get("Content-Type"))
		assert.Equal(t, strconv.Itoa(response.Body.Len()), response.Header().Get("Content-Length"))
		assert.Equal(t, responses[0].Body.Bytes(), response.Body.Bytes())
	}
	reader, err := gzip.NewReader(bytes.NewReader(responses[0].Body.Bytes()))
	require.NoError(t, err)
	decoded, err := io.ReadAll(reader)
	require.NoError(t, err)
	assert.Equal(t, script, decoded)

	head := performFrontendRequest(router, http.MethodHead, "/static/js/app.js", "gzip")
	assert.Equal(t, http.StatusOK, head.Code)
	assert.Equal(t, "gzip", head.Header().Get("Content-Encoding"))
	assert.Equal(t, strconv.Itoa(responses[0].Body.Len()), head.Header().Get("Content-Length"))
	assert.Empty(t, head.Body.Bytes())
	assert.Equal(t, int32(1), frontendFS.opens.Load(), "the file must be read and compressed once")

	png := performFrontendRequest(router, http.MethodGet, "/logo.png", "gzip")
	assert.Equal(t, http.StatusOK, png.Code)
	assert.Empty(t, png.Header().Get("Content-Encoding"))
	assert.Equal(t, image, png.Body.Bytes())

	index := performFrontendRequest(router, http.MethodGet, "/index.html", "gzip")
	assert.Equal(t, http.StatusMovedPermanently, index.Code)
	assert.Equal(t, "./", index.Header().Get("Location"))

	missing := performFrontendRequest(router, http.MethodGet, "/static/js/missing.js", "gzip")
	assert.Equal(t, http.StatusTeapot, missing.Code)
	assert.Equal(t, "fallback", missing.Body.String())
}

func TestFrontendCacheRevalidatesOnlyExistingHashedAssets(t *testing.T) {
	gin.SetMode(gin.TestMode)
	root := t.TempDir()
	const script = "/static/js/async/app.3acfe871ab.js"
	const source = "export const answer = 42;"
	for _, asset := range []string{script, "/static/css/index.abcde012.css", "/static/font/font.3119fba3bc10.woff2", "/static/js/plain.js", "/index.html"} {
		name := filepath.Join(root, asset)
		require.NoError(t, os.MkdirAll(filepath.Dir(name), 0o755))
		require.NoError(t, os.WriteFile(name, []byte(source), 0o644))
	}
	files := &countingFrontendFS{ServeFileSystem: static.LocalFile(root, false)}
	router := gin.New()
	router.NoRoute(Cache(), ServeFrontendFiles(files), func(c *gin.Context) {
		c.String(http.StatusNotFound, "missing")
	})

	plain := performFrontendRequest(router, http.MethodGet, script+"?v=1", "")
	require.Equal(t, http.StatusOK, plain.Code)
	assert.Equal(t, source, plain.Body.String())
	assert.Contains(t, plain.Header().Get("Cache-Control"), "immutable")
	assert.Equal(t, "Accept-Encoding", plain.Header().Get("Vary"))
	etag := plain.Header().Get("ETag")
	require.NotEmpty(t, etag)

	// A cached browser reload can skip both opening and compressing the body,
	// even on a replica that has not served this script before.
	files.opens.Store(0)
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		req := httptest.NewRequest(method, script, nil)
		req.Header.Set("Accept-Encoding", "gzip")
		req.Header.Set("If-None-Match", `"old", `+etag)
		res := httptest.NewRecorder()
		router.ServeHTTP(res, req)
		assert.Equal(t, http.StatusNotModified, res.Code)
		assert.Empty(t, res.Body.Bytes())
		assert.Equal(t, etag, res.Header().Get("ETag"))
		assert.Equal(t, plain.Header().Get("Cache-Control"), res.Header().Get("Cache-Control"))
		assert.Equal(t, "Accept-Encoding", res.Header().Get("Vary"))
	}
	assert.Zero(t, files.opens.Load())

	for _, addr := range []string{"/static/css/index.abcde012.css", "/static/font/font.3119fba3bc10.woff2"} {
		res := performFrontendRequest(router, http.MethodGet, addr, "")
		assert.Contains(t, res.Header().Get("Cache-Control"), "immutable")
		assert.NotEqual(t, etag, res.Header().Get("ETag"))
	}
	for _, addr := range []string{"/static/js/plain.js", "/index.html", "/?ref=abc", "/static/js/missing.3acfe871ab.js"} {
		res := performFrontendRequest(router, http.MethodGet, addr, "")
		assert.NotContains(t, res.Header().Get("Cache-Control"), "immutable")
		assert.Empty(t, res.Header().Get("ETag"))
		if addr != "/static/js/plain.js" {
			assert.Equal(t, "no-cache", res.Header().Get("Cache-Control"))
		}
	}
	for _, accept := range []string{"br, gzip;q=0", "*;q=1, gzip;q=0.0", "identity;q=1, gzip;q=0.5"} {
		disabled := performFrontendRequest(router, http.MethodGet, script, accept)
		assert.Empty(t, disabled.Header().Get("Content-Encoding"), accept)
		assert.Equal(t, source, disabled.Body.String())
	}
	for _, accept := range []string{"gzip", "GZIP;q=0.9", "br, *;q=0.8"} {
		encoded := performFrontendRequest(router, http.MethodGet, script, accept)
		assert.Equal(t, etag, encoded.Header().Get("ETag"))
		assert.Equal(t, "gzip", encoded.Header().Get("Content-Encoding"), accept)
	}
}
