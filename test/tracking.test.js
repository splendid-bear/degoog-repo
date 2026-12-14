import test from 'node:test';
import assert from 'node:assert/strict';
import { renderTracking } from '../plugins/media-library/tracking.js';

const tracked = (values = {}) => renderTracking({ tracked: true, ...values });

test('missing, unknown, unavailable and untracked states remain distinct', () => {
  for (const value of [null, undefined, false, 1, 'tracking', []]) assert.equal(renderTracking(value), '');
  assert.match(renderTracking({}), /tracking unavailable/);
  const unavailable = renderTracking({ unavailable: true, reason: 'safe static', tracked: false });
  assert.match(unavailable, /tracking unavailable: safe static/);
  assert.doesNotMatch(unavailable, /Not tracked|<a/);
  const untracked = renderTracking({ tracked: false, href: 'https://yamtrack.test/' });
  assert.match(untracked, /Not tracked in Yamtrack/);
  assert.match(untracked, /Open in Yamtrack/);
  assert.doesNotMatch(untracked, /not watched|Your tracking|<progress/i);
});

test('tracked panel uses scoped existing CSS, status mapping and separate personal score', () => {
  for (const [statusCode, label] of ['Planning', 'In progress', 'Paused', 'Completed', 'Dropped'].entries()) {
    const html = tracked({ statusCode, status: 'Wrong', score: 8.5, rating: 99 });
    assert.match(html, /class="ml-tracking ml-section"/);
    assert.match(html, /Your tracking · Yamtrack/);
    assert.ok(html.includes(`>${label}</span>`));
    assert.match(html, /Personal score/);
    assert.match(html, /8.5\/10/);
    assert.doesNotMatch(html, /99|Wrong|<script|style=|<button|<input|<form/);
  }
  assert.match(tracked({ status: 'Paused' }), />Paused<\/span>/);
  for (const status of [null, 8, '8', '<svg>', {}, 'toString']) assert.match(tracked({ status }), />Unknown<\/span>/);
});

test('progress is semantic, finite-only and clamped without invented percentages', () => {
  for (const [progress, expected] of [[5, 5], [-2, 0], [20, 10], [0, 0], [2.5, 2.5]]) {
    const html = tracked({ progress, totalProgress: 10 });
    assert.ok(html.includes(`<progress max="10" value="${expected}"`));
  }
  for (const totalProgress of [null, undefined, 0, -1, NaN, Infinity, '10', {}, false]) {
    const html = tracked({ progress: 5, totalProgress });
    assert.match(html, /Progress: 5/);
    assert.doesNotMatch(html, /<progress|%|NaN|Infinity/);
  }
  for (const progress of [null, undefined, NaN, Infinity, -Infinity, '5', {}, false, '<img>']) {
    assert.doesNotMatch(tracked({ progress, totalProgress: 10 }), /<progress|Progress:/);
  }
});

test('personal scores accept zero and reject malformed or out-of-range values', () => {
  assert.match(tracked({ score: 0 }), /0\/10/);
  assert.match(tracked({ score: 10 }), /10\/10/);
  for (const score of [null, undefined, NaN, Infinity, -1, 11, '8', {}, false]) {
    assert.doesNotMatch(tracked({ score }), /Personal score|\/10/);
  }
});

test('dates are readable en-GB UTC and malformed dates are omitted', () => {
  const html = tracked({ startedAt: '2024-01-02', finishedAt: '2024-02-01T00:30:00+02:00', progressedAt: '2024-02-02T12:00:00Z' });
  for (const text of ['Started', '2 Jan 2024', 'Finished', '31 Jan 2024', 'Last progressed', '2 Feb 2024']) assert.ok(html.includes(text), text);
  for (const value of ['', 'bad', '2024-02-30', '2024-13-01', '2024-01-01T99:00:00Z', 0, {}, null, '<script>']) {
    assert.doesNotMatch(tracked({ startedAt: value, finishedAt: value, progressedAt: value }), /<dt>|Invalid Date/);
  }
});

test('viewing records and tracking edits have separate native timelines without watch claims', () => {
  const html = tracked({ consumptionCount: 3, historyUnavailable: true,
    history: [null, { status: 'Completed', score: 7, progress: 12, startedAt: '2023-01-01' }],
    changes: [{ timestamp: '2024-01-02', fields: [
      { field: 'status', label: 'Watched!', oldValue: 0, newValue: 3 },
      { field: 'progress', oldValue: 1, newValue: 2 },
      { field: 'score', oldValue: 5, newValue: 8 },
      { field: 'start_date', oldValue: null, newValue: '2024-01-01' },
      { field: 'end_date', oldValue: '2024-01-01', newValue: '2024-01-02' },
      { field: 'notes', oldValue: 'PRIVATE', newValue: 'SECRET' },
    ] }],
  });
  for (const text of ['<details', '<summary>Tracking history', 'Viewing records: 3', 'Viewing records</h4>', 'Tracking changes</h4>', 'ml-tracking-timeline', 'Planning → Completed', 'Progress: 1 → 2', 'Personal score: 5/10 → 8/10', 'Unknown → 1 Jan 2024', 'Some tracking history is unavailable']) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /watched|rewatch|PRIVATE|SECRET|Watched!/i);
  for (const consumptionCount of [0, 1, -1, '3', Infinity, 2.5]) assert.doesNotMatch(tracked({ consumptionCount }), /Viewing records:/);
  assert.doesNotMatch(tracked(), /<details/);
  assert.doesNotMatch(tracked({ history: {}, changes: 'bad' }), /<details/);
});

test('URLs require http(s), no credentials, and safe escaped link attributes', () => {
  for (const href of ['javascript:alert(1)', 'data:text/html,bad', '//evil.test', '/local', 'https://user:pass@evil.test', 'https://user@evil.test', 'https://ok.test/\n', 'https://ok.test/\\evil', '', null, {}, 'https://']) {
    assert.doesNotMatch(tracked({ href }), /<a\b/, String(href));
  }
  for (const href of ['http://yamtrack.test/', 'https://yamtrack.test/?x="<&y=\'']) {
    const html = tracked({ href });
    assert.match(html, /target="_blank" rel="noopener noreferrer"/);
    assert.match(html, /Open in Yamtrack/);
    assert.doesNotMatch(html, /href="[^"]*"</);
  }
  assert.match(tracked({ href: 'https://yamtrack.test/?a=1&b="x"' }), /a=1&amp;b=&quot;x&quot;/);
});

test('arbitrary hostile fields and notes never become executable HTML or private content', () => {
  const attack = '<img src=x onerror="alert(1)"><script>bad</script>&\'';
  const html = tracked({ status: attack, statusCode: attack, progress: attack, score: attack, notes: 'PRIVATE',
    history: [{ status: attack, score: attack, progress: attack, notes: 'PRIVATE', startedAt: attack }],
    changes: [{ timestamp: attack, notes: 'PRIVATE', fields: [
      { field: 'status', label: attack, oldValue: attack, newValue: 4 },
      { field: 'notes', oldValue: 'PRIVATE', newValue: attack },
      { field: '__proto__', newValue: attack },
      { field: 'constructor', newValue: attack },
    ] }],
  });
  assert.match(html, /Unknown → Dropped/);
  assert.doesNotMatch(html, /<script|<img|\son\w+=|PRIVATE|style=|javascript:/i);
  const unavailable = renderTracking({ unavailable: true, reason: attack });
  assert.match(unavailable, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.match(unavailable, /&amp;&#39;/);
  assert.doesNotMatch(unavailable, /<img|<script/);
});
