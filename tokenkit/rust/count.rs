// A count-only BPE kernel. Go selects the vocabulary and supplies the
// general pattern boundaries for texts that need them.
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap, VecDeque};
use std::panic::catch_unwind;
use std::slice;

mod estimate;
mod long_piece;
mod split;
mod vocab;
use vocab::Vocab;

static FEATURES: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/features.bin"));

// Some regex matches span multiple runs (alternating '/' and LF, for
// example). Keep their merge order intact without growing the pair heap.
const MAX_HEAP_PIECE_BYTES: usize = 16 * 1024;
const _: () = assert!(MAX_HEAP_PIECE_BYTES <= u16::MAX as usize);

// Each candidate records two adjacent byte ranges [start, mid) and [mid, end).
// Rank then position orders equal pairs left to right, as in the Go codec.
#[derive(Default)]
struct Bpe {
    next: Vec<u16>,
    prev: Vec<u16>,
    pairs: BinaryHeap<Reverse<(u32, u16, u16, u16)>>,
}

impl Bpe {
    fn offer(&mut self, piece: &[u8], start: u16, vocab: &Vocab) {
        let mid = self.next[start as usize];
        if (mid as usize) < piece.len() {
            let end = self.next[mid as usize];
            if let Some(rank) = vocab.rank(&piece[start as usize..end as usize]) {
                self.pairs.push(Reverse((rank, start, mid, end)));
            }
        }
    }

    fn count(&mut self, piece: &[u8], vocab: &Vocab) -> usize {
        if piece.len() > MAX_HEAP_PIECE_BYTES {
            return long_piece::count(piece, vocab);
        }
        if piece.len() == 1 || vocab.rank(piece).is_some() {
            return 1;
        }
        if piece.len() == 2 {
            return 2;
        }
        // The length check above covers every byte position and the end sentinel.
        let mut count = piece.len() as u16;
        self.next.clear();
        self.prev.clear();
        self.next.extend(1..=count);
        self.prev.push(0);
        self.prev.extend(0..count);
        for start in 0..count - 1 {
            self.offer(piece, start, vocab);
        }
        while let Some(Reverse((_, start, mid, end))) = self.pairs.pop() {
            if self.next[start as usize] != mid || self.next[mid as usize] != end {
                continue; // An earlier merge invalidated this pair.
            }
            self.next[start as usize] = end;
            self.next[mid as usize] = 0;
            self.prev[end as usize] = start;
            count -= 1;
            if start > 0 {
                self.offer(piece, self.prev[start as usize], vocab);
            }
            self.offer(piece, start, vocab);
        }
        count as usize
    }
}

fn count_pieces(bytes: &[u8], cuts: impl Iterator<Item = usize>, vocab: &Vocab) -> i64 {
    let len = bytes.len();
    let mut bpe = Bpe::default();
    // Short inputs rarely repeat enough pieces to justify clearing this table.
    // Single bytes and two-byte pairs already have constant-time exact counts.
    let mut short = (len >= 1024).then(|| [None; 64]);
    let mut repeated = HashMap::new();
    let mut recent = VecDeque::new();
    let mut start = 0;
    let mut count = 0;
    for end in cuts {
        if end <= start || end > len {
            return -1;
        }
        let piece = &bytes[start..end];
        // Bound both memory and lifetime of request-specific work.
        count += if piece.len() < 3 {
            bpe.count(piece, vocab)
        } else if piece.len() < 8 {
            if let Some(cache) = &mut short {
                let slot = &mut cache[vocab::bucket(piece) & 63];
                if let Some((_, n)) = slot.filter(|(key, _)| *key == piece) {
                    n
                } else {
                    let n = bpe.count(piece, vocab);
                    *slot = Some((piece, n));
                    n
                }
            } else {
                bpe.count(piece, vocab)
            }
        } else if let Some(&n) = repeated.get(piece) {
            n
        } else {
            let n = bpe.count(piece, vocab);
            // Skip allocating the table if the remaining bytes cannot hold a repeat.
            if len - end >= piece.len() {
                // Keep the first half (e.g. field names from a schema). Rotate
                // the rest so a long unique prefix cannot lock out later hits.
                if repeated.len() == 512 {
                    let oldest: &[u8] = recent.pop_front().unwrap();
                    repeated.remove(oldest);
                }
                if repeated.len() >= 256 {
                    recent.push_back(piece);
                }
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
        count_pieces(bytes, cuts.iter().copied(), Vocab::get(cl100k))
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
        if !split::supported(text, max_run, cl100k) {
            return 0;
        }
        count_pieces(bytes, split::ends(text, cl100k), Vocab::get(cl100k))
    })
    .unwrap_or(-1)
}
