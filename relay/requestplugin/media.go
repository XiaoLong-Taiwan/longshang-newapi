package requestplugin

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	"image/color"
	_ "image/gif"
	"image/jpeg"
	"image/png"
	"math"
	"runtime"
	"strings"
	"sync"

	"github.com/MoeForge/moego/base64"
	fastpng "github.com/MoeForge/moego/png"
	"github.com/MoeForge/moego/webp"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/requestpatch"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/tidwall/gjson"
	"golang.org/x/image/draw"
	"golang.org/x/image/riff"
	"golang.org/x/image/vp8"
	"golang.org/x/image/vp8l"
	_ "golang.org/x/image/webp"
	"golang.org/x/sync/semaphore"
)

// Limits of media.reencode.
const (
	maxReencodeBytes  = 20 << 20
	maxReencodePixels = 40_000_000
)

// Limit decoded pixels across requests as well as the number of workers.
// One full-size image can run alone, while smaller images can share the budget.
var reencodePixels = semaphore.NewWeighted(maxReencodePixels)

type imageReencodePool struct {
	slots  *semaphore.Weighted
	encode func(context.Context, inlineMedia, requestpatch.Effect) ([]requestpatch.Operation, *relaycommon.RequestPluginMediaChange, error)
}

// Read the process limit after startup has loaded .env.
var processImageEncoders = sync.OnceValue(func() *imageReencodePool {
	limit := common.GetEnvOrDefault("IMAGE_REENCODE_CONCURRENCY", 0)
	if limit <= 0 {
		limit = runtime.GOMAXPROCS(0)
	}
	return &imageReencodePool{slots: semaphore.NewWeighted(int64(limit)), encode: reencodeMedia}
})

// inlineMedia is one inline media string of a JSON body: a base64 data URL,
// or the data of a Claude base64 source, a Gemini inline data part or a chat
// input_audio part, whose mime type or audio format is a sibling member.
type inlineMedia struct {
	// path is the JSON Pointer of the media string.
	path string
	// mimePath is the JSON Pointer of the sibling mime type member; empty
	// for a data URL and for input_audio.
	mimePath string
	mime     string
	// data is the base64 payload.
	data string
	// filename is the sibling filename member of a chat or Responses file.
	filename string
	// audio marks input_audio data, whose format names its mime type.
	audio bool
}

// size is the decoded byte length of the payload.
func (m inlineMedia) size() int {
	return len(m.data)*3/4 - strings.Count(m.data[max(0, len(m.data)-2):], "=")
}

// dimensions reads the pixel size of an image from its header; zero when the
// media is not an image the host decodes.
func (m inlineMedia) dimensions() (int, int) {
	if !strings.HasPrefix(m.mime, "image/") {
		return 0, 0
	}
	config, _, err := image.DecodeConfig(base64.NewDecoder(base64.StdEncoding, strings.NewReader(m.data)))
	if err != nil {
		return 0, 0
	}
	return config.Width, config.Height
}

// scanMedia finds the inline media of a JSON body and returns the body with
// each media string replaced by "[media:N]", the view a stage hook reads.
func scanMedia(body []byte) ([]byte, []inlineMedia) {
	if !bytes.Contains(body, []byte("base64")) && !bytes.Contains(body, []byte("nlineData")) && !bytes.Contains(body, []byte("nline_data")) && !bytes.Contains(body, []byte("input_audio")) {
		return body, nil
	}
	var view bytes.Buffer
	// Media payloads become short placeholders. A view must not reserve
	// another copy of the entire base64 request up front.
	view.Grow(min(len(body), 4096))
	var media []inlineMedia
	walkMedia(gjson.ParseBytes(body), "", "", &view, &media)
	if len(media) == 0 {
		return body, nil
	}
	return view.Bytes(), media
}

func walkMedia(value gjson.Result, pointer, key string, view *bytes.Buffer, media *[]inlineMedia) {
	switch {
	case value.IsObject():
		mimeMember := ""
		if value.Get("type").Str == "base64" && value.Get("media_type").Type == gjson.String {
			mimeMember = "media_type"
		} else if key == "inlineData" || key == "inline_data" {
			for _, name := range []string{"mimeType", "mime_type"} {
				if value.Get(name).Type == gjson.String {
					mimeMember = name
				}
			}
		} else if key == "input_audio" && value.Get("format").Type == gjson.String {
			mimeMember = "format"
		}
		view.WriteByte('{')
		first := true
		own := len(*media)
		filename := ""
		value.ForEach(func(name, member gjson.Result) bool {
			if !first {
				view.WriteByte(',')
			}
			first = false
			view.WriteString(name.Raw)
			view.WriteByte(':')
			memberPointer := pointer + "/" + escapePointer(name.String())
			if mimeMember != "" && name.String() == "data" && member.Type == gjson.String {
				item := inlineMedia{path: memberPointer, mimePath: pointer + "/" + mimeMember, mime: value.Get(mimeMember).Str, data: member.Str}
				if mimeMember == "format" {
					item.mimePath, item.mime, item.audio = "", "audio/"+strings.ToLower(item.mime), true
				}
				writePlaceholder(view, media, item)
				return true
			}
			if name.String() == "filename" && member.Type == gjson.String {
				filename = member.Str
			}
			walkMedia(member, memberPointer, name.String(), view, media)
			return true
		})
		view.WriteByte('}')
		// A file's name is a sibling of its data URL.
		for index := own; filename != "" && index < len(*media); index++ {
			if item := &(*media)[index]; strings.LastIndexByte(item.path, '/') == len(pointer) && strings.HasPrefix(item.path, pointer) {
				item.filename = filename
			}
		}
	case value.IsArray():
		view.WriteByte('[')
		index := 0
		value.ForEach(func(_, item gjson.Result) bool {
			if index > 0 {
				view.WriteByte(',')
			}
			walkMedia(item, fmt.Sprintf("%s/%d", pointer, index), "", view, media)
			index++
			return true
		})
		view.WriteByte(']')
	case value.Type == gjson.String:
		if header, data, found := strings.Cut(value.Str, ","); found && strings.HasPrefix(header, "data:") && strings.HasSuffix(header, ";base64") {
			mime, _, _ := strings.Cut(strings.TrimPrefix(header, "data:"), ";")
			writePlaceholder(view, media, inlineMedia{path: pointer, mime: mime, data: data})
			return
		}
		view.WriteString(value.Raw)
	default:
		view.WriteString(value.Raw)
	}
}

func writePlaceholder(view *bytes.Buffer, media *[]inlineMedia, item inlineMedia) {
	fmt.Fprintf(view, `"[media:%d]"`, len(*media))
	*media = append(*media, item)
}

func escapePointer(token string) string {
	return strings.ReplaceAll(strings.ReplaceAll(token, "~", "~0"), "/", "~1")
}

type mediaReencodeResult struct {
	ops    []requestpatch.Operation
	change *relaycommon.RequestPluginMediaChange
	err    error
}

// reencode returns one result per effect, in the order the plugin supplied.
// Each request waits for only its next image so other requests can take a turn.
func (p *imageReencodePool) reencode(ctx context.Context, media []inlineMedia, effects []requestpatch.Effect) []mediaReencodeResult {
	results := make([]mediaReencodeResult, len(effects))
	admission, stop := context.WithCancel(ctx)
	defer stop()
	var workers sync.WaitGroup
	for i, effect := range effects {
		item := media[effect.Media]
		if item.size() > maxReencodeBytes {
			continue
		}
		if err := p.slots.Acquire(admission, 1); err != nil {
			results[i].err = err
			break
		}
		result := &results[i]
		encode := func() {
			defer func() {
				if recover() != nil {
					result.err = fmt.Errorf("media %s cannot be encoded", item.path)
				}
				if result.err != nil {
					// Stop admitting work. Earlier images finish so their errors
					// are still reported in effect order.
					stop()
				}
				p.slots.Release(1)
			}()
			result.ops, result.change, result.err = p.encode(ctx, item, effect)
		}
		if i == len(effects)-1 {
			encode()
		} else {
			workers.Go(encode)
		}
	}
	workers.Wait()
	return results
}

// smallerImage writes into the source file's buffer after decoding. Once
// the output would be as large as the source, it can never replace it.
type smallerImage []byte

var errImageNotSmaller = errors.New("re-encoded image is not smaller")

func (out *smallerImage) Write(p []byte) (int, error) {
	if len(p) >= cap(*out)-len(*out) {
		return 0, errImageNotSmaller
	}
	*out = append(*out, p...)
	return len(p), nil
}

// compositeJPEGWhite consumes an exclusively owned NRGBA image. Once opaque,
// its pixels are also a valid RGBA buffer for the existing JPEG encoder.
func compositeJPEGWhite(ctx context.Context, src *image.NRGBA) (*image.RGBA, error) {
	for y := range src.Rect.Dy() {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		start := y * src.Stride
		row := src.Pix[start : start+4*src.Rect.Dx()]
		for len(row) >= 4 {
			alpha := uint32(row[3])
			if alpha != 255 {
				// Match draw.Over's 16-bit premultiplication and rounding.
				white := 257 * (255 - alpha)
				for c := range 3 {
					row[c] = byte((uint32(row[c])*257*alpha/255 + white) >> 8)
				}
				row[3] = 255
			}
			row = row[4:]
		}
	}
	return &image.RGBA{Pix: src.Pix, Stride: src.Stride, Rect: src.Rect}, nil
}

// reencodeMedia decodes an inline image and encodes it again as a
// media.reencode effect asks. It returns the json.patch operations that
// replace the media string and its mime type, and the change for the public
// record; none when the new bytes are not smaller or the image is an
// animated GIF or over the limits.
func reencodeMedia(ctx context.Context, item inlineMedia, effect requestpatch.Effect) ([]requestpatch.Operation, *relaycommon.RequestPluginMediaChange, error) {
	raw, err := base64.StdEncoding.DecodeString(item.data)
	if err != nil {
		return nil, nil, fmt.Errorf("media %s is not valid base64", item.path)
	}
	config, format, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil {
		return nil, nil, fmt.Errorf("media %s is not a jpeg, png, gif or webp image", item.path)
	}
	pixels := int64(config.Width) * int64(config.Height)
	if pixels > maxReencodePixels || format == "gif" && gifAnimated(raw) {
		return nil, nil, nil
	}
	// With a VP8X chunk the size read above is the canvas the chunk declares,
	// while the decoder decodes the frame at its own size: the two must agree
	// for the pixel bound to hold.
	if format == "webp" {
		if width, height, err := webpFrameSize(raw); err != nil || width != config.Width || height != config.Height {
			return nil, nil, fmt.Errorf("media %s cannot be decoded", item.path)
		}
	}
	if err = reencodePixels.Acquire(ctx, pixels); err != nil {
		return nil, nil, err
	}
	defer reencodePixels.Release(pixels)
	img, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, nil, fmt.Errorf("media %s cannot be decoded", item.path)
	}
	if err = ctx.Err(); err != nil {
		return nil, nil, err
	}
	bounds := img.Bounds()
	if longest := max(bounds.Dx(), bounds.Dy()); effect.MaxSide > 0 && longest > effect.MaxSide {
		width := max(1, int(int64(bounds.Dx())*int64(effect.MaxSide)/int64(longest)))
		height := max(1, int(int64(bounds.Dy())*int64(effect.MaxSide)/int64(longest)))
		scaled := image.NewNRGBA(image.Rect(0, 0, width, height))
		if err = downscaleImage(ctx, scaled, img); err != nil {
			return nil, nil, err
		}
		img = scaled
	}
	var transparent bool
	target := effect.Format
	if target == "auto" || target == "jpeg" {
		opaque, known := img.(interface{ Opaque() bool })
		transparent = !known || !opaque.Opaque()
	}
	if target == "auto" {
		target = "jpeg"
		if transparent {
			target = "png"
		}
	}
	if err = ctx.Err(); err != nil {
		return nil, nil, err
	}
	// Decode read the file through a bytes.Reader. The pixels no longer
	// depend on raw, and the original JSON still owns the base64 string.
	encoded := smallerImage(raw[:0:len(raw)])
	switch target {
	case "jpeg":
		if transparent {
			// Both the decoded pixels and the optional scaled image belong
			// exclusively to this re-encode. Auto keeps transparent PNGs.
			if pixels, ok := img.(*image.NRGBA); ok {
				img, err = compositeJPEGWhite(ctx, pixels)
				if err != nil {
					return nil, nil, err
				}
			} else {
				canvas := image.NewRGBA(img.Bounds())
				draw.Draw(canvas, canvas.Bounds(), image.White, image.Point{}, draw.Src)
				draw.Draw(canvas, canvas.Bounds(), img, img.Bounds().Min, draw.Over)
				img = canvas
			}
		}
		quality := effect.Quality
		if quality == 0 {
			quality = jpeg.DefaultQuality
		}
		err = jpeg.Encode(&encoded, img, &jpeg.Options{Quality: quality})
	case "png":
		// The fast encoder pools its scanline buffers. Keep unusually wide
		// rows out of the pool even when the total pixel count is small.
		if img.Bounds().Dx() > 16384 {
			err = png.Encode(&encoded, img)
		} else {
			encoder := fastpng.Encoder{KeepColorType: true}
			err = encoder.Encode(&encoded, img)
		}
	case "webp":
		err = webp.Encode(&encoded, img)
	default:
		return nil, nil, fmt.Errorf("format %q is not supported", effect.Format)
	}
	if errors.Is(err, errImageNotSmaller) {
		return nil, nil, nil
	}
	if err != nil {
		return nil, nil, fmt.Errorf("media %s cannot be encoded as %s", item.path, target)
	}

	mime := "image/" + target
	var payload string
	if item.mimePath == "" {
		payload = base64.EncodeDataURL(mime, encoded)
	} else {
		payload = base64.StdEncoding.EncodeToString(encoded)
	}
	value, err := common.Marshal(payload)
	if err != nil {
		return nil, nil, err
	}
	ops := []requestpatch.Operation{{Op: "replace", Path: item.path, Value: value}}
	if item.mimePath != "" {
		mimeValue, err := common.Marshal(mime)
		if err != nil {
			return nil, nil, err
		}
		ops = append(ops, requestpatch.Operation{Op: "replace", Path: item.mimePath, Value: mimeValue})
	}
	return ops, &relaycommon.RequestPluginMediaChange{
		From:     relaycommon.RequestPluginMediaForm{Mime: item.mime, Bytes: len(raw)},
		To:       relaycommon.RequestPluginMediaForm{Mime: mime, Bytes: len(encoded)},
		Lossless: target != "jpeg",
	}, nil
}

type scaleSample struct {
	start     int
	weights   []float64
	normalize float64
}

// catmullSamples maps destination pixel centers into the source image.
// Use the same widened kernel and rounding as x/image/draw when shrinking.
func catmullSamples(src, dst int) ([]scaleSample, int) {
	scale := float64(src) / float64(dst)
	radius, inv := draw.CatmullRom.Support*scale, 1/scale
	weights := make([]float64, 0, 4*src+2*dst)
	samples := make([]scaleSample, dst)
	longest := 0
	for i := range dst {
		center := float64((float64(i)+0.5)*scale) - 0.5
		first := max(0, int(math.Floor(center-radius)))
		end := min(src, int(math.Ceil(center+radius)))
		mark := len(weights)
		sum := 0.0
		for j := first; j < end; j++ {
			d := math.Abs((center - float64(j)) * inv)
			w := 0.0
			if d < draw.CatmullRom.Support {
				w = draw.CatmullRom.At(d)
			}
			weights = append(weights, w)
			sum += w
		}
		samples[i] = scaleSample{first, weights[mark:], 1 / sum}
		longest = max(longest, end-first)
	}
	return samples, longest
}

// downscaleImage keeps just the horizontally filtered rows needed by the
// current output row. Windows advance monotonically, so each input row is
// converted once, including when the scale ratio is fractional.
func downscaleImage(ctx context.Context, dst *image.NRGBA, src image.Image) error {
	sb, db := src.Bounds(), dst.Bounds()
	sw, sh, dw, dh := sb.Dx(), sb.Dy(), db.Dx(), db.Dy()
	input, ok := src.(image.RGBA64Image)
	// Use the standard scaler for small scratch buffers (up to 1 MiB)
	// and avoid caching very long scanlines for unusually thin images.
	if !ok || max(sw, sh) > 65536 || int64(dw)*int64(sh) <= 1<<15 {
		draw.CatmullRom.Scale(dst, db, src, sb, draw.Src, nil)
		return ctx.Err()
	}
	cols, _ := catmullSamples(sw, dw)
	rows, ringSize := catmullSamples(sh, dh)
	strip := make([][4]float64, ringSize*dw)
	line := make([]color.RGBA64, sw)
	out := make([][4]float64, dw)
	next := 0
	for y, v := range rows {
		clear(out)
		for k, weight := range v.weights {
			sy := v.start + k
			at := (sy % ringSize) * dw
			row := strip[at : at+dw]
			if sy >= next {
				if err := ctx.Err(); err != nil {
					return err
				}
				downscaleRow(row, cols, line, input, sb.Min.Y+sy)
				next = sy + 1
			}
			for x, p := range row {
				out[x][0] += float64(p[0] * weight)
				out[x][1] += float64(p[1] * weight)
				out[x][2] += float64(p[2] * weight)
				out[x][3] += float64(p[3] * weight)
			}
		}
		for x, p := range out {
			a := p[3]
			dst.SetRGBA64(db.Min.X+x, db.Min.Y+y, color.RGBA64{
				R: channel16(min(p[0], a) * v.normalize),
				G: channel16(min(p[1], a) * v.normalize),
				B: channel16(min(p[2], a) * v.normalize),
				A: channel16(a * v.normalize),
			})
		}
	}
	return ctx.Err()
}

// Keep premultiplied colors at full precision until the vertical pass.
func downscaleRow(row [][4]float64, cols []scaleSample, line []color.RGBA64, src image.RGBA64Image, y int) {
	left := src.Bounds().Min.X
	if gray, ok := src.(*image.Gray); ok {
		line := gray.Pix[gray.PixOffset(left, y):]
		for x, h := range cols {
			var sum float64
			for j, weight := range h.weights {
				sum += float64(float64(uint16(line[h.start+j])*0x101) * weight)
			}
			level := sum * (h.normalize / 65535)
			row[x] = [4]float64{level, level, level, 1}
		}
		return
	}
	for x := range line {
		line[x] = src.RGBA64At(left+x, y)
	}
	_, opaque := src.(*image.YCbCr)
	for x, h := range cols {
		var r, g, b, a float64
		pixels := line[h.start : h.start+len(h.weights)]
		for j, w := range h.weights {
			c := pixels[j]
			r += float64(float64(c.R) * w)
			g += float64(float64(c.G) * w)
			b += float64(float64(c.B) * w)
			a += float64(float64(c.A) * w)
		}
		mul := h.normalize / 65535
		row[x] = [4]float64{r * mul, g * mul, b * mul, a * mul}
		if opaque {
			row[x][3] = 1
		}
	}
}

func channel16(value float64) uint16 {
	return uint16(min(65535, max(0, int(float64(65535*value)+0.5))))
}

// webpFrameSize reads the size of a WebP image's frame from the header of
// its first VP8 or VP8L chunk.
func webpFrameSize(data []byte) (int, int, error) {
	_, chunks, err := riff.NewReader(bytes.NewReader(data))
	if err != nil {
		return 0, 0, err
	}
	for {
		id, length, chunk, err := chunks.Next()
		if err != nil {
			return 0, 0, err
		}
		switch id {
		case riff.FourCC{'V', 'P', '8', ' '}:
			decoder := vp8.NewDecoder()
			decoder.Init(chunk, int(length))
			header, err := decoder.DecodeFrameHeader()
			return header.Width, header.Height, err
		case riff.FourCC{'V', 'P', '8', 'L'}:
			config, err := vp8l.DecodeConfig(chunk)
			return config.Width, config.Height, err
		}
	}
}

// gifAnimated reports a GIF with more than one image. It walks the block
// structure without decoding any pixels.
func gifAnimated(data []byte) bool {
	if len(data) < 13 {
		return false
	}
	position := 13
	if data[10]&0x80 != 0 {
		position += 3 << (data[10]&7 + 1)
	}
	frames := 0
	for position < len(data) {
		switch data[position] {
		case 0x21: // extension: introducer and label, then data sub-blocks
			position += 2
		case 0x2C: // image descriptor
			if frames++; frames > 1 {
				return true
			}
			if position+10 > len(data) {
				return false
			}
			flags := data[position+9]
			position += 10
			if flags&0x80 != 0 {
				position += 3 << (flags&7 + 1)
			}
			position++ // LZW minimum code size
		default: // trailer
			return false
		}
		for position < len(data) && data[position] != 0 {
			position += int(data[position]) + 1
		}
		position++
	}
	return false
}
