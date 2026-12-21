#!/usr/bin/env node
// The `clamclaw` command inside the sandbox image: only `clamclaw mail send`.
import { sandboxSend } from './mail/sandbox-send.ts';

const [mail, send, ...args] = process.argv.slice(2);
const [address, file, extra] = args.filter(arg => arg !== "--sandbox");
try {
  if (mail !== 'mail' || send !== 'send' || !address || extra) throw new Error('usage: clamclaw mail send <peer[,peer...]> [file|-]');
  process.exitCode = sandboxSend(address, file);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 2;
}
