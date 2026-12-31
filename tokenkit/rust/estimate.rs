use super::FEATURES;
use std::panic::catch_unwind;
use std::{slice, str};

// Generated from the Go classifier. Repeated letters and repeated numbers
// count once per run. All other features contribute once per character.
fn estimate(text: &str, weights: &[f64]) -> f64 {
    let word = FEATURES[b'a' as usize] & 0xf;
    let number = FEATURES[b'0' as usize] & 0xf;
    let mut sum = 0.0;
    let mut previous = u8::MAX;
    for ch in text.chars() {
        let kind = FEATURES[ch as usize] & 0xf;
        if kind == previous && (kind == word || kind == number) {
            continue;
        }
        // Preserve addition order. Grouping by feature can change ceil(sum).
        sum += weights[kind as usize];
        previous = kind;
    }
    sum
}

// Safety: the caller lends valid, immutable buffers for this call only.
// Go owns model selection, weights and rounding. Negative results are errors.
#[no_mangle]
pub unsafe extern "C" fn tokenkit_estimate_v2(
    data: *const u8,
    len: usize,
    weights: *const f64,
    n: usize,
) -> f64 {
    if data.is_null()
        || weights.is_null()
        || len == 0
        || len > isize::MAX as usize
        || n == 0
        || n > 256
    {
        return -1.0;
    }
    catch_unwind(|| {
        let Ok(text) = str::from_utf8(slice::from_raw_parts(data, len)) else {
            return -1.0;
        };
        estimate(text, slice::from_raw_parts(weights, n))
    })
    .unwrap_or(-1.0)
}
