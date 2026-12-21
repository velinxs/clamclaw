// Checks OpenShell's gateway-signed JWT on every middleware call: pinned key,
// issuer, audience, expiry and caller kind (gateway or a sandbox supervisor).

import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import type { Metadata } from '@grpc/grpc-js';

export const MIDDLEWARE_AUDIENCE = 'urn:openshell:extension:middleware:clamclaw';
export type ExtensionAuth = { publicKey: KeyObject; gatewayId: string; certificate: Buffer; privateKey: Buffer };

export function extensionAuth(publicKey: Buffer, gatewayId: string, certificate: Buffer, privateKey: Buffer): ExtensionAuth {
  const key = createPublicKey(publicKey);
  if (key.asymmetricKeyType !== 'ed25519' || !gatewayId) throw new Error('expected OpenShell Ed25519 public key and gateway ID');
  return { publicKey: key, gatewayId, certificate, privateKey };
}

export type Caller = { kind: 'gateway' } | { kind: 'supervisor'; sandboxId: string };

/** OpenShell extension JWTs are short-lived EdDSA bearer credentials. */
export function authenticatedCaller(auth: ExtensionAuth, metadata: Metadata, audience = MIDDLEWARE_AUDIENCE): Caller | undefined {
  try {
    const headers = metadata.get('authorization');
    if (headers.length !== 1 || typeof headers[0] !== 'string' || !headers[0].startsWith('Bearer ')) return undefined;
    const pieces = headers[0].slice(7).split('.');
    if (pieces.length !== 3 || pieces.some(p => !/^[A-Za-z0-9_-]+$/.test(p) || Buffer.from(p, 'base64url').toString('base64url') !== p)) return undefined;
    const [head, body, signature] = pieces;
    const h = JSON.parse(Buffer.from(head, 'base64url').toString('utf8'));
    const c = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (h.typ !== 'openshell-ext+jwt' || h.alg !== 'EdDSA' || h.crit) return undefined;
    if (!verify(null, Buffer.from(`${head}.${body}`), auth.publicKey, Buffer.from(signature, 'base64url'))) return undefined;
    const now = Math.floor(Date.now() / 1000);
    if (c.iss !== `openshell-gateway:${auth.gatewayId}` || c.aud !== audience || !Number.isSafeInteger(c.exp) || c.exp <= now || (c.nbf !== undefined && (!Number.isSafeInteger(c.nbf) || c.nbf > now))) return undefined;
    if (c.caller_kind === 'gateway' && !c.sandbox_id) return { kind: 'gateway' };
    if (c.caller_kind === 'supervisor' && typeof c.sandbox_id === 'string' && c.sandbox_id.length > 0) return { kind: 'supervisor', sandboxId: c.sandbox_id };
    return undefined;
  } catch { return undefined; }
}

export function authorized(auth: ExtensionAuth, metadata: Metadata, caller: 'gateway' | 'supervisor' | 'either', audience = MIDDLEWARE_AUDIENCE): boolean {
  const identity = authenticatedCaller(auth, metadata, audience);
  return !!identity && (caller === 'either' || identity.kind === caller);
}
