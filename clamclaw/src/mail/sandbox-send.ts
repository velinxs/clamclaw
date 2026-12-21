// The sandbox side of `clamclaw mail send`: reads the markdown (32 KiB max,
// 16 recipients max) and POSTs it to /submit with curl, through OpenShell.

import { constants, closeSync, openSync, readSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

export const MAX_TEXT_BYTES = 32 * 1024;
export const MAX_RECIPIENTS = 16;

export function readMailText(file = '-'): string {
  const fd = file === '-' ? 0 : openSync(file, constants.O_RDONLY);
  const buffer = Buffer.alloc(MAX_TEXT_BYTES + 1);
  let total = 0;
  try {
    while (total < buffer.length) {
      const n = readSync(fd, buffer, total, buffer.length - total, null);
      if (!n) break;
      total += n;
    }
  } finally { if (fd !== 0) closeSync(fd); }
  if (total > MAX_TEXT_BYTES) throw new Error('mail exceeds 32 KiB');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, total));
  if (!text.trim() || text.includes('\0')) throw new Error('mail must be nonempty UTF-8 markdown');
  return text;
}

export function recipients(names: string): string[] {
  const to = [...new Set(names.split(',').map(name => name.trim()))];
  if (!to.length || to.length > MAX_RECIPIENTS || to.some(name => !/^[A-Za-z0-9._-]{1,64}$/.test(name))) throw new Error('specify 1–16 comma-separated peer names');
  return to;
}

/** Send a plaintext submission to the local OpenShell-protected mail route. */
export function sandboxSend(names: string, file = '-'): number {
  const body = JSON.stringify({ to: recipients(names), message: readMailText(file) });
  const result = spawnSync('/usr/bin/curl', ['--disable', '--fail-with-body', '--silent', '--show-error', '--max-time', '30', '--request', 'POST', '--header', 'Content-Type: application/json', '--data-binary', '@-', 'http://host.openshell.internal:8444/submit'], { input: body, stdio: ['pipe', 'inherit', 'inherit'] });
  if (result.error) throw result.error;
  return result.status ?? 2;
}
