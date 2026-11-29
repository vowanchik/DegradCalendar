import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkAndroidPush } from '../scripts/mobile-push-config.mjs';

test('push build rejects absent, malformed, server-only and wrong-package Firebase configurations', () => {
  const root = mkdtempSync(join(tmpdir(), 'partyup-firebase-'));
  const directory = join(root, 'android/app');
  mkdirSync(directory, { recursive: true });
  const file = join(directory, 'google-services.json');
  try {
    assert.equal(checkAndroidPush(root), false);
    assert.throws(() => checkAndroidPush(root, true), /google-services.json/);
    writeFileSync(file, '{bad json');
    assert.throws(() => checkAndroidPush(root, true));
    writeFileSync(file, JSON.stringify({ type: 'service_account', project_id: 'example' }));
    assert.throws(() => checkAndroidPush(root, true));
    const config = {
      project_info: { project_id: 'example', project_number: '123456' },
      client: [
        {
          client_info: {
            mobilesdk_app_id: '1:123456:android:example',
            android_client_info: { package_name: 'wrong.package' },
          },
          api_key: [{ current_key: 'test-client-api-key' }],
        },
      ],
    };
    writeFileSync(file, JSON.stringify(config));
    assert.throws(() => checkAndroidPush(root, true), /com.partyup.app/);
    config.client[0].client_info.android_client_info.package_name = 'com.partyup.app';
    writeFileSync(file, JSON.stringify(config));
    assert.equal(checkAndroidPush(root, true), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
