import test from 'node:test';
import assert from 'node:assert/strict';
import { createClients, MediaLibraryError, failureReason } from '../plugins/media-library/api.js';

const settings = {
  jellyfinUrl: 'https://jellyfin.example/proxy/jellyfin/',
  jellyfinKey: 'secret-jellyfin',
  seerrUrl: 'https://seerr.example/proxy/seerr',
  seerrKey: 'secret-seerr',
};

function mock(responses) {
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url: new URL(url), options });
    const response = responses.shift();
    if (response instanceof Error) throw response;
    return { ok: true, json: async () => response };
  };
  return { calls, fetch };
}

function checkRequest(call, service) {
  assert.equal(call.options.method, 'GET');
  assert.equal(call.options.redirect, 'error');
  assert.ok(call.options.signal instanceof AbortSignal);
  assert.equal(call.options.signal.aborted, false);
  assert.deepEqual(call.options.headers, service === 'jellyfin'
    ? { Authorization: `MediaBrowser Client="degoog", Device="Server", DeviceId="degoog-media-library", Version="0.1.0", Token="${settings.jellyfinKey}"` }
    : { 'X-Api-Key': settings.seerrKey });
  assert.ok(!call.url.href.includes('secret-'));
}

test('Jellyfin endpoints, parameters, mapping and encoded links', async () => {
  const { calls, fetch } = mock([{ Items: [
    { Id: 'id &/x', Type: 'Movie', Name: 'Film', Overview: 'Synopsis',
      ProductionYear: 2024, CommunityRating: 8.2, ProviderIds: { Tmdb: '42' },
      People: [{ Name: 'Actor', Role: 'Hero' }], ImageTags: { Primary: 'private' } },
    { Id: '2', Type: 'Series', Name: 'Show' },
    { Id: '4', Type: 'Episode' },
  ] }, { Items: [{ Id: '3', Name: 'Actor', Overview: 'Biography', ProviderIds: { Tmdb: '99' } }] }]);
  const result = await createClients(settings, fetch).searchJellyfin('a & b');
  assert.equal(calls[0].url.pathname, '/proxy/jellyfin/Items');
  assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), {
    SearchTerm: 'a & b', Recursive: 'true', IncludeItemTypes: 'Movie,Series',
    Fields: 'Overview,ProviderIds,People', Limit: '12',
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url.pathname, '/proxy/jellyfin/Persons');
  assert.deepEqual(Object.fromEntries(calls[1].url.searchParams), {
    SearchTerm: 'a & b', Fields: 'Overview,ProviderIds', Limit: '6',
  });
  calls.forEach((call) => checkRequest(call, 'jellyfin'));
  assert.deepEqual(result[0], {
    source: 'jellyfin', id: 'id &/x', type: 'movie', title: 'Film', overview: 'Synopsis',
    year: 2024, rating: 8.2, href: 'https://jellyfin.example/proxy/jellyfin/web/#/details?id=id%20%26%2Fx',
    providerIds: { Tmdb: '42' }, cast: [{ name: 'Actor', role: 'Hero' }],
    status: 'In your library',
  });
  assert.deepEqual(result.map((item) => item.type), ['movie', 'tv', 'person']);
  assert.equal(result[1].year, null);
  assert.deepEqual(result[1].cast, []);
  assert.equal(result[2].overview, 'Biography');
  assert.deepEqual(result[2].providerIds, { Tmdb: '99' });
  assert.equal(result[2].status, 'In your library');
  assert.ok(!JSON.stringify(result).includes('private'));
});

test('Jellyfin optional user route encodes the user as one segment', async () => {
  const { calls, fetch } = mock([{ Items: [] }, { Items: [] }]);
  await createClients({ ...settings, jellyfinUserId: 'user /?#' }, fetch).searchJellyfin('x');
  assert.equal(calls[0].url.pathname, '/proxy/jellyfin/Users/user%20%2F%3F%23/Items');
  assert.equal(calls[0].url.searchParams.has('UserId'), false);
  assert.equal(calls[1].url.pathname, '/proxy/jellyfin/Persons');
  assert.deepEqual(Object.fromEntries(calls[1].url.searchParams), {
    SearchTerm: 'x', Fields: 'Overview,ProviderIds', Limit: '6', UserId: 'user /?#',
  });
});

test('Jellyfin Items and Persons start concurrently and retain their separate limits', async () => {
  const pending = [];
  const fetch = () => new Promise((resolve) => {
    pending.push((Items) => resolve({ ok: true, json: async () => ({ Items }) }));
  });
  const promise = createClients(settings, fetch).searchJellyfin('x');
  assert.equal(pending.length, 2, 'both requests start before either completes');
  pending[1](Array.from({ length: 8 }, (_, i) => ({ Id: `p${i}`, Type: i ? 'Person' : undefined })));
  pending[0](Array.from({ length: 15 }, (_, i) => ({ Id: `m${i}`, Type: 'Movie' })));
  const result = await promise;
  assert.equal(result.length, 18);
  assert.equal(result.filter((item) => item.type === 'movie').length, 12);
  assert.equal(result.filter((item) => item.type === 'person').length, 6);
});

test('Jellyfin sanitizes failure of either parallel request', async () => {
  for (const failedPath of ['/Items', '/Persons']) {
    const fetch = async (url) => {
      if (new URL(url).pathname.endsWith(failedPath)) throw new Error('secret-jellyfin');
      return { ok: true, json: async () => ({ Items: [] }) };
    };
    await assert.rejects(createClients(settings, fetch).searchJellyfin('x'), {
      message: 'Network, TLS or redirect failure',
    });
  }
});

test('Seerr search maps relevant types, dates, ratings, links and all statuses', async () => {
  const { calls, fetch } = mock([{ results: [
    ...[1, 2, 3, 4, 5].map((status) => ({
      id: status, media_type: 'movie', title: `Film ${status}`, overview: 'Story',
      release_date: '2023-02-01', vote_average: 7, mediaInfo: { status },
      poster_path: '/private-image',
    })),
    { id: 6, media_type: 'tv', name: 'Show', first_air_date: '2022-01-02' },
    { id: 7, media_type: 'person', name: 'Actor' },
    { id: 8, media_type: 'collection' },
  ] }]);
  const result = await createClients(settings, fetch).searchSeerr('space & time');
  checkRequest(calls[0], 'seerr');
  assert.equal(calls[0].url.pathname, '/proxy/seerr/api/v1/search');
  assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), { query: 'space & time', page: '1' });
  assert.deepEqual(result.slice(0, 5).map((item) => item.status), [
    'Unknown', 'Requested', 'Processing', 'Partially available', 'Available',
  ]);
  assert.deepEqual(result[0], {
    source: 'seerr', id: '1', type: 'movie', title: 'Film 1', overview: 'Story',
    year: 2023, rating: 7, href: 'https://seerr.example/proxy/seerr/movie/1',
    providerIds: { Tmdb: '1' }, cast: [], status: 'Unknown',
  });
  assert.equal(result.length, 7);
  assert.equal(result[5].href, 'https://seerr.example/proxy/seerr/tv/6');
  assert.equal(result[5].year, 2022);
  assert.equal(result[6].href, 'https://seerr.example/proxy/seerr/person/7');
  assert.ok(!JSON.stringify(result).includes('private-image'));
});

test('person fetches details and combined credits concurrently, deduplicates and caps credits', async () => {
  const calls = [];
  const pending = [];
  const fetch = (url, options) => {
    calls.push({ url: new URL(url), options });
    return new Promise((resolve) => pending.push((data) => resolve({ ok: true, json: async () => data })));
  };
  const promise = createClients(settings, fetch).personSeerr(42);
  assert.equal(calls.length, 2, 'both requests start before either completes');
  assert.deepEqual(calls.map((call) => call.url.pathname), [
    '/proxy/seerr/api/v1/person/42', '/proxy/seerr/api/v1/person/42/combined_credits',
  ]);
  calls.forEach((call) => checkRequest(call, 'seerr'));
  pending[0]({ id: 42, name: 'Person', biography: 'Biography', profile_path: '/secret' });
  pending[1]({ cast: [
    { id: 1, media_type: 'movie', title: 'Movie' },
    { id: 1, media_type: 'movie', title: 'Duplicate' },
    { id: 2, media_type: 'tv', name: 'Show' },
    { id: 3, media_type: 'person' },
  ], crew: Array.from({ length: 20 }, (_, i) => ({ id: i + 10, media_type: 'movie', title: 'Credit' })) });
  const person = await promise;
  assert.equal(person.type, 'person');
  assert.equal(person.overview, 'Biography');
  assert.equal(person.providerIds.Tmdb, '42');
  assert.equal(person.credits.length, 12);
  assert.deepEqual(person.credits.slice(0, 2).map((item) => item.type), ['movie', 'tv']);
  assert.ok(!JSON.stringify(person).includes('/secret'));
});

test('missing configuration pairs disable requests', async () => {
  for (const config of [{}, { jellyfinUrl: settings.jellyfinUrl, seerrKey: 'key' },
    { jellyfinKey: 'key', seerrUrl: settings.seerrUrl }]) {
    const clients = createClients(config, () => assert.fail('must not fetch'));
    assert.deepEqual(await clients.searchJellyfin('x'), []);
    assert.deepEqual(await clients.searchSeerr('x'), []);
    assert.equal(await clients.personSeerr(1), null);
  }
});

test('base URLs reject invalid protocols, credentials, query and fragments without leaking config', () => {
  for (const prefix of ['jellyfin', 'seerr']) {
    for (const url of ['not-a-url-secret', 'ftp://host/secret', 'https://user:secret@host/',
      'https://host/?key=secret', 'https://host/#secret', 'https://host/?', 'https://host/#', 42]) {
      assert.throws(() => createClients({ [`${prefix}Url`]: url }), {
        message: `Invalid ${prefix} configuration`,
      });
    }
  }
  assert.throws(() => createClients(null), { message: 'Invalid configuration' });
  assert.throws(() => createClients({ seerrKey: {} }), { message: 'Invalid seerr configuration' });
});

test('HTTP base URLs are supported and subpaths survive without a trailing slash', async () => {
  const { calls, fetch } = mock([{ results: [] }]);
  await createClients({ seerrUrl: 'http://localhost:5055/a/b', seerrKey: 'key' }, fetch).searchSeerr('x');
  assert.equal(calls[0].url.origin, 'http://localhost:5055');
  assert.equal(calls[0].url.pathname, '/a/b/api/v1/search');
});

test('network, abort, redirect, HTTP and JSON failures are sanitized', async () => {
  const failures = [
    [async () => { throw new Error('secret-seerr secret-jellyfin https://user:password@host'); }, 'Network, TLS or redirect failure'],
    [async () => { throw new DOMException('secret-seerr', 'TimeoutError'); }, 'Request timed out'],
    [async () => { throw new TypeError('redirect secret-jellyfin'); }, 'Network, TLS or redirect failure'],
    ...[302, 401, 403, 404, 500].map((status) => [async () => ({ ok: false, status }), `HTTP ${status}`]),
    [async () => ({ ok: true, json: async () => { throw new SyntaxError('secret-seerr'); } }), 'Invalid JSON response'],
    [async () => { throw new Error('Outgoing host not allowed: https://user:secret-seerr@host'); }, 'Blocked by outgoing host policy'],
    [async () => { throw { message: 'secret-seerr', status: 401, reason: 'secret-seerr', name: 'MediaLibraryError' }; }, 'Network, TLS or redirect failure'],
    [async () => { throw new Error('prefix Outgoing host not allowed: secret-seerr'); }, 'Network, TLS or redirect failure'],
    [async () => { throw new Error('secret-seerr', { cause: { code: 'ETIMEDOUT', message: 'secret-seerr' } }); }, 'Request timed out'],
    [async () => { throw null; }, 'Network, TLS or redirect failure'],
  ];
  for (const [fetch, expected] of failures) {
    const clients = createClients(settings, fetch);
    for (const [service, invoke] of [
      ['jellyfin', () => clients.searchJellyfin('x')],
      ['seerr', () => clients.searchSeerr('x')],
      ['seerr', () => clients.personSeerr(1)],
    ]) {
      await assert.rejects(invoke, (error) => {
        assert.ok(error instanceof MediaLibraryError);
                assert.equal(error.message, expected);
                assert.equal(failureReason(error), expected);
        assert.equal(error.cause, undefined);
        assert.ok(!error.stack.includes('secret-'));
        return true;
      });
    }
  }
});

test('every request uses a four-second AbortSignal timeout', async () => {
  const original = AbortSignal.timeout;
  const durations = [];
  AbortSignal.timeout = (milliseconds) => {
    durations.push(milliseconds);
    return new AbortController().signal;
  };
  try {
    const { fetch } = mock([{ Items: [] }, { Items: [] }, { results: [] }, { id: 1 }, { cast: [] }]);
    const clients = createClients(settings, fetch);
    await clients.searchJellyfin('x');
    await clients.searchSeerr('x');
    await clients.personSeerr(1);
    assert.deepEqual(durations, [4000, 4000, 4000, 4000, 4000]);
  } finally {
    AbortSignal.timeout = original;
  }
});
