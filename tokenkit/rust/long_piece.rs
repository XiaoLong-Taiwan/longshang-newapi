use super::Vocab;

// A long regex match must still be merged as one piece. Each tree leaf
// stores the best pair starting in its block, even if it crosses a block
// boundary. Tuple ordering resolves equal ranks at the leftmost byte.
const BLOCK: usize = 32;
type Pair = (u32, usize);
const NONE: Pair = (u32::MAX, usize::MAX);

fn block_minimum(block: usize, piece: &[u8], lengths: &[u8], vocab: &Vocab) -> Pair {
    let mut start = block * BLOCK;
    let limit = (start + BLOCK).min(piece.len());
    let mut best = NONE;
    while start < limit {
        let mid = start + lengths[start] as usize;
        if mid == start {
            start += 1; // Inside a token that started in a previous block.
            continue;
        }
        if mid == piece.len() {
            break;
        }
        let end = mid + lengths[mid] as usize;
        if let Some(&rank) = vocab.get(&piece[start..end]) {
            best = best.min((rank, start));
        }
        start = mid;
    }
    best
}

pub(super) fn count(piece: &[u8], vocab: &Vocab) -> usize {
    if piece.len() < 2 {
        return piece.len();
    }

    // The generated vocabulary stores lengths as u8. Only a live token's
    // first byte has a nonzero length, so finding its predecessor takes at
    // most 255 steps. On 64-bit systems both buffers total ~2 bytes per byte.
    let mut lengths = Vec::new();
    lengths.try_reserve_exact(piece.len()).expect("BPE lengths");
    lengths.resize(piece.len(), 1u8);
    let blocks = 1 + (piece.len() - 1) / BLOCK;
    let mut tree = Vec::new();
    tree.try_reserve_exact(2 * blocks).expect("BPE pair tree");
    tree.resize(2 * blocks, NONE);
    for block in 0..blocks {
        tree[blocks + block] = block_minimum(block, piece, &lengths, vocab);
    }
    for node in (1..blocks).rev() {
        tree[node] = tree[2 * node].min(tree[2 * node + 1]);
    }

    let mut tokens = piece.len();
    while tree[1] != NONE {
        let (_, start) = tree[1];
        let mid = start + lengths[start] as usize;
        lengths[start] = lengths[start]
            .checked_add(lengths[mid])
            .expect("BPE token length");
        lengths[mid] = 0;
        tokens -= 1;

        // Only the predecessor, the merged token and the removed token
        // changed their outgoing pair. Recompute each affected leaf once.
        let mut prev = start.saturating_sub(1);
        while lengths[prev] == 0 {
            prev -= 1;
        }
        let mut last = None;
        for block in [prev / BLOCK, start / BLOCK, mid / BLOCK] {
            if last == Some(block) {
                continue;
            }
            last = Some(block);
            let mut node = blocks + block;
            let mut best = block_minimum(block, piece, &lengths, vocab);
            while tree[node] != best {
                tree[node] = best;
                if node == 1 {
                    break;
                }
                node /= 2;
                best = tree[2 * node].min(tree[2 * node + 1]);
            }
        }
    }
    tokens
}
