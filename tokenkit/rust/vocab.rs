// Read-only index generated on the build host by writeRanks in build.go.
// All lookup chains are fixed at build time. Inputs never enter this table.
pub(super) struct Vocab(&'static [u8]);

static O200K: Vocab = Vocab(include_bytes!(concat!(env!("OUT_DIR"), "/o200k.bin")));
static CL100K: Vocab = Vocab(include_bytes!(concat!(env!("OUT_DIR"), "/cl100k.bin")));

// FNV-1a folded to 16 bits. A bucket only narrows the search; matching
// always checks all bytes, including embedded NULs and partial UTF-8.
#[inline]
pub(super) fn bucket(bytes: &[u8]) -> usize {
    let hash = bytes.iter().fold(2166136261u32, |h, &b| {
        (h ^ u32::from(b)).wrapping_mul(16777619)
    });
    (hash ^ (hash >> 16)) as u16 as usize
}

impl Vocab {
    pub(super) fn get(legacy: bool) -> &'static Self {
        if legacy {
            &CL100K
        } else {
            &O200K
        }
    }

    #[inline]
    fn read(&self, offset: usize) -> u32 {
        u32::from_le_bytes(self.0[offset..offset + 4].try_into().unwrap())
    }

    #[inline]
    pub(super) fn rank(&self, token: &[u8]) -> Option<u32> {
        if let &[a, b] = token {
            let pair = u16::from_le_bytes([a, b]);
            return self.read(4 * pair as usize).checked_sub(1);
        }
        if token.len() > u8::MAX as usize {
            return None;
        }
        let index = 4 * (65536 + bucket(token));
        let mut offset = self.read(index) as usize;
        let end = self.read(index + 4) as usize;
        while offset < end {
            let entry = self.read(offset);
            let len = (entry >> 24) as usize;
            offset += 4;
            if &self.0[offset..offset + len] == token {
                return Some(entry & 0x00ff_ffff);
            }
            offset += len;
        }
        None
    }
}
