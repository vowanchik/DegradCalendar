import { randomUUID } from 'node:crypto';

export function createTimeProposals({
  get,
  all,
  run,
  transaction,
  requireEvent,
  members,
  notify,
  invalidate,
  fail,
  startTime,
  timezone,
  text,
}) {
  const now = () => new Date().toISOString();
  function expire() {
    run(
      `UPDATE time_proposals SET status=CASE WHEN EXISTS(SELECT 1 FROM events e WHERE e.id=event_id AND (e.cancelled=1 OR e.version<>event_version)) THEN 'superseded' ELSE 'expired' END,resolved_at=? WHERE status='pending' AND (starts_at<=? OR EXISTS(SELECT 1 FROM events e WHERE e.id=event_id AND (e.cancelled=1 OR e.version<>event_version OR e.starts_at<=?)))`,
      now(),
      now(),
      now(),
    );
  }
  function decorate(events) {
    expire();
    for (const event of events) {
      const proposal = get(
        'SELECT p.*,u.name proposer_name FROM time_proposals p JOIN users u ON u.id=p.proposer_id WHERE p.event_id=? ORDER BY p.created_at DESC,p.rowid DESC LIMIT 1',
        event.id,
      );
      event.time_proposal = proposal
        ? {
            ...proposal,
            votes: all(
              'SELECT v.user_id,v.status,u.name FROM time_votes v JOIN users u ON u.id=v.user_id WHERE v.proposal_id=? ORDER BY u.name',
              proposal.id,
            ),
          }
        : null;
    }
  }
  function clearReminders(eventId) {
    run(
      "DELETE FROM push_outbox WHERE notification_id IN (SELECT id FROM notifications WHERE event_id=? AND kind IN ('reminder','invite'))",
      eventId,
    );
    run("DELETE FROM notifications WHERE event_id=? AND kind='reminder'", eventId);
  }
  function resolve(proposal, event) {
    const rejected = get(
      "SELECT 1 FROM time_votes WHERE proposal_id=? AND status='declined'",
      proposal.id,
    );
    const waiting = get(
      "SELECT 1 FROM time_votes WHERE proposal_id=? AND status<>'accepted'",
      proposal.id,
    );
    if (!rejected && waiting) return;
    run(
      'UPDATE time_proposals SET status=?,resolved_at=? WHERE id=?',
      rejected ? 'rejected' : 'accepted',
      now(),
      proposal.id,
    );
    if (rejected && proposal.on_reject === 'keep') {
      for (const id of members(event.id))
        notify(
          id,
          'Перенос времени не согласован',
          `${event.game} · исходное время встречи сохранено`,
          event.id,
          'reply',
        );
      return;
    }
    clearReminders(event.id);
    if (rejected) {
      run('UPDATE events SET cancelled=1,version=version+1 WHERE id=?', event.id);
      for (const id of members(event.id))
        notify(
          id,
          'Встреча отменена',
          `${event.game} · участник отклонил перенос; инициатор выбрал отмену встречи при отказе`,
          event.id,
          'cancel',
        );
    } else {
      run(
        'UPDATE events SET starts_at=?,ends_at=?,timezone=?,version=version+1 WHERE id=?',
        proposal.starts_at,
        proposal.starts_at,
        proposal.timezone,
        event.id,
      );
      run("UPDATE participants SET status='accepted' WHERE event_id=?", event.id);
      const formatted = new Intl.DateTimeFormat('ru', {
        timeZone: proposal.timezone,
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(proposal.starts_at));
      for (const id of members(event.id))
        notify(
          id,
          'Новое время согласовано всей командой',
          `${event.game} · ${formatted} (${proposal.timezone})`,
          event.id,
          'reply',
        );
    }
  }
  function propose(eventId, uid, body, hostOnly = false) {
    expire();
    const event = requireEvent(eventId, uid);
    if (hostOnly && event.host_id !== uid)
      fail(403, 'Только организатор может использовать этот способ переноса');
    if (event.cancelled || Date.parse(event.starts_at) <= Date.now())
      fail(409, 'Встреча уже началась или отменена');
    if (!Number.isInteger(body.version) || body.version !== event.version)
      fail(409, 'Встреча уже изменена. Обновите данные и повторите.');
    const start = startTime(body.starts_at);
    const tz = timezone(text(body.timezone, 'Часовой пояс', 1, 80));
    if (start === event.starts_at && tz === event.timezone) fail(400, 'Выберите другое время');
    const onReject = body.on_reject ?? 'keep';
    if (!['keep', 'cancel'].includes(onReject)) fail(400, 'Выберите действие при отказе');
    if (get("SELECT id FROM time_proposals WHERE event_id=? AND status='pending'", event.id))
      fail(
        409,
        'Команда уже голосует за другое время. Дождитесь результата или отзовите своё предложение.',
      );
    const id = randomUUID();
    transaction(() => {
      run(
        'INSERT INTO time_proposals(id,event_id,proposer_id,starts_at,timezone,event_version,on_reject,created_at) VALUES(?,?,?,?,?,?,?,?)',
        id,
        event.id,
        uid,
        start,
        tz,
        event.version,
        onReject,
        now(),
      );
      for (const userId of members(event.id)) {
        run(
          'INSERT INTO time_votes(proposal_id,user_id,status) VALUES(?,?,?)',
          id,
          userId,
          userId === uid ? 'accepted' : 'pending',
        );
        if (userId !== uid)
          notify(
            userId,
            'Предложено новое время встречи',
            `${event.game} · откройте встречу и проголосуйте. До единогласного решения действует прежнее время.${onReject === 'cancel' ? ' При отказе встреча будет отменена по выбору инициатора.' : ''}`,
            event.id,
            'invite',
          );
      }
      resolve(get('SELECT * FROM time_proposals WHERE id=?', id), event);
    });
    invalidate(members(event.id));
    return { status: 200, body: { ok: true, id } };
  }
  function handle(method, path, body, uid) {
    if (method !== 'POST') return null;
    const create = path.match(/^\/api\/events\/([^/]+)\/time-proposals$/);
    if (create) return propose(create[1], uid, body);
    const action = path.match(/^\/api\/time-proposals\/([^/]+)\/(vote|withdraw)$/);
    if (!action) return null;
    expire();
    const proposal = get('SELECT * FROM time_proposals WHERE id=?', action[1]);
    if (!proposal) fail(404, 'Предложение не найдено');
    const event = requireEvent(proposal.event_id, uid);
    if (action[2] === 'withdraw') {
      if (proposal.proposer_id !== uid) fail(403, 'Отозвать предложение может его инициатор');
      if (proposal.status !== 'pending') fail(409, 'Голосование уже завершено');
      run(
        "UPDATE time_proposals SET status='withdrawn',resolved_at=? WHERE id=?",
        now(),
        proposal.id,
      );
    } else {
      if (!['accepted', 'declined'].includes(body.status)) fail(400, 'Неизвестный голос');
      if (proposal.proposer_id === uid && body.status === 'declined')
        fail(400, 'Чтобы снять своё предложение, отзовите его.');
      const vote = get(
        'SELECT status FROM time_votes WHERE proposal_id=? AND user_id=?',
        proposal.id,
        uid,
      );
      if (!vote) fail(403, 'Вы не участвуете в этом голосовании');
      if (proposal.status !== 'pending') {
        if (['accepted', 'rejected'].includes(proposal.status) && vote.status === body.status)
          return { status: 200, body: { ok: true } };
        fail(409, 'Голосование уже завершено. Обновите встречу.');
      }
      transaction(() => {
        run(
          'UPDATE time_votes SET status=? WHERE proposal_id=? AND user_id=?',
          body.status,
          proposal.id,
          uid,
        );
        resolve(proposal, event);
      });
    }
    invalidate(members(event.id));
    return { status: 200, body: { ok: true } };
  }
  return { decorate, propose, handle };
}
