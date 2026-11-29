import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFirebaseCredentials } from '../scripts/check-firebase.mjs';

test('server Firebase config requires an RSA service-account key matching the APK project', () => {
  const directory = mkdtempSync(join(tmpdir(), 'partyup-server-key-'));
  const file = join(directory, 'fixture.json');
  try {
    writeFileSync(file, JSON.stringify({ project_info: { project_id: 'test-project' } }));
    assert.throws(() => readFirebaseCredentials(file, 'test-project'), /service-account/);
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const credential = {
      type: 'service_account',
      project_id: 'test-project',
      client_email: 'test@example.invalid',
      private_key: privateKey,
    };
    writeFileSync(file, JSON.stringify(credential));
    assert.equal(readFirebaseCredentials(file, 'test-project').project_id, 'test-project');
    assert.throws(
      () => readFirebaseCredentials(file, 'another-project'),
      /different Firebase projects/,
    );
    credential.private_key = 'not a key';
    writeFileSync(file, JSON.stringify(credential));
    assert.throws(() => readFirebaseCredentials(file, 'test-project'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
