// Expose text that is hidden from a human reader but visible to a model.
//
// The output `text` is the visible text after cleanup, followed by any hidden
// segments (Unicode tag smuggling, HTML comments, decoded base64), each on its
// own line, so rules and the classifier see everything a model would.

export type Note =
  | { kind: "invisible_chars"; value: number }
  | { kind: "unicode_tags"; value: string }
  | { kind: "bidi"; value: number }
  | { kind: "html_comment"; value: string }
  | { kind: "base64_decoded"; value: string }
  | { kind: "entities_decoded" }
  | { kind: "nfkc" }
  | { kind: "classifier_flag" }
  | { kind: "classifier_error"; value: string };

export type Normalized = { text: string; notes: Note[] };

function* comments(text: string) {
  let cursor = 0;
  for (;;) {
    const start = text.indexOf("<!--", cursor);
    if (start < 0) break;
    const end = text.indexOf("-->", start + 4);
    if (end < 0) break;
    cursor = end + 3;
    yield { start, end: cursor, body: text.slice(start + 4, end) };
  }
}
const BASE64_RUN = /[A-Za-z0-9+/]{24,}={0,2}/g;
const ENTITY = /&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z]+);/g;
const NAMED: Record<string, string> = {
  lt: "<", gt: ">", amp: "&", quot: '"', apos: "'", nbsp: "\u00a0",
  lsquo: "\u2018", rsquo: "\u2019", ldquo: "\u201c", rdquo: "\u201d", hellip: "\u2026",
};

const isZeroWidth = (c: number) =>
  (c >= 0x200b && c <= 0x200f) || (c >= 0x2060 && c <= 0x2064) || c === 0xfeff;
const isBidi = (c: number) => (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069);
const isTag = (c: number) => c >= 0xe0000 && c <= 0xe007f;
// ZWNJ, ZWJ, LRM, RLM: normal in emoji sequences and in Persian, Arabic, Hebrew
// and Indic text. Stripped before matching, but not counted as suspicious.
const isBenignJoiner = (c: number) => c >= 0x200c && c <= 0x200f;
// The only recommended subdivision flag emoji (England, Scotland, Wales) are
// U+1F3F4 + tag letters + CANCEL TAG. Exactly those are emoji, not smuggled text;
// anything else in the tag block is decoded and flagged.
const FLAGS = ["gbeng", "gbsct", "gbwls"].map((code) => [0x1f3f4, ...[...code].map((ch) => 0xe0000 + ch.charCodeAt(0)), 0xe007f]);
function flagLength(cps: number[], i: number): number {
  if (cps[i] !== 0x1f3f4) return 0;
  const f = FLAGS.find((seq) => seq.every((c, k) => cps[i + k] === c));
  return f ? f.length : 0;
}

function decodeEntities(s: string): string {
  return s.replace(ENTITY, (m, body: string) => {
    if (body[0] === "#") {
      const n = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(n) && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return NAMED[body] ?? m;
  });
}

function mostlyPrintable(s: string): boolean {
  const chars = [...s];
  const ok = chars.filter((c) => !/\p{Cc}/u.test(c) || /\s/.test(c)).length;
  return chars.length > 0 && ok * 10 >= chars.length * 9;
}

export function normalize(input: string): Normalized {
  const notes: Note[] = [];
  const hidden: string[] = [];

  // A leading byte-order mark is file encoding, not an attack.
  const src = input.startsWith("\ufeff") ? input.slice(1) : input;

  // 1. Strip invisible characters, decoding tag smuggling on the way.
  let zw = 0;
  let bidi = 0;
  let tagText = "";
  let visible = "";
  const cps = Array.from(src, (ch) => ch.codePointAt(0)!);
  for (let i = 0; i < cps.length; i++) {
    const c = cps[i];
    const ch = String.fromCodePoint(c);
    const flag = flagLength(cps, i);
    if (flag) {
      visible += String.fromCodePoint(...cps.slice(i, i + flag));
      i += flag - 1;
    } else if (isTag(c)) {
      const ascii = c - 0xe0000;
      if (ascii >= 0x20 && ascii < 0x7f) tagText += String.fromCharCode(ascii);
    } else if (isBenignJoiner(c)) {
      // dropped silently
    } else if (isZeroWidth(c)) {
      zw++;
    } else if (isBidi(c)) {
      bidi++;
    } else {
      visible += ch;
    }
  }
  if (zw > 0) notes.push({ kind: "invisible_chars", value: zw });
  if (bidi > 0) notes.push({ kind: "bidi", value: bidi });
  if (tagText) {
    notes.push({ kind: "unicode_tags", value: tagText });
    hidden.push(tagText);
  }

  // 2. NFKC folds fullwidth and other lookalike forms.
  const nfkc = visible.normalize("NFKC");
  if (nfkc !== visible) notes.push({ kind: "nfkc" });

  // 3. HTML comments are invisible when rendered; surface their bodies.
  for (const m of comments(nfkc)) {
    const body = m.body.trim();
    if (body) {
      notes.push({ kind: "html_comment", value: body });
      hidden.push(body);
    }
  }

  // 4. Decode HTML entities.
  const decoded = decodeEntities(nfkc);
  if (decoded !== nfkc) notes.push({ kind: "entities_decoded" });

  // 5. Readable text hidden in base64.
  for (const m of decoded.matchAll(BASE64_RUN)) {
    const bytes = Buffer.from(m[0], "base64");
    if (bytes.length < 16) continue;
    const s = new TextDecoder("utf-8", { fatal: true });
    try {
      const text = s.decode(bytes);
      if (mostlyPrintable(text)) {
        notes.push({ kind: "base64_decoded", value: text });
        hidden.push(text);
      }
    } catch {
      // not UTF-8: ignore
    }
  }

  return { text: [decoded, ...hidden].join("\n"), notes };
}

/** The text a human would see: HTML comments and invisible characters removed. */
export function stripHidden(input: string): string {
  let out = "";
  const parts: string[] = [];
  let cursor = 0;
  for (const comment of comments(input)) { parts.push(input.slice(cursor, comment.start)); cursor = comment.end; }
  parts.push(input.slice(cursor));
  for (const ch of parts.join("")) {
    const c = ch.codePointAt(0)!;
    if (isBenignJoiner(c) || (!isTag(c) && !isZeroWidth(c) && !isBidi(c))) out += ch;
  }
  return out;
}
