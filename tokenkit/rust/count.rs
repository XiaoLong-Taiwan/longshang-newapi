// A count-only BPE kernel. Go selects the vocabulary, validates the input
// and supplies the cuts outside the bounded ASCII subset of o200k.
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap};
use std::panic::catch_unwind;
use std::slice;
use std::sync::OnceLock;

mod estimate;
mod long_piece;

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
            if repeated.len() < 512 {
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

// Check the complete input before counting. No contraction or Go tokenRuns
// cut may cross a piece. A single LF between a role and content is safe when
// neither side can absorb it into a punctuation or whitespace match.
fn supports_ascii(text: &[u8], max_run: usize) -> bool {
    let mut class = 0;
    let mut run = 0;
    for (i, &b) in text.iter().enumerate() {
        let next = match b {
            b'a'..=b'z' | b'A'..=b'Z' => 1,
            b'0'..=b'9' => 2,
            b' ' => 3,
            b'\'' => return false,
            b'!'..=b'~' => 4,
            b'\n'
                if i > 0
                    && i + 1 < text.len()
                    && text[i - 1].is_ascii_alphanumeric()
                    && (text[i + 1].is_ascii_alphanumeric() || text[i + 1] == b'{') =>
            {
                5
            }
            _ => return false,
        };
        run = if next == class { run + 1 } else { 1 };
        class = next;
        // Digits are split into triples even across very long number runs.
        if run > max_run && !b.is_ascii_digit() {
            return false;
        }
    }
    true
}

// Match o200kPattern in order, for validated ASCII only. Yield byte offsets
// directly so memory does not grow with the number of matches.
fn ascii_ends(text: &[u8]) -> impl Iterator<Item = usize> + '_ {
    let mut i = 0;
    std::iter::from_fn(move || {
        let here = *text.get(i)?;
        let after = text.get(i + 1).copied().unwrap_or(0);
        if here == b'\n' {
            i += 1;
        } else if here.is_ascii_digit() {
            let limit = (i + 3).min(text.len());
            while i < limit && text[i].is_ascii_digit() {
                i += 1;
            }
        } else if here.is_ascii_alphabetic() || after.is_ascii_alphabetic() {
            // One optional space or punctuation mark, then capitals and lowercase.
            if !here.is_ascii_alphabetic() {
                i += 1;
            }
            while i < text.len() && text[i].is_ascii_uppercase() {
                i += 1;
            }
            while i < text.len() && text[i].is_ascii_lowercase() {
                i += 1;
            }
        } else if here.is_ascii_punctuation() || after.is_ascii_punctuation() {
            if here == b' ' {
                i += 1;
            }
            while i < text.len() && text[i].is_ascii_punctuation() {
                i += 1;
            }
        } else {
            // The lookahead in \s+(?!\S) leaves the last of multiple spaces
            // for the next match except at end of input.
            let start = i;
            while i < text.len() && text[i] == b' ' {
                i += 1;
            }
            if i < text.len() && i > start + 1 {
                i -= 1;
            }
        }
        Some(i)
    })
}

// Safety: the caller lends one immutable byte slice for this call only.
// Zero means the text needs the general pre-tokenizer. A negative result
// indicates a failure, never a reason to switch counting implementations.
#[no_mangle]
pub unsafe extern "C" fn tokenkit_count_ascii_v2(
    data: *const u8,
    len: usize,
    max_run: usize,
) -> i64 {
    if data.is_null() || len == 0 || len > isize::MAX as usize {
        return -1;
    }
    catch_unwind(|| {
        let text = slice::from_raw_parts(data, len);
        if !supports_ascii(text, max_run) {
            return 0;
        }
        count_pieces(text, ascii_ends(text), vocabulary(false))
    })
    .unwrap_or(-1)
}
