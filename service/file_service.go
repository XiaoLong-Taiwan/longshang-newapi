package service

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"os"
	"strings"
	"sync"

	"github.com/MoeForge/moego/base64"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/relaykit/types"

	"github.com/gin-gonic/gin"
	"golang.org/x/image/webp"
)

// FileService 统一的文件处理服务
// 提供文件下载、解码、缓存等功能的统一入口

// getContextCacheKey 生成 URL context 缓存的 key
func getContextCacheKey(url string) string {
	return fmt.Sprintf("file_cache_%s", common.GenerateHMAC(url))
}

// Equal-sized images can share their entire header. Hash every byte without
// copying a large string into a second full-size buffer.
func getBase64ContextCacheKey(data string, mimeType string) string {
	digest := sha256.New()
	buf := make([]byte, min(len(data), 32<<10))
	for len(data) > 0 {
		n := copy(buf, data)
		digest.Write(buf[:n])
		data = data[n:]
	}
	return "b64_cache_" + common.GenerateHMAC(fmt.Sprintf("%s:%x", mimeType, digest.Sum(nil)))
}

// LoadFileSource 加载文件源数据
// 这是统一的入口，会自动处理缓存和不同的来源类型
func LoadFileSource(c *gin.Context, source types.FileSource, reason ...string) (*types.CachedFileData, error) {
	if source == nil {
		return nil, fmt.Errorf("file source is nil")
	}

	if common.DebugEnabled {
		logger.LogDebug(c, "LoadFileSource starting for: %s", source.GetIdentifier())
	}

	// 1. 快速检查内部缓存
	if source.HasCache() {
		if c != nil {
			registerSourceForCleanup(c, source)
		}
		return source.GetCache(), nil
	}

	// 2. 加锁保护加载过程
	source.Mu().Lock()
	defer source.Mu().Unlock()

	// 3. 双重检查
	if source.HasCache() {
		if c != nil {
			registerSourceForCleanup(c, source)
		}
		return source.GetCache(), nil
	}

	// 4. 根据来源类型加载（含 URL context 缓存查找）
	var cachedData *types.CachedFileData
	var contextKey string
	var err error

	switch s := source.(type) {
	case *types.URLSource:
		if c != nil {
			contextKey = getContextCacheKey(s.URL)
			if cached, exists := c.Get(contextKey); exists {
				data := cached.(*types.CachedFileData)
				source.SetCache(data)
				registerSourceForCleanup(c, source)
				return data, nil
			}
		}
		ctx := context.Background()
		if c != nil && c.Request != nil {
			ctx = c.Request.Context()
		}
		cachedData, err = loadFromURL(ctx, s.URL, reason...)
	case *types.Base64Source:
		if c != nil {
			contextKey = getBase64ContextCacheKey(s.Base64Data, s.MimeType)
			if cached, exists := c.Get(contextKey); exists {
				data := cached.(*types.CachedFileData)
				source.SetCache(data)
				registerSourceForCleanup(c, source)
				return data, nil
			}
		}
		cachedData, err = loadFromBase64(s.Base64Data, s.MimeType)
	default:
		return nil, fmt.Errorf("unsupported file source type: %T", source)
	}

	if err != nil {
		return nil, err
	}

	// 5. 设置缓存
	source.SetCache(cachedData)
	if contextKey != "" && c != nil {
		c.Set(contextKey, cachedData)
	}

	// 6. 注册到 context 以便请求结束时自动清理
	if c != nil {
		registerSourceForCleanup(c, source)
	}

	return cachedData, nil
}

// registerSourceForCleanup 注册 FileSource 到 context 以便请求结束时清理
func registerSourceForCleanup(c *gin.Context, source types.FileSource) {
	if source.IsRegistered() {
		return
	}

	key := string(constant.ContextKeyFileSourcesToCleanup)
	var sources []types.FileSource
	if existing, exists := c.Get(key); exists {
		sources = existing.([]types.FileSource)
	}
	sources = append(sources, source)
	c.Set(key, sources)
	source.SetRegistered(true)
}

// CleanupFileSources 清理请求中所有注册的 FileSource
// 应在请求结束时调用（通常由中间件自动调用）
func CleanupFileSources(c *gin.Context) {
	key := string(constant.ContextKeyFileSourcesToCleanup)
	if sources, exists := c.Get(key); exists {
		for _, source := range sources.([]types.FileSource) {
			if cache := source.GetCache(); cache != nil {
				cache.Close()
			}
		}
		c.Set(key, nil)
	}
}

// loadTokenURLPair overlaps only adjacent, uncached URL downloads. With
// a larger configured file limit use serial loading so concurrent downloads
// cannot exceed 128 MiB of raw data. The normal LoadFileSource calls below
// still own MIME classification and reuse of previously cached sources.
func loadTokenURLPair(c *gin.Context, first, second types.FileSource) error {
	if c.Request == nil || MediaDownloadConcurrency() < 2 {
		return nil
	}
	a, ok := first.(*types.URLSource)
	if !ok {
		return nil
	}
	b, ok := second.(*types.URLSource)
	if !ok || b.HasCache() || a.URL == b.URL {
		return nil
	}
	keyA, keyB := getContextCacheKey(a.URL), getContextCacheKey(b.URL)
	if _, ok := c.Get(keyA); ok {
		return nil
	}
	if _, ok := c.Get(keyB); ok {
		return nil
	}

	ctx, cancel := context.WithCancel(c.Request.Context())
	defer cancel()
	// Only the request goroutine mutates Gin, source caches and cleanup
	// registration. Wait for both readers before returning an ordered error.
	var next *types.CachedFileData
	var nextErr error
	var wg sync.WaitGroup
	wg.Go(func() {
		defer func() {
			if r := recover(); r != nil {
				nextErr = fmt.Errorf("media download failed: %v", r)
			}
		}()
		next, nextErr = loadFromURL(ctx, b.URL, "token_counter")
	})
	data, err := loadFromURL(ctx, a.URL, "token_counter")
	if err != nil {
		cancel()
	}
	wg.Wait()
	if err != nil || nextErr != nil {
		if data != nil {
			_ = data.Close()
		}
		if next != nil {
			_ = next.Close()
		}
		if err != nil {
			return err
		}
		return nextErr
	}
	c.Set(keyA, data)
	c.Set(keyB, next)
	a.SetCache(data)
	b.SetCache(next)
	registerSourceForCleanup(c, a)
	registerSourceForCleanup(c, b)
	return nil
}

func loadFromURL(ctx context.Context, url string, reason ...string) (*types.CachedFileData, error) {
	maxFileSize := constant.MaxFileDownloadMB * 1024 * 1024
	resp, err := doDownloadRequest(ctx, url, reason...)
	if err != nil {
		return nil, fmt.Errorf("failed to download file from %s: %w", url, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("failed to download file, status code: %d", resp.StatusCode)
	}

	return cacheDownload(ctx, resp, url, int64(maxFileSize))
}

// cacheDownload encodes complete groups of three input bytes. The disk
// threshold and quota apply to the encoded bytes, even for chunked downloads.
func cacheDownload(ctx context.Context, resp *http.Response, url string, limit int64) (*types.CachedFileData, error) {
	const chunk = 48 << 10
	reader := bufio.NewReaderSize(io.LimitReader(resp.Body, limit+1), chunk)
	var encoded []byte
	var memory strings.Builder
	var file *os.File
	var size, reserved int64
	var mime, format string
	var config *image.Config
	disk := common.GetDiskCacheConfig()
	threshold := int64(disk.ThresholdMB) << 20
	defer func() {
		if file != nil {
			file.Close()
			os.Remove(file.Name())
			common.DecrementDiskFiles(reserved)
		}
	}()

	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		data, err := reader.Peek(chunk)
		if err != nil && err != io.EOF {
			return nil, fmt.Errorf("failed to read file content: %w", err)
		}
		if size+int64(len(data)) > limit {
			return nil, fmt.Errorf("file size exceeds maximum allowed size: %dMB", constant.MaxFileDownloadMB)
		}
		if size == 0 {
			mime = smartDetectMimeType(resp, url, data)
			if strings.HasPrefix(mime, "image/") {
				if cfg, kind, e := decodeImageConfig(data); e == nil {
					config, format = &cfg, kind
				}
			}
			encoded = make([]byte, base64.StdEncoding.EncodedLen(len(data)))
			if resp.ContentLength > 0 && resp.ContentLength <= limit {
				hint := int64(base64.StdEncoding.EncodedLen(int(resp.ContentLength)))
				if disk.Enabled {
					hint = min(hint, max(threshold, 0))
				}
				memory.Grow(int(min(hint, 8<<20)))
			}
		}
		if len(data) == 0 {
			break
		}
		block := encoded[:base64.StdEncoding.EncodedLen(len(data))]
		base64.StdEncoding.Encode(block, data)
		size += int64(len(data))
		_, _ = reader.Discard(len(data))

		// A short write can leave part of this block on disk. Restore only the
		// fully written prefix and append the current block once in memory.
		if file != nil {
			prefix := reserved
			if common.TryGrowDiskCache(int64(len(block))) {
				reserved += int64(len(block))
				if n, e := file.Write(block); e == nil && n == len(block) {
					continue
				}
			}
			memory.Grow(int(prefix) + len(block))
			if _, e := io.CopyN(&memory, io.NewSectionReader(file, 0, prefix), prefix); e != nil {
				return nil, e
			}
			file.Close()
			os.Remove(file.Name())
			common.DecrementDiskFiles(reserved)
			file = nil
		}
		memory.Write(block)
		if disk.Enabled && int64(memory.Len()) >= threshold {
			disk.Enabled = false
			reserved = int64(memory.Len())
			if common.TryReserveDiskCache(reserved) {
				_, dst, e := common.CreateDiskCacheFile(common.DiskCacheTypeFile)
				if e == nil {
					if _, e = dst.WriteString(memory.String()); e == nil {
						file = dst
						memory.Reset()
						continue
					}
					dst.Close()
					os.Remove(dst.Name())
				}
				common.DecrementDiskFiles(reserved)
			}
		}
	}
	var cached *types.CachedFileData
	if file != nil {
		if err := file.Close(); err != nil {
			return nil, err
		}
		cached = types.NewDiskCachedData(file.Name(), mime, size)
		cached.DiskSize = reserved
		cached.OnClose = common.DecrementDiskFiles
		file = nil
	} else {
		cached = types.NewMemoryCachedData(memory.String(), mime, size)
	}
	cached.ImageConfig, cached.ImageFormat = config, format
	// Some JPEGs have a large metadata prefix and HEIF can store dimensions
	// at the end. Only those cases need to look past the first block.
	if config == nil && size > chunk && (strings.HasPrefix(mime, "image/") || mime == "application/octet-stream") {
		if cfg, kind, e := cachedImageConfig(cached); e == nil {
			cached.ImageConfig, cached.ImageFormat = &cfg, kind
			if mime == "application/octet-stream" {
				cached.MimeType = "image/" + kind
			}
		}
	}
	return cached, nil
}

// smartDetectMimeType 智能检测 MIME 类型
func smartDetectMimeType(resp *http.Response, url string, fileBytes []byte) string {
	// 1. 尝试从 Content-Type header 获取
	mimeType := resp.Header.Get("Content-Type")
	if idx := strings.Index(mimeType, ";"); idx != -1 {
		mimeType = strings.TrimSpace(mimeType[:idx])
	}
	if mimeType != "" && mimeType != "application/octet-stream" {
		return mimeType
	}

	// 2. 尝试从 Content-Disposition header 的 filename 获取
	if cd := resp.Header.Get("Content-Disposition"); cd != "" {
		parts := strings.SplitSeq(cd, ";")
		for part := range parts {
			part = strings.TrimSpace(part)
			if strings.HasPrefix(strings.ToLower(part), "filename=") {
				name := strings.TrimSpace(strings.TrimPrefix(part, "filename="))
				// 移除引号
				if len(name) > 2 && name[0] == '"' && name[len(name)-1] == '"' {
					name = name[1 : len(name)-1]
				}
				if dot := strings.LastIndex(name, "."); dot != -1 && dot+1 < len(name) {
					ext := strings.ToLower(name[dot+1:])
					if ext != "" {
						mt := GetMimeTypeByExtension(ext)
						if mt != "application/octet-stream" {
							return mt
						}
					}
				}
				break
			}
		}
	}

	// 3. 尝试从 URL 路径获取扩展名
	mt := guessMimeTypeFromURL(url)
	if mt != "application/octet-stream" {
		return mt
	}

	// 4. 使用 http.DetectContentType 内容嗅探
	if len(fileBytes) > 0 {
		sniffed := http.DetectContentType(fileBytes)
		if sniffed != "" && sniffed != "application/octet-stream" {
			// 去除可能的 charset 参数
			if idx := strings.Index(sniffed, ";"); idx != -1 {
				sniffed = strings.TrimSpace(sniffed[:idx])
			}
			return sniffed
		}

		// 4.5 尝试 HEIF/HEIC 检测（Go 标准库不识别）
		if heifMime := detectHEIF(fileBytes); heifMime != "" {
			return heifMime
		}
	}

	// 5. 尝试作为图片解码获取格式
	if len(fileBytes) > 0 {
		if _, format, err := decodeImageConfig(fileBytes); err == nil && format != "" {
			return "image/" + strings.ToLower(format)
		}
	}

	// 最终回退
	return "application/octet-stream"
}

// loadFromBase64 从 base64 字符串加载文件
func loadFromBase64(base64String string, providedMimeType string) (*types.CachedFileData, error) {
	var mimeType string
	var cleanBase64 string

	// 处理 data: 前缀
	if strings.HasPrefix(base64String, "data:") {
		before, after, ok := strings.Cut(base64String, ",")
		if ok {
			header := before
			cleanBase64 = after

			if strings.Contains(header, ":") && strings.Contains(header, ";") {
				mimeStart := strings.Index(header, ":") + 1
				mimeEnd := strings.Index(header, ";")
				if mimeStart < mimeEnd {
					mimeType = header[mimeStart:mimeEnd]
				}
			}
		} else {
			cleanBase64 = base64String
		}
	} else {
		cleanBase64 = base64String
	}

	if providedMimeType != "" {
		mimeType = providedMimeType
	}

	decodedData, err := base64.StdEncoding.DecodeString(cleanBase64)
	if err != nil {
		return nil, fmt.Errorf("failed to decode base64 data: %w", err)
	}

	base64Size := int64(len(cleanBase64))
	var cachedData *types.CachedFileData

	if common.TryReserveDiskCache(base64Size) {
		diskPath, err := common.WriteDiskCacheFileString(common.DiskCacheTypeFile, cleanBase64)
		if err != nil {
			common.DecrementDiskFiles(base64Size)
			cachedData = types.NewMemoryCachedData(cleanBase64, mimeType, int64(len(decodedData)))
		} else {
			cachedData = types.NewDiskCachedData(diskPath, mimeType, int64(len(decodedData)))
			cachedData.DiskSize = base64Size
			cachedData.OnClose = common.DecrementDiskFiles
		}
	} else {
		cachedData = types.NewMemoryCachedData(cleanBase64, mimeType, int64(len(decodedData)))
	}

	if mimeType == "" || strings.HasPrefix(mimeType, "image/") {
		config, format, err := decodeImageConfig(decodedData)
		if err == nil {
			cachedData.ImageConfig = &config
			cachedData.ImageFormat = format
			if mimeType == "" {
				cachedData.MimeType = "image/" + format
			}
		}
	}

	return cachedData, nil
}

// GetImageConfig 获取图片配置
func GetImageConfig(c *gin.Context, source types.FileSource) (image.Config, string, error) {
	cachedData, err := LoadFileSource(c, source, "get_image_config")
	if err != nil {
		return image.Config{}, "", err
	}

	if cachedData.ImageConfig != nil {
		return *cachedData.ImageConfig, cachedData.ImageFormat, nil
	}

	config, format, err := cachedImageConfig(cachedData)
	if err != nil {
		return image.Config{}, "", err
	}

	cachedData.ImageConfig = &config
	cachedData.ImageFormat = format

	return config, format, nil
}

// cachedImageConfig normally only consumes the decoded image header.
func cachedImageConfig(data *types.CachedFileData) (image.Config, string, error) {
	src, err := data.OpenBase64()
	if err != nil {
		return image.Config{}, "", fmt.Errorf("failed to get base64 data: %w", err)
	}
	defer src.Close()
	reader := bufio.NewReader(base64.NewDecoder(base64.StdEncoding, src))
	header, _ := reader.Peek(12)
	if detectHEIF(header) != "" {
		raw, err := io.ReadAll(reader)
		if err != nil {
			return image.Config{}, "", err
		}
		return decodeImageConfig(raw)
	}
	return image.DecodeConfig(reader)
}

// GetBase64Data 获取 base64 编码的数据
func GetBase64Data(c *gin.Context, source types.FileSource, reason ...string) (string, string, error) {
	cachedData, err := LoadFileSource(c, source, reason...)
	if err != nil {
		return "", "", err
	}
	base64Str, err := cachedData.GetBase64Data()
	if err != nil {
		return "", "", fmt.Errorf("failed to get base64 data: %w", err)
	}
	return base64Str, cachedData.MimeType, nil
}

// GetMimeType 获取文件的 MIME 类型
func GetMimeType(c *gin.Context, source types.FileSource) (string, error) {
	if source.HasCache() {
		return source.GetCache().MimeType, nil
	}

	if urlSource, ok := source.(*types.URLSource); ok {
		mimeType, err := GetFileTypeFromUrl(c, urlSource.URL, "get_mime_type")
		if err == nil && mimeType != "" && mimeType != "application/octet-stream" {
			return mimeType, nil
		}
	}

	cachedData, err := LoadFileSource(c, source, "get_mime_type")
	if err != nil {
		return "", err
	}
	return cachedData.MimeType, nil
}

// DetectFileType 检测文件类型
func DetectFileType(mimeType string) types.FileType {
	if strings.HasPrefix(mimeType, "image/") {
		return types.FileTypeImage
	}
	if strings.HasPrefix(mimeType, "audio/") {
		return types.FileTypeAudio
	}
	if strings.HasPrefix(mimeType, "video/") {
		return types.FileTypeVideo
	}
	return types.FileTypeFile
}

// decodeImageConfig 从字节数据解码图片配置
func decodeImageConfig(data []byte) (image.Config, string, error) {
	reader := bytes.NewReader(data)

	config, format, err := image.DecodeConfig(reader)
	if err == nil {
		return config, format, nil
	}

	reader.Seek(0, io.SeekStart)
	config, err = webp.DecodeConfig(reader)
	if err == nil {
		return config, "webp", nil
	}

	// Try HEIF/HEIC: parse ISOBMFF ispe box for dimensions
	if heifMime := detectHEIF(data); heifMime != "" {
		formatName := "heif"
		if heifMime == "image/heic" {
			formatName = "heic"
		}
		if w, h, ok := parseHEIFDimensions(data); ok {
			return image.Config{Width: w, Height: h}, formatName, nil
		}
		return image.Config{}, "", fmt.Errorf("failed to decode HEIF/HEIC image dimensions")
	}

	return image.Config{}, "", fmt.Errorf("failed to decode image config: unsupported format")
}

// detectHEIF checks ISOBMFF magic bytes to detect HEIC/HEIF files.
// Returns "image/heic", "image/heif", or "" if not recognized.
func detectHEIF(data []byte) string {
	if len(data) < 12 {
		return ""
	}
	// ISOBMFF: bytes[4:8] must be "ftyp"
	if string(data[4:8]) != "ftyp" {
		return ""
	}
	brand := string(data[8:12])
	switch brand {
	case "heic", "heix", "hevc", "hevx", "heim", "heis":
		return "image/heic"
	case "mif1", "msf1":
		return "image/heif"
	default:
		return ""
	}
}

// parseHEIFDimensions parses ISOBMFF box tree to find the ispe box
// and extract image width/height. Returns (width, height, ok).
func parseHEIFDimensions(data []byte) (int, int, bool) {
	size := len(data)
	if size < 12 {
		return 0, 0, false
	}

	// Walk top-level boxes to find "meta"
	offset := 0
	for offset+8 <= size {
		boxSize := int(binary.BigEndian.Uint32(data[offset : offset+4]))
		boxType := string(data[offset+4 : offset+8])
		headerLen := 8

		if boxSize == 1 {
			// 64-bit extended size
			if offset+16 > size {
				break
			}
			boxSize = int(binary.BigEndian.Uint64(data[offset+8 : offset+16]))
			headerLen = 16
		} else if boxSize == 0 {
			// box extends to end of data
			boxSize = size - offset
		}

		if boxSize < headerLen || offset+boxSize > size {
			break
		}

		if boxType == "meta" {
			// meta is a full box: 4 bytes version/flags after header
			metaData := data[offset+headerLen : offset+boxSize]
			if len(metaData) < 4 {
				return 0, 0, false
			}
			return findISPE(metaData[4:])
		}
		offset += boxSize
	}
	return 0, 0, false
}

// findISPE recursively searches for the ispe box within container boxes.
// Path: meta -> iprp -> ipco -> ispe
func findISPE(data []byte) (int, int, bool) {
	offset := 0
	size := len(data)
	for offset+8 <= size {
		boxSize := int(binary.BigEndian.Uint32(data[offset : offset+4]))
		boxType := string(data[offset+4 : offset+8])
		if boxSize < 8 || offset+boxSize > size {
			break
		}
		content := data[offset+8 : offset+boxSize]
		switch boxType {
		case "iprp", "ipco":
			if w, h, ok := findISPE(content); ok {
				return w, h, true
			}
		case "ispe":
			// ispe is a full box: 4 bytes version/flags, then 4 bytes width, 4 bytes height
			if len(content) >= 12 {
				w := int(binary.BigEndian.Uint32(content[4:8]))
				h := int(binary.BigEndian.Uint32(content[8:12]))
				if w > 0 && h > 0 {
					return w, h, true
				}
			}
		}
		offset += boxSize
	}
	return 0, 0, false
}

// guessMimeTypeFromURL 从 URL 猜测 MIME 类型
func guessMimeTypeFromURL(url string) string {
	cleanedURL := url
	if q := strings.Index(cleanedURL, "?"); q != -1 {
		cleanedURL = cleanedURL[:q]
	}

	if slash := strings.LastIndex(cleanedURL, "/"); slash != -1 && slash+1 < len(cleanedURL) {
		last := cleanedURL[slash+1:]
		if dot := strings.LastIndex(last, "."); dot != -1 && dot+1 < len(last) {
			ext := strings.ToLower(last[dot+1:])
			return GetMimeTypeByExtension(ext)
		}
	}

	return "application/octet-stream"
}
