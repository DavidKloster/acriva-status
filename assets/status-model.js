// The status page's model (ADR-0223): it reads the operator's status.json and derives what the page shows, the current
// state of each service, the 90 days of history and the availability. No DOM here, so the browser and
// scripts/status-page.mjs (the operator's check, the tests) share it.

/** The services the page shows, in their order (G20: the app, sign-in and mail intake). */
export const COMPONENTS = ['app', 'login', 'mail'];
/** An incident's impact, from the mildest. A service's state is the worst impact of its running incidents. */
export const IMPACTS = ['maintenance', 'degraded', 'outage'];
/** The steps of an incident's updates. */
export const STEPS = ['investigating', 'identified', 'monitoring', 'resolved'];
export const HISTORY_DAYS = 90;
export const RECENT_DAYS = 14;
export const TIME_ZONE = 'Europe/Berlin';

const DAY_MS = 86_400_000;
// A time with its offset, as the operator writes it: 2026-12-02T09:24:00+01:00 or …Z. Without an offset a browser would
// read it in the viewer's zone.
const INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-](\d{2}):(\d{2}))$/;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

const severity = (impact) => IMPACTS.indexOf(impact);
const worse = (a, b) => (b === 'operational' || severity(a) >= severity(b) ? a : b);

// A real calendar time: V8 reads 2026-02-30 as 2 March and 24:00 as the next day, where other browsers refuse both, so the
// operator's check must refuse them too.
function validInstant(value) {
  const match = typeof value === 'string' ? INSTANT.exec(value) : null;
  if (!match) return false;
  const [, y, mo, d, h, mi, sec = '0', oh = '0', om = '0'] = match.map((part) => (part === undefined ? undefined : Number(part)));
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return mo >= 1 && mo <= 12 && d >= 1 && d <= days && h < 24 && mi < 60 && sec < 60 && oh <= 14 && om < 60;
}

function instant(value, where, errors) {
  if (!validInstant(value) || Number.isNaN(Date.parse(value))) {
    errors.push(`${where} must be a time with its offset, such as 2026-12-02T09:24:00+01:00`);
    return undefined;
  }
  return Date.parse(value);
}

function text(value, where, errors) {
  for (const lang of ['de', 'en']) {
    if (typeof value?.[lang] !== 'string' || value[lang].trim() === '') errors.push(`${where}.${lang} must be a text`);
  }
}

/**
 * Reads status.json's content (a string or the parsed value). Returns the incidents with their times as milliseconds,
 * or the errors, each naming the place, so the operator can fix the file.
 */
export function parseStatus(input) {
  const errors = [];
  let value = input;
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input);
    } catch (error) {
      return { errors: [`status.json is no valid JSON: ${error.message}`] };
    }
  }
  if (value === null || typeof value !== 'object' || !Array.isArray(value.incidents)) {
    return { errors: ['status.json must be an object with an array "incidents"'] };
  }
  const ids = new Set();
  const incidents = value.incidents.map((raw, index) => {
    const where = `incidents[${index}]`;
    if (raw === null || typeof raw !== 'object') {
      errors.push(`${where} must be an object`);
      return undefined;
    }
    if (typeof raw.id !== 'string' || !ID.test(raw.id)) errors.push(`${where}.id must be lower-case letters, digits and dashes`);
    else if (ids.has(raw.id)) errors.push(`${where}.id "${raw.id}" is used twice`);
    else ids.add(raw.id);
    text(raw.title, `${where}.title`, errors);
    if (!Array.isArray(raw.components) || raw.components.length === 0 || raw.components.some((c) => !COMPONENTS.includes(c)))
      errors.push(`${where}.components must list one or more of ${COMPONENTS.join(', ')}`);
    if (!IMPACTS.includes(raw.impact)) errors.push(`${where}.impact must be one of ${IMPACTS.join(', ')}`);
    const start = instant(raw.start, `${where}.start`, errors);
    let end = null;
    if (raw.end !== undefined && raw.end !== null) {
      end = instant(raw.end, `${where}.end`, errors);
      if (start !== undefined && end !== undefined && end < start) errors.push(`${where}.end lies before its start`);
    }
    if (!Array.isArray(raw.updates) || raw.updates.length === 0) errors.push(`${where}.updates must hold at least one update`);
    const updates = (Array.isArray(raw.updates) ? raw.updates : []).map((update, at) => {
      const place = `${where}.updates[${at}]`;
      const time = instant(update?.at, `${place}.at`, errors);
      if (!STEPS.includes(update?.step)) errors.push(`${place}.step must be one of ${STEPS.join(', ')}`);
      text(update, place, errors);
      return { at: time, step: update?.step, de: update?.de, en: update?.en };
    });
    // An end may lie ahead (a maintenance window), so it needs no "resolved" update; a "resolved" update needs the end.
    if (end === null && updates.some((u) => u.step === 'resolved'))
      errors.push(`${where} has a "resolved" update, so it needs its end`);
    return { id: raw.id, title: raw.title, components: raw.components, impact: raw.impact, start, end, updates };
  });
  if (errors.length > 0) return { errors };
  for (const incident of incidents) incident.updates.sort((a, b) => b.at - a.at);
  return { status: { incidents } };
}

const runsAt = (incident, now) => incident.start <= now && (incident.end === null || incident.end > now);

/** Whether the incident is over at `now`: its end has passed. */
export const isOver = (incident, now) => incident.end !== null && incident.end <= now;

/** The incidents running at `now`, the newest first. */
export const activeIncidents = (status, now) =>
  status.incidents.filter((i) => runsAt(i, now)).sort((a, b) => b.start - a.start);

/** The incidents that start later (an announced maintenance), the soonest first. */
export const upcomingIncidents = (status, now) =>
  status.incidents.filter((i) => i.start > now).sort((a, b) => a.start - b.start);

/** The incidents that ended within the last `days` days, the latest end first. */
export const recentIncidents = (status, now, days = RECENT_DAYS) =>
  status.incidents.filter((i) => i.end !== null && i.end <= now && i.end > now - days * DAY_MS).sort((a, b) => b.end - a.end);

/** A service's state now: `operational` or the worst impact among its running incidents. */
export function componentState(status, component, now) {
  return activeIncidents(status, now)
    .filter((i) => i.components.includes(component))
    .reduce((state, i) => worse(i.impact, state), 'operational');
}

/**
 * The page's headline: the worst state of any service and the services in it, in COMPONENTS' order, and whether every
 * other service is operational.
 */
export function overall(status, now) {
  const states = COMPONENTS.map((component) => [component, componentState(status, component, now)]);
  const level = states.reduce((state, [, s]) => (s === 'operational' ? state : worse(s, state)), 'operational');
  return {
    level,
    affected: states.filter(([, s]) => s === level && s !== 'operational').map(([c]) => c),
    othersOperational: states.some(([, s]) => s === 'operational') && states.every(([, s]) => s === level || s === 'operational'),
  };
}

/** The calendar day (YYYY-MM-DD) of an instant in Berlin. */
export function berlinDay(ms) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
}

/** The instant at which a Berlin calendar day (YYYY-MM-DD) starts. */
export function berlinMidnight(day) {
  const [y, m, d] = day.split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d);
  // Berlin's offset at 00:00 UTC of that day is still the one of its midnight: the switches happen at 02:00 and 03:00.
  const name = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, timeZoneName: 'longOffset' })
    .formatToParts(utc)
    .find((part) => part.type === 'timeZoneName').value;
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  const offset = match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) * 60_000 : 0;
  return utc - offset;
}

const nextDay = (day) => berlinDay(berlinMidnight(day) + DAY_MS + 3 * 3_600_000);

/**
 * The service's last `days` Berlin days, the oldest first, today last: each day's worst impact of the incidents that
 * touched it, or `operational`.
 */
export function history(status, component, now, days = HISTORY_DAYS) {
  const out = [];
  let day = berlinDay(now);
  for (let i = 0; i < days; i++) {
    out.unshift(day);
    day = berlinDay(berlinMidnight(day) - 12 * 3_600_000);
  }
  return out.map((date) => {
    const from = berlinMidnight(date);
    const to = berlinMidnight(nextDay(date));
    const impact = status.incidents
      .filter((i) => i.components.includes(component) && i.start < Math.min(to, now) && (i.end ?? now) > from)
      .reduce((state, i) => worse(i.impact, state), 'operational');
    return { date, impact };
  });
}

/**
 * The share of the last `days` days in which the service had no outage, in percent with two decimals, rounded down so
 * a short outage never shows as 100. Maintenance and degraded service count as available; overlapping outages count once.
 */
export function availability(status, component, now, days = HISTORY_DAYS) {
  const from = now - days * DAY_MS;
  const spans = status.incidents
    .filter((i) => i.impact === 'outage' && i.components.includes(component))
    .map((i) => [Math.max(i.start, from), Math.min(i.end ?? now, now)])
    .filter(([a, b]) => b > a)
    .sort((a, b) => a[0] - b[0]);
  let down = 0;
  let reach = from;
  for (const [a, b] of spans) {
    const start = Math.max(a, reach);
    if (b > start) down += b - start;
    reach = Math.max(reach, b);
  }
  return Math.floor(((now - from - down) / (now - from)) * 10_000) / 100;
}

/** The newest update's time up to `now` across all incidents, or undefined while there is none. */
export function lastUpdate(status, now) {
  const times = status.incidents.flatMap((i) => i.updates.map((u) => u.at)).filter((at) => at <= now);
  return times.length > 0 ? Math.max(...times) : undefined;
}
