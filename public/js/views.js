import { activityList, dateLabel, dateRange, escape, fraction, heading, icon, measure, meter } from './ui.js';

function goalCard(goal, draft, offline) {
  const id = escape(goal.id);
  const name = escape(goal.name);
  const pending = draft?.amount ?? 0;
  const locked = !!draft?.requestId;
  const busy = !!draft?.busy;
  const done = goal.completed >= goal.target;
  return `<article class="surface goal-card">
    <div class="goal-heading">
      <span class="goal-icon" aria-hidden="true">${icon(goal.icon)}</span>
      <h3>${name}</h3>
      ${done ? `<span class="goal-done">${icon('check')}<span class="sr-only">Target reached</span></span>` : ''}
    </div>
    <div class="goal-value"><strong>${measure(goal.completed, goal.scale)}</strong>
      <span>/ ${measure(goal.target, goal.scale)} ${escape(goal.unit)}</span></div>
    ${meter(fraction(goal), goal.name + ' completion')}
    <div class="goal-controls">
      <div class="stepper" aria-label="${name} pending progress" role="group">
        <button type="button" data-action="minus" data-key="minus-${id}" data-id="${id}" aria-label="Decrease pending progress for ${name}" ${pending && !locked ? '' : 'disabled'}>−</button>
        <output aria-live="polite">+${measure(pending, goal.scale)}${goal.scale === 60 ? '<span> hr</span>' : ''}</output>
        <button type="button" data-action="plus" data-key="plus-${id}" data-id="${id}" aria-label="Increase pending progress for ${name}" ${locked || pending + goal.increment > 100000 ? 'disabled' : ''}>+</button>
      </div>
      <button class="log-button" type="button" data-action="log" data-key="log-${id}" data-id="${id}"
        aria-label="${locked ? 'Retry' : 'Log progress'} for ${name}" ${!pending || busy || offline ? 'disabled' : ''}>${busy ? 'Saving…' : locked ? 'Retry save' : 'Log progress'}</button>
    </div>
  </article>`;
}

function heatmap(columns, today) {
  const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const months = columns.map((days, i) => {
    const monthDate = days[6].date;
    const show = i === 0 || columns[i - 1][6].date.slice(0, 7) !== monthDate.slice(0, 7);
    return `<span>${show ? dateLabel(monthDate, { month: 'short' }) : ''}</span>`;
  });
  return `<section class="surface heatmap" aria-labelledby="heat-heading">
    <div class="section-top">
      <div><h2 id="heat-heading">Activity heatmap</h2><p class="muted">Daily activity over 12 weeks</p></div>
      <div class="legend" aria-label="Activity intensity, less to more">
        <span>Less</span>${[0, 1, 2, 3, 4].map(level => `<i class="level-${level}"></i>`).join('')}<span>More</span>
      </div>
    </div>
    <div class="heat-grid">
      <div class="heat-months" aria-hidden="true">${months.join('')}</div>
      <div class="heat-labels" aria-hidden="true">${weekdays.map((day, i) => `<span>${i % 2 === 0 ? day : ''}</span>`).join('')}</div>
      <div class="heat-cells">${columns.flatMap(days => days.map(day => {
        const label = dateLabel(day.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
        const future = day.date > today;
        const description = future ? 'Future day' : `${day.entries.length} ${day.entries.length === 1 ? 'entry' : 'entries'}`;
        return `<button class="heat-cell ${future ? 'future' : 'level-' + day.level}" type="button" data-action="day"
          data-key="day-${day.date}" data-id="${day.date}" aria-label="${label}, ${description}" title="${label} · ${description}" ${future ? 'disabled' : ''}></button>`;
      })).join('')}</div>
    </div>
  </section>`;
}

export function dashboard(data, drafts, offline) {
  const { current } = data;
  return `${heading('This week', `<p class="date-chip">${icon('calendar')}${dateRange(current.week)}</p>`)}
    <section class="surface overview" aria-labelledby="overview-title">
      <div class="overview-top">
        <div><h2 id="overview-title">Weekly overview</h2>
          <p class="score">${current.percentage}<span>%</span></p></div>
        <p class="completion-pill">${icon('check')} ${current.completed} of ${current.goals.length} goals complete</p>
      </div>
      ${meter(current.percentage, 'Overall weekly completion')}
    </section>
    <section aria-labelledby="goals-title" class="goal-section">
      <div class="section-top"><h2 id="goals-title">Weekly goals</h2></div>
      ${current.goals.length ? `<div class="goal-grid">${current.goals.map(goal => goalCard(goal, drafts.get(goal.id), offline)).join('')}</div>`
        : '<p class="surface placeholder">No active goals this week. You can enable goals in Settings.</p>'}
    </section>
    ${heatmap(data.heatmap, data.today)}`;
}

export function history(data) {
  const { selected, chart, currentWeek } = data;
  return `${heading('History')}
    <section class="surface panel" aria-labelledby="chart-heading">
      <div class="section-top"><div><h2 id="chart-heading">Weekly completion</h2><p class="muted">12 weeks ending ${dateLabel(chart.at(-1).week)}</p></div></div>
      <div class="chart">${chart.map(({ week, percentage }, i) =>
        `<button type="button" class="chart-column" data-action="week" data-id="${week}" data-key="chart-slot-${i}"
          aria-pressed="${week === selected.week}" ${week < '1970-01-05' ? 'disabled' : ''} aria-label="Week of ${dateLabel(week, { month: 'long', day: 'numeric', year: 'numeric' })}, ${percentage}% complete">
          <span class="chart-number">${percentage}%</span>
          <progress class="chart-meter" value="${percentage}" max="100" aria-hidden="true"></progress>
          <span class="chart-date">${dateLabel(week, { month: 'numeric', day: 'numeric' })}</span>
        </button>`).join('')}</div>
    </section>
    <section class="surface panel history-detail" aria-labelledby="week-heading">
      <div class="section-top">
        <div><h2 id="week-heading">${dateRange(selected.week)}</h2><p class="muted">${selected.percentage}% complete · ${selected.completed} of ${selected.goals.length} goals reached</p></div>
        <div class="week-nav">
          <button class="icon-button" type="button" data-action="previous" data-key="previous" aria-label="Previous week" ${selected.week <= '1970-01-05' ? 'disabled' : ''}>${icon('left')}</button>
          <button class="icon-button" type="button" data-action="next" data-key="next" aria-label="Next week" ${selected.week === currentWeek ? 'disabled' : ''}>${icon('right')}</button>
        </div>
      </div>
      <div class="week-goals">${selected.goals.map(goal => `<div class="week-goal">
        <div><strong>${escape(goal.name)}</strong><span>${measure(goal.completed, goal.scale)} / ${measure(goal.target, goal.scale)} ${escape(goal.unit)}</span></div>
        ${meter(fraction(goal), goal.name + ' completion')}
      </div>`).join('') || '<p class="empty">No active goals this week.</p>'}</div>
    </section>
    <section class="surface panel" aria-labelledby="activity-heading">
      <h2 id="activity-heading">Activity</h2>${activityList(selected.entries, true)}
    </section>`;
}

export function settings(data) {
  return `${heading('Settings')}
    <section class="surface panel" aria-labelledby="settings-goals">
      <h2 id="settings-goals">Weekly targets</h2>
      <p class="muted">Changes take effect Monday, ${dateLabel(data.nextWeek, { month: 'long', day: 'numeric' })}. Set a target to zero to pause a goal.</p>
      <div class="settings-goals">${data.upcoming.map(goal => {
        const current = data.current.find(row => row.id === goal.id);
        const value = current?.target > 0 ? measure(current.target, current.scale) + ' ' + escape(current.unit) : 'Paused';
        const id = escape(goal.id);
        return `<form class="settings-goal" data-goal="${id}" data-scale="${goal.scale}" data-effective="${data.nextWeek}">
          <div><label for="target-${id}">${escape(goal.name)}</label><p class="muted">This week · ${value}</p></div>
          <div class="target-controls">
            <input id="target-${id}" data-key="target-${id}" aria-label="Next weekly target for ${escape(goal.name)} in ${escape(goal.unit)}" name="target" type="number" min="0"
              max="${Math.floor(100000 / goal.increment) * goal.increment / goal.scale}" step="${goal.increment / goal.scale}" value="${goal.target / goal.scale}" required>
            <button class="secondary" data-key="save-${id}" type="submit">Save</button>
          </div>
        </form>`;
      }).join('')}</div>
    </section>
    <section class="surface panel account-panel" aria-labelledby="data-heading">
      <h2 id="data-heading">Data and account</h2>
      <div><span>Time zone</span><strong>${escape(data.timeZone)}</strong></div>
      <div><span>Activity history</span><a class="secondary" href="/api/export">Export CSV</a></div>
      ${data.signOut ? '<div><span>Cloudflare Access</span><a class="secondary" href="/cdn-cgi/access/logout">Sign out</a></div>' : ''}
    </section>`;
}
