import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  copyFileSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  rmSync,
  realpathSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test(
  'Windows push setup preserves an existing server, backs up .env and leaves it untouched on check failure',
  { skip: process.platform !== 'win32' },
  () => {
    const directory = mkdtempSync(join(tmpdir(), 'PartyUp push $ setup '));
    for (const path of ['scripts', 'secrets', 'node_modules/firebase-admin', 'data'])
      mkdirSync(join(directory, path), { recursive: true });
    const script = join(directory, 'scripts/configure-push.ps1');
    copyFileSync(resolve(import.meta.dirname, '../scripts/configure-push.ps1'), script);
    // Get-Command returns several paths when Node is installed more than once (Windows CI).
    const wrapper = join(directory, 'scripts/run-fixture.ps1');
    writeFileSync(
      wrapper,
      `function Get-Command { param($Name, $CommandType, $ErrorAction) @([pscustomobject]@{ Source = $env:PARTYUP_FIXTURE_NODE }, [pscustomobject]@{ Source = 'C:\\unused-node-install\\node.exe' }) }\n& $env:PARTYUP_FIXTURE_CONFIGURE\n`,
    );
    writeFileSync(join(directory, 'node_modules/firebase-admin/package.json'), '{}');
    writeFileSync(join(directory, 'secrets/firebase-admin.json'), 'not-a-real-key');
    const checker = join(directory, 'scripts/check-firebase.mjs');
    const envPath = join(directory, '.env');
    const original =
      '# Keep this server\r\nHOST=0.0.0.0\r\nPORT=4567\r\nDATA_DIR="./existing data"\r\nDEMO_MODE=false\r\nGOOGLE_APPLICATION_CREDENTIALS=old-key.json\r\nAPP_ORIGIN=https://friends.example.com\r\n';
    writeFileSync(envPath, original);
    writeFileSync(join(directory, 'data/sentinel.txt'), 'Existing user data');
    const run = () =>
      spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', wrapper], {
        cwd: directory,
        encoding: 'utf8',
        env: {
          ...process.env,
          PARTYUP_FIXTURE_NODE: process.execPath,
          PARTYUP_FIXTURE_CONFIGURE: script,
        },
      });
    try {
      writeFileSync(checker, 'process.exitCode = 1;');
      const failed = run();
      assert.equal(failed.status, 1);
      assert.equal(readFileSync(envPath, 'utf8'), original);
      assert.equal(
        readdirSync(directory).filter((name) => name.startsWith('.env.before-push-')).length,
        0,
      );
      writeFileSync(checker, 'console.log("FCM validation passed (test fixture)");');
      const passed = run();
      assert.equal(passed.status, 0, passed.stderr);
      const parsed = spawnSync(
        process.execPath,
        [
          '--env-file=' + envPath,
          '--input-type=module',
          '-e',
          'console.log(JSON.stringify({key:process.env.GOOGLE_APPLICATION_CREDENTIALS,host:process.env.HOST,port:process.env.PORT,data:process.env.DATA_DIR,origin:process.env.APP_ORIGIN}));',
        ],
        { encoding: 'utf8' },
      );
      assert.equal(parsed.status, 0, parsed.stderr);
      const settings = JSON.parse(parsed.stdout);
      assert.equal(
        realpathSync.native(settings.key).toLowerCase(),
        realpathSync.native(join(directory, 'secrets/firebase-admin.json')).toLowerCase(),
      );
      assert.deepEqual(settings, {
        key: settings.key,
        host: '0.0.0.0',
        port: '4567',
        data: './existing data',
        origin: 'https://friends.example.com',
      });
      const backups = readdirSync(directory).filter((name) => name.startsWith('.env.before-push-'));
      assert.equal(backups.length, 1);
      assert.equal(readFileSync(join(directory, backups[0]), 'utf8'), original);
      assert.equal(
        readFileSync(join(directory, 'data/sentinel.txt'), 'utf8'),
        'Existing user data',
      );
      const again = run();
      assert.equal(again.status, 0, again.stderr);
      assert.equal(
        readdirSync(directory).filter((name) => name.startsWith('.env.before-push-')).length,
        1,
      );
      assert.equal(
        readFileSync(envPath, 'utf8').split('GOOGLE_APPLICATION_CREDENTIALS=').length,
        2,
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
