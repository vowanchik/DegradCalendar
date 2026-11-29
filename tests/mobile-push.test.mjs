import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApplication } from '../server/app.mjs';

async function fixture(push) {
  const app = createApplication({ dataDir: ':memory:', demo: true, push });
  await app.seed();
  app.store.run('DELETE FROM push_outbox');
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const request = async (path, token, body) => {
    const response = await fetch(`http://127.0.0.1:${app.server.address().port}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const login = async (username) =>
    (await request('/api/auth/login', null, { username, password: 'partyup-demo' })).body.token;
  return { app, request, host: await login('demo'), guest: await login('nikita') };
}

test('phone push test requires auth, a configured server and a device owned by the caller', async () => {
  const { app, request, host, guest } = await fixture(async () => []);
  try {
    const token = 'private-device-token';
    assert.equal((await request('/api/devices/test', null, { token })).status, 401);
    assert.equal((await request('/api/devices/test', host, { token: '' })).status, 400);
    assert.equal((await request('/api/devices/test', host, { token })).status, 404);
    await request('/api/devices', guest, { token, platform: 'android' });
    assert.equal((await request('/api/devices/test', host, { token })).status, 404);
    assert.equal(app.store.get('SELECT COUNT(*) n FROM push_outbox').n, 0);
  } finally {
    app.close();
  }
  const disabled = await fixture(null);
  try {
    assert.equal(
      (await disabled.request('/api/devices/test', disabled.host, { token: 'some-device-token' }))
        .status,
      503,
    );
    assert.equal(disabled.app.store.get('SELECT COUNT(*) n FROM push_outbox').n, 0);
  } finally {
    disabled.app.close();
  }
});

test('phone push test waits for screen locking and sends only to the selected device', async () => {
  const calls = [];
  const { app, request, host } = await fixture(async (tokens, data) => {
    calls.push({ tokens, data });
    return [];
  });
  try {
    for (const token of ['selected-android-token', 'other-ios-device-token'])
      await request('/api/devices', host, { token, platform: 'android' });
    const before = Date.now();
    const response = await request('/api/devices/test', host, { token: 'selected-android-token' });
    assert.equal(response.status, 202);
    assert.equal(response.body.delaySeconds, 15);
    assert.ok(app.store.get('SELECT next_attempt FROM push_outbox').next_attempt >= before + 15000);
    await app.flushPush();
    assert.equal(calls.length, 0);
    app.store.run('UPDATE push_outbox SET next_attempt=0');
    await app.flushPush();
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].tokens, ['selected-android-token']);
    assert.equal(calls[0].data.kind, 'test');
    assert.equal(calls[0].data.eventId, '');
    assert.equal(app.store.get('SELECT COUNT(*) n FROM push_outbox').n, 0);
    for (let i = 0; i < 2; i++)
      assert.equal(
        (await request('/api/devices/test', host, { token: 'selected-android-token' })).status,
        202,
      );
    assert.equal(
      (await request('/api/devices/test', host, { token: 'selected-android-token' })).status,
      429,
    );
  } finally {
    app.close();
  }
});

test('queued test never follows an unregistered phone or a phone transferred to another account', async () => {
  const calls = [];
  const { app, request, host, guest } = await fixture(async (...args) => {
    calls.push(args);
    return [];
  });
  try {
    const token = 'test-device-token';
    await request('/api/devices', host, { token: 'other-device-token', platform: 'ios' });
    for (const transfer of [false, true]) {
      await request('/api/devices', host, { token, platform: 'android' });
      await request('/api/devices/test', host, { token });
      if (transfer) await request('/api/devices', guest, { token, platform: 'android' });
      else await request('/api/devices/remove', host, { token });
      app.store.run('UPDATE push_outbox SET next_attempt=0');
      await app.flushPush();
      assert.equal(calls.length, 0);
      assert.equal(app.store.get('SELECT COUNT(*) n FROM push_outbox').n, 0);
    }
  } finally {
    app.close();
  }
});

test('temporary delivery failures keep a targeted test in the retry queue', async () => {
  let fail = true;
  const calls = [];
  const { app, request, host } = await fixture(async (tokens) => {
    calls.push(tokens);
    if (fail)
      throw Object.assign(new Error('temporary delivery failure'), {
        code: 'messaging/unavailable',
      });
    return [];
  });
  try {
    await request('/api/devices', host, { token: 'test-device-token', platform: 'android' });
    await request('/api/devices/test', host, { token: 'test-device-token' });
    app.store.run('UPDATE push_outbox SET next_attempt=0');
    await app.flushPush();
    assert.equal(app.store.get('SELECT attempts FROM push_outbox').attempts, 1);
    fail = false;
    app.store.run('UPDATE push_outbox SET next_attempt=0');
    await app.flushPush();
    assert.deepEqual(calls, [['test-device-token'], ['test-device-token']]);
    assert.equal(app.store.get('SELECT COUNT(*) n FROM push_outbox').n, 0);
  } finally {
    app.close();
  }
});
