// Explicit integration check: extracts the actual ZIP outside the repo and validates FCM without sending.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const archive = resolve(process.argv[2] || `release/PartyUp-${version}-Server.zip`);
const keyFile = process.argv[3];
assert.ok(
  keyFile,
  'Specify the private server key path. It will not be copied into the extracted bundle.',
);
const tempPrefix = join(tmpdir(), 'PartyUp portable server ');
const temporary = mkdtempSync(tempPrefix);
let child;
try {
  const extracted = spawnSync('tar.exe', ['-xf', archive, '-C', temporary], { encoding: 'utf8' });
  assert.equal(extracted.status, 0, extracted.stderr);
  const root = join(temporary, `PartyUp-${version}-Server`);
  assert.equal(
    existsSync(join(root, 'secrets')),
    false,
    'Server ZIP must not contain private keys',
  );
  assert.equal(existsSync(join(root, 'data')), false, 'Server ZIP must not contain user databases');
  assert.equal(
    existsSync(join(root, '.env')),
    false,
    'Server ZIP must not overwrite the existing server configuration',
  );
  assert.equal(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version, version);
  const checked = spawnSync(
    process.execPath,
    [join(root, 'scripts/check-firebase.mjs'), resolve(keyFile)],
    { cwd: root, encoding: 'utf8', timeout: 60000 },
  );
  assert.equal(checked.status, 0, checked.stderr);
  assert.match(checked.stdout, /"fcmValidationPassed":true/);
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((done) => probe.close(done));
  mkdirSync(join(root, 'data'));
  writeFileSync(
    join(root, '.env'),
    `PORT=${port}\nHOST=127.0.0.1\nDATA_DIR=./data\nDEMO_MODE=false\nGOOGLE_APPLICATION_CREDENTIALS=${JSON.stringify(resolve(keyFile).replaceAll('\\', '/'))}\n`,
  );
  const env = { ...process.env };
  for (const name of ['PORT', 'HOST', 'DATA_DIR', 'DEMO_MODE', 'GOOGLE_APPLICATION_CREDENTIALS'])
    delete env[name];
  child = spawn(process.execPath, ['--env-file=.env', 'server/index.mjs'], {
    cwd: root,
    env,
    stdio: 'pipe',
    windowsHide: true,
  });
  let output = '';
  child.stdout.on('data', (data) => {
    output += data;
  });
  child.stderr.on('data', (data) => {
    output += data;
  });
  const origin = `http://127.0.0.1:${port}`;
  let health;
  for (let count = 0; count < 60; count++) {
    try {
      health = await (await fetch(origin + '/api/health')).json();
      break;
    } catch {
      await new Promise((done) => setTimeout(done, 100));
    }
  }
  assert.equal(health?.ok, true, output);
  assert.equal(health.pushConfigured, true);
  assert.equal(health.demo, false);
  const response = await fetch(origin + '/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'bundle-test',
      name: 'Проверка комплекта',
      password: 'temporary-bundle-test-password',
    }),
  });
  assert.equal(response.status, 200);
  const session = await response.json();
  const test = await fetch(origin + '/api/devices/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ token: 'unregistered-bundle-probe' }),
  });
  assert.equal(test.status, 404);
  assert.match((await test.json()).error, /Телефон не зарегистрирован/);
  console.log(
    'PASS: actual Server ZIP works outside the workspace with bundled dependencies, validates FCM without delivery, starts a private API and exposes the phone-test endpoint. No real notification was sent.',
  );
} finally {
  if (child && child.exitCode === null) {
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  }
  assert.ok(resolve(temporary).startsWith(resolve(tempPrefix)), 'Unexpected cleanup directory');
  rmSync(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
}
