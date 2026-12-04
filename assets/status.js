// Renders status.json into the page and reloads it every minute (ADR-0223). The page's language is <html lang>.
// Every text goes in through textContent, so nothing in status.json is read as HTML.
import {
  COMPONENTS,
  HISTORY_DAYS,
  TIME_ZONE,
  activeIncidents,
  availability,
  componentState,
  history,
  isOver,
  lastUpdate,
  overall,
  parseStatus,
  recentIncidents,
  upcomingIncidents,
} from './status-model.js';
import { TEXT } from './status-text.js';

const lang = document.documentElement.lang === 'en' ? 'en' : 'de';
const t = TEXT[lang];
const RELOAD_MS = 60_000;
const source = new URL('../status.json', import.meta.url);

const timeFormat = new Intl.DateTimeFormat(t.locale, {
  timeZone: TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZoneName: 'short',
});
const dayFormat = new Intl.DateTimeFormat(t.locale, { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' });
const percentFormat = new Intl.NumberFormat(t.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const formatPercent = (value) => (value === 100 ? '100' : percentFormat.format(value));
const time = (ms) => timeFormat.format(ms);
const names = (components) => components.map((c) => t.component[c]).join(', ');

function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (name === 'text') node.textContent = value;
    else node.setAttribute(name, value);
  }
  node.append(...children.filter(Boolean));
  return node;
}

const badge = (state, label = t.state[state]) => el('span', { class: `badge badge--${state}`, text: label });

function renderSummary(status, now) {
  const { level, affected, othersOperational } = overall(status, now);
  const box = document.getElementById('summary');
  box.className = `summary summary--${level}`;
  const headline =
    level === 'operational'
      ? t.allOperational
      : `${t.headline[level](names(affected))}${othersOperational ? `, ${t.othersOperational}` : ''}`;
  document.getElementById('summary-title').textContent = headline;
  const updated = lastUpdate(status, now);
  document.getElementById('summary-note').textContent =
    `${updated === undefined ? t.noUpdate : t.lastUpdate(time(updated))} · ${t.reloads}`;
}

function renderServices(status, now) {
  const list = document.getElementById('services-list');
  list.replaceChildren(
    ...COMPONENTS.map((component) => {
      const days = history(status, component, now);
      const percent = formatPercent(availability(status, component, now));
      const bad = days.filter((d) => d.impact !== 'operational').length;
      const name = t.component[component];
      const bars = el(
        'div',
        { class: 'bars', role: 'img', 'aria-label': t.historyLabel(name, percent, HISTORY_DAYS, bad) },
        ...days.map((d) =>
          el('span', { class: `bar bar--${d.impact}`, title: t.day(dayFormat.format(Date.parse(`${d.date}T00:00:00Z`)), t.state[d.impact]) }),
        ),
      );
      return el(
        'li',
        { class: 'service' },
        el('div', { class: 'service__head' }, el('h3', { class: 'service__name', text: name }), badge(componentState(status, component, now))),
        bars,
        el(
          'div',
          { class: 'service__scale', 'aria-hidden': 'true' },
          el('span', { class: 'scale-90', text: document.getElementById('services').dataset.ago90 }),
          el('span', { class: 'scale-30', text: document.getElementById('services').dataset.ago30 }),
          el('span', { text: t.available(percent) }),
          el('span', { text: document.getElementById('services').dataset.today }),
        ),
      );
    }),
  );
}

function incident(item, timeLine, now) {
  return el(
    'article',
    { class: 'incident' },
    el(
      'div',
      { class: 'incident__head' },
      el('h3', { class: 'incident__title', text: item.title[lang] }),
      isOver(item, now) ? badge('resolved', t.step.resolved) : badge(item.impact),
    ),
    el('p', { class: 'incident__meta', text: `${timeLine} · ${t.affects(names(item.components))}` }),
    el(
      'ol',
      { class: 'timeline' },
      ...item.updates.map((u) =>
        el(
          'li',
          { class: `timeline__item timeline__item--${u.step}` },
          el('span', { class: 'timeline__when', text: `${time(u.at)} · ${t.step[u.step]}` }),
          el('p', { class: 'timeline__text', text: u[lang] }),
        ),
      ),
    ),
  );
}

function section(id, title, items) {
  const box = document.getElementById(id);
  box.hidden = items.length === 0;
  box.replaceChildren(el('h2', { class: 'section-title', text: title }), ...items);
}

function render(status, now) {
  renderSummary(status, now);
  renderServices(status, now);
  const period = (i) => (i.end === null ? t.from(time(i.start)) : t.span(time(i.start), time(i.end)));
  section('current', t.current, activeIncidents(status, now).map((i) => incident(i, i.end === null ? t.since(time(i.start)) : period(i), now)));
  section('upcoming', t.upcoming, upcomingIncidents(status, now).map((i) => incident(i, period(i), now)));
  section('recent', t.recent, recentIncidents(status, now).map((i) => incident(i, period(i), now)));
}

let loadedAt;
let loading = false;

// Before the first good load the page says it has no state. After one, it keeps what it showed and says from when, so no
// one reads an old "In Betrieb" as current.
function unavailable() {
  if (loadedAt === undefined) {
    document.getElementById('summary').className = 'summary summary--unknown';
    document.getElementById('summary-title').textContent = t.unavailable;
    document.getElementById('summary-note').textContent = '';
  } else {
    document.getElementById('summary-note').textContent = t.stale(time(loadedAt));
  }
}

async function load() {
  if (loading) return;
  loading = true;
  try {
    const response = await fetch(source, { cache: 'no-store' });
    if (!response.ok) throw new Error(`status.json answered ${response.status}`);
    const { status, errors } = parseStatus(await response.text());
    if (errors) throw new Error(errors.join('\n'));
    loadedAt = Date.now();
    render(status, loadedAt);
  } catch (error) {
    console.error(error);
    unavailable();
  } finally {
    loading = false;
  }
}

load();
setInterval(load, RELOAD_MS);
