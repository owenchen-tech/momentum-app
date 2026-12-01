import { api } from './api.js';
import { dashboard, history, settings } from './views.js';
import { activityList, dateLabel, escape, icon, shiftDate } from './ui.js';

const view = document.querySelector('#view');
const detail = document.querySelector('#detail');
const notice = document.querySelector('#notice');
const undoButton = document.querySelector('#undo');
const offlineBanner = document.querySelector('#offline');
const pages = { dashboard, history, settings };
const drafts = new Map();
const targetDrafts = new Map();
const savingTargets = new Set();
let page;
let data;
let selectedWeek;
let revision = 0;
let loadedWeek;
let undoId;
let undoBusy = false;
let dialogReturnKey;

for (const link of document.querySelectorAll('nav a')) {
  link.insertAdjacentHTML('afterbegin', icon(link.dataset.page));
}

function showNotice(message) {
  document.querySelector('#notice-text').textContent = message;
  undoButton.hidden = !undoId;
  notice.hidden = false;
}

function render() {
  if (!data) return;
  const active = document.activeElement;
  const key = active?.dataset.key;
  const markup = pages[page](data, drafts, !navigator.onLine);
  view.innerHTML = markup;
  if (page === 'settings') {
    for (const form of view.querySelectorAll('.settings-goal')) {
      const { goal, effective } = form.dataset;
      const draft = targetDrafts.get(goal);
      if (draft?.effective === effective) form.elements.target.value = draft.value;
      const busy = savingTargets.has(goal);
      form.querySelector('button').disabled = busy || !navigator.onLine;
      form.elements.target.readOnly = busy;
    }
  }
  if (!key) return;
  const replacement = view.querySelector(`[data-key="${CSS.escape(key)}"]`);
  if (replacement && !replacement.disabled) replacement.focus({ preventScroll: true });
  else if (key.startsWith('log-')) {
    view.querySelector(`[data-key="plus-${CSS.escape(key.slice(4))}"]:enabled`)?.focus({ preventScroll: true });
  }
}

async function refresh() {
  const requested = ++revision;
  const path = page === 'dashboard' ? 'progress'
    : page === 'history' && selectedWeek ? 'history?week=' + encodeURIComponent(selectedWeek) : page;
  try {
    const result = await api(path);
    if (requested !== revision) return;
    if (page === 'dashboard') {
      if (loadedWeek && loadedWeek !== result.current.week) {
        const active = new Set(result.current.goals.map(goal => goal.id));
        for (const [id, draft] of drafts) {
          if (!active.has(id) && !draft.requestId) drafts.delete(id);
        }
      }
      loadedWeek = result.current.week;
    }
    if (JSON.stringify(data) !== JSON.stringify(result)) {
      data = result;
      render();
    }
  } catch (error) {
    if (requested !== revision) return;
    if (data) showNotice(error.message);
    else {
      view.innerHTML = `<div class="surface placeholder"><p role="alert">${escape(error.message)}</p>
        <button class="secondary" type="button" data-action="refresh">Try again</button></div>`;
    }
  }
}

function navigate() {
  const candidate = location.hash.slice(1);
  if (candidate === 'main') return;
  const next = Object.hasOwn(pages, candidate) ? candidate : 'dashboard';
  if (next === page) return;
  if (detail.open) detail.close();
  page = next;
  selectedWeek = undefined;
  data = undefined;
  for (const link of document.querySelectorAll('nav a')) {
    if (link.dataset.page === page) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  view.innerHTML = '<p class="surface placeholder" role="status">Loading Momentum…</p>';
  window.scrollTo(0, 0);
  refresh();
}

async function saveProgress(goal, draft) {
  if (!draft?.amount || draft.busy || !navigator.onLine) return;
  draft.busy = true;
  draft.requestId ??= crypto.randomUUID();
  render();
  try {
    const entry = await api('activity', {
      method: 'POST', body: { id: draft.requestId, goal, amount: draft.amount }
    });
    drafts.delete(goal);
    undoId = entry.id;
    showNotice('Progress recorded.');
    render();
    await refresh();
  } catch (error) {
    draft.busy = false;
    if (error.status >= 400 && error.status < 500 && error.status !== 429) delete draft.requestId;
    render();
    view.querySelector(`[data-key="log-${CSS.escape(goal)}"]:enabled`)?.focus({ preventScroll: true });
    showNotice(error.message);
  }
}

async function undo() {
  if (!undoId || undoBusy) return;
  const id = undoId;
  undoBusy = true;
  undoButton.disabled = true;
  try {
    await api('activity/' + id, { method: 'DELETE' });
    if (undoId === id) undoId = undefined;
    showNotice('Progress undone.');
    await refresh();
  } catch (error) {
    showNotice(error.message);
  } finally {
    undoBusy = false;
    undoButton.disabled = false;
  }
}

function dayDialog(date, key) {
  const day = data.heatmap.flat().find(item => item.date === date);
  if (!day) return;
  dialogReturnKey = key;
  detail.innerHTML = `<div class="dialog-top"><h2 id="dialog-title">${dateLabel(date, { weekday: 'long', month: 'long', day: 'numeric' })}</h2>
    <form method="dialog"><button class="icon-button" aria-label="Close day details" autofocus>×</button></form></div>
    ${activityList(day.entries, false)}`;
  detail.showModal();
}

function editDialog(entry, key) {
  if (!entry) return;
  dialogReturnKey = key;
  detail.innerHTML = `<div class="dialog-top"><h2 id="dialog-title">Edit activity</h2>
    <form method="dialog"><button class="icon-button" aria-label="Close editor">×</button></form></div>
    <p class="muted">${escape(entry.name)} · ${dateLabel(entry.activity_date)}</p>
    <form id="edit-entry">
      <label for="edit-amount">Amount in ${escape(entry.unit)}</label>
      <input id="edit-amount" name="amount" type="number" required autofocus
        min="${entry.increment / entry.scale}" step="${entry.increment / entry.scale}"
        max="${Math.floor(100000 / entry.increment) * entry.increment / entry.scale}" value="${entry.amount / entry.scale}">
      <p id="edit-error" class="form-error" role="alert"></p>
      <div class="dialog-actions"><button type="button" class="secondary danger" id="delete-entry">Delete entry</button>
        <button type="submit" class="primary">Save changes</button></div>
    </form>`;
  const form = detail.querySelector('#edit-entry');
  const buttons = form.querySelectorAll('button');
  let mutating = false;
  let confirmDelete = false;
  function mutate(method, body) {
    if (mutating) return;
    mutating = true;
    buttons.forEach(button => { button.disabled = true; });
    api('activity/' + entry.id, { method, body }).then(async () => {
      if (method === 'DELETE' && undoId === entry.id) undoId = undefined;
      if (form.isConnected && detail.open) detail.close();
      showNotice(method === 'DELETE' ? 'Activity deleted.' : 'Activity updated.');
      await refresh();
    }).catch(error => {
      form.querySelector('#edit-error').textContent = error.message;
      buttons.forEach(button => { button.disabled = false; });
      mutating = false;
    });
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    mutate('PATCH', { amount: form.elements.amount.valueAsNumber * entry.scale });
  });
  const deleteButton = form.querySelector('#delete-entry');
  deleteButton.addEventListener('click', () => {
    if (confirmDelete) mutate('DELETE');
    else {
      confirmDelete = true;
      deleteButton.textContent = 'Confirm deletion';
    }
  });
  detail.showModal();
}

view.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button || button.disabled) return;
  const { action, id, key } = button.dataset;
  if (action === 'refresh') return refresh();
  if (!data) return;
  if (action === 'day') return dayDialog(id, key);
  if (action === 'edit') return editDialog(data.selected.entries.find(entry => entry.id === id), key);
  if (['previous', 'next', 'week'].includes(action)) {
    selectedWeek = id ?? shiftDate(data.selected.week, action === 'previous' ? -7 : 7);
    return refresh();
  }
  const goal = data.current.goals.find(item => item.id === id);
  if (!goal) return;
  const draft = drafts.get(id) ?? { amount: 0 };
  if (action === 'log') return saveProgress(id, draft);
  if (draft.requestId) return;
  draft.amount = Math.max(0, draft.amount + goal.increment * (action === 'plus' ? 1 : -1));
  drafts.set(id, draft);
  render();
  if (!draft.amount) view.querySelector(`[data-key="plus-${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
});

view.addEventListener('input', event => {
  const form = event.target.closest('.settings-goal');
  if (form) targetDrafts.set(form.dataset.goal, { effective: form.dataset.effective, value: event.target.value });
});

view.addEventListener('submit', async event => {
  const form = event.target;
  if (!form.matches('.settings-goal')) return;
  event.preventDefault();
  const { goal, scale, effective } = form.dataset;
  if (savingTargets.has(goal)) return;
  const target = form.elements.target.valueAsNumber * Number(scale);
  savingTargets.add(goal);
  render();
  try {
    const result = await api('settings', { method: 'PATCH', body: { goal, target, effectiveWeek: effective } });
    targetDrafts.delete(goal);
    showNotice('Target saved for the week of ' + dateLabel(result.effectiveWeek) + '.');
    await refresh();
  } catch (error) {
    showNotice(error.message);
    if (error.status === 409) await refresh();
  } finally {
    savingTargets.delete(goal);
    render();
  }
});

detail.addEventListener('close', () => {
  if (dialogReturnKey) view.querySelector(`[data-key="${CSS.escape(dialogReturnKey)}"]`)?.focus({ preventScroll: true });
  dialogReturnKey = undefined;
});
undoButton.addEventListener('click', undo);
document.querySelector('#dismiss').addEventListener('click', () => {
  notice.hidden = true;
  undoId = undefined;
});
function connectionChanged() {
  offlineBanner.hidden = navigator.onLine;
  render();
  if (navigator.onLine) refresh();
}
function whenVisible() {
  if (document.visibilityState === 'visible' && navigator.onLine) refresh();
}
window.addEventListener('hashchange', navigate);
window.addEventListener('online', connectionChanged);
window.addEventListener('offline', connectionChanged);
window.addEventListener('focus', whenVisible);
document.addEventListener('visibilitychange', whenVisible);
setInterval(whenVisible, 60_000);
offlineBanner.hidden = navigator.onLine;
if (location.hash === '#main') historyReplace();
navigate();

function historyReplace() {
  window.history.replaceState(null, '', location.pathname + location.search + '#dashboard');
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
