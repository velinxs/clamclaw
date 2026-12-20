import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_RECIPIENTS, MAX_TEXT_BYTES, readMailText, recipients } from '../src/mail/sandbox-send.ts';

test('readMailText accepts up to 32 KiB of nonempty UTF-8 and rejects the rest', t => {
  const root = mkdtempSync(join(tmpdir(), 'clamclaw-sandbox-send-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let n = 0;
  const file = (content: string | Buffer) => { const path = join(root, `mail-${n++}.md`); writeFileSync(path, content); return path; };

  assert.equal(MAX_TEXT_BYTES, 32 * 1024);
  assert.equal(readMailText(file('Weekly report is ready.\n')), 'Weekly report is ready.\n');
  const exact = 'a'.repeat(MAX_TEXT_BYTES);
  assert.equal(readMailText(file(exact)), exact);
  // Multibyte text is measured in bytes, not characters.
  const euros = '\u20ac'.repeat(MAX_TEXT_BYTES / 4) + 'x'.repeat(MAX_TEXT_BYTES / 4);
  assert.equal(Buffer.byteLength(euros), MAX_TEXT_BYTES);
  assert.equal(readMailText(file(euros)), euros);

  assert.throws(() => readMailText(file('a'.repeat(MAX_TEXT_BYTES + 1))), /exceeds 32 KiB/);
  assert.throws(() => readMailText(file('\u20ac'.repeat(MAX_TEXT_BYTES / 3 + 1))), /exceeds 32 KiB/);
  assert.throws(() => readMailText(file('a'.repeat(1024 * 1024))), /exceeds 32 KiB/);
  assert.throws(() => readMailText(file('')), /nonempty/);
  assert.throws(() => readMailText(file(' \n\t\r\n ')), /nonempty/);
  assert.throws(() => readMailText(file('hello\0world')), /nonempty/);
  assert.throws(() => readMailText(file(Buffer.from([0x68, 0x69, 0xff]))));
  assert.throws(() => readMailText(file(Buffer.from([0x68, 0x69, 0xe2, 0x82]))));
  assert.throws(() => readMailText(join(root, 'missing.md')), /ENOENT/);
});

test('recipients takes 1 to 16 distinct, valid peer names', () => {
  assert.equal(MAX_RECIPIENTS, 16);
  assert.deepEqual(recipients('bob'), ['bob']);
  assert.deepEqual(recipients(' bob , carol.ops,dave_2-x '), ['bob', 'carol.ops', 'dave_2-x']);
  // Duplicates collapse, in first-seen order, before the limit is applied.
  assert.deepEqual(recipients('bob,carol,bob, carol'), ['bob', 'carol']);
  const sixteen = Array.from({ length: 16 }, (_, i) => `p${i}`);
  assert.deepEqual(recipients(sixteen.join(',')), sixteen);
  assert.deepEqual(recipients([...sixteen, 'p0'].join(',')), sixteen);
  assert.throws(() => recipients([...sixteen, 'p16'].join(',')), /1.16/);
  assert.equal(recipients('a'.repeat(64))[0].length, 64);

  for (const bad of ['', ' ', ',', 'bob,', ',bob', 'bob,,carol', 'a'.repeat(65), 'bob carol', 'bob/../x', '../bob', 'bob@host', 'b\u00f6b', 'bob;rm', '*']) {
    assert.throws(() => recipients(bad), /1.16/, JSON.stringify(bad));
  }
});
