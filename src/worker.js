import { authorize, localMode } from './auth.js';
import { addDays, localDate, monday, TIME_ZONE, validAmount, validDate } from './calendar.js';
import { createActivity, findActivity, goalsFor, heatmap, loadWeeks } from './store.js';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const json = (data, status = 200) => Response.json(data, { status });
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const goalPattern = /^[a-z0-9-]{1,50}$/;
const maxBodySize = 4096;

function requireValue(condition, message, status = 400) {
  if (!condition) throw new HttpError(status, message);
}

async function body(request, fields) {
  requireValue(/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') ?? ''),
    'Use application/json.', 415);
  const reader = request.body?.getReader();
  requireValue(reader, 'A JSON object is required.');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '';
  let bytes = 0;
  let data;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBodySize) {
        await reader.cancel();
        throw new HttpError(413, 'Request body is too large.');
      }
      text += decoder.decode(value, { stream: true });
    }
    data = JSON.parse(text + decoder.decode());
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'Invalid JSON.');
  } finally {
    reader.releaseLock();
  }
  requireValue(data && typeof data === 'object' && !Array.isArray(data)
    && Object.keys(data).every(key => fields.includes(key)), 'Unexpected request fields.');
  return data;
}

const csvCell = value => {
  const text = String(value);
  const safe = /^[\s]*[=+\-@\t\r]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
};

async function exportActivity(db) {
  // Windowed stream keeps large exports bounded in memory.
  let cursor = 0;
  let started = false;
  const stream = new ReadableStream({
    async pull(controller) {
      const encoder = new TextEncoder();
      if (!started) {
        controller.enqueue(encoder.encode('activity_date,goal,amount,unit,created_at_utc,updated_at_utc,entry_id\r\n'));
        started = true;
        return;
      }
      const page = await db.prepare(`SELECT a.rowid AS row_cursor, a.*, g.name, g.scale, g.unit
        FROM activity a JOIN goals g ON g.id = a.goal_id
        WHERE a.deleted_at IS NULL AND a.rowid > ? ORDER BY a.rowid LIMIT 1000`).bind(cursor).all();
      if (!page.results.length) {
        controller.close();
        return;
      }
      cursor = page.results.at(-1).row_cursor;
      controller.enqueue(encoder.encode(page.results.map(entry =>
        [entry.activity_date, entry.name, entry.amount / entry.scale, entry.unit,
          entry.created_at, entry.updated_at, entry.id].map(csvCell).join(',')).join('\r\n') + '\r\n'));
    }
  });
  return new Response(stream, { headers: {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="momentum-activity.csv"'
  } });
}

async function api(request, url, env) {
  const { pathname } = url;
  const { method } = request;
  const { DB: db } = env;
  const now = new Date();
  const timestamp = now.toISOString();
  const today = localDate(now);
  const week = monday(today);
  const nextWeek = addDays(week, 7);
  if (method === 'GET') {
    if (pathname === '/api/progress') {
      const weeks = await loadWeeks(db, week, 12);
      const { entries, ...current } = weeks.at(-1);
      return json({ today, current, heatmap: heatmap(weeks) });
    }
    if (pathname === '/api/history') {
      const selected = url.searchParams.get('week') ?? week;
      requireValue(validDate(selected) && selected === monday(selected) && selected <= week
        && selected >= '1970-01-05', 'Select a valid past or current Monday.');
      const latest = selected >= addDays(week, -77) ? week : selected;
      const weeks = await loadWeeks(db, latest, 12);
      return json({
        today, currentWeek: week, selected: weeks.find(entry => entry.week === selected),
        chart: weeks.map(({ week, percentage }) => ({ week, percentage }))
      });
    }
    if (pathname === '/api/settings') {
      const [current, upcoming] = await db.batch([goalsFor(db, week), goalsFor(db, nextWeek)]);
      return json({
        current: current.results, upcoming: upcoming.results, nextWeek, timeZone: TIME_ZONE,
        signOut: !localMode(url, env)
      });
    }
    if (pathname === '/api/export') return exportActivity(db);
  }

  if (method === 'POST' && pathname === '/api/activity') {
    const { id, goal, amount } = await body(request, ['id', 'goal', 'amount']);
    requireValue(typeof id === 'string' && idPattern.test(id), 'A valid request identifier is required.');
    requireValue(typeof goal === 'string' && goalPattern.test(goal), 'Select a valid goal.');
    requireValue(validAmount(amount, 1), 'Enter a valid positive amount.');
    const { inserted, row } = await createActivity(db, { id, goal, amount, today, week, timestamp });
    requireValue(row, 'Select an active goal and use its logging increment.');
    requireValue(row.goal_id === goal && row.original_amount === amount,
      'This request identifier has already been used.', 409);
    requireValue(!row.deleted_at, 'This entry was already deleted.', 409);
    return json({ id: row.id, date: row.activity_date }, inserted ? 201 : 200);
  }

  const entryId = pathname.startsWith('/api/activity/') ? pathname.slice(14) : '';
  if (entryId && ['PATCH', 'DELETE'].includes(method)) {
    requireValue(idPattern.test(entryId), 'Activity entry not found.', 404);
    if (method === 'DELETE') {
      const result = await db.prepare(`UPDATE activity SET deleted_at = ?, updated_at = ?
        WHERE id = ? AND deleted_at IS NULL`).bind(timestamp, timestamp, entryId).run();
      if (!result.meta.changes) {
        requireValue(await db.prepare('SELECT id FROM activity WHERE id = ?').bind(entryId).first(),
          'Activity entry not found.', 404);
      }
      return new Response(null, { status: 204 });
    }
    const { amount } = await body(request, ['amount']);
    const entry = await findActivity(db, entryId).first();
    requireValue(entry, 'Activity entry not found.', 404);
    requireValue(validAmount(amount, entry.increment), 'Enter a valid amount using the goal’s increment.');
    const result = await db.prepare(`UPDATE activity SET amount = ?, updated_at = ?
      WHERE id = ? AND deleted_at IS NULL`).bind(amount, timestamp, entryId).run();
    requireValue(result.meta.changes, 'Activity entry not found.', 404);
    return json({ id: entryId, amount });
  }

  if (method === 'PATCH' && pathname === '/api/settings') {
    const { goal, target, effectiveWeek } = await body(request, ['goal', 'target', 'effectiveWeek']);
    requireValue(typeof goal === 'string' && goalPattern.test(goal), 'Select a valid goal.');
    requireValue(effectiveWeek === nextWeek, 'The week has changed. Refresh Settings and try again.', 409);
    const definition = await db.prepare('SELECT increment FROM goals WHERE id = ?').bind(goal).first();
    requireValue(definition, 'Goal not found.', 404);
    requireValue(target === 0 || validAmount(target, definition.increment), 'Enter a valid target using the goal’s increment.');
    await db.prepare(`INSERT INTO goal_targets (goal_id, effective_week, target) VALUES (?, ?, ?)
      ON CONFLICT (goal_id, effective_week) DO UPDATE SET target = excluded.target`).bind(goal, nextWeek, target).run();
    return json({ effectiveWeek: nextWeek });
  }

  throw new HttpError(404, 'Endpoint not found.');
}

function secure(response) {
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'private, no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  return new Response(response.body, { status: response.status, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const isApi = url.pathname.startsWith('/api/') || url.pathname === '/api';
    try {
      requireValue(await authorize(request, env), 'Access denied. Sign in through Cloudflare Access.', 401);
      if (!['GET', 'HEAD'].includes(request.method)) {
        requireValue(request.headers.get('Origin') === url.origin
          && request.headers.get('Sec-Fetch-Site') !== 'cross-site', 'Request origin is forbidden.', 403);
      }
      return secure(isApi ? await api(request, url, env) : await env.ASSETS.fetch(request));
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.error('Momentum request failed', error.name);
      const message = status === 500 ? 'Momentum couldn’t load or save data. Try again.' : error.message;
      return secure(isApi ? json({ error: message }, status) : new Response(message, { status }));
    }
  }
};
