// Mail storage on the host: the store must sit outside the agent workspace,
// and files are written atomically without following symlinks.

import { constants, closeSync, mkdirSync, openSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { isAbsolute, join, relative, sep } from 'node:path';

export function prepareMailStorage(store: string, workspace: string) {
  mkdirSync(store, { recursive: true, mode: 0o700 });
  mkdirSync(workspace, { recursive: true });
  const rel = relative(realpathSync(workspace), realpathSync(store));
  if (!rel || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))) throw new Error('mail store must be outside the agent workspace');
}

/** Publish a whole file atomically. On Linux pin the directory itself so a
 * workspace symlink swap cannot redirect a host write outside the workspace. */
export function publishFile(dir: string, name: string, content: string, mode = 0o600) {
  const fd = openSync(dir, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  const parent = process.platform === 'linux' ? `/proc/self/fd/${fd}` : dir;
  const temp = join(parent, `.${randomUUID()}.tmp`);
  try {
    writeFileSync(temp, content, { mode, flag: 'wx' });
    renameSync(temp, join(parent, name));
  } finally {
    try { unlinkSync(temp); } catch { /* already published */ }
    closeSync(fd);
  }
}
