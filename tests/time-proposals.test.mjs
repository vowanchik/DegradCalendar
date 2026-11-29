import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApplication } from '../server/app.mjs';

async function fixture() {
  const app = createApplication({ dataDir: ':memory:', demo: true });
  await app.seed();
  await new Promise((done) => app.server.listen(0, '127.0.0.1', done));
  const request = async (path, token, body) => {
    const response = await fetch(`http://127.0.0.1:${app.server.address().port}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  };
  const users = {};
  for (const name of ['demo', 'nikita', 'anya', 'max'])
    users[name] = (
      await request('/api/auth/login', null, { username: name, password: 'partyup-demo' })
    ).body.token;
  const event = app.store.get("SELECT * FROM events WHERE host_id='demo-user'");
  const body = {
    starts_at: new Date(Date.now() + 2 * 86400000).toISOString(),
    timezone: 'Europe/Moscow',
    version: event.version,
  };
  return { app, request, users, event, body };
}

test('any participant can propose; original time survives missing votes and only unanimity changes the meeting', async () => {
  const { app, request, users, event, body } = await fixture();
  try {
    const proposal = await request(`/api/events/${event.id}/time-proposals`, users.nikita, body);
    assert.equal(proposal.status, 200);
    assert.equal(
      app.store.get('SELECT starts_at FROM events WHERE id=?', event.id).starts_at,
      event.starts_at,
    );
    assert.equal(
      (await request(`/api/events/${event.id}/time-proposals`, users.demo, body)).status,
      409,
    );
    const state = (await request('/api/state', users.demo)).body.events.find(
      (e) => e.id === event.id,
    );
    assert.equal(state.time_proposal.votes.filter((v) => v.status === 'accepted').length, 1);
    assert.equal(
      (
        await request(`/api/time-proposals/${proposal.body.id}/vote`, users.nikita, {
          status: 'declined',
        })
      ).status,
      400,
    );
    for (const name of ['demo', 'anya'])
      assert.equal(
        (
          await request(`/api/time-proposals/${proposal.body.id}/vote`, users[name], {
            status: 'accepted',
          })
        ).status,
        200,
      );
    assert.equal(
      app.store.get('SELECT starts_at FROM events WHERE id=?', event.id).starts_at,
      event.starts_at,
    );
    assert.equal(
      (
        await request(`/api/time-proposals/${proposal.body.id}/vote`, users.max, {
          status: 'accepted',
        })
      ).status,
      200,
    );
    const updated = app.store.get('SELECT * FROM events WHERE id=?', event.id);
    assert.equal(updated.starts_at, body.starts_at);
    assert.equal(updated.version, event.version + 1);
    assert.equal(
      app.store.get(
        "SELECT COUNT(*) n FROM participants WHERE event_id=? AND status<>'accepted'",
        event.id,
      ).n,
      0,
    );
    assert.equal(
      (
        await request(`/api/time-proposals/${proposal.body.id}/vote`, users.max, {
          status: 'accepted',
        })
      ).status,
      200,
    );
    assert.equal(
      app.store.get('SELECT version FROM events WHERE id=?', event.id).version,
      updated.version,
    );
  } finally {
    app.close();
  }
});

test('rejection keeps the original meeting by default; cancellation must be selected by the proposer', async () => {
  for (const on_reject of ['keep', 'cancel']) {
    const { app, request, users, event, body } = await fixture();
    try {
      const proposal = await request(`/api/events/${event.id}/time-proposals`, users.anya, {
        ...body,
        on_reject,
      });
      assert.equal(
        (
          await request(`/api/time-proposals/${proposal.body.id}/vote`, users.demo, {
            status: 'declined',
          })
        ).status,
        200,
      );
      const current = app.store.get('SELECT * FROM events WHERE id=?', event.id);
      assert.equal(current.starts_at, event.starts_at);
      assert.equal(current.cancelled, on_reject === 'cancel' ? 1 : 0);
      assert.equal(
        app.store.get('SELECT status FROM time_proposals WHERE id=?', proposal.body.id).status,
        'rejected',
      );
    } finally {
      app.close();
    }
  }
});

test('non-members cannot vote or read proposals; only the proposer can withdraw; stale votes cannot change the meeting', async () => {
  const { app, request, users, event, body } = await fixture();
  try {
    const outsider = (
      await request('/api/auth/register', null, {
        username: 'outsider',
        name: 'Другой',
        password: 'test-password-123',
      })
    ).body.token;
    assert.equal(
      (await request(`/api/events/${event.id}/time-proposals`, outsider, body)).status,
      404,
    );
    let proposal = await request(`/api/events/${event.id}/time-proposals`, users.nikita, body);
    assert.equal(
      (
        await request(`/api/time-proposals/${proposal.body.id}/vote`, outsider, {
          status: 'accepted',
        })
      ).status,
      404,
    );
    assert.equal((await request('/api/state', outsider)).body.events.length, 0);
    assert.equal(
      (await request(`/api/time-proposals/${proposal.body.id}/withdraw`, users.demo, {})).status,
      403,
    );
    assert.equal(
      (await request(`/api/time-proposals/${proposal.body.id}/withdraw`, users.nikita, {})).status,
      200,
    );
    assert.equal(
      (
        await request(`/api/time-proposals/${proposal.body.id}/vote`, users.max, {
          status: 'accepted',
        })
      ).status,
      409,
    );
    proposal = await request(`/api/events/${event.id}/time-proposals`, users.nikita, body);
    app.store.run('UPDATE events SET version=version+1 WHERE id=?', event.id);
    assert.equal(
      (
        await request(`/api/time-proposals/${proposal.body.id}/vote`, users.max, {
          status: 'accepted',
        })
      ).status,
      409,
    );
    assert.equal(
      app.store.get('SELECT starts_at FROM events WHERE id=?', event.id).starts_at,
      event.starts_at,
    );
    assert.equal(
      app.store.get('SELECT status FROM time_proposals WHERE id=?', proposal.body.id).status,
      'superseded',
    );
  } finally {
    app.close();
  }
});

test('expired, cancelled and invalid proposals do not change meeting time', async () => {
  const { app, request, users, event, body } = await fixture();
  try {
    assert.equal(
      (
        await request(`/api/events/${event.id}/time-proposals`, users.demo, {
          ...body,
          starts_at: 'bad',
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await request(`/api/events/${event.id}/time-proposals`, users.demo, {
          ...body,
          version: 123,
        })
      ).status,
      409,
    );
    const proposal = await request(`/api/events/${event.id}/time-proposals`, users.demo, body);
    app.store.run(
      'UPDATE time_proposals SET starts_at=? WHERE id=?',
      new Date(Date.now() - 1000).toISOString(),
      proposal.body.id,
    );
    assert.equal(
      (
        await request(`/api/time-proposals/${proposal.body.id}/vote`, users.nikita, {
          status: 'accepted',
        })
      ).status,
      409,
    );
    assert.equal(
      app.store.get('SELECT status FROM time_proposals WHERE id=?', proposal.body.id).status,
      'expired',
    );
    const next = await request(`/api/events/${event.id}/time-proposals`, users.demo, body);
    await request(`/api/events/${event.id}/cancel`, users.demo, {});
    assert.equal(
      (
        await request(`/api/time-proposals/${next.body.id}/vote`, users.nikita, {
          status: 'accepted',
        })
      ).status,
      409,
    );
  } finally {
    app.close();
  }
});
