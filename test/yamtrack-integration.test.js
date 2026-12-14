import test from 'node:test';
import assert from 'node:assert/strict';
import { slot } from '../plugins/media-library/index.js';

const config = { seerrUrl: 'https://seerr.test', seerrKey: 'secret-seerr', searchAll: true, yamtrackEnabled: true, yamtrackUrl: 'https://yamtrack.test', yamtrackToken: 'secret-tracker' };
function transport({ enabled = true, fail = false, person = false } = {}) {
  const calls = [];
  return { calls, fetch: async (url, options) => {
    calls.push(url);
    let body;
    if (url.startsWith('https://yamtrack.test')) {
      assert.equal(options.headers.Authorization, 'Bearer secret-tracker');
      assert.ok(enabled, 'disabled integration must not make requests');
      if (fail) return { ok: false, status: 401 };
      if (url.includes('/history/')) body = { results: [] };
      else if (url.includes('/changes_history/')) body = { results: [] };
      else body = { tracked: true, max_progress: 20, consumptions_number: 1, consumptions: [{ status: 1, progress: 5, score: 8, notes: 'private note' }] };
    } else if (url.includes('/search?')) body = { results: [{ id: 123, media_type: person ? 'person' : 'tv', name: 'Example' }] };
    else if (url.includes('/ratings')) body = {};
    else if (url.includes('/combined_credits')) body = { cast: [] };
    else body = { id: 123, name: 'Example', overview: 'Catalogue overview', biography: 'Actor biography' };
    return { ok: true, json: async () => body };
  } };
}
test('optional Yamtrack enriches the featured profile without leaking credentials or notes', async () => {
  slot.configure(config);
  const mock = transport();
  const result = await slot.execute('Example series', { fetch: mock.fetch });
  assert.match(result.html, /Your tracking/);
  assert.match(result.html, /In progress/);
  assert.match(result.html, /5 \/ 20/);
  assert.match(result.html, /Catalogue overview/);
  assert.ok(mock.calls.some((url) => url.includes('/api/v1/media/tv/tmdb/123/')));
  for (const secret of ['secret-tracker', 'secret-seerr', 'private note']) assert.ok(!result.html.includes(secret));
});
test('Yamtrack failure keeps the Seerr profile and does not claim untracked', async () => {
  slot.configure(config);
  const mock = transport({ fail: true });
  const result = await slot.execute('Example series', { fetch: mock.fetch });
  assert.match(result.html, /Catalogue overview/);
  assert.match(result.html, /Yamtrack tracking unavailable: HTTP 401/);
  assert.ok(!result.html.includes('Not tracked'));
});
test('disabled Yamtrack makes no tracking requests even with stored credentials', async () => {
  slot.configure({ ...config, yamtrackEnabled: false });
  const mock = transport({ enabled: false });
  const result = await slot.execute('Example series', { fetch: mock.fetch });
  assert.ok(!result.html.includes('Yamtrack'));
});
test('person profiles never request a Yamtrack person record', async () => {
  slot.configure(config);
  const mock = transport({ person: true, enabled: false });
  const result = await slot.execute('Example actor', { fetch: mock.fetch });
  assert.match(result.html, /Actor biography/);
  assert.ok(!mock.calls.some((url) => url.startsWith('https://yamtrack.test')));
});
test('Yamtrack settings warn about the development API and retain the optional toggle', () => {
  const field = slot.settingsSchema.find((entry) => entry.key === 'yamtrackEnabled');
  assert.equal(field.type, 'toggle');
  assert.equal(field.default, 'false');
  assert.match(field.description, /still in development/);
  assert.match(field.description, /v0\.26\.3 does not include/);
  assert.ok(field.description.includes('https://github.com/FuzzyGrim/Yamtrack/issues/488'));
});

test('Yamtrack settings are optional and token is secret', () => {
  for (const key of ['yamtrackUrl', 'yamtrackToken', 'yamtrackEnabled']) assert.ok(!slot.settingsSchema.find((field) => field.key === key).required);
  assert.equal(slot.settingsSchema.find((field) => field.key === 'yamtrackToken').secret, true);
});
