export const TIME_ZONE = 'Asia/Taipei';
const formatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit'
});

export function localDate(now = new Date()) {
  return formatter.format(now);
}

export function addDays(date, days) {
  const value = new Date(date + 'T00:00:00Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function monday(date) {
  const weekday = new Date(date + 'T00:00:00Z').getUTCDay();
  return addDays(date, -((weekday + 6) % 7));
}

export function validDate(date) {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
    && Number.isFinite(Date.parse(date)) && addDays(date, 0) === date;
}

export function completion(goals) {
  if (!goals.length) return 0;
  return Math.round(100 * goals.reduce((sum, goal) =>
    sum + Math.min(goal.completed / goal.target, 1), 0) / goals.length);
}

export function validAmount(value, increment) {
  return Number.isInteger(value) && value > 0 && value <= 100000 && value % increment === 0;
}

// Each day's contribution is the sum of fractions of weekly targets, capped at
// one per goal per day. Fractions up to 1/7, 1/3 and 2/3 form the first three
// active levels. Greater contributions use level four.
export function intensity(contribution) {
  if (contribution <= 0) return 0;
  if (contribution <= 1 / 7) return 1;
  if (contribution <= 1 / 3) return 2;
  if (contribution <= 2 / 3) return 3;
  return 4;
}
