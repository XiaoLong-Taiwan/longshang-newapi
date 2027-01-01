// Direct byte offsets for the two patterns in native.go (tiktoken-go v0.8.1).
// The high nibble in the generated feature table comes from the same Go
// Unicode tables as regexp2. Rust's Unicode version need not match Go's.
use super::FEATURES;

const GENERAL: u8 = 0;
const UPPER: u8 = 1;
const LOWER: u8 = 2;
const BOTH: u8 = 3; // uncased and modifier letters belong to both parts
const NUMBER: u8 = 4;
const SPACE: u8 = 5;
const SYMBOL: u8 = 6;
const MARK: u8 = 7;

#[inline]
fn class(c: char) -> u8 {
    FEATURES[c as usize] >> 4
}

#[inline]
fn letter(kind: u8) -> bool {
    matches!(kind, UPPER | LOWER | BOTH)
}

// A tokenRuns boundary resets all lookahead. Marks count as letters here
// even though cl100k treats them as symbols when matching pieces. In o200k
// a mark can also serve as a prefix, so keep the general matcher there.
pub fn supported(text: &str, max_run: usize, legacy: bool) -> bool {
    let mut previous = GENERAL;
    let mut start = 0;
    let mut line_break = false;
    for (i, c) in text.char_indices() {
        let kind = match class(c) {
            GENERAL => return false,
            MARK if !legacy => return false,
            MARK => BOTH,
            UPPER | LOWER | BOTH => BOTH,
            other => other,
        };
        // regexp2's generated and interpreted engines can group an indented
        // blank line differently. Keep the caller's original matcher for this
        // case, including a run of tabs or Unicode spaces between newlines.
        if kind != SPACE {
            line_break = false;
        } else if matches!(c, '\r' | '\n') {
            if line_break && !matches!(text.as_bytes()[i - 1], b'\r' | b'\n') {
                return false;
            }
            line_break = true;
        }
        if kind != previous {
            previous = kind;
            start = i;
        } else if kind != NUMBER && i - start >= max_run {
            return false;
        }
    }
    true
}

fn contraction(text: &str) -> usize {
    let b = text.as_bytes();
    if b.len() < 2 || b[0] != b'\'' {
        return 0;
    }
    match b[1].to_ascii_lowercase() {
        b's' | b't' | b'm' | b'd' => 2,
        b'r' | b'v' if b.get(2).is_some_and(|c| c.eq_ignore_ascii_case(&b'e')) => 3,
        b'l' if b.get(2).is_some_and(|c| c.eq_ignore_ascii_case(&b'l')) => 3,
        _ => 0,
    }
}

fn word(text: &str, legacy: bool) -> usize {
    let mut end = 0;
    let mut uncased = 0;
    let mut lower = false;
    for (i, c) in text.char_indices() {
        match class(c) {
            UPPER if legacy || !lower => {}
            LOWER => lower = true,
            BOTH => uncased = i + c.len_utf8(),
            _ => break,
        }
        end = i + c.len_utf8();
    }
    if legacy {
        return end;
    }
    // In o200k the first alternative needs at least one lowercase or
    // uncased letter. Without a lowercase letter it backtracks to the last
    // uncased letter, e.g. 中API matches 中 then API. Only a run of pure
    // capitals needs the second alternative.
    if !lower && uncased > 0 {
        end = uncased;
    }
    end + contraction(&text[end..])
}

fn whitespace(text: &str) -> usize {
    let mut last = 0;
    let mut line_end = 0;
    for (i, c) in text.char_indices() {
        if class(c) != SPACE {
            // Prefer through the final line break. Otherwise leave the
            // last of multiple spaces for the next piece (negative lookahead).
            return if line_end != 0 {
                line_end
            } else if last != 0 {
                last
            } else {
                i
            };
        }
        last = i;
        if matches!(c, '\r' | '\n') {
            line_end = i + 1;
        }
    }
    if line_end == 0 {
        text.len()
    } else {
        line_end
    }
}

fn piece(text: &str, legacy: bool) -> usize {
    let first = text.chars().next().unwrap();
    let kind = class(first);
    if kind == NUMBER {
        return text
            .chars()
            .take(3)
            .take_while(|&c| class(c) == NUMBER)
            .map(char::len_utf8)
            .sum();
    }
    if letter(kind) {
        return word(text, legacy);
    }
    if legacy && first == '\'' {
        let n = contraction(text);
        if n > 0 {
            return n;
        }
    }

    // A single non-letter/non-number can prefix a word, except CR/LF.
    let prefix = first.len_utf8();
    let rest = &text[prefix..];
    if !matches!(first, '\r' | '\n') && rest.chars().next().is_some_and(|c| letter(class(c))) {
        return prefix + word(rest, legacy);
    }
    let mut i = usize::from(first == ' ');
    for c in text[i..].chars() {
        if !matches!(class(c), SYMBOL | MARK) {
            break;
        }
        i += c.len_utf8();
    }
    if i > usize::from(first == ' ') {
        // After punctuation o200k also accepts '/' among the newlines.
        for &b in &text.as_bytes()[i..] {
            if !matches!(b, b'\r' | b'\n') && (legacy || b != b'/') {
                break;
            }
            i += 1;
        }
        return i;
    }
    whitespace(text)
}

pub fn ends(text: &str, legacy: bool) -> impl Iterator<Item = usize> + '_ {
    let mut i = 0;
    std::iter::from_fn(move || {
        if i == text.len() {
            return None;
        }
        let n = piece(&text[i..], legacy);
        assert!(n > 0);
        i += n;
        Some(i)
    })
}
