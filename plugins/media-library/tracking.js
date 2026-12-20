import { brandIcon } from './brands.js';
import { relativeTime } from './dates.js';

const STATUSES = ['Planning', 'In progress', 'Paused', 'Completed', 'Dropped'];
const escape = (value) => String(value ?? '').replace(/[&<>"']/g,
  (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const entries = (value) => Array.isArray(value) ? value.filter(object) : [];
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const status = (value) => Number.isInteger(value) && value >= 0 && value < STATUSES.length
  ? STATUSES[value] : STATUSES.includes(value) ? value : 'Unknown';
const formatter = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function date(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) return '';
  const parsed = new Date(value);
  const calendar = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || !Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== value.slice(0, 10)) return '';
  return formatter.format(parsed);
}

function dateMarkup(value) {
  const formatted = date(value);
  if (!formatted) return '';
  const relative = relativeTime(value);
  return `${escape(formatted)}${relative ? `<span class="ml-muted">${escape(relative)}</span>` : ''}`;
}

function link(value) {
  if (typeof value !== 'string' || /[\s\u0000-\u001f\u007f\\]/.test(value)) return '';
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    return `<a class="ml-button ml-brand-yamtrack" href="${escape(value)}" target="_blank" rel="noopener noreferrer">${brandIcon('yamtrack')}<span>Open in Yamtrack</span></a>`;
  } catch { return ''; }
}

function progress(value, max) {
  if (!finite(value)) return '';
  const count = Math.max(0, value);
  if (!finite(max) || max <= 0) return `<p class="ml-tracking-progress">Progress: ${escape(count)}</p>`;
  const clamped = Math.min(count, max);
  return `<div class="ml-tracking-progress"><p>Progress: ${escape(clamped)} / ${escape(max)}</p><progress max="${escape(max)}" value="${escape(clamped)}" aria-label="Tracking progress">${escape(clamped)} / ${escape(max)}</progress></div>`;
}

function score(value) {
  return finite(value) && value >= 0 && value <= 10 ? `${value}/10` : '';
}

function dates(record) {
  const rows = [['Started', record.startedAt], ['Finished', record.finishedAt], ['Last progressed', record.progressedAt]]
    .map(([label, value]) => [label, dateMarkup(value)]).filter(([, value]) => value);
  return rows.length ? `<div class="ml-facts"><dl>${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl></div>` : '';
}

const FIELDS = {
  status: ['Status', status],
  progress: ['Progress', (value) => finite(value) && value >= 0 ? String(value) : 'Unknown'],
  score: ['Personal score', (value) => score(value) || 'Unknown'],
  start_date: ['Started', (value) => dateMarkup(value) || 'Unknown', true],
  end_date: ['Finished', (value) => dateMarkup(value) || 'Unknown', true],
};

function history(tracking) {
  const records = entries(tracking.history).map((record) => `<li><span class="ml-availability">${escape(status(record.status))}</span>${progress(record.progress)}${score(record.score) ? `<p>Personal score: ${escape(score(record.score))}</p>` : ''}${dates(record)}</li>`);
  const changes = entries(tracking.changes).map((change) => {
    const fields = entries(change.fields).filter((entry) => Object.hasOwn(FIELDS, entry.field)).map((entry) => {
      const [label, format, formattedDate] = FIELDS[entry.field];
      return `<li>${label}: ${formattedDate ? format(entry.oldValue) : escape(format(entry.oldValue))} → ${formattedDate ? format(entry.newValue) : escape(format(entry.newValue))}</li>`;
    });
    const timestamp = date(change.timestamp);
    return fields.length ? `<li>${timestamp ? `<p class="ml-muted">${dateMarkup(change.timestamp)}</p>` : ''}<ul>${fields.join('')}</ul></li>` : '';
  }).filter(Boolean);
  if (!records.length && !changes.length && !tracking.historyUnavailable) return '';
  return `<details class="ml-more ml-tracking-history"><summary>Tracking history</summary>${tracking.historyUnavailable ? '<p class="ml-muted">Some tracking history is unavailable.</p>' : ''}${records.length ? `<section><h4>Viewing records</h4><ol class="ml-tracking-timeline">${records.join('')}</ol></section>` : ''}${changes.length ? `<section><h4>Tracking changes</h4><ol class="ml-tracking-timeline">${changes.join('')}</ol></section>` : ''}</details>`;
}

export function renderTracking(tracking) {
  if (!object(tracking)) return '';
  if (tracking.unavailable === true || typeof tracking.tracked !== 'boolean') {
    const reason = typeof tracking.reason === 'string' && tracking.reason ? `: ${escape(tracking.reason)}` : '.';
    return `<section class="ml-tracking ml-section"><p class="ml-muted">Yamtrack tracking unavailable${reason}</p></section>`;
  }
  const action = link(tracking.href);
  if (!tracking.tracked) return `<section class="ml-tracking ml-section"><p>Not tracked in Yamtrack</p>${action ? `<div class="ml-actions">${action}</div>` : ''}</section>`;
  const personalScore = score(tracking.score);
  const badge = status(Number.isInteger(tracking.statusCode) && tracking.statusCode >= 0 && tracking.statusCode <= 4 ? tracking.statusCode : tracking.status);
  return `<section class="ml-tracking ml-section"><header><h3>Your tracking · Yamtrack</h3><span class="ml-availability ml-tracking-status">${escape(badge)}</span></header>${progress(tracking.progress, tracking.totalProgress)}${personalScore ? `<ul class="ml-scores"><li class="ml-score"><span class="ml-score-label">Personal score</span><strong class="ml-score-value">${escape(personalScore)}</strong></li></ul>` : ''}${dates(tracking)}${Number.isSafeInteger(tracking.consumptionCount) && tracking.consumptionCount > 1 ? `<p class="ml-muted">Viewing records: ${escape(tracking.consumptionCount)}</p>` : ''}${history(tracking)}${action ? `<div class="ml-actions">${action}</div>` : ''}</section>`;
}
