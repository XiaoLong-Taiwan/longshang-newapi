package common

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"os"
	"sync"
	"sync/atomic"
	"time"

	"github.com/MoeForge/moego/ojson"
)

// BodyStorage 请求体存储接口
type BodyStorage interface {
	io.ReadSeeker
	io.Closer
	// Bytes returns read-only contents. Store edits in a new BodyStorage;
	// decoded strings and raw JSON may still refer to these bytes.
	Bytes() ([]byte, error)
	// Size 获取数据大小
	Size() int64
	// IsDisk 是否是磁盘存储
	IsDisk() bool
	// NewReader returns an independent reader positioned at the start of the
	// stored payload. Each call returns a reader with its own cursor, so
	// callers (e.g. http.Request.GetBody) can replay the body concurrently
	// with, or after, other readers without sharing seek state. Closing the
	// returned reader releases only that reader, never the storage itself;
	// after the storage has been closed, NewReader returns ErrStorageClosed.
	NewReader() (io.ReadCloser, error)
}

// ReplayableBody is an outbound request body that can report its byte size and
// create independent readers for transport-level retries.
type ReplayableBody interface {
	io.Reader
	Size() int64
	NewReader() (io.ReadCloser, error)
}

// ReadBodyJSONFields returns owned copies of the requested values. For valid JSON,
// simple member and array-index paths read disk storage through a bounded window.
func ReadBodyJSONFields(storage BodyStorage, paths ...string) ([]ojson.Result, error) {
	if storage.IsDisk() {
		reader, err := storage.NewReader()
		if err != nil {
			return nil, err
		}
		defer reader.Close()
		if readerAt, ok := reader.(io.ReaderAt); ok {
			return ojson.GetManyReaderAt(readerAt, storage.Size(), paths...)
		}
	}
	data, err := storage.Bytes()
	if err != nil {
		return nil, err
	}
	return ojson.GetManyBytes(data, paths...), nil
}

// ErrStorageClosed 存储已关闭错误
var ErrStorageClosed = fmt.Errorf("body storage is closed")

// memoryStorage 内存存储实现
type memoryStorage struct {
	data   []byte
	reader *bytes.Reader
	size   int64
	closed int32
	mu     sync.Mutex
}

func newMemoryStorage(data []byte) *memoryStorage {
	size := int64(len(data))
	IncrementMemoryBuffers(size)
	return &memoryStorage{
		data:   data,
		reader: bytes.NewReader(data),
		size:   size,
	}
}

func (m *memoryStorage) Read(p []byte) (n int, err error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if atomic.LoadInt32(&m.closed) == 1 {
		return 0, ErrStorageClosed
	}
	return m.reader.Read(p)
}

func (m *memoryStorage) Seek(offset int64, whence int) (int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if atomic.LoadInt32(&m.closed) == 1 {
		return 0, ErrStorageClosed
	}
	return m.reader.Seek(offset, whence)
}

func (m *memoryStorage) Close() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if atomic.CompareAndSwapInt32(&m.closed, 0, 1) {
		DecrementMemoryBuffers(m.size)
	}
	return nil
}

func (m *memoryStorage) Bytes() ([]byte, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if atomic.LoadInt32(&m.closed) == 1 {
		return nil, ErrStorageClosed
	}
	// Without spare capacity an append by one reader cannot write where
	// another reader's append landed.
	return m.data[:len(m.data):len(m.data)], nil
}

func (m *memoryStorage) NewReader() (io.ReadCloser, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if atomic.LoadInt32(&m.closed) == 1 {
		return nil, ErrStorageClosed
	}
	// A fresh bytes.Reader over the shared immutable backing array: an
	// independent cursor at zero copy cost. NopCloser keeps Close a no-op, so
	// the storage lifecycle stays owned by whoever holds the storage itself.
	return io.NopCloser(bytes.NewReader(m.data)), nil
}

func (m *memoryStorage) Size() int64 {
	return m.size
}

func (m *memoryStorage) IsDisk() bool {
	return false
}

// diskStorage 磁盘存储实现
type diskStorage struct {
	file     *os.File
	filePath string
	size     int64
	closed   int32
	mu       sync.Mutex
}

// openBodyDisk reserves space before creating a cache file. A nil storage
// without an error means the request should use memory instead.
func openBodyDisk(size int64) (*diskStorage, error) {
	if !TryReserveDiskCache(size) {
		return nil, nil
	}
	path, file, err := CreateDiskCacheFile(DiskCacheTypeBody)
	if err != nil {
		DecrementDiskFiles(size)
		return nil, err
	}
	return &diskStorage{file: file, filePath: path, size: size}, nil
}

// readFrom keeps writes within the reservation. If the supplied length
// was too small, replay the prefix and finish the bounded read in memory.
func (d *diskStorage) readFrom(reader io.Reader, maxBytes int64) (BodyStorage, error) {
	written, err := io.Copy(d.file, io.LimitReader(reader, d.size))
	if err != nil {
		d.Close()
		return nil, fmt.Errorf("failed to write to temp file: %w", err)
	}
	if _, err := d.file.Seek(0, io.SeekStart); err != nil {
		d.Close()
		return nil, fmt.Errorf("failed to seek temp file: %w", err)
	}
	if written == d.size {
		var extra [1]byte
		_, err := io.ReadFull(reader, extra[:])
		if err != nil && err != io.EOF {
			d.Close()
			return nil, err
		}
		if err == nil {
			if written == maxBytes {
				d.Close()
				return nil, ErrRequestBodyTooLarge
			}
			data, err := readBoundedBody(io.MultiReader(d.file, bytes.NewReader(extra[:]), reader), maxBytes)
			d.Close()
			if err != nil {
				return nil, err
			}
			return CreateBodyStorage(data)
		}
	}
	atomic.AddInt64(&diskCacheStats.CurrentDiskUsageBytes, written-d.size)
	d.size = written
	return d, nil
}

func (d *diskStorage) Read(p []byte) (n int, err error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if atomic.LoadInt32(&d.closed) == 1 {
		return 0, ErrStorageClosed
	}
	return d.file.Read(p)
}

func (d *diskStorage) Seek(offset int64, whence int) (int64, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if atomic.LoadInt32(&d.closed) == 1 {
		return 0, ErrStorageClosed
	}
	return d.file.Seek(offset, whence)
}

func (d *diskStorage) Close() error {
	d.mu.Lock()
	defer d.mu.Unlock()
	if atomic.CompareAndSwapInt32(&d.closed, 0, 1) {
		d.file.Close()
		os.Remove(d.filePath)
		DecrementDiskFiles(d.size)
	}
	return nil
}

func (d *diskStorage) Bytes() ([]byte, error) {
	d.mu.Lock()
	defer d.mu.Unlock()

	if atomic.LoadInt32(&d.closed) == 1 {
		return nil, ErrStorageClosed
	}

	// 保存当前位置
	currentPos, err := d.file.Seek(0, io.SeekCurrent)
	if err != nil {
		return nil, err
	}

	// 移动到开头
	if _, err := d.file.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}

	// 读取全部内容
	data := make([]byte, d.size)
	_, err = io.ReadFull(d.file, data)
	if err != nil {
		return nil, err
	}

	// 恢复位置
	if _, err := d.file.Seek(currentPos, io.SeekStart); err != nil {
		return nil, err
	}

	return data, nil
}

func (d *diskStorage) NewReader() (io.ReadCloser, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if atomic.LoadInt32(&d.closed) == 1 {
		return nil, ErrStorageClosed
	}
	// A separate file descriptor over the same cache file: an independent
	// cursor at zero copy cost. Closing the returned reader closes only that
	// descriptor; the storage keeps owning the primary descriptor and the
	// file's lifetime. Readers opened before Close stay usable even after the
	// file is unlinked, as the descriptor keeps the inode alive.
	file, err := os.Open(d.filePath)
	if err != nil {
		return nil, fmt.Errorf("failed to open body cache file for replay: %w", err)
	}
	return file, nil
}

func (d *diskStorage) Size() int64 {
	return d.size
}

func (d *diskStorage) IsDisk() bool {
	return true
}

// CreateBodyStorage stores data in memory or on disk according to cache settings.
// It takes ownership of data; callers must keep its backing array immutable.
func CreateBodyStorage(data []byte) (BodyStorage, error) {
	storage, err := openBodyDisk(int64(len(data)))
	if storage != nil {
		_, err = storage.file.Write(data)
		if err == nil {
			_, err = storage.file.Seek(0, io.SeekStart)
		}
		if err == nil {
			return storage, nil
		}
		storage.Close()
	}
	if err != nil {
		SysError(LogText("failed to create disk storage, falling back to memory: %v", err))
	}
	return newMemoryStorage(data), nil
}

// CreateBodyStorageFromReader 从 Reader 创建存储（用于大请求的流式处理）
func CreateBodyStorageFromReader(reader io.Reader, contentLength int64, maxBytes int64) (BodyStorage, error) {
	reserve := min(contentLength, maxBytes)
	// Chunked and decompressed requests have no reliable length. Buffer only
	// up to the spill threshold when the cache can fit any permitted body.
	// Near the cache limit retain the actual-size check in CreateBodyStorage.
	if contentLength <= 0 && IsDiskCacheAvailable(maxBytes) {
		threshold := max(0, GetDiskCacheThresholdBytes())
		if threshold <= maxBytes {
			prefix, err := io.ReadAll(io.LimitReader(reader, threshold))
			if err != nil {
				return nil, err
			}
			if int64(len(prefix)) < threshold {
				IncrementMemoryCacheHits()
				return newMemoryStorage(prefix), nil
			}
			reader = io.MultiReader(bytes.NewReader(prefix), reader)
			reserve = maxBytes
		}
	}
	var storage BodyStorage
	if reserve > 0 {
		disk, err := openBodyDisk(reserve)
		if err != nil && contentLength > 0 {
			return nil, fmt.Errorf("disk storage creation failed: %w", err)
		}
		if disk != nil {
			storage, err = disk.readFrom(reader, maxBytes)
			if err != nil {
				// The reader may have advanced. Never retry a partial write.
				if IsRequestBodyTooLargeError(err) {
					return nil, err
				}
				return nil, fmt.Errorf("disk storage creation failed: %w", err)
			}
		}
	}
	if storage == nil {
		// Before the first write the entire body can still be replayed.
		data, err := readBoundedBody(reader, maxBytes)
		if err != nil {
			return nil, err
		}
		storage, err = CreateBodyStorage(data)
		if err != nil {
			return nil, err
		}
	}
	// 如果最终使用内存存储，记录内存缓存命中
	if !storage.IsDisk() {
		IncrementMemoryCacheHits()
	} else {
		IncrementDiskCacheHits()
	}
	return storage, nil
}

func readBoundedBody(reader io.Reader, maxBytes int64) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(reader, maxBytes+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > maxBytes {
		return nil, ErrRequestBodyTooLarge
	}
	return data, nil
}

// replayableBodyReader is the body of one outbound request. It reads through a
// cursor of its own, opened on the first Read: the shared storage cursor would
// let a transport still writing an earlier attempt, or any GetBodyStorage seek,
// move the position of this one. EOF and Close release only that cursor.
type replayableBodyReader struct {
	storage BodyStorage
	mu      sync.Mutex
	cursor  io.ReadCloser
	ended   bool
	closed  bool
}

func (r *replayableBodyReader) Read(p []byte) (int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed {
		return 0, http.ErrBodyReadAfterClose
	}
	if r.ended {
		return 0, io.EOF
	}
	if r.cursor == nil {
		cursor, err := r.storage.NewReader()
		if err != nil {
			return 0, err
		}
		r.cursor = cursor
	}
	n, err := r.cursor.Read(p)
	if err == io.EOF {
		r.ended = true
		_ = r.cursor.Close()
		r.cursor = nil
	}
	return n, err
}

// Close releases this request's cursor. The storage stays open for GetBody
// replays and is closed by its owner.
func (r *replayableBodyReader) Close() error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.closed = true
	if r.cursor == nil {
		return nil
	}
	err := r.cursor.Close()
	r.cursor = nil
	return err
}

func (r *replayableBodyReader) Size() int64 {
	return r.storage.Size()
}

func (r *replayableBodyReader) NewReader() (io.ReadCloser, error) {
	return r.storage.NewReader()
}

// NewReplayableBodyReader returns a request body over storage with its own
// cursor. Closing the body, as net/http does, never closes the storage.
func NewReplayableBodyReader(storage BodyStorage) ReplayableBody {
	return &replayableBodyReader{storage: storage}
}

// CleanupOldCacheFiles 清理旧的缓存文件（用于启动时清理残留）
func CleanupOldCacheFiles() {
	// 使用统一的缓存管理
	CleanupOldDiskCacheFiles(5 * time.Minute)
}
