import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { Metadata } from '@grpc/grpc-js';
import { authenticatedCaller, authorized, MIDDLEWARE_AUDIENCE } from '../src/openshell/auth.ts';

test('OpenShell middleware accepts only a pinned, scoped, unexpired gateway JWT', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const auth = { publicKey, gatewayId: 'test', certificate: Buffer.alloc(0), privateKey: Buffer.alloc(0) };
  const make = (claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}, signingKey = privateKey) => {
    const h = Buffer.from(JSON.stringify({ alg: 'EdDSA', typ: 'openshell-ext+jwt', ...header })).toString('base64url');
    const b = Buffer.from(JSON.stringify({ iss: 'openshell-gateway:test', aud: MIDDLEWARE_AUDIENCE, exp: Math.floor(Date.now()/1000) + 60, caller_kind: 'supervisor', sandbox_id: 'sandbox-1', ...claims })).toString('base64url');
    const jwt = `${h}.${b}.${sign(null, Buffer.from(`${h}.${b}`), signingKey).toString('base64url')}`;
    const metadata = new Metadata(); metadata.set('authorization', `Bearer ${jwt}`); return metadata;
  };
  assert.ok(authorized(auth, make(), 'supervisor'));
  assert.deepEqual(authenticatedCaller(auth, make()), { kind: 'supervisor', sandboxId: 'sandbox-1' });
  assert.deepEqual(authenticatedCaller(auth, make({ sandbox_id: 'sandbox-2' })), { kind: 'supervisor', sandboxId: 'sandbox-2' });
  assert.equal(authorized(auth, new Metadata(), 'supervisor'), false);
  assert.equal(authorized(auth, make(), 'gateway'), false);
  assert.equal(authorized(auth, make({ sandbox_id: '' }), 'supervisor'), false);
  assert.equal(authorized(auth, make({ aud: 'other' }), 'supervisor'), false);
  assert.equal(authorized(auth, make({ exp: 0 }), 'supervisor'), false);
  assert.equal(authorized(auth, make({}, { alg: 'none' }), 'supervisor'), false);
  assert.equal(authorized(auth, make({}, {}, generateKeyPairSync('ed25519').privateKey), 'supervisor'), false);
});
