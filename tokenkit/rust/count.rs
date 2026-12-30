// A count-only BPE kernel. Go owns model selection, input validation and
// pre-tokenization. Ranks come from exactly the Go vocabulary used to build it.
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap};
use std::panic::catch_unwind;
use std::slice;
use std::sync::OnceLock;

type Vocab = HashMap<&'static [u8], u32>;
static RANKS: OnceLock<Vocab> = OnceLock::new();

fn vocabulary() -> Vocab {
    let mut bytes = &include_bytes!("o200k.bin")[..];
    let mut vocab = Vocab::with_capacity(199998);
    while let Some((&size, rest)) = bytes.split_first() {
        let (token, tail) = rest.split_at(size as usize);
        vocab.insert(token, vocab.len() as u32);
        bytes = tail;
    }
    assert_eq!(vocab.len(), 199998);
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

// Safety: Go lends two immutable buffers for this call only. No borrowed
// bytes cross the return boundary. Invalid cuts or a panic request a Go retry.
#[no_mangle]
pub unsafe extern "C" fn tokenkit_count_v1(
    data: *const u8,
    len: usize,
    ends: *const u32,
    n: usize,
) -> i64 {
    if data.is_null() || ends.is_null() || n == 0 || n > len || len > isize::MAX as usize / 4 {
        return -1;
    }
    catch_unwind(|| {
        let bytes = slice::from_raw_parts(data, len);
        let cuts = slice::from_raw_parts(ends, n);
        let vocab = RANKS.get_or_init(vocabulary);
        let mut bpe = Bpe::default();
        let mut repeated = HashMap::new();
        let mut start = 0;
        let mut count = 0;
        for &offset in cuts {
            let end = offset as usize;
            if end <= start || end > len || end - start > 2048 {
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
    })
    .unwrap_or(-1)
}
