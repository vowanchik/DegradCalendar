import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

function storage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}
globalThis.window = {};
globalThis.androidBridge = {};
globalThis.localStorage = storage();
globalThis.sessionStorage = storage();
const { registerPlugin } = await import('@capacitor/core');
let configured = true,
  allowed = true,
  systemAllowed = true,
  requestPermissionCount = 0,
  removed = 0;
let permissionRequest;
const listeners = new Map();
registerPlugin('PartyNative', {
  android: () => ({
    getPushConfiguration: async () => ({ configured, notificationsEnabled: systemAllowed }),
    setToken: async () => {},
    clearToken: async () => {},
  }),
});
registerPlugin('FirebaseMessaging', {
  android: () => ({
    requestPermissions: async () => {
      requestPermissionCount++;
      return permissionRequest ? permissionRequest() : { receive: allowed ? 'granted' : 'denied' };
    },
    createChannel: async () => {},
    getToken: async () => ({ token: 'native-phone-token' }),
    deleteToken: async () => {},
    addListener: async (name, callback) => {
      listeners.set(name, callback);
      return {
        remove: async () => {
          removed++;
          if (listeners.get(name) === callback) listeners.delete(name);
        },
      };
    },
  }),
});
const client = await import('../src/api.ts');
const push = await import('../src/integrations.ts');
const originalFetch = globalThis.fetch;
let requests;
beforeEach(async () => {
  await push.stopPush();
  configured = allowed = systemAllowed = true;
  requestPermissionCount = removed = 0;
  permissionRequest = undefined;
  listeners.clear();
  requests = [];
  client.setServerUrl('https://party.example.com');
  await client.saveToken('test-session');
  globalThis.fetch = async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ ok: true, delaySeconds: 15 }));
  };
});
after(() => {
  globalThis.fetch = originalFetch;
});

test('unconfigured mobile build gives an actionable error before asking for permissions', async () => {
  configured = false;
  await assert.rejects(
    push.enablePush(
      () => {},
      () => {},
      'alice',
    ),
    /сборка приложения не настроена/,
  );
  assert.equal(requestPermissionCount, 0);
  assert.equal(requests.length, 0);
  assert.equal(push.getPushConnection().status, 'error');
});

test('denied phone permissions do not register a device', async () => {
  allowed = false;
  await assert.rejects(
    push.enablePush(
      () => {},
      () => {},
      'alice',
    ),
    /Уведомления запрещены/,
  );
  assert.equal(requests.length, 0);
  allowed = true;
  systemAllowed = false;
  await assert.rejects(
    push.enablePush(
      () => {},
      () => {},
      'alice',
    ),
    /настройках телефона/,
  );
  assert.equal(requests.length, 0);
});

test('registration failure removes native listeners and cannot report a connected phone', async () => {
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: 'Сервер недоступен' }), { status: 503 });
  await assert.rejects(
    push.enablePush(
      () => {},
      () => {},
      'alice',
    ),
    /Сервер недоступен/,
  );
  assert.equal(removed, 3);
  assert.equal(listeners.size, 0);
  assert.equal(push.getPushConnection().status, 'error');
  await assert.rejects(push.testPush(), /Сначала подключите/);
});

test('connected state follows server registration; tests and notification taps use the registered phone', async () => {
  let changed = 0;
  const opened = [];
  assert.equal(
    await push.enablePush(
      () => changed++,
      (id) => opened.push(id),
      'alice',
    ),
    true,
  );
  assert.equal(push.getPushConnection().status, 'connected');
  assert.equal(requests[0].url, 'https://party.example.com/api/devices');
  assert.equal(requests[0].body.token, 'native-phone-token');
  await push.testPush();
  assert.equal(requests[1].url, 'https://party.example.com/api/devices/test');
  assert.deepEqual(requests[1].body, { token: 'native-phone-token' });
  listeners.get('notificationActionPerformed')({
    notification: { data: { eventId: 'meeting-id' } },
  });
  listeners.get('notificationActionPerformed')({ notification: { data: { eventId: '' } } });
  assert.deepEqual(opened, ['meeting-id']);
  assert.equal(changed, 2);
  await push.disablePush();
  assert.equal(push.getPushConnection().status, 'disconnected');
  assert.equal(listeners.size, 0);
});

test('a late permission response after session change cannot connect the phone', async () => {
  let resolvePermission;
  let permissionStarted;
  const started = new Promise((resolve) => {
    permissionStarted = resolve;
  });
  permissionRequest = () => {
    permissionStarted();
    return new Promise((resolve) => {
      resolvePermission = resolve;
    });
  };
  const pending = push.enablePush(
    () => {},
    () => {},
    'alice',
  );
  await started;
  await push.stopPush();
  await client.clearToken();
  resolvePermission({ receive: 'granted' });
  assert.equal(await pending, false);
  assert.equal(requests.length, 0);
  assert.equal(push.getPushConnection().status, 'disconnected');
});
