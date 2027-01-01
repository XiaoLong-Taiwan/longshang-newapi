package tokenkit

import (
	"context"
	"strings"
	"testing"
	"testing/synctest"

	"github.com/QuantumNous/new-api/tokenkit/internal/rust"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tiktoken-go/tokenizer/codec"
)

func TestNativeRouting(t *testing.T) {
	// The former opt-out must no longer disable Rust, even on short text.
	t.Setenv("TOKENKIT_RUST", "0")
	require.True(t, RustEnabled())
	for _, model := range []string{"gpt-4o", "gpt-4"} {
		assert.Equal(t, 1, Count(model, "hello"), model)
		assert.Equal(t, 2048, Count(model, strings.Repeat("a123", 1024)), model)
		// More than 1 MiB, without a newline or an artificial byte cut.
		assert.Equal(t, 349526, Count(model, strings.Repeat("123", 349526)), model)
	}
	assert.Equal(t, 1, Estimate("gemini-3-flash", strings.Repeat("a", 1<<20+1)))
	assert.Equal(t, 2, Count("claude-sonnet-5", "hello"))
	assert.Zero(t, EstimateFamily(FamilyOpenAI, ""))
}

// The pinned Go codec is a test oracle only. The gateway never links it.
func referenceCount(t *testing.T, enc *codec.Codec, text string) int {
	t.Helper()
	total := 0
	for part := range tokenRuns(text) {
		n, err := enc.Count(part)
		require.NoError(t, err)
		total += n
	}
	return total
}

func TestNativeCountPreservesGoBoundaries(t *testing.T) {
	modern, legacy := codec.NewO200kBase(), codec.NewCl100kBase()
	// A unique prefix fills the long-piece cache before the recurring
	// values appear. Revisit both old and new entries after rotation.
	var fields strings.Builder
	for i := range 26 * 26 {
		fields.WriteString(" fieldname")
		fields.WriteByte('a' + byte(i/26))
		fields.WriteByte('a' + byte(i%26))
	}
	fields.WriteString(strings.Repeat(" recurringvalue fieldnameaa fieldnamezz", 4))
	for _, tc := range []struct{ name, text string }{
		{"late repeats", fields.String()},
		{"mark crossing run", strings.Repeat("a", 1023) + "\u0301b\u0300" + strings.Repeat("\u0301", 512)},
		{"contractions", strings.Repeat("We're CAN'T they've \tI'll C'est déjà fait.\r\n", 105)},
		{"chat", "user\n" + strings.Repeat("ReadHTTPHeader2   API: 34567.  ", 180)},
		{"indent", strings.Repeat("if ok:\n    x = 1\n    \n    y = 2\n", 180)},
		{"multilingual", strings.Repeat("請查看下列資料，cafe\u0301 한국어 👩‍💻 中国語。 \r\n", 100)},
		{"tool", strings.Repeat("{\"name\":\"tool\",\"args\":[0,false]} <|endoftext|> 1234\n", 95)},
		{"letters", strings.Repeat("a", 1023) + " " + strings.Repeat("b", 1024) + " " + strings.Repeat("c", 1025)},
		{"repeated cuts", strings.Repeat("臺灣", 1220)},
		{"dense matches", strings.Repeat("a1", 2047) + "字\r\n    \n   end" + strings.Repeat("b2", 5200)},
		{"invalid UTF-8", "bad\xff\xfe\xe2\x80text" + strings.Repeat("\xff", 1025) + "測試"},
		{"binary", strings.Repeat("text\x00and 👨‍👩‍👧‍👦 ", 260)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, referenceCount(t, modern, tc.text), Count("gpt-4o-mini", tc.text))
			want := referenceCount(t, legacy, tc.text)
			assert.Equal(t, want, Count("ft:gpt-4-0613:org", tc.text))
			assert.Equal(t, want, Count("gpt-3.5-turbo", tc.text))
		})
	}
}

func TestNativeCountsMixedRunsInOnePiece(t *testing.T) {
	// Different run classes can still form a single tokenizer match.
	// Check both sides of the heap/tree threshold without splitting the match.
	for _, n := range []int{2048, 8192, 8193, 16385} {
		assert.Equal(t, n, Count("gpt-4o", strings.Repeat("/\n", n)))
	}
	for _, n := range []int{8191, 8192} {
		// o200k merges the final slash into the preceding token.
		assert.Equal(t, n, Count("gpt-4o", strings.Repeat("/\n", n)+"/"))
	}
	for _, n := range []int{1024, 4096, 4097} {
		assert.Equal(t, 2*n, Count("gpt-4", strings.Repeat("!\ufe0f", n)))
	}
}

func TestDirectCutsPreserveBothEncodings(t *testing.T) {
	for _, tc := range []struct {
		name   string
		cl100k bool
		enc    *codec.Codec
	}{
		{"o200k", false, codec.NewO200kBase()},
		{"cl100k", true, codec.NewCl100kBase()},
	} {
		t.Run(tc.name, func(t *testing.T) {
			for _, text := range []string{
				"system\nReviewCode\nuser\n" + strings.Repeat("HTTPServer.StatusCode   x01 -30003  !B../, ", 128),
				"user\n{" + strings.Repeat("\"name\":\"get_weather\",\"args\":[24, false],", 128) + "\"end\":true}",
				strings.Repeat("1234567890", 512),
				"word " + strings.Repeat("X", 1024) + strings.Repeat(".", 1024) + strings.Repeat(" ", 1024) + "end  ",
				"user\n請檢查這批資料，保留欄位順序。中文API中ABCdeA中文XYZ中文AZ。",
				"we'll check DON'T I'M I'VE you're he'd it's foo'remark. 'read 'stuff '\n",
				"if ready {\r\n    process(item)\n}\n  \t**/\r\n//\r/!  \tword\n ",
				"a\n\nb a\r\nb a\tb a!\nb a \nb a\n b\u00a0\u2003  \n\u0085end",
				"Ṁíchãel č Ÿ あｱ𠀀。👨‍👩‍👧‍👦👋 한국어 Ⅷ１2٤٥.2²",
				"Hello world. " + strings.Repeat("Check these records. ", 400) + "中",
				"emoji!\t" + strings.Repeat("Check these records. ", 400) + "🙂",
			} {
				got, ok := rust.CountDirect(text, maxRunBytes, tc.cl100k)
				require.True(t, ok)
				assert.Equal(t, referenceCount(t, tc.enc, text), got)
			}
			for _, text := range []string{
				"cafe\u0301", "👩\ufe0f", "❤️\u0301hello  हिन्दी में अनुवाद करें।",
				"\u0301you\u0301'LL 🌍中文\u0300\u0301अक्षर",
				strings.Repeat("a", 1023) + "\u0301",
			} {
				got, ok := rust.CountDirect(text, maxRunBytes, tc.cl100k)
				require.Equal(t, tc.cl100k, ok)
				if ok {
					assert.Equal(t, referenceCount(t, tc.enc, text), got)
				}
			}
			for _, text := range []string{
				"\n    \n ", "we'ſ", "a\xff", strings.Repeat("a", 1025), strings.Repeat("中", 343),
				strings.Repeat("a", 1024) + "\u0301", strings.Repeat("\u0301", 512) + "a",
			} {
				_, ok := rust.CountDirect(text, maxRunBytes, tc.cl100k)
				assert.False(t, ok)
			}
		})
	}
}

// Simulate a large request holding the available bulk budget. Short work must
// still make progress and a canceled caller must not consume a slot or count.
func TestNativeAdmission(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		previous := workers
		workers = newNativeQueue(2)
		defer func() { workers = previous }()

		full, err := workers.acquire(t.Context(), operationO200k, 32<<20)
		require.NoError(t, err)
		assert.Greater(t, NativeStats().LargeReservedBytes, int64(0))
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		result := make(chan error, 1)
		go func() { _, err := CountContext(ctx, "gpt-4o", strings.Repeat("abc ", 1<<19)); result <- err }()
		synctest.Wait()
		require.Equal(t, int64(1), NativeStats().Waiting)
		assert.Equal(t, 1, Count("gpt-4", "hello"))
		assert.Equal(t, 2, Count("claude-sonnet-5", "hello"))
		cancel()
		require.ErrorIs(t, <-result, context.Canceled)
		full.release()

		snapshot := NativeStats()
		assert.Zero(t, snapshot.LargeReservedBytes)
		assert.Zero(t, snapshot.Waiting)
		assert.Zero(t, snapshot.Running)
		var canceled, queued, counts, estimates uint64
		for _, b := range snapshot.Buckets {
			canceled += b.Canceled
			queued += b.Queue.Count
			if b.Operation == "estimate" {
				estimates += b.Execution.Count
			} else {
				counts += b.Execution.Count
			}
		}
		assert.Equal(t, uint64(1), queued)
		assert.Equal(t, uint64(1), canceled)
		assert.Equal(t, uint64(2), counts)
		assert.Equal(t, uint64(1), estimates)
	})
}

func TestLargeReservationWhileWaitingForCPU(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		previous := workers
		workers = newNativeQueue(1)
		defer func() { workers = previous }()
		active, err := workers.acquire(t.Context(), operationO200k, 32)
		require.NoError(t, err)
		defer active.release()
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		result := make(chan error, 1)
		go func() {
			_, err := workers.acquire(ctx, operationO200k, 32<<20)
			result <- err
		}()
		synctest.Wait()
		snapshot := NativeStats()
		assert.Equal(t, int64(1), snapshot.Waiting)
		assert.Equal(t, snapshot.LargeBudgetBytes, snapshot.LargeReservedBytes)
		cancel()
		require.ErrorIs(t, <-result, context.Canceled)
		assert.Zero(t, NativeStats().LargeReservedBytes)
	})
}
