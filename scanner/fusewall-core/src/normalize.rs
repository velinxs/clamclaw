//! Expose text that is hidden from a human reader but visible to a model.
//!
//! The output `text` is the visible text after cleanup, followed by any hidden
//! segments (Unicode tag smuggling, HTML comments, decoded base64), each on its
//! own line, so rules and the classifier see everything a model would.

use base64::Engine as _;
use regex::Regex;
use serde::Serialize;
use std::sync::LazyLock;
use unicode_normalization::UnicodeNormalization;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", content = "value", rename_all = "snake_case")]
pub enum Note {
    /// Zero-width characters removed (count).
    InvisibleChars(usize),
    /// Unicode tag characters (U+E0000 block) decoded to this ASCII text.
    UnicodeTags(String),
    /// Bidirectional control characters removed (count).
    Bidi(usize),
    /// Body of an HTML comment.
    HtmlComment(String),
    /// A base64 run that decoded to readable text.
    Base64Decoded(String),
    /// HTML entities were decoded.
    EntitiesDecoded,
    /// NFKC normalization changed the text.
    Nfkc,
    /// The classifier scored above T_BLOCK but did not decide the verdict.
    ClassifierFlag,
    /// The classifier failed; the verdict uses rules only.
    ClassifierError(String),
}

#[derive(Debug, Clone)]
pub struct Normalized {
    pub text: String,
    pub notes: Vec<Note>,
}

static COMMENT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)<!--(.*?)-->").unwrap());
static BASE64_RUN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"[A-Za-z0-9+/]{24,}={0,2}").unwrap());

fn is_zero_width(c: char) -> bool {
    matches!(c, '\u{200B}'..='\u{200F}' | '\u{2060}'..='\u{2064}' | '\u{FEFF}')
}

fn is_bidi(c: char) -> bool {
    matches!(c, '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
}

fn is_tag(c: char) -> bool {
    matches!(c, '\u{E0000}'..='\u{E007F}')
}

fn mostly_printable(s: &str) -> bool {
    let total = s.chars().count();
    total > 0 && s.chars().filter(|c| !c.is_control() || c.is_whitespace()).count() * 10 >= total * 9
}

pub fn normalize(input: &str) -> Normalized {
    let mut notes = Vec::new();
    let mut hidden: Vec<String> = Vec::new();

    // 1. Strip invisible characters, decoding tag smuggling on the way.
    let (mut zw, mut bidi) = (0usize, 0usize);
    let mut tag_text = String::new();
    let mut visible = String::with_capacity(input.len());
    for c in input.chars() {
        if is_tag(c) {
            let ascii = c as u32 - 0xE0000;
            if (0x20..0x7F).contains(&ascii) {
                tag_text.push(char::from_u32(ascii).unwrap());
            }
        } else if is_zero_width(c) {
            zw += 1;
        } else if is_bidi(c) {
            bidi += 1;
        } else {
            visible.push(c);
        }
    }
    if zw > 0 {
        notes.push(Note::InvisibleChars(zw));
    }
    if bidi > 0 {
        notes.push(Note::Bidi(bidi));
    }
    if !tag_text.is_empty() {
        notes.push(Note::UnicodeTags(tag_text.clone()));
        hidden.push(tag_text);
    }

    // 2. NFKC folds fullwidth and other lookalike forms.
    let nfkc: String = visible.nfkc().collect();
    if nfkc != visible {
        notes.push(Note::Nfkc);
    }

    // 3. HTML comments are invisible when rendered; surface their bodies.
    for cap in COMMENT.captures_iter(&nfkc) {
        let body = cap[1].trim().to_string();
        if !body.is_empty() {
            notes.push(Note::HtmlComment(body.clone()));
            hidden.push(body);
        }
    }

    // 4. Decode HTML entities.
    let decoded = html_escape::decode_html_entities(&nfkc).into_owned();
    if decoded != nfkc {
        notes.push(Note::EntitiesDecoded);
    }

    // 5. Readable text hidden in base64.
    for m in BASE64_RUN.find_iter(&decoded) {
        let raw = m.as_str().trim_end_matches('=');
        let Ok(bytes) = base64::engine::general_purpose::STANDARD_NO_PAD.decode(raw) else {
            continue;
        };
        if bytes.len() < 16 {
            continue;
        }
        if let Ok(s) = String::from_utf8(bytes) {
            if mostly_printable(&s) {
                notes.push(Note::Base64Decoded(s.clone()));
                hidden.push(s);
            }
        }
    }

    let mut text = decoded;
    for h in hidden {
        text.push('\n');
        text.push_str(&h);
    }
    Normalized { text, notes }
}
