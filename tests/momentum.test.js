import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { authorize } from '../src/auth.js';
import { addDays, completion, intensity, localDate, monday, validAmount, validDate } from '../src/calendar.js';
import { loadWeeks } from '../src/store.js';
import worker from '../src/worker.js';

const origin = 'http://127.0.0.1:8787';
const migration = readFileSync(new URL('../migrations/0001_initial.sql', import.meta.url), 'utf8');

// Run the actual migration and Worker queries on SQLite. This adapter provides
// the D1 methods used by the app and mirrors transactional batch execution.
function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(migration);
  function prepare(query, argumentsList = []) {
    const statement = sql.prepare(query);
    function write() {
      return { meta: { changes: statement.run(...argumentsList).changes } };
    }
    return {
      bind: (...values) => prepare(query, values),
      first: async () => statement.get(...argumentsList),
      all: async () => ({ results: statement.all(...argumentsList) }),
      run: async () => write(),
      execute: () => /^\s*SELECT\b/i.test(query) ? { results: statement.all(...argumentsList) } : write()
    };
  }
  const DB = {
    prepare,
    async batch(statements) {
      sql.exec('BEGIN');
      try {
        const result = statements.map(statement => statement.execute());
        sql.exec('COMMIT');
        return result;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    }
  };
  const env = { MOMENTUM_LOCAL: '1', DB, ASSETS: { fetch: () => new Response('Momentum') } };
  function request(path, method = 'GET', payload, source = origin) {
    return worker.fetch(new Request(origin + path, {
      method, headers: { Origin: source, 'Content-Type': 'application/json' },
      body: payload === undefined ? undefined : JSON.stringify(payload)
    }), env);
  }
  return { DB, sql, env, request };
}

test('Taipei starts Monday at 16:00 UTC Sunday across a year boundary', () => {
  const sunday = localDate(new Date('2025-12-28T15:59:59.999Z'));
  const mondayDate = localDate(new Date('2025-12-28T16:00:00.000Z'));
  assert.equal(sunday, '2025-12-28');
  assert.equal(monday(sunday), '2025-12-22');
  assert.equal(monday(mondayDate), '2025-12-29');
  assert.equal(addDays(mondayDate, 6), '2026-01-04');
  assert.equal(validDate('2025-02-29'), false);
  assert.equal(validDate('2024-02-29'), true);
});

test('each goal contributes an equal, capped share; heat levels are normalized', () => {
  assert.equal(completion([{ completed: 999, target: 7 }, { completed: 0, target: 1 },
    { completed: 0, target: 3 }, { completed: 210, target: 420 }, { completed: 0, target: 1 }]), 30);
  assert.equal(completion([]), 0);
  assert.deepEqual([0, 30 / 420, 1 / 3, 1 / 2, 1].map(intensity), [0, 1, 2, 3, 4]);
  for (const amount of [0, -30, 15, 30.5, '30', Infinity, NaN, 100001]) {
    assert.equal(validAmount(amount, 30), false);
  }
  assert.equal(validAmount(90, 30), true);
});

test('submissions validate, deduplicate, update progress and persist correction and undo', async t => {
  const { request, sql } = fixture(t);
  const empty = await (await request('/api/progress')).json();
  assert.equal(empty.current.goals.length, 5);
  assert.equal(empty.current.percentage, 0);
  assert.equal(empty.heatmap.length, 12);
  const entry = { id: crypto.randomUUID(), goal: 'chinese', amount: 30 };
  const send = (record = entry, source) => request('/api/activity', 'POST', record, source);

  assert.equal((await send({ ...entry, amount: 15 })).status, 400);
  assert.equal((await send({ ...entry, goal: 'missing' })).status, 400);
  assert.equal((await send(entry, 'https://other.example')).status, 403);
  const submissions = await Promise.all([send(), send(), send()]);
  assert.deepEqual(submissions.map(response => response.status).sort(), [200, 200, 201]);
  assert.equal((await send({ ...entry, amount: 60 })).status, 409);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM activity').get().n, 1);

  const progress = await (await request('/api/progress')).json();
  assert.equal(progress.current.goals.find(goal => goal.id === 'chinese').completed, 30);
  assert.equal(progress.heatmap.flat().find(day => day.date === progress.today).level, 1);
  const path = '/api/activity/' + entry.id;
  assert.equal((await request(path, 'PATCH', { amount: 60 })).status, 200);
  assert.equal((await send()).status, 200);
  const history = await (await request('/api/history')).json();
  assert.equal(history.selected.entries[0].amount, 60);
  const exportResponse = await request('/api/export');
  assert.equal(exportResponse.headers.get('cache-control'), 'private, no-store');
  assert.match(await exportResponse.text(), /"Chinese study","1","hours"/);
  assert.equal((await request(path, 'DELETE')).status, 204);
  assert.equal((await request(path, 'DELETE')).status, 204);
  assert.equal((await send()).status, 409);
  assert.equal((await (await request('/api/history')).json()).selected.entries.length, 0);
});

test('target changes start next Monday without changing previous scores or activity', async t => {
  const { request, DB, sql } = fixture(t);
  const { nextWeek } = await (await request('/api/settings')).json();
  const current = addDays(nextWeek, -7);
  const past = addDays(current, -7);
  const id = crypto.randomUUID();
  sql.prepare('INSERT INTO activity VALUES (?, ?, ?, ?, ?, ?, ?, NULL)')
    .run(id, 'applications', 7, 7, past, past + 'T02:00:00Z', past + 'T02:00:00Z');
  const patch = payload => request('/api/settings', 'PATCH', { goal: 'applications', ...payload });
  assert.equal((await patch({ target: 14, effectiveWeek: current })).status, 409);
  assert.equal((await patch({ target: 14, effectiveWeek: nextWeek })).status, 200);
  const [before, during, after] = await loadWeeks(DB, nextWeek, 3);
  assert.equal(before.percentage, 20);
  assert.equal(before.goals[0].target, 7);
  assert.equal(during.goals[0].target, 7);
  assert.equal(during.percentage, 0);
  assert.equal(after.goals[0].target, 14);
  assert.equal((await patch({ target: 0, effectiveWeek: nextWeek })).status, 200);
  assert.equal((await loadWeeks(DB, nextWeek, 1))[0].goals.length, 4);
  const old = await (await request('/api/history?week=' + past)).json();
  assert.equal(old.selected.entries[0].id, id);
  assert.equal(old.chart.length, 12);
  assert.equal((await request('/api/history?week=' + nextWeek)).status, 400);
});

test('authorization covers static assets and the API and constrains local mode', async t => {
  const { request, env } = fixture(t);
  assert.equal((await request('/')).status, 200);
  assert.equal((await worker.fetch(new Request('https://momentum.example.com/'), env)).status, 401);
  assert.equal((await worker.fetch(new Request('https://momentum.example.com/api/progress'), env)).status, 401);
  assert.equal((await worker.fetch(new Request(origin + '/api/progress'), { ...env, MOMENTUM_LOCAL: '' })).status, 401);
});

test('Access checks signed JWT, audience, identity, lifetime and hostname', async () => {
  const env = {
    APP_HOST: 'momentum.example.com',
    ACCESS_TEAM_DOMAIN: 'team.cloudflareaccess.com',
    ACCESS_EMAIL: 'owner@example.com',
    ACCESS_AUD: 'test-audience'
  };
  const now = 1_800_000_000_000;
  const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256', modulusLength: 2048,
    publicExponent: Uint8Array.of(1, 0, 1) };
  const keys = await crypto.subtle.generateKey(algorithm, true, ['verify', 'sign']);
  const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
  jwk.kid = 'test-key';
  const fetchKeys = async () => Response.json({ keys: [jwk] });
  const claims = {
    iss: 'https://' + env.ACCESS_TEAM_DOMAIN, aud: [env.ACCESS_AUD],
    exp: now / 1000 + 60, iat: now / 1000 - 10, email: env.ACCESS_EMAIL
  };
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  async function token(overrides = {}) {
    const message = encode({ alg: 'RS256', kid: jwk.kid }) + '.' + encode({ ...claims, ...overrides });
    const signature = await crypto.subtle.sign(algorithm, keys.privateKey, Buffer.from(message));
    return message + '.' + Buffer.from(signature).toString('base64url');
  }
  const check = (jwt, host = env.APP_HOST) => authorize(new Request('https://' + host + '/', {
    headers: { 'Cf-Access-Jwt-Assertion': jwt }
  }), env, now, fetchKeys);
  const valid = await token();
  assert.equal(await check(valid), true);
  assert.equal(await check(valid, 'alternate.example.com'), false);
  assert.equal(await check(valid.slice(0, valid.lastIndexOf('.') + 1) + 'aW52YWxpZA'), false);
  assert.equal(await check(await token({ aud: ['other-audience'] })), false);
  assert.equal(await check(await token({ exp: now / 1000 })), false);
  assert.equal(await check(await token({ email: 'other@example.com' })), false);
});

test('dashboard renders a separate draft and keeps the same amount available to retry', async t => {
  const { dashboard } = await import('../public/js/views.js');
  const { request } = fixture(t);
  const data = await (await request('/api/progress')).json();
  const initial = dashboard(data, new Map(), false);
  assert.match(initial, /data-key="log-chinese"[^>]+disabled/);
  assert.match(initial, /data-key="minus-chinese"[^>]+disabled/);

  const draft = { amount: 30 };
  const pending = new Map([['chinese', draft]]);
  const prepared = dashboard(data, pending, false);
  assert.match(prepared, /\+0\.5<span> hr<\/span>/);
  assert.doesNotMatch(prepared, /data-key="log-chinese"[^>]+disabled/);

  draft.requestId = crypto.randomUUID();
  const retry = dashboard(data, pending, false);
  assert.match(retry, /\+0\.5<span> hr<\/span>/);
  assert.match(retry, /data-key="plus-chinese"[^>]+disabled/);
  assert.match(retry, /data-key="log-chinese"[^>]+>Retry save</);
  assert.match(dashboard(data, pending, true), /data-key="log-chinese"[^>]+disabled/);
  assert.equal(data.current.goals.find(goal => goal.id === 'chinese').completed, 0);
});
