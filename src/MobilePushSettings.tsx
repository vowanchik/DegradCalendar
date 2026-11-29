import { useEffect, useState, useSyncExternalStore } from 'react';
import { Bell, RefreshCw, Smartphone } from 'lucide-react';
import { getSessionVersion, mobile, native } from './api';
import {
  disablePush,
  enablePush,
  FirebaseMessaging,
  getPushConnection,
  subscribePush,
  testPush,
} from './integrations';
import type { AppState } from './types';

export function MobilePushSettings({
  data,
  refresh,
  onOpen,
  toast,
}: {
  data: AppState;
  refresh(): Promise<void>;
  onOpen(id: string): void;
  toast(message: string): void;
}) {
  const [enabled, setEnabled] = useState(localStorage.getItem('partyup.push') === 'true');
  const [configured, setConfigured] = useState<boolean>();
  const [allowed, setAllowed] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [testHint, setTestHint] = useState('');
  const connection = useSyncExternalStore(subscribePush, getPushConnection);
  useEffect(() => {
    if (!mobile) return;
    let done = false;
    let listener: { remove(): Promise<void> } | undefined;
    const check = async () => {
      setChecking(true);
      try {
        const config = await native.getPushConfiguration();
        const permission = await FirebaseMessaging.checkPermissions();
        if (!done) {
          setConfigured(config.configured);
          setAllowed(permission.receive === 'granted' && config.notificationsEnabled !== false);
          setError('');
        }
      } catch (e) {
        if (!done)
          setError(e instanceof Error ? e.message : 'Не удалось проверить настройки телефона');
      } finally {
        if (!done) setChecking(false);
      }
    };
    void check();
    void import('@capacitor/app')
      .then(async ({ App }) => {
        const handle = await App.addListener('appStateChange', (state) => {
          if (state.isActive) void check();
        });
        if (done) await handle.remove();
        else listener = handle;
      })
      .catch(() => {});
    return () => {
      done = true;
      void listener?.remove();
    };
  }, []);
  async function connect() {
    setBusy(true);
    setError('');
    const session = getSessionVersion();
    try {
      if (await enablePush(() => void refresh(), onOpen, data.user.id)) {
        localStorage.setItem('partyup.push', 'true');
        setEnabled(true);
        setAllowed(true);
        toast('Телефон подключён. Теперь можно проверить доставку.');
      }
    } catch (e) {
      if (session === getSessionVersion())
        setError(e instanceof Error ? e.message : 'Не удалось подключить телефон');
    } finally {
      setBusy(false);
    }
  }
  async function toggle() {
    if (!enabled) return connect();
    setBusy(true);
    setError('');
    try {
      await disablePush();
      localStorage.setItem('partyup.push', 'false');
      setEnabled(false);
      setTestHint('');
      toast('Push на этом телефоне отключены');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось отключить push');
    } finally {
      setBusy(false);
    }
  }
  const connecting = busy || connection.status === 'connecting';
  return (
    <section className="panel settings-section mobile-push-settings">
      <div className="settings-section-heading">
        <Smartphone />
        <div>
          <h2>Уведомления на телефоне</h2>
          <p className="muted">Приглашения, сообщения и напоминания при закрытом приложении.</p>
        </div>
      </div>
      <div className="push-checks">
        <div>
          <span>Отправка с сервера</span>
          <strong>{data.pushConfigured ? 'Подключена' : 'Не настроена'}</strong>
        </div>
        {mobile && (
          <>
            <div>
              <span>Поддержка в этой сборке</span>
              <strong>
                {configured === undefined ? 'Проверяем…' : configured ? 'Есть' : 'Нет'}
              </strong>
            </div>
            <div>
              <span>Разрешение телефона</span>
              <strong>
                {checking || allowed === undefined
                  ? 'Проверяем…'
                  : allowed
                    ? 'Разрешено'
                    : 'Нужно разрешить'}
              </strong>
            </div>
            <div>
              <span>Подключение этого телефона</span>
              <strong>
                {connection.status === 'connected'
                  ? 'Подключён'
                  : connection.status === 'connecting'
                    ? 'Подключаем…'
                    : connection.status === 'error'
                      ? 'Ошибка подключения'
                      : 'Отключён'}
              </strong>
            </div>
          </>
        )}
      </div>
      {!data.pushConfigured && (
        <p className="setting-footnote">
          Администратору нужно подключить отправку уведомлений на общем сервере через Firebase.
          После настройки сервера этот статус обновится автоматически.
        </p>
      )}
      {mobile ? (
        <>
          {configured === false && (
            <p className="setting-footnote">
              В этой сборке нет настроек для доставки push. Попросите администратора собрать
              приложение с Firebase и установите обновлённый APK. Одной настройки сервера
              недостаточно.
            </p>
          )}
          <div className="setting-row">
            <span>Мобильные push</span>
            <button
              className={`toggle ${enabled ? 'on' : ''}`}
              role="switch"
              aria-checked={enabled}
              aria-label="Мобильные push"
              disabled={connecting || (!enabled && (!data.pushConfigured || configured !== true))}
              onClick={() => void toggle()}
            >
              <span />
            </button>
          </div>
          <div className="push-actions">
            {enabled && connection.status !== 'connected' && (
              <button
                className="button secondary"
                disabled={connecting || !data.pushConfigured || !configured}
                onClick={() => void connect()}
              >
                <RefreshCw size={16} /> Подключить заново
              </button>
            )}
            <button
              className="button secondary"
              disabled={
                busy ||
                !data.pushConfigured ||
                connection.status !== 'connected' ||
                allowed !== true
              }
              onClick={() => {
                setBusy(true);
                setError('');
                void testPush()
                  .then(() =>
                    setTestHint(
                      'Проверка запланирована. Сверните приложение и заблокируйте экран: уведомление придёт примерно через 15–25 секунд. Если оно не пришло, доставка ещё не подтверждена — проверьте настройки телефона и журнал сервера.',
                    ),
                  )
                  .catch((e) =>
                    setError(e instanceof Error ? e.message : 'Не удалось отправить проверку'),
                  )
                  .finally(() => setBusy(false));
              }}
            >
              <Bell size={16} /> Проверить уведомление
            </button>
            <button
              className="button secondary"
              onClick={() => {
                void native
                  .openNotificationSettings()
                  .catch((e) =>
                    setError(e instanceof Error ? e.message : 'Не удалось открыть настройки'),
                  );
              }}
            >
              Настройки телефона
            </button>
          </div>
          <p className="setting-footnote">
            Включается отдельно на каждом телефоне. После включения проверьте доставку на
            заблокированном экране. В настройках телефона должны быть разрешены уведомления и звук.
          </p>
          {testHint && (
            <p className="native-note" role="status">
              {testHint}
            </p>
          )}
          {(error || connection.error) && (
            <p className="form-error" role="alert">
              {error || connection.error}
            </p>
          )}
        </>
      ) : (
        <p className="setting-footnote">
          Установите мобильное приложение, войдите на этот же сервер и включите «Мобильные push» в
          настройках телефона. Администратор один раз подключает Firebase к серверу и мобильной
          сборке; после этого каждый пользователь разрешает уведомления на своём устройстве.
        </p>
      )}
    </section>
  );
}
