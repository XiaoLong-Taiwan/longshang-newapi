// A count-only BPE kernel. Go selects the vocabulary and supplies the
// general pattern boundaries for texts that need them.
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap};
use std::panic::catch_unwind;
use std::slice;
use std::sync::OnceLock;

mod estimate;
mod long_piece;
mod split;

static FEATURES: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/features.bin"));

// Some regex matches span multiple runs (alternating '/' and LF, for
// example). Keep their merge order intact without growing the pair heap.
const MAX_HEAP_PIECE_BYTES: usize = 16 * 1024;

type Vocab = HashMap<&'static [u8], u32>;
static O200K: OnceLock<Vocab> = OnceLock::new();
static CL100K: OnceLock<Vocab> = OnceLock::new();

fn vocabulary(cl100k: bool) -> &'static Vocab {
    if cl100k {
        CL100K.get_or_init(|| {
            load_ranks(
                include_bytes!(concat!(env!("OUT_DIR"), "/cl100k.bin")),
                100256,
            )
        })
    } else {
        O200K.get_or_init(|| {
            load_ranks(
                include_bytes!(concat!(env!("OUT_DIR"), "/o200k.bin")),
                199998,
            )
        })
    }
}

fn load_ranks(mut bytes: &'static [u8], size: usize) -> Vocab {
    let mut vocab = Vocab::with_capacity(size);
    while let Some((&size, rest)) = bytes.split_first() {
        let (token, tail) = rest.split_at(size as usize);
        vocab.insert(token, vocab.len() as u32);
        bytes = tail;
    }
    assert_eq!(vocab.len(), size);
    vocab
}

// Each candidate records two adjacent byte ranges [start, mid) and [mid, end).
// Rank then position orders equal pairs left to right, as in the Go codec.
#[derive(Default)]
struct Bpe {
    next: Vec<usize>,
    prev: Vec<usize>,
    pairs: BinaryHeap<Reverse<(u32, usize, usize, usize)>>,
}

impl Bpe {
    fn offer(&mut self, piece: &[u8], start: usize, vocab: &Vocab) {
        let mid = self.next[start];
        if mid < piece.len() {
            let end = self.next[mid];
            if let Some(&rank) = vocab.get(&piece[start..end]) {
                self.pairs.push(Reverse((rank, start, mid, end)));
            }
        }
    }

    fn count(&mut self, piece: &[u8], vocab: &Vocab) -> usize {
        if piece.len() > MAX_HEAP_PIECE_BYTES {
            return long_piece::count(piece, vocab);
        }
        if piece.len() == 1 || vocab.contains_key(piece) {
            return 1;
        }
        let mut count = piece.len();
        self.next.clear();
        self.prev.clear();
        self.next.extend(1..=count);
        self.prev.push(0);
        self.prev.extend(0..count);
        for start in 0..count - 1 {
            self.offer(piece, start, vocab);
        }
        while let Some(Reverse((_, start, mid, end))) = self.pairs.pop() {
            if self.next[start] != mid || self.next[mid] != end {
                continue; // An earlier merge invalidated this pair.
            }
            self.next[start] = end;
            self.next[mid] = 0;
            self.prev[end] = start;
            count -= 1;
            if start > 0 {
                self.offer(piece, self.prev[start], vocab);
            }
            self.offer(piece, start, vocab);
        }
        count
    }
}

fn count_pieces(bytes: &[u8], cuts: impl Iterator<Item = usize>, vocab: &Vocab) -> i64 {
    let len = bytes.len();
    let mut bpe = Bpe::default();
    let mut repeated = HashMap::new();
    let mut start = 0;
    let mut count = 0;
    for end in cuts {
        if end <= start || end > len {
            return -1;
        }
        let piece = &bytes[start..end];
        // Bound both memory and lifetime of request-specific work.
        count += if piece.len() < 8 {
            bpe.count(piece, vocab)
        } else if let Some(&n) = repeated.get(piece) {
            n
        } else {
            let n = bpe.count(piece, vocab);
            // Skip allocating the table if the remaining bytes cannot hold a repeat.
            if repeated.len() < 512 && len - end >= piece.len() {
                repeated.insert(piece, n);
            }
            n
        };
        start = end;
    }
    if start == len {
        count as i64
    } else {
        -1
    }
}

// Safety: Go lends two immutable buffers for this call only. No borrowed
// bytes cross the return boundary. Invalid cuts or a panic are fatal errors.
#[no_mangle]
pub unsafe extern "C" fn tokenkit_count_v3(
    data: *const u8,
    len: usize,
    ends: *const usize,
    n: usize,
    cl100k: bool,
) -> i64 {
    if data.is_null()
        || ends.is_null()
        || n == 0
        || n > len
        || len > isize::MAX as usize
        || n > isize::MAX as usize / std::mem::size_of::<usize>()
    {
        return -1;
    }
    catch_unwind(|| {
        let bytes = slice::from_raw_parts(data, len);
        let cuts = slice::from_raw_parts(ends, n);
        count_pieces(bytes, cuts.iter().copied(), vocabulary(cl100k))
    })
    .unwrap_or(-1)
}

// Safety: the caller lends one immutable byte slice for this call only.
// Zero means the text needs the general pre-tokenizer. A negative result
// indicates a failure, never a reason to switch counting implementations.
#[no_mangle]
pub unsafe extern "C" fn tokenkit_count_direct_v1(
    data: *const u8,
    len: usize,
    max_run: usize,
    cl100k: bool,
) -> i64 {
    if data.is_null() || len == 0 || len > isize::MAX as usize {
        return -1;
    }
    catch_unwind(|| {
        let bytes = slice::from_raw_parts(data, len);
        let Ok(text) = std::str::from_utf8(bytes) else {
            return 0;
        };
        if !split::supported(text, max_run) {
            return 0;
        }
        count_pieces(bytes, split::ends(text, cl100k), vocabulary(cl100k))
    })
    .unwrap_or(-1)
}
