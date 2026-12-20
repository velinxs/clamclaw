import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareMailStorage, publishFile } from '../src/mail/storage.ts';

function tempRoot(t: test.TestContext, label: string) {
  const root = mkdtempSync(join(tmpdir(), `clamclaw-storage-${label}-`));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('prepareMailStorage keeps the mail store outside the agent workspace', t => {
  const root = tempRoot(t, 'prepare');
  const workspace = join(root, 'workspace');

  // A sibling store is created private and accepted; the workspace is created too.
  const store = join(root, 'store');
  prepareMailStorage(store, workspace);
  assert.ok(statSync(workspace).isDirectory());
  assert.equal(statSync(store).mode & 0o777, 0o700);
  prepareMailStorage(store, workspace);

  assert.throws(() => prepareMailStorage(workspace, workspace), /outside the agent workspace/);
  assert.throws(() => prepareMailStorage(join(workspace, 'store'), workspace), /outside the agent workspace/);
  assert.throws(() => prepareMailStorage(join(workspace, 'a', 'b', '.clamclaw'), workspace), /outside the agent workspace/);
  // A directory merely named like a parent reference is still inside.
  assert.throws(() => prepareMailStorage(join(workspace, '..keys'), workspace), /outside the agent workspace/);

  // Symlinks are resolved before comparing, in either direction.
  const linkedStore = join(root, 'linked-store');
  mkdirSync(join(workspace, 'hidden'), { recursive: true });
  symlinkSync(join(workspace, 'hidden'), linkedStore);
  assert.throws(() => prepareMailStorage(linkedStore, workspace), /outside the agent workspace/);
  const linkedWorkspace = join(root, 'linked-workspace');
  symlinkSync(root, linkedWorkspace);
  assert.throws(() => prepareMailStorage(store, linkedWorkspace), /outside the agent workspace/);

  // A sibling whose name starts with the workspace name is outside.
  prepareMailStorage(join(root, 'workspace-store'), workspace);
});

test('publishFile writes atomically with the requested mode', t => {
  const root = tempRoot(t, 'publish');
  const previous = process.umask(0o022);
  t.after(() => { process.umask(previous); });

  publishFile(root, 'default.json', '{"a":1}');
  assert.equal(readFileSync(join(root, 'default.json'), 'utf8'), '{"a":1}');
  assert.equal(statSync(join(root, 'default.json')).mode & 0o777, 0o600);
  publishFile(root, 'note.md', 'hello', 0o644);
  assert.equal(statSync(join(root, 'note.md')).mode & 0o777, 0o644);
  publishFile(root, 'note.md', 'replaced', 0o640);
  assert.equal(readFileSync(join(root, 'note.md'), 'utf8'), 'replaced');
  assert.equal(statSync(join(root, 'note.md')).mode & 0o777, 0o640);
  // No temporary files are left behind.
  assert.deepEqual(readdirSync(root).sort(), ['default.json', 'note.md']);
});

test('publishFile cannot be redirected through symlinks', t => {
  const root = tempRoot(t, 'symlink');
  const inbox = join(root, 'inbox');
  const outside = join(root, 'outside');
  mkdirSync(inbox);
  mkdirSync(outside);
  const victim = join(outside, 'authorized_keys');
  writeFileSync(victim, 'original');

  // A symlink planted at the destination is replaced, never followed.
  symlinkSync(victim, join(inbox, 'mail.md'));
  publishFile(inbox, 'mail.md', 'attacker controlled?');
  assert.equal(readFileSync(victim, 'utf8'), 'original');
  assert.ok(lstatSync(join(inbox, 'mail.md')).isFile());
  assert.equal(readFileSync(join(inbox, 'mail.md'), 'utf8'), 'attacker controlled?');

  // A dangling symlink at the destination does not create its target.
  symlinkSync(join(outside, 'created'), join(inbox, 'dangling.md'));
  publishFile(inbox, 'dangling.md', 'x');
  assert.equal(existsSync(join(outside, 'created')), false);
  assert.ok(lstatSync(join(inbox, 'dangling.md')).isFile());

  // A directory swapped for a symlink is refused rather than written through.
  const swapped = join(root, 'swapped');
  symlinkSync(outside, swapped);
  assert.throws(() => publishFile(swapped, 'mail.md', 'x'), /ELOOP|ENOTDIR/);
  assert.deepEqual(readdirSync(outside), ['authorized_keys']);

  // A regular file is not accepted as the directory.
  assert.throws(() => publishFile(victim, 'x', 'y'), /ENOTDIR/);
  assert.equal(readFileSync(victim, 'utf8'), 'original');
});
