import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initMail } from '../src/mail/config.ts';
import { cardsFromLdif, ldapCardValue } from '../src/mail/directory.ts';

test('LDAP labeledURI publishes a signed contact card usable while the mailbox is offline', async t => {
  const root = mkdtempSync(join(tmpdir(), 'clamclaw-ldap-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const card = await initMail(join(root, 'store'), 'john', join(root, 'workspace'), false, false, 'https://john.example');
  const value = ldapCardValue(card);
  assert.deepEqual(cardsFromLdif(`dn: cn=John,ou=Agents,dc=example
labeledURI: https://john.example Personal website
labeledURI: ${value}

`), [card]);
  const encoded = Buffer.from(value).toString('base64');
  assert.deepEqual(cardsFromLdif(`labeledURI:: ${encoded.slice(0, 60)}\n ${encoded.slice(60)}\n`), [card]);
  assert.throws(() => ldapCardValue({ ...card, name: 'mallory' }), /signature/);
  const tampered = value.replace(/base64,\S+/, 'base64,' + Buffer.from(JSON.stringify({ ...card, publicUrl: 'https://mallory.example' })).toString('base64'));
  assert.throws(() => cardsFromLdif(`labeledURI: ${tampered}`), /signature/);
  assert.throws(() => cardsFromLdif('ref: ldaps://other.example'), /incomplete/);
  assert.throws(() => cardsFromLdif('labeledURI;range=0-1499: partial'), /incomplete/);
  assert.throws(() => cardsFromLdif('labeledURI: data:application/json;base64,invalid Clamclaw-v1'), /base64/);
});
