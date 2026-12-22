import test from 'node:test';
import assert from 'node:assert/strict';
import { slot, routes, mergeResults, renderCard, rankResults } from '../plugins/media-library/index.js';

test('defaults to native full-width placement and exposes alternative positions', () => {
  assert.equal(slot.position, 'full-width-above-results');
  assert.deepEqual(slot.slotPositions, ['full-width-above-results', 'at-a-glance', 'knowledge-panel', 'above-results']);
});

test('settings require Seerr credentials but leave Jellyfin optional', () => {
  for (const key of ['seerrUrl', 'seerrKey']) {
    assert.equal(slot.settingsSchema.find((field) => field.key === key).required, true);
  }
  for (const key of ['jellyfinUrl', 'jellyfinKey', 'jellyfinUserId']) {
    assert.ok(!slot.settingsSchema.find((field) => field.key === key).required);
  }
  assert.equal(slot.settingsSchema.find((field) => field.key === 'wikidataPhysicalStats').default, 'false');
  const searchAll = slot.settingsSchema.find((field) => field.key === 'searchAll');
  assert.equal(searchAll.type, 'toggle');
  assert.equal(searchAll.default, 'false');
});

test('Wikidata stats route validates TMDb IDs and returns optional lookup results', async () => {
  const route = routes.find((entry) => entry.path === '/wikidata-physical-stats');
  assert.equal(route.rateLimit, true);
  await slot.init({ fetch: async () => ({ ok: true, json: async () => ({ results: { bindings: [] } }) }) });
  const invalid = await route.handler(new Request('https://degoog.test/api/plugin/x/wikidata-physical-stats?tmdbId=../42'));
  assert.equal(invalid.status, 400);
  const valid = await route.handler(new Request('https://degoog.test/api/plugin/x/wikidata-physical-stats?tmdbId=42'));
  assert.deepEqual(await valid.json(), { stats: null });
});

test('merges by TMDb id and type, never by title', () => {
  const library = [{ type: 'movie', title: 'Same', providerIds: { tmdb: 42 }, href: 'https://j.test' }];
  const catalogue = [{ type: 'movie', title: 'Same', providerIds: { Tmdb: '42' }, href: 'https://s.test' }, { type: 'tv', title: 'Same', providerIds: { Tmdb: '42' } }];
  const merged = mergeResults(library, catalogue);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].seerrHref, 'https://s.test');
  assert.equal(library[0].seerrHref, undefined);
});
test('escapes metadata and rejects unsafe link protocols', () => {
  const html = renderCard({ type: 'movie', title: '<script>', overview: '<img onerror=x>', href: 'javascript:alert(1)', cast: [{ name: '<b>', role: '"evil"' }] });
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('javascript:'));
  assert.ok(html.includes('&lt;b&gt;'));
});
test('exact catalogue matches outrank library sequels and person intent is honored', () => {
  const items = [
    { type: 'movie', title: 'Alien: Covenant', source: 'jellyfin' },
    { type: 'movie', title: 'Alien', source: 'seerr' },
  ];
  assert.equal(rankResults(items, 'Alien', 'Alien movie')[0].title, 'Alien');
  assert.equal(rankResults([{ type: 'movie', title: 'Adam Sandler' }, { type: 'person', title: 'Adam Sandler' }], 'Adam Sandler', 'Adam Sandler actor')[0].type, 'person');
});
test('enriches merged library movies with Seerr profile and preserves watch link', async () => {
  slot.configure({ searchAll: true, jellyfinUrl: 'https://j.test', jellyfinKey: 'secret-j', seerrUrl: 'https://s.test', seerrKey: 'secret-s' });
  const urls = [];
  const output = await slot.execute('Alien movie', { fetch: async (url) => {
    urls.push(url);
    let body;
    if (url.includes('/Persons')) body = { Items: [] };
    else if (url.startsWith('https://j.test')) body = { Items: [{ Id: 'local', Type: 'Movie', Name: 'Alien', ProviderIds: { Tmdb: '348' } }] };
    else if (url.includes('/search')) body = { results: [{ id: 348, media_type: 'movie', title: 'Alien' }] };
    else body = { id: 348, title: 'Alien', overview: 'Full profile overview', posterPath: '/alien.jpg', runtime: 117, genres: [{ name: 'Horror' }], credits: { cast: [{ id: 1, name: 'Sigourney Weaver', character: 'Ripley', profilePath: '/sigourney.jpg' }] } };
    return { ok: true, json: async () => body };
  } });
  assert.ok(urls.some((url) => url.endsWith('/api/v1/movie/348')));
  assert.match(output.html, /Full profile overview/);
  assert.match(output.html, /Open in Jellyfin/);
  assert.match(output.html, /Open in Seerr/);
  assert.match(output.html, /Sigourney Weaver/);
  assert.match(output.html, /image\.tmdb\.org/);
  assert.ok(!output.html.includes('secret-'));
});
test('ordinary queries do not contact servers by default', async () => {
  slot.configure({});
  assert.deepEqual(await slot.execute('weather tomorrow', { fetch() { throw new Error('must not fetch'); } }), { title: '', html: '' });
});
test('one unavailable server does not hide the other results or expose keys', async () => {
  slot.configure({ searchAll: true, jellyfinUrl: 'https://j.test', jellyfinKey: 'secret-j', seerrUrl: 'https://s.test', seerrKey: 'secret-s' });
  const output = await slot.execute('Alien', { fetch: async (url) => {
    if (url.startsWith('https://j.test')) throw new Error('secret-j');
    return { ok: true, json: async () => ({ results: [{ id: 348, media_type: 'movie', title: 'Alien', overview: 'In space', mediaInfo: { status: 5 } }] }) };
  } });
  assert.match(output.html, /Alien/);
  assert.match(output.html, /Jellyfin unavailable/);
  assert.ok(!output.html.includes('secret-'));
});
test('wrapper replacement preserves dollar sequences in content', async () => {
  slot.configure({ searchAll: true, seerrUrl: 'https://s.test', seerrKey: 'secret' });
  const output = await slot.execute('movie', { fetch: async () => ({ ok: true, json: async () => ({ results: [{ id: 1, media_type: 'movie', title: '$& movie' }] }) }) });
  assert.match(output.html, /\$&amp; movie/);
});
