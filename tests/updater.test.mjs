import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
const { newer, releaseAsset, createPortableUpdater } = createRequire(import.meta.url)(
  '../desktop/updater.cjs',
);
const data = Buffer.from('a verified portable executable test fixture');
const digest = createHash('sha256').update(data).digest('hex');
function release(overrides = {}) {
  return {
    tag_name: 'v0.4.0',
    assets: [
      {
        name: 'PartyUp-0.4.0-Windows.exe',
        browser_download_url:
          'https://github.com/vowanchik/DegradCalendar/releases/download/v0.4.0/PartyUp-0.4.0-Windows.exe',
        digest: 'sha256:' + digest,
        size: data.length,
      },
    ],
    ...overrides,
  };
}
test('desktop updates accept only newer stable versions and the exact repository asset with SHA-256', () => {
  assert.equal(newer('0.10.0', '0.9.9'), true);
  for (const tag of ['v0.3.2', 'v0.3.1', 'v0.4.0-beta', 'bad'])
    assert.equal(newer(tag, '0.3.2'), false);
  assert.equal(releaseAsset(release({ prerelease: true }), '0.3.2'), null);
  for (const value of ['https://evil.example.com/update.exe', 'http://github.com/update.exe']) {
    const current = release();
    current.assets[0].browser_download_url = value;
    assert.throws(() => releaseAsset(current, '0.3.2'));
  }
  const current = release();
  delete current.assets[0].digest;
  assert.throws(() => releaseAsset(current, '0.3.2'));
  assert.equal(releaseAsset(release(), '0.3.2').version, '0.4.0');
});

test('updater downloads a verified release and stages only an EXE; it never replaces the running app during download', async () => {
  const root = mkdtempSync(join(tmpdir(), 'partyup-update-'));
  const executable = join(root, 'PartyUp.exe');
  writeFileSync(executable, 'original executable');
  let launched;
  let downloads = 0;
  const updater = createPortableUpdater({
    version: '0.3.2',
    supported: true,
    enabled: false,
    directory: join(root, 'updates'),
    executable,
    fetcher: async (url) => {
      if (url.includes('/api.github.com/')) return Response.json(release());
      downloads++;
      return new Response(data);
    },
    launch: (file, args, options) => {
      launched = { file, args, options };
      const child = new EventEmitter();
      child.unref = () => {};
      queueMicrotask(() => child.emit('spawn'));
      return child;
    },
  });
  try {
    const state = await updater.check();
    assert.equal(state.status, 'ready');
    assert.equal(readFileSync(executable, 'utf8'), 'original executable');
    assert.deepEqual(readFileSync(join(root, 'updates/PartyUp-update.exe')), data);
    await updater.check();
    assert.equal(downloads, 1, 'A verified pending update must not download again');
    await updater.apply();
    assert.equal(launched.options.windowsHide, true);
    assert.equal(launched.options.detached, true);
    assert.ok(launched.args.includes('-File'));
    writeFileSync(join(root, 'updates/PartyUp-update.exe'), 'tampered');
    await assert.rejects(updater.apply(), /изменился/);
  } finally {
    updater.stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test('wrong digest, wrong size, untrusted redirect and network failure leave the original executable untouched', async () => {
  for (const failure of ['digest', 'size', 'redirect', 'network']) {
    const root = mkdtempSync(join(tmpdir(), 'partyup-update-fail-'));
    const executable = join(root, 'PartyUp.exe');
    writeFileSync(executable, 'original');
    const updater = createPortableUpdater({
      version: '0.3.2',
      supported: true,
      enabled: false,
      directory: join(root, 'updates'),
      executable,
      fetcher: async (url) => {
        if (url.includes('/api.github.com/')) return Response.json(release());
        if (failure === 'network') throw new Error('offline');
        const response = new Response(
          failure === 'digest'
            ? Buffer.alloc(data.length)
            : failure === 'size'
              ? Buffer.alloc(1)
              : data,
        );
        if (failure === 'redirect')
          Object.defineProperty(response, 'url', {
            value: 'https://untrusted.example.com/file.exe',
          });
        return response;
      },
    });
    try {
      assert.equal((await updater.check()).status, 'error');
      assert.equal(existsSync(join(root, 'updates/PartyUp-update.exe')), false);
      assert.equal(readFileSync(executable, 'utf8'), 'original');
      await assert.rejects(updater.apply());
    } finally {
      updater.stop();
      rmSync(root, { recursive: true, force: true });
    }
  }
});
