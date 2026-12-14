import test from 'node:test';
import assert from 'node:assert/strict';
import { createYamtrackClient, YamtrackError } from '../plugins/media-library/yamtrack.js';

const settings = { yamtrackUrl: ' https://yam.example/proxy/yam/ ', yamtrackToken: ' private-token ' };
// Shapes from pinned src/api/serializers.py: CompleteMediaSerializer,
// HistorySerializer and PaginatedChangesHistoryResponseSerializer.
const watch = (status = 3, progressed_at = '2026-01-02T00:00:00Z') => ({
  consumption_id: 1, created: '2025-01-01T00:00:00Z', status, progressed_at,
  progress: 1, score: 8.5, start_date: null, end_date: progressed_at, notes: 'PRIVATE NOTES',
});
const detail = (consumptions = [watch()]) => ({
  tracked: true, max_progress: 12, consumptions_number: consumptions.length,
  consumptions, score: 2, title: 'Provider title',
});
function mock(responses) {
  const calls = [];
  return { calls, fetch: async (url, options) => {
    calls.push({ url, options });
    const value = responses.shift();
    if (value instanceof Error) throw value;
    if (typeof value === 'function') return value(url, options);
    return { ok: true, json: async () => value };
  } };
}
const page = (results = []) => ({ pagination: { next: 'https://evil.example' }, results });

test('verified endpoints, Bearer header, subpath, request policy and personal fields', async () => {
  const m = mock([detail(), page([watch()]), page()]);
  const result = await createYamtrackClient(settings, m.fetch).profile('tv', 42);
  assert.deepEqual(m.calls.map((c) => c.url), [
    'https://yam.example/proxy/yam/api/v1/media/tv/tmdb/42/',
    'https://yam.example/proxy/yam/api/v1/media/tv/tmdb/42/history/?limit=6',
    'https://yam.example/proxy/yam/api/v1/media/tv/tmdb/42/changes_history/?limit=8',
  ]);
  for (const { url, options } of m.calls) {
    assert.equal(url.includes('private-token'), false);
    assert.deepEqual(options.headers, { Authorization: 'Bearer private-token' });
    assert.equal(options.redirect, 'error');
    assert.equal(options.method, 'GET');
    assert.ok(options.signal instanceof AbortSignal);
  }
  assert.deepEqual(result, {
    tracked: true, status: 'Completed', statusCode: 3, progress: 1, totalProgress: 12,
    score: 8.5, startedAt: null, finishedAt: '2026-01-02T00:00:00Z',
    progressedAt: '2026-01-02T00:00:00Z', consumptionCount: 1,
    history: [{ status: 'Completed', score: 8.5, progress: 1, startedAt: null,
      finishedAt: '2026-01-02T00:00:00Z', progressedAt: '2026-01-02T00:00:00Z' }],
    changes: [], historyUnavailable: false, href: 'https://yam.example/proxy/yam/',
  });
});

test('disabled pairs and invalid identifiers never fetch', async () => {
  const fetch = () => { throw new Error('must not fetch'); };
  for (const config of [{}, { yamtrackUrl: settings.yamtrackUrl }, { yamtrackToken: 'token' }]) {
    assert.equal(await createYamtrackClient(config, fetch).profile('movie', 1), null);
  }
  for (const [type, id] of [['person', 1], ['movie', '../1'], ['tv', 0], ['tv', Infinity],
    ['tv', {}], ['movie', '1?token=x'], ['movie', 1.5], ['tv', Number.MAX_SAFE_INTEGER + 1]]) {
    assert.equal(await createYamtrackClient(settings, fetch).profile(type, id), null);
  }
});

test('invalid configuration is sanitized', () => {
  for (const url of ['ftp://yam.example', 'https://user:secret@yam.example',
    'https://yam.example/?', 'https://yam.example/#', 'not a URL']) {
    assert.throws(() => createYamtrackClient({ ...settings, yamtrackUrl: url }),
      (e) => e instanceof YamtrackError && e.kind === 'invalidconfig' && !e.message.includes(url));
  }
  assert.throws(() => createYamtrackClient({ ...settings, yamtrackToken: 'a\nb' }), YamtrackError);
});

test('untracked detail skips histories and ignores provider score', async () => {
  const m = mock([{ tracked: false, score: 9, max_progress: 1 }]);
  const result = await createYamtrackClient(settings, m.fetch).profile('movie', '42');
  assert.equal(m.calls.length, 1);
  assert.equal(result.tracked, false);
  assert.equal(result.status, 'Untracked');
  assert.equal(result.score, null);
  assert.deepEqual(result.history, []);
});

test('404 and auth errors are HTTP errors, not untracked; JSON and network failures are safe', async () => {
  for (const code of [404, 401, 403, 500]) {
    const m = mock([() => ({ ok: false, status: code })]);
    await assert.rejects(createYamtrackClient(settings, m.fetch).profile('movie', 1),
      (e) => e.kind === 'http' && e.status === code && e.message === `HTTP ${code}`);
  }
  for (const [response, kind] of [
    [new Error('https://secret/private-token'), 'network'],
    [() => ({ ok: true, json: async () => { throw new SyntaxError('private-token'); } }), 'json'],
    [null, 'json'], [{ tracked: 'true' }, 'json'], [{ tracked: true }, 'json'],
  ]) {
    await assert.rejects(createYamtrackClient(settings, mock([response]).fetch).profile('movie', 1),
      (e) => e instanceof YamtrackError && e.kind === kind && !String(e.stack).includes('private-token'));
  }
});

test('latest consumption uses timestamps, histories are sorted and bounded, notes stay private', async () => {
  const records = Array.from({ length: 10 }, (_, i) => watch(i % 5, `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00Z`));
  const edits = records.map((r) => ({ timestamp: r.progressed_at, changes: [
    { field: 'notes', old_value: 'PRIVATE NOTES', new_value: 'SECRET' },
    { field: 'unknown', new_value: { secret: 'SECRET' } },
    { field: 'status', old_value: 0, new_value: 3 },
    { field: 'score', old_value: { secret: 'SECRET' }, new_value: 8 },
  ] }));
  const m = mock([detail(records), page(records), page(edits)]);
  const result = await createYamtrackClient(settings, m.fetch).profile('movie', 1);
  assert.equal(result.status, 'Dropped');
  assert.equal(result.history.length, 6);
  assert.equal(result.history[0].progressedAt, records[9].progressed_at);
  assert.equal(result.changes.length, 8);
  assert.deepEqual(result.changes[0].fields, [
    { field: 'status', label: 'Status', oldValue: 'Planning', newValue: 'Completed' },
    { field: 'score', label: 'Score', oldValue: null, newValue: 8 },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /notes|SECRET|PRIVATE|unknown/);
});

test('created timestamp fallback; failed histories preserve personal state', async () => {
  const old = { ...watch(0, null), created: '2024-01-01T00:00:00Z' };
  const latest = { ...watch(1, null), created: '2026-01-01T00:00:00Z' };
  const m = mock([detail([old, latest]), new Error('secret'), { results: null }]);
  const result = await createYamtrackClient(settings, m.fetch).profile('tv', 1);
  assert.equal(result.status, 'In progress');
  assert.equal(result.historyUnavailable, true);
  assert.equal(result.history[0].status, 'In progress');
});

test('both histories start concurrently and one failing does not discard the other', async () => {
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  const m = mock([detail(), async () => { await waiting; throw new Error(); },
    () => { release(); return { ok: true, json: async () => page([{ timestamp: '2026-01-01T00:00:00Z',
      changes: [{ field: 'progress', old_value: 0, new_value: 1 }] }]) }; }]);
  const result = await createYamtrackClient(settings, m.fetch).profile('tv', 1);
  assert.equal(result.historyUnavailable, true);
  assert.equal(result.changes.length, 1);
});

test('numeric and date normalization rejects unbounded or raw values', async () => {
  const bad = { ...watch(99), score: Infinity, progress: -1, start_date: 'PRIVATE NOTES',
    end_date: {}, progressed_at: null };
  const m = mock([{ ...detail([bad]), max_progress: 1e100, consumptions_number: -1 }, page([bad]), page()]);
  const result = await createYamtrackClient(settings, m.fetch).profile('tv', 1);
  for (const field of ['statusCode', 'score', 'progress', 'totalProgress', 'consumptionCount', 'startedAt', 'finishedAt']) {
    assert.equal(result[field], null);
  }
  assert.equal(result.status, 'Unknown');
});

test('no global cache or shared credentials', async () => {
  const m = mock([detail(), page(), page(), { tracked: false }]);
  await createYamtrackClient(settings, m.fetch).profile('movie', 1);
  const result = await createYamtrackClient({ ...settings, yamtrackToken: 'other' }, m.fetch).profile('movie', 1);
  assert.equal(result.tracked, false);
  assert.equal(m.calls[3].options.headers.Authorization, 'Bearer other');
});

test('four second deadline bounds non-cooperative detail and history fetches', async () => {
  const hanging = () => new Promise(() => {});
  await assert.rejects(createYamtrackClient(settings, hanging).profile('tv', 1),
    (e) => e.kind === 'timeout');
  const m = mock([detail(), hanging, hanging]);
  const result = await createYamtrackClient(settings, m.fetch).profile('movie', 1);
  assert.equal(result.status, 'Completed');
  assert.equal(result.historyUnavailable, true);
  assert.equal(m.calls[0].options.signal.aborted, true);
});
