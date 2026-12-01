const icons = {
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  history: '<path d="M4 12a8 8 0 1 1 2.3 5.7M4 6v6h6m2-4v4l3 2"/>',
  settings: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2.5" fill="var(--icon-fill, white)"/><circle cx="15" cy="17" r="2.5" fill="var(--icon-fill, white)"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12a21 21 0 0 0 18 0m-9 1v2"/>',
  message: '<path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.5-3A7.5 7.5 0 1 1 20 11.5Z"/><path d="M9 11.5h7"/>',
  activity: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  book: '<path d="M12 6v15M3 4h4a5 5 0 0 1 5 5 5 5 0 0 1 5-5h4v15h-4a5 5 0 0 0-5 2 5 5 0 0 0-5-2H3z"/>',
  heart: '<path d="M12 20 4.6 12.6a4.5 4.5 0 0 1 6.4-6.4l1 1 1-1a4.5 4.5 0 0 1 6.4 6.4Z"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  chart: '<path d="M4 19h16M7 15v-4m5 4V8m5 7V4"/>',
  left: '<path d="m15 6-6 6 6 6"/>',
  right: '<path d="m9 6 6 6-6 6"/>'
};

export function icon(name) {
  return '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">'
    + (Object.hasOwn(icons, name) ? icons[name] : icons.chart) + '</svg>';
}

export function escape(value) {
  return String(value).replace(/[&<>"']/g, character =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

export function dateLabel(date, options = { month: 'short', day: 'numeric' }) {
  return new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(new Date(date + 'T00:00:00Z'));
}

export function shiftDate(date, days) {
  const value = new Date(date + 'T00:00:00Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function dateRange(week) {
  const end = shiftDate(week, 6);
  const endLabel = week.slice(0, 7) === end.slice(0, 7) ? Number(end.slice(-2)) : dateLabel(end);
  const startLabel = dateLabel(week, week.slice(0, 4) === end.slice(0, 4)
    ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
  return startLabel + ' – ' + endLabel + ', ' + end.slice(0, 4);
}

export function measure(value, scale) {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 }).format(value / scale);
}

export function meter(percent, label) {
  return `<progress class="meter" max="100" value="${percent}" aria-label="${escape(label)}"></progress>`;
}

export const fraction = goal => Math.min(100, 100 * goal.completed / goal.target);

export function heading(title, side = '') {
  return `<div class="page-heading"><h1>${title}</h1>${side}</div>`;
}

export function activityList(entries, editable) {
  if (!entries.length) return '<p class="empty">No activity recorded.</p>';
  return `<ul class="activity-list">${entries.map(entry => `<li>
    <div><strong>${escape(entry.name)}</strong><span>${dateLabel(entry.activity_date, { weekday: 'short', month: 'short', day: 'numeric' })}</span></div>
    <strong class="activity-amount">+${measure(entry.amount, entry.scale)} ${escape(entry.unit)}</strong>
    ${editable ? `<button class="secondary" data-action="edit" data-key="edit-${escape(entry.id)}" data-id="${escape(entry.id)}">Edit<span class="sr-only"> ${escape(entry.name)} entry</span></button>` : ''}
  </li>`).join('')}</ul>`;
}
