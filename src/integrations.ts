import { registerPlugin } from '@capacitor/core';
import type { FirebaseMessagingPlugin } from '@capacitor-firebase/messaging';
import { api, mobile, native, platform, revokeSession, getSessionVersion } from './api.ts';
import { loadPreferences, preferenceScope } from './preferences.ts';
// Native targets use the installed native plugin, with no browser Firebase SDK.
export const FirebaseMessaging = registerPlugin<FirebaseMessagingPlugin>('FirebaseMessaging');
let pushToken: string | undefined;
let pushUserId: string | undefined;
let handles: { remove(): Promise<void> }[] = [];
let pushVersion = 0;
let tokenCleanup: Promise<unknown> = Promise.resolve();
type PushConnection = {
  status: 'disconnected' | 'connecting' | 'connected' | 'error';
  error?: string;
};
let connection: PushConnection = { status: 'disconnected' };
const subscribers = new Set<() => void>();
export const getPushConnection = () => connection;
export function subscribePush(listener: () => void) {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}
function updateConnection(value: PushConnection) {
  connection = value;
  for (const listener of subscribers) listener();
}
export async function enablePush(
  onChange: () => void,
  onOpen: (id: string) => void,
  userId: string,
) {
  if (!mobile) return false;
  const stopping = stopPush();
  const version = pushVersion;
  const session = getSessionVersion();
  const active = () => version === pushVersion && session === getSessionVersion();
  updateConnection({ status: 'connecting' });
  try {
    await stopping;
    await tokenCleanup;
    if (!active()) return false;
    const configuration = await native.getPushConfiguration();
    if (!active()) return false;
    if (!configuration.configured)
      throw new Error(
        'Эта сборка приложения не настроена для push. Установите сборку с Firebase от администратора.',
      );
    const permission = await FirebaseMessaging.requestPermissions();
    if (!active()) return false;
    if (permission.receive !== 'granted')
      throw new Error('Уведомления запрещены. Разрешите их в настройках телефона.');
    const system = await native.getPushConfiguration();
    if (!active()) return false;
    if (system.notificationsEnabled === false)
      throw new Error('Уведомления выключены в настройках телефона. Разрешите их для PartyUp.');
    if (platform === 'android')
      await FirebaseMessaging.createChannel({
        id: 'partyup',
        name: 'Игровые встречи',
        importance: 4,
      });
    if (!active()) return false;
    const register = async (token: string) => {
      if (!active()) return;
      await api('/api/devices', {
        token,
        platform,
        sounds: loadPreferences(preferenceScope(userId)).sounds,
      });
      if (active()) {
        pushToken = token;
        pushUserId = userId;
        updateConnection({ status: 'connected' });
      }
    };
    const remember = async (pending: Promise<{ remove(): Promise<void> }>) => {
      const handle = await pending;
      if (active()) handles.push(handle);
      else await handle.remove();
    };
    await remember(
      FirebaseMessaging.addListener('tokenReceived', (event) => {
        void register(event.token).catch((error) => {
          if (active())
            updateConnection({
              status: 'error',
              error: error instanceof Error ? error.message : 'Не удалось зарегистрировать телефон',
            });
        });
      }),
    );
    if (!active()) return false;
    await remember(
      FirebaseMessaging.addListener('notificationReceived', () => {
        if (active()) onChange();
      }),
    );
    if (!active()) return false;
    await remember(
      FirebaseMessaging.addListener('notificationActionPerformed', (event) => {
        if (!active()) return;
        const id = (event.notification.data as Record<string, unknown> | undefined)?.eventId;
        if (typeof id === 'string' && id) onOpen(id);
        onChange();
      }),
    );
    if (!active()) return false;
    await register((await FirebaseMessaging.getToken()).token);
    return active();
  } catch (error) {
    if (!active()) return false;
    const stopping = stopPush();
    const stoppedVersion = pushVersion;
    await stopping;
    if (stoppedVersion !== pushVersion || session !== getSessionVersion()) return false;
    updateConnection({
      status: 'error',
      error: error instanceof Error ? error.message : 'Не удалось подключить push',
    });
    throw error;
  }
}
export async function stopPush() {
  pushVersion++;
  updateConnection({ status: 'disconnected' });
  const previous = handles;
  handles = [];
  await Promise.allSettled(previous.map((h) => h.remove()));
}
export function logoutPush() {
  // Neither server availability nor Firebase cleanup may block local logout.
  void revokeSession(pushToken).catch(() => {});
  void stopPush();
  pushToken = undefined;
  pushUserId = undefined;
  if (mobile) tokenCleanup = FirebaseMessaging.deleteToken().catch(() => {});
}
export async function syncPushSounds() {
  if (pushToken && pushUserId)
    await api('/api/devices', {
      token: pushToken,
      platform,
      sounds: loadPreferences(preferenceScope(pushUserId)).sounds,
    });
}
export async function disablePush() {
  if (pushToken) await api('/api/devices/remove', { token: pushToken });
  await stopPush();
  if ((await native.getPushConfiguration()).configured) await FirebaseMessaging.deleteToken();
  pushToken = undefined;
  pushUserId = undefined;
}
export async function testPush() {
  if (connection.status !== 'connected' || !pushToken)
    throw new Error('Сначала подключите push на этом телефоне.');
  return api<{ ok: boolean; delaySeconds: number }>('/api/devices/test', { token: pushToken });
}
