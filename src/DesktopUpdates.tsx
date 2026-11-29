import { useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import type { UpdateState } from './types';

export function DesktopUpdates() {
  const [state, setState] = useState<UpdateState>();
  const [error, setError] = useState('');
  useEffect(() => {
    let done = false;
    const api = window.partyup!;
    void api
      .getUpdateState()
      .then((value) => {
        if (!done) setState(value);
      })
      .catch(() => {});
    const remove = api.onUpdateState(setState);
    return () => {
      done = true;
      remove();
    };
  }, []);
  const busy = state?.status === 'checking' || state?.status === 'downloading';
  return (
    <section className="panel settings-section desktop-updates">
      <div className="settings-section-heading">
        <Download />
        <div>
          <h2>Обновления Windows</h2>
          <p className="muted">
            Версия {state?.version || '…'}. Новые сборки загружаются из официальных релизов PartyUp
            на GitHub.
          </p>
        </div>
      </div>
      <div className="setting-row">
        <span>Проверять и загружать автоматически</span>
        <button
          className={`toggle ${state?.enabled ? 'on' : ''}`}
          role="switch"
          aria-label="Автоматические обновления"
          aria-checked={state?.enabled === true}
          disabled={!state?.supported}
          onClick={() => {
            void window
              .partyup!.setAutoUpdate(!state?.enabled)
              .then(setState)
              .catch((e) => setError(e.message));
          }}
        >
          <span />
        </button>
      </div>
      {!state?.supported ? (
        <p className="field-hint">
          Обновления доступны в portable-сборке Windows, установленной в папке с правом записи.
        </p>
      ) : (
        <>
          <p role="status">
            {state.status === 'checking'
              ? 'Проверяем релизы…'
              : state.status === 'downloading'
                ? `Загружаем ${state.availableVersion}: ${state.progress}%`
                : state.status === 'ready'
                  ? `Версия ${state.availableVersion} готова к установке.`
                  : state.status === 'current'
                    ? 'Установлена последняя версия.'
                    : 'Проверка при запуске и затем каждые 6 часов.'}
          </p>
          <div className="push-actions">
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => {
                setError('');
                void window
                  .partyup!.checkUpdates()
                  .then(setState)
                  .catch((e) => setError(e.message));
              }}
            >
              <RefreshCw size={16} /> Проверить и загрузить
            </button>
            {state.status === 'ready' && (
              <button
                className="button primary"
                onClick={() => {
                  void window.partyup!.installUpdate().catch((e) => setError(e.message));
                }}
              >
                Перезапустить и обновить
              </button>
            )}
          </div>
          <p className="setting-footnote">
            Перед установкой проверяется SHA-256. EXE обновляется на прежнем месте после закрытия
            приложения; вход, настройки и автозапуск сохраняются. Сервер друга обновляется отдельно.
          </p>
        </>
      )}
      {(error || state?.error) && (
        <p className="form-error" role="alert">
          {error || state?.error}
        </p>
      )}
    </section>
  );
}
