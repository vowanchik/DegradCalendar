import { useState, type FormEvent } from 'react';
import { api } from './api';
import { dateKey, formatDate, formatTime, zonedUtc } from './time';
import type { GameEvent } from './types';

export function TimeProposal({
  event,
  me,
  zone,
  offline,
  refresh,
  toast,
}: {
  event: GameEvent;
  me: string;
  zone: string;
  offline: boolean;
  refresh(): Promise<void>;
  toast(message: string): void;
}) {
  const [editing, setEditing] = useState(false);
  const [version, setVersion] = useState(event.version);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [onReject, setOnReject] = useState('keep');
  const proposal = event.time_proposal;
  const pending = proposal?.status === 'pending';
  if (event.cancelled || Date.parse(event.starts_at) <= Date.now()) return null;
  async function perform(action: () => Promise<unknown>, message: string) {
    setBusy(true);
    setError('');
    try {
      await action();
      await refresh();
      setEditing(false);
      toast(message);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сохранить голос');
    } finally {
      setBusy(false);
    }
  }
  function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void perform(
      async () =>
        api(`/api/events/${event.id}/time-proposals`, {
          starts_at: zonedUtc(String(form.get('date')), String(form.get('time')), zone),
          timezone: zone,
          version,
          on_reject: onReject,
        }),
      'Предложение отправлено. Время изменится, когда согласятся все участники.',
    );
  }
  return (
    <section className="time-vote">
      {pending && proposal ? (
        <>
          <h3>Голосование за перенос</h3>
          <p>
            {proposal.proposer_name} предлагает {formatDate(proposal.starts_at, zone)} в{' '}
            <strong>{formatTime(proposal.starts_at, zone)}</strong> ({zone}).
          </p>
          <p className="field-hint">До согласия всех участников действует прежнее время встречи.</p>
          {proposal.on_reject === 'cancel' && (
            <p className="form-error">
              Инициатор выбрал отмену встречи для всех, если кто-то отклонит перенос.
            </p>
          )}
          <ul className="time-votes">
            {proposal.votes.map((vote) => (
              <li key={vote.user_id}>
                <span>{vote.name}</span>
                <strong>
                  {vote.status === 'accepted'
                    ? 'За'
                    : vote.status === 'declined'
                      ? 'Против'
                      : 'Ждём ответ'}
                </strong>
              </li>
            ))}
          </ul>
          <div className="push-actions">
            {proposal.votes.find((vote) => vote.user_id === me)?.status !== 'accepted' && (
              <button
                className="button primary"
                disabled={busy || offline}
                onClick={() =>
                  void perform(
                    () => api(`/api/time-proposals/${proposal.id}/vote`, { status: 'accepted' }),
                    'Ваш голос учтён',
                  )
                }
              >
                Согласен с новым временем
              </button>
            )}
            {proposal.proposer_id === me ? (
              <button
                className="button secondary"
                disabled={busy || offline}
                onClick={() =>
                  void perform(
                    () => api(`/api/time-proposals/${proposal.id}/withdraw`, {}),
                    'Предложение отозвано. Прежнее время сохранено.',
                  )
                }
              >
                Отозвать предложение
              </button>
            ) : (
              <button
                className="button danger"
                disabled={busy || offline}
                onClick={() =>
                  void perform(
                    () => api(`/api/time-proposals/${proposal.id}/vote`, { status: 'declined' }),
                    'Перенос отклонён',
                  )
                }
              >
                Новое время не подходит
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          {proposal && (
            <p className="field-hint">
              {
                {
                  accepted: 'Новое время согласовано всеми участниками.',
                  rejected: 'Перенос отклонён. Прежнее время сохранено.',
                  withdrawn: 'Предложение отозвано.',
                  expired: 'Срок голосования истёк. Прежнее время сохранено.',
                  superseded: 'Встреча изменилась. Голосование завершено.',
                  pending: '',
                }[proposal.status]
              }
            </p>
          )}
          {editing ? (
            <form className="reschedule-form" onSubmit={create}>
              <div className="form-row">
                <label>
                  Дата
                  <input
                    type="date"
                    name="date"
                    required
                    min={dateKey(new Date(), zone)}
                    defaultValue={dateKey(event.starts_at, zone)}
                  />
                </label>
                <label>
                  Начало
                  <input
                    type="time"
                    name="time"
                    required
                    defaultValue={new Intl.DateTimeFormat('en-GB', {
                      timeZone: zone,
                      hour: '2-digit',
                      minute: '2-digit',
                      hourCycle: 'h23',
                    }).format(new Date(event.starts_at))}
                  />
                </label>
              </div>
              <label>
                Если кто-то откажется
                <select
                  aria-label="Действие при отказе от переноса"
                  value={onReject}
                  onChange={(e) => setOnReject(e.target.value)}
                >
                  <option value="keep">Оставить прежнее время</option>
                  <option value="cancel">Отменить встречу для всех</option>
                </select>
              </label>
              {onReject === 'cancel' && (
                <p className="form-error">
                  Один голос против отменит всю встречу. Все участники увидят это условие до
                  голосования.
                </p>
              )}
              <p className="field-hint">
                {zone}. Ваш голос будет учтён как «за». Нужны голоса всех участников, включая
                организатора.
              </p>
              <div className="push-actions">
                <button className="button primary" disabled={busy || offline}>
                  Начать голосование
                </button>
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy}
                  onClick={() => setEditing(false)}
                >
                  Отмена
                </button>
              </div>
            </form>
          ) : (
            <button
              className="button secondary full"
              disabled={offline}
              onClick={() => {
                setVersion(event.version);
                setEditing(true);
                setError('');
              }}
            >
              Предложить время
            </button>
          )}
        </>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
