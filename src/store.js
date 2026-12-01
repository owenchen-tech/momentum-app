import { addDays, completion, intensity, monday } from './calendar.js';

export const goalsFor = (db, week) => db.prepare(`
  SELECT g.*, t.target
  FROM goals g JOIN goal_targets t ON t.goal_id = g.id
  WHERE t.effective_week = (
    SELECT MAX(effective_week) FROM goal_targets
    WHERE goal_id = g.id AND effective_week <= ?
  )
  ORDER BY g.position, g.id`).bind(week);

const activityFields = `a.id, a.goal_id, a.amount, a.activity_date, a.created_at,
  a.updated_at, g.name, g.unit, g.increment, g.scale`;

export const activityBetween = (db, start, end) => db.prepare(`
  SELECT ${activityFields} FROM activity a JOIN goals g ON g.id = a.goal_id
  WHERE a.deleted_at IS NULL AND a.activity_date >= ? AND a.activity_date < ?
  ORDER BY a.activity_date DESC, a.created_at DESC, a.id DESC`).bind(start, end);

export function summarize(week, definitions, entries) {
  const totals = new Map();
  for (const entry of entries) totals.set(entry.goal_id, (totals.get(entry.goal_id) ?? 0) + entry.amount);
  const goals = definitions.filter(goal => goal.target > 0)
    .map(goal => ({ ...goal, completed: totals.get(goal.id) ?? 0 }));
  return {
    week, goals, percentage: completion(goals),
    completed: goals.filter(goal => goal.completed >= goal.target).length
  };
}

export async function loadWeeks(db, latest, count) {
  const weeks = Array.from({ length: count }, (_, i) => addDays(latest, (i + 1 - count) * 7));
  const [activity, ...definitions] = await db.batch([
    activityBetween(db, weeks[0], addDays(latest, 7)),
    ...weeks.map(week => goalsFor(db, week))
  ]);
  const byWeek = new Map(weeks.map(week => [week, []]));
  for (const entry of activity.results) byWeek.get(monday(entry.activity_date)).push(entry);
  return weeks.map((week, i) => ({
    ...summarize(week, definitions[i].results, byWeek.get(week)), entries: byWeek.get(week)
  }));
}

export function heatmap(weeks) {
  return weeks.map(({ week, goals, entries }) => {
    const days = Array.from({ length: 7 }, (_, i) => ({
      date: addDays(week, i), entries: [], level: 0
    }));
    for (const entry of entries) days.find(day => day.date === entry.activity_date).entries.push(entry);
    for (const day of days) {
      const totals = new Map();
      for (const entry of day.entries) totals.set(entry.goal_id, (totals.get(entry.goal_id) ?? 0) + entry.amount);
      day.level = intensity(goals.reduce((sum, goal) =>
        sum + Math.min((totals.get(goal.id) ?? 0) / goal.target, 1), 0));
    }
    return days;
  });
}

export async function createActivity(db, { id, goal, amount, today, week, timestamp }) {
  const [insert, existing] = await db.batch([
    db.prepare(`INSERT INTO activity (id, goal_id, amount, original_amount, activity_date, created_at, updated_at)
      SELECT ?, g.id, ?, ?, ?, ?, ? FROM goals g JOIN goal_targets t ON t.goal_id = g.id
      WHERE g.id = ? AND ? % g.increment = 0 AND t.target > 0
        AND t.effective_week = (SELECT MAX(effective_week) FROM goal_targets
          WHERE goal_id = g.id AND effective_week <= ?)
      ON CONFLICT(id) DO NOTHING`).bind(id, amount, amount, today, timestamp, timestamp, goal, amount, week),
    db.prepare('SELECT * FROM activity WHERE id = ?').bind(id)
  ]);
  return { inserted: insert.meta.changes === 1, row: existing.results[0] };
}

export function findActivity(db, id) {
  return db.prepare(`SELECT ${activityFields} FROM activity a JOIN goals g ON g.id = a.goal_id
    WHERE a.id = ? AND a.deleted_at IS NULL`).bind(id);
}
