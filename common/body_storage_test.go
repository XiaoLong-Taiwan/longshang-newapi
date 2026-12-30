package common

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/iotest"

	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestUnknownLengthBodyStorage(t *testing.T) {
	previous := GetDiskCacheConfig()
	t.Cleanup(func() { SetDiskCacheConfig(previous) })
	const threshold = 1 << 20
	const limit = 2 * threshold
	data := bytes.Repeat([]byte("abcdefgh"), limit/8+1)
	for _, tc := range []struct {
		name     string
		size     int
		cacheMB  int
		wantDisk bool
	}{
		{"below threshold", threshold - 1, 4, false},
		{"at threshold", threshold, 4, true},
		{"at request limit", limit, 4, true},
		{"actual size fits remaining cache", threshold, 1, true},
		{"cache too small", threshold + 1, 1, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			SetDiskCacheConfig(DiskCacheConfig{Enabled: true, ThresholdMB: 1, MaxSizeMB: tc.cacheMB, Path: t.TempDir()})
			want := data[:tc.size]
			storage, err := CreateBodyStorageFromReader(bytes.NewReader(want), -1, limit)
			require.NoError(t, err)
			t.Cleanup(func() { require.NoError(t, storage.Close()) })
			assert.Equal(t, tc.wantDisk, storage.IsDisk())
			if tc.wantDisk {
				assert.Equal(t, int64(tc.size), GetDiskCacheStats().CurrentDiskUsageBytes)
			}
			assert.Equal(t, int64(tc.size), storage.Size())
			got, err := io.ReadAll(storage)
			require.NoError(t, err)
			assert.Equal(t, want, got)
			replayed, err := io.ReadAll(NewReplayableBodyReader(storage))
			require.NoError(t, err)
			assert.Equal(t, want, replayed)
			require.NoError(t, storage.Close())
			assert.Zero(t, GetDiskCacheStats().CurrentDiskUsageBytes)
			files, _, err := GetDiskCacheInfo()
			require.NoError(t, err)
			assert.Zero(t, files)
		})
	}

	t.Run("in-flight upload holds its space", func(t *testing.T) {
		SetDiskCacheConfig(DiskCacheConfig{Enabled: true, ThresholdMB: 1, MaxSizeMB: 2, Path: t.TempDir()})
		r, w := io.Pipe()
		defer w.Close()
		var first BodyStorage
		done := make(chan error, 1)
		go func() {
			var err error
			first, err = CreateBodyStorageFromReader(r, -1, limit)
			r.CloseWithError(err)
			done <- err
		}()
		// The extra byte can only be read once the prefix has spilled.
		_, err := w.Write(data[:threshold+1])
		require.NoError(t, err)
		second, err := CreateBodyStorageFromReader(bytes.NewReader(data[:limit]), limit, limit)
		require.NoError(t, err)
		t.Cleanup(func() { require.NoError(t, second.Close()) })
		_, err = w.Write(data[threshold+1 : limit])
		require.NoError(t, err)
		require.NoError(t, w.Close())
		require.NoError(t, <-done)
		t.Cleanup(func() { require.NoError(t, first.Close()) })
		assert.True(t, first.IsDisk())
		assert.False(t, second.IsDisk())
		for _, body := range []BodyStorage{first, second} {
			got, err := body.Bytes()
			require.NoError(t, err)
			assert.Equal(t, data[:limit], got)
		}
		files, size, err := GetDiskCacheInfo()
		require.NoError(t, err)
		assert.Equal(t, 1, files)
		assert.Equal(t, int64(limit), size)
		assert.Equal(t, int64(1), GetDiskCacheStats().ActiveDiskFiles)
		require.NoError(t, first.Close())
		assert.Zero(t, GetDiskCacheStats().CurrentDiskUsageBytes)
		assert.Zero(t, GetDiskCacheStats().ActiveDiskFiles)
	})

	t.Run("understated length cannot exceed the reservation", func(t *testing.T) {
		SetDiskCacheConfig(DiskCacheConfig{Enabled: true, ThresholdMB: 1, MaxSizeMB: 1, Path: t.TempDir()})
		storage, err := CreateBodyStorageFromReader(bytes.NewReader(data[:limit]), threshold, limit)
		require.NoError(t, err)
		t.Cleanup(func() { require.NoError(t, storage.Close()) })
		assert.False(t, storage.IsDisk())
		got, err := storage.Bytes()
		require.NoError(t, err)
		assert.Equal(t, data[:limit], got)
		_, err = CreateBodyStorageFromReader(bytes.NewReader(data), threshold, limit)
		require.ErrorIs(t, err, ErrRequestBodyTooLarge)
		assert.Zero(t, GetDiskCacheStats().CurrentDiskUsageBytes)
	})

	t.Run("unwritable cache", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "file")
		require.NoError(t, os.WriteFile(path, nil, 0600))
		SetDiskCacheConfig(DiskCacheConfig{Enabled: true, ThresholdMB: 1, MaxSizeMB: 4, Path: path})
		storage, err := CreateBodyStorageFromReader(bytes.NewReader(data[:limit]), -1, limit)
		require.NoError(t, err)
		t.Cleanup(func() { require.NoError(t, storage.Close()) })
		assert.False(t, storage.IsDisk())
		assert.Zero(t, GetDiskCacheStats().CurrentDiskUsageBytes)
		assert.Zero(t, GetDiskCacheStats().ActiveDiskFiles)
		got, err := storage.Bytes()
		require.NoError(t, err)
		assert.Equal(t, data[:limit], got)
	})

	t.Run("read failure after spill", func(t *testing.T) {
		SetDiskCacheConfig(DiskCacheConfig{Enabled: true, ThresholdMB: 1, MaxSizeMB: 4, Path: t.TempDir()})
		input := io.MultiReader(bytes.NewReader(data[:threshold+1]), iotest.ErrReader(io.ErrUnexpectedEOF))
		_, err := CreateBodyStorageFromReader(input, -1, limit)
		require.ErrorIs(t, err, io.ErrUnexpectedEOF)
		_, err = CreateBodyStorageFromReader(bytes.NewReader(data), 0, limit)
		require.ErrorIs(t, err, ErrRequestBodyTooLarge)
		assert.Zero(t, GetDiskCacheStats().CurrentDiskUsageBytes)
		assert.Zero(t, GetDiskCacheStats().ActiveDiskFiles)
		files, _, err := GetDiskCacheInfo()
		require.NoError(t, err)
		assert.Zero(t, files)
	})
}

func TestReplayableBodiesOverOneStorageKeepOwnCursors(t *testing.T) {
	previous := GetDiskCacheConfig()
	t.Cleanup(func() { SetDiskCacheConfig(previous) })
	payload := []byte(`{"model":"test-model","input":"` + strings.Repeat("x", 4<<10) + `"}`)
	for _, disk := range []bool{false, true} {
		t.Run(map[bool]string{false: "memory", true: "file"}[disk], func(t *testing.T) {
			SetDiskCacheConfig(DiskCacheConfig{Enabled: disk, ThresholdMB: 0, MaxSizeMB: 16, Path: t.TempDir()})
			storage, err := CreateBodyStorage(payload)
			require.NoError(t, err)
			t.Cleanup(func() { require.NoError(t, storage.Close()) })
			require.Equal(t, disk, storage.IsDisk())

			// The transport may still be writing attempt 1 when the retry loop
			// seeks the shared cursor and attempt 2 forwards the same body.
			first, err := http.NewRequest(http.MethodPost, "https://example.com", NewReplayableBodyReader(storage))
			require.NoError(t, err)
			head := make([]byte, len(payload)/2)
			_, err = io.ReadFull(first.Body, head)
			require.NoError(t, err)
			_, err = storage.Seek(0, io.SeekStart)
			require.NoError(t, err)
			secondBody := NewReplayableBodyReader(storage)
			second, err := http.NewRequest(http.MethodPost, "https://example.com", secondBody)
			require.NoError(t, err)
			sent, err := io.ReadAll(second.Body)
			require.NoError(t, err)
			assert.Equal(t, payload, sent)
			rest, err := io.ReadAll(first.Body)
			require.NoError(t, err)
			assert.Equal(t, payload, append(head, rest...))

			// Closing request bodies, as net/http does, keeps the storage for
			// GetBody replays and later attempts.
			require.NoError(t, first.Body.Close())
			require.NoError(t, second.Body.Close())
			_, err = first.Body.Read(make([]byte, 1))
			assert.ErrorIs(t, err, http.ErrBodyReadAfterClose)
			replay, err := secondBody.NewReader()
			require.NoError(t, err)
			replayed, err := io.ReadAll(replay)
			require.NoError(t, err)
			require.NoError(t, replay.Close())
			assert.Equal(t, payload, replayed)

			require.NoError(t, storage.Close())
			_, err = io.ReadAll(NewReplayableBodyReader(storage))
			assert.ErrorIs(t, err, ErrStorageClosed)
		})
	}
}

func TestUnmarshalBodyReusableNoCopySurvivesBodyReplacement(t *testing.T) {
	previous := GetDiskCacheConfig()
	t.Cleanup(func() { SetDiskCacheConfig(previous) })
	input := strings.Repeat("image-data", 32<<10)
	payload := []byte(`{"model":"first","input":"` + input + `","metadata":{"count":0,"enabled":false}}`)
	for _, disk := range []bool{false, true} {
		name := "memory"
		if disk {
			name = "file"
		}
		t.Run(name, func(t *testing.T) {
			SetDiskCacheConfig(DiskCacheConfig{Enabled: disk, ThresholdMB: 0, MaxSizeMB: 16, Path: t.TempDir()})
			storage, err := CreateBodyStorage(payload)
			require.NoError(t, err)
			t.Cleanup(func() { require.NoError(t, storage.Close()) })
			require.Equal(t, disk, storage.IsDisk())
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", bytes.NewReader(payload))
			c.Request.Header.Set("Content-Type", "application/json")
			c.Set(KeyBodyStorage, storage)
			var decoded struct {
				Model    string          `json:"model"`
				Input    string          `json:"input"`
				Metadata json.RawMessage `json:"metadata"`
			}
			require.NoError(t, UnmarshalBodyReusableNoCopy(c, &decoded))
			assert.Equal(t, "first", decoded.Model)
			assert.Equal(t, input, decoded.Input)
			assert.Equal(t, `{"count":0,"enabled":false}`, string(decoded.Metadata))
			replayed, err := io.ReadAll(c.Request.Body)
			require.NoError(t, err)
			assert.Equal(t, payload, replayed)
			replacement, err := CreateBodyStorage([]byte(`{"model":"second"}`))
			require.NoError(t, err)
			t.Cleanup(func() { require.NoError(t, replacement.Close()) })
			c.Set(KeyBodyStorage, replacement)
			require.NoError(t, storage.Close())
			var next map[string]any
			require.NoError(t, UnmarshalBodyReusableNoCopy(c, &next))
			assert.Equal(t, "second", next["model"])
			assert.Equal(t, "first", decoded.Model)
			assert.Equal(t, input, decoded.Input)
			assert.Equal(t, `{"count":0,"enabled":false}`, string(decoded.Metadata))
		})
	}
}

func TestMultipartBodyStorageReplaysFilesAndFields(t *testing.T) {
	previous := GetDiskCacheConfig()
	previousLimit := constant.MaxFileDownloadMB
	t.Cleanup(func() { SetDiskCacheConfig(previous); constant.MaxFileDownloadMB = previousLimit })
	constant.MaxFileDownloadMB = 1
	fileContents := bytes.Repeat([]byte("image"), 300000)
	var payload bytes.Buffer
	writer := multipart.NewWriter(&payload)
	require.NoError(t, writer.WriteField("tag", "one"))
	require.NoError(t, writer.WriteField("tag", "two"))
	part, err := writer.CreateFormFile("image", "image.png")
	require.NoError(t, err)
	_, err = part.Write(fileContents)
	require.NoError(t, err)
	require.NoError(t, writer.Close())
	for _, disk := range []bool{false, true} {
		t.Run(map[bool]string{false: "memory", true: "file"}[disk], func(t *testing.T) {
			SetDiskCacheConfig(DiskCacheConfig{Enabled: disk, ThresholdMB: 0, MaxSizeMB: 16, Path: t.TempDir()})
			storage, err := CreateBodyStorage(payload.Bytes())
			require.NoError(t, err)
			t.Cleanup(func() { require.NoError(t, storage.Close()) })
			require.Equal(t, disk, storage.IsDisk())
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", bytes.NewReader(payload.Bytes()))
			c.Request.Header.Set("Content-Type", writer.FormDataContentType())
			c.Set(KeyBodyStorage, storage)
			t.Cleanup(func() { CleanupBodyStorage(c) })
			shared, err := BorrowMultipartForm(c)
			require.NoError(t, err)
			form, err := ParseMultipartFormReusable(c)
			require.NoError(t, err)
			t.Cleanup(func() { require.NoError(t, form.RemoveAll()) })
			assert.Equal(t, []string{"one", "two"}, form.Value["tag"])
			require.Len(t, form.File["image"], 1)
			file, err := form.File["image"][0].Open()
			require.NoError(t, err)
			actual, err := io.ReadAll(file)
			require.NoError(t, err)
			require.NoError(t, file.Close())
			assert.Equal(t, fileContents, actual)
			require.NoError(t, form.RemoveAll())
			// Upstream rebuilding may have replaced the multipart boundary.
			c.Request.Header.Set("Content-Type", "multipart/form-data; boundary=outbound")
			var fields map[string]any
			require.NoError(t, UnmarshalBodyReusableNoCopy(c, &fields))
			assert.Equal(t, map[string]any{"tag": []any{"one", "two"}}, fields)
			again, err := BorrowMultipartForm(c)
			require.NoError(t, err)
			require.Same(t, shared, again)
			// Removing an independently owned form keeps the shared disk file
			// available, and two consumers read it with independent cursors.
			first, err := shared.File["image"][0].Open()
			require.NoError(t, err)
			second, err := again.File["image"][0].Open()
			require.NoError(t, err)
			head := make([]byte, 4)
			_, err = io.ReadFull(first, head)
			require.NoError(t, err)
			require.NoError(t, first.Close())
			actual, err = io.ReadAll(second)
			require.NoError(t, err)
			require.NoError(t, second.Close())
			assert.Equal(t, fileContents, actual)
			replay, err := io.ReadAll(c.Request.Body)
			require.NoError(t, err)
			assert.Equal(t, payload.Bytes(), replay)
			CleanupBodyStorage(c)
			_, err = shared.File["image"][0].Open()
			assert.ErrorIs(t, err, os.ErrNotExist)
		})
	}
}

func TestMultipartFormRefreshesAfterBodyRewrite(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/audio/transcriptions", nil)
	t.Cleanup(func() { CleanupBodyStorage(c) })
	for _, model := range []string{"original", "rewritten"} {
		var payload bytes.Buffer
		writer := multipart.NewWriter(&payload)
		require.NoError(t, writer.WriteField("model", model))
		require.NoError(t, writer.Close())
		storage, err := CreateBodyStorage(payload.Bytes())
		require.NoError(t, err)
		c.Request.Header.Set("Content-Type", writer.FormDataContentType())
		c.Set(KeyBodyStorage, storage)
		form, err := BorrowMultipartForm(c)
		require.NoError(t, err)
		assert.Equal(t, []string{model}, form.Value["model"])
		require.NoError(t, storage.Close())
	}
}

func TestReusableJSONBodyRequiresOneCompleteValue(t *testing.T) {
	previous := GetDiskCacheConfig()
	t.Cleanup(func() { SetDiskCacheConfig(previous) })
	for _, contentType := range []string{"application/json", "multipart/form-data"} {
		for _, disk := range []bool{false, true} {
			for _, suffix := range []string{" \n\t", " {}", " null", " garbage"} {
				t.Run(contentType+"/"+map[bool]string{false: "memory", true: "file"}[disk]+"/"+suffix, func(t *testing.T) {
					SetDiskCacheConfig(DiskCacheConfig{Enabled: disk, ThresholdMB: 0, MaxSizeMB: 16, Path: t.TempDir()})
					body := `{"ignored":"` + strings.Repeat("a", 256<<10) + `","n":0}` + suffix
					c, _ := gin.CreateTestContext(httptest.NewRecorder())
					c.Request = httptest.NewRequest(http.MethodPost, "/body", strings.NewReader(body))
					c.Request.Header.Set("Content-Type", contentType)
					t.Cleanup(func() { CleanupBodyStorage(c) })
					var decoded struct {
						N *uint `json:"n"`
					}
					err := UnmarshalBodyReusableNoCopy(c, &decoded)
					if strings.TrimSpace(suffix) != "" {
						require.Error(t, err)
						return
					}
					require.NoError(t, err)
					require.NotNil(t, decoded.N)
					assert.Zero(t, *decoded.N)
				})
			}
		}
	}
}

func BenchmarkUnmarshalBodyReusableImageRequest(b *testing.B) {
	previous := GetDiskCacheConfig()
	SetDiskCacheConfig(DiskCacheConfig{Enabled: true, MaxSizeMB: 16, Path: b.TempDir()})
	b.Cleanup(func() { SetDiskCacheConfig(previous) })
	payload := []byte(`{"model":"image-model","messages":[{"role":"user","content":[{"type":"image_url","image_url":{"url":"data:image/png;base64,` + strings.Repeat("A", 1<<20) + `"}}]}]}`)
	for _, mode := range []string{"memory_copy", "memory_no_copy", "file_read_all", "file_stream"} {
		b.Run(mode, func(b *testing.B) {
			var storage BodyStorage
			if strings.HasPrefix(mode, "file") {
				var err error
				storage, err = CreateBodyStorage(payload)
				require.NoError(b, err)
				require.True(b, storage.IsDisk())
			} else {
				storage = newMemoryStorage(payload)
			}
			b.Cleanup(func() { require.NoError(b, storage.Close()) })
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", bytes.NewReader(payload))
			c.Request.Header.Set("Content-Type", "application/json")
			c.Set(KeyBodyStorage, storage)
			b.SetBytes(int64(len(payload)))
			b.ReportAllocs()
			for b.Loop() {
				var request dto.GeneralOpenAIRequest
				var err error
				switch mode {
				case "memory_no_copy":
					err = UnmarshalBodyReusableNoCopy(c, &request)
				case "file_read_all":
					var data []byte
					data, err = storage.Bytes()
					if err == nil {
						err = Unmarshal(data, &request)
					}
				default:
					err = UnmarshalBodyReusable(c, &request)
				}
				require.NoError(b, err)
			}
		})
	}
}

func BenchmarkMultipartBodyStorage(b *testing.B) {
	previous := GetDiskCacheConfig()
	previousLimit := constant.MaxFileDownloadMB
	SetDiskCacheConfig(DiskCacheConfig{Enabled: true, MaxSizeMB: 16, Path: b.TempDir()})
	constant.MaxFileDownloadMB = 1
	b.Cleanup(func() { SetDiskCacheConfig(previous); constant.MaxFileDownloadMB = previousLimit })
	var payload bytes.Buffer
	writer := multipart.NewWriter(&payload)
	require.NoError(b, writer.WriteField("model", "image-model"))
	part, err := writer.CreateFormFile("image", "image.png")
	require.NoError(b, err)
	_, err = io.Copy(part, strings.NewReader(strings.Repeat("A", 8<<20)))
	require.NoError(b, err)
	require.NoError(b, writer.Close())
	storage, err := CreateBodyStorage(payload.Bytes())
	require.NoError(b, err)
	require.True(b, storage.IsDisk())
	b.Cleanup(func() { require.NoError(b, storage.Close()) })
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
	c.Request.Header.Set("Content-Type", writer.FormDataContentType())
	c.Set(KeyBodyStorage, storage)
	for _, mode := range []string{"file_read_all", "file_stream"} {
		b.Run(mode, func(b *testing.B) {
			b.SetBytes(storage.Size())
			b.ReportAllocs()
			for b.Loop() {
				var form *multipart.Form
				if mode == "file_read_all" {
					body, err := storage.Bytes()
					require.NoError(b, err)
					form, err = multipart.NewReader(bytes.NewReader(body), writer.Boundary()).ReadForm(multipartMemoryLimit())
					require.NoError(b, err)
				} else {
					var err error
					form, err = ParseMultipartFormReusable(c)
					require.NoError(b, err)
				}
				require.NoError(b, form.RemoveAll())
			}
		})
	}
}
