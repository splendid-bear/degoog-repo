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

test('Seerr search percent-encodes spaces and reserved characters exactly once', async () => {
  for (const query of ['the matrix', 'Adam Sandler', 'space & time', 'A+B / 100% #?', 'Amélie']) {
    const { calls, fetch } = mock([{ results: [] }]);
    await createClients(settings, fetch).searchSeerr(query);
    assert.equal(calls[0].url.search, `?query=${encodeURIComponent(query)}&page=1`);
    assert.equal(calls[0].url.searchParams.get('query'), query);
    assert.ok(!calls[0].url.search.includes('+'));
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
    'Not available in library', 'Requested', 'Processing', 'Partially available', 'Available',
  ]);
  assert.deepEqual(result[0], {
    source: 'seerr', id: '1', type: 'movie', title: 'Film 1', overview: 'Story',
    year: 2023, rating: 7, href: 'https://seerr.example/proxy/seerr/movie/1',
    providerIds: { Tmdb: '1' }, cast: [], status: 'Not available in library',
        posterPath: '/private-image', backdropPath: '', department: '', popularity: null, knownFor: [],
  });
  assert.equal(result.length, 7);
  assert.equal(result[5].href, 'https://seerr.example/proxy/seerr/tv/6');
  assert.equal(result[5].year, 2022);
    assert.equal(result[5].status, 'Not available in library');
  assert.equal(result[6].href, 'https://seerr.example/proxy/seerr/person/7');
  assert.equal(result[0].posterPath, '/private-image');
    assert.equal(calls.length, 1, 'images are not fetched');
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
  assert.equal(person.credits.length, 22);
  assert.deepEqual(person.credits.slice(0, 2).map((item) => item.type), ['movie', 'tv']);
  assert.equal(person.profilePath, '/secret');
});

test('missing configuration pairs disable requests', async () => {
  for (const config of [{}, { jellyfinUrl: settings.jellyfinUrl, seerrKey: 'key' },
    { jellyfinKey: 'key', seerrUrl: settings.seerrUrl }]) {
    const clients = createClients(config, () => assert.fail('must not fetch'));
    assert.deepEqual(await clients.searchJellyfin('x'), []);
    assert.deepEqual(await clients.searchSeerr('x'), []);
    assert.equal(await clients.personSeerr(1), null);
        assert.equal(await clients.mediaSeerr('movie', 1), null);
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
            ['seerr', () => clients.mediaSeerr('movie', 1)],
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

test('Seerr movie detail normalizes camelCase fields and availability separately from movie status', async () => {
  const { calls, fetch } = mock([{
    id: 8, title: 'Film', originalTitle: 'Original', releaseDate: '2025-03-04',
    posterPath: '/poster.jpg', backdropPath: '/backdrop.jpg', voteAverage: 8.5,
    runtime: 123, tagline: 'A tagline', overview: 'Full overview', originalLanguage: 'fr',
    genres: [{ name: 'Drama' }], productionCompanies: [{ name: 'Studio', logoPath: '/studio.png' }],
    homepage: 'https://film.example/', externalIds: { imdbId: 'tt123' },
    status: 'Released', mediaInfo: { status: 5 },
    credits: { cast: [{ id: 9, name: 'Actor', character: 'Hero', profilePath: '/actor.jpg' }],
      crew: [{ name: 'Director', job: 'Director' }, { name: 'Writer', job: 'Writer' }] },
  }]);
  const movie = await createClients(settings, fetch).mediaSeerr('movie', 8);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url.pathname, '/proxy/seerr/api/v1/movie/8/ratingscombined');
  checkRequest(calls[1], 'seerr');
  assert.equal(calls[0].url.pathname, '/proxy/seerr/api/v1/movie/8');
  checkRequest(calls[0], 'seerr');
  assert.equal(movie.title, 'Film');
  assert.equal(movie.originalTitle, 'Original');
  assert.equal(movie.releaseDate, '2025-03-04');
  assert.equal(movie.year, 2025);
  assert.equal(movie.rating, 8.5);
  assert.equal(movie.runtime, 123);
  assert.equal(movie.tagline, 'A tagline');
  assert.equal(movie.overview, 'Full overview');
  assert.equal(movie.language, 'fr');
  assert.equal(movie.posterPath, '/poster.jpg');
  assert.equal(movie.backdropPath, '/backdrop.jpg');
  assert.deepEqual(movie.genres, ['Drama']);
  assert.deepEqual(movie.productionCompanies, [{ name: 'Studio', logoPath: '/studio.png' }]);
  assert.deepEqual(movie.networks, []);
  assert.equal(movie.homepage, 'https://film.example/');
  assert.equal(movie.imdbId, 'tt123');
  assert.equal(movie.status, 'Available');
  assert.equal(movie.mediaStatus, 'Available');
  assert.deepEqual(movie.seasons, []);
  assert.deepEqual(movie.cast, [{ id: '9', name: 'Actor', role: 'Hero',
    href: 'https://seerr.example/proxy/seerr/person/9', posterPath: '/actor.jpg' }]);
  assert.deepEqual(movie.crew, ['Director']);
});

test('Seerr TV detail normalizes runtime, networks and both season field conventions', async () => {
  for (const camelCase of [true, false]) {
    const { calls, fetch } = mock([{
      id: 3, name: 'Series', status: 'Returning Series', networks: [{ name: 'Network' }],
      ...(camelCase ? { firstAirDate: '2024-01-02', originalName: 'Original series',
        episodeRunTime: [45, 50], voteAverage: 7, originalLanguage: 'en',
        seasons: [{ seasonNumber: 1, episodeCount: 6, airDate: '2024-01-02', posterPath: '/s.jpg', name: 'One', overview: 'Season' }] }
        : { first_air_date: '2024-01-02', original_name: 'Original series',
          episode_run_time: [45, 50], vote_average: 7, original_language: 'en',
          seasons: [{ season_number: 1, episode_count: 6, air_date: '2024-01-02', poster_path: '/s.jpg', name: 'One', overview: 'Season' }] }),
    }]);
    const tv = await createClients(settings, fetch).mediaSeerr('tv', 3);
    assert.equal(calls[0].url.pathname, '/proxy/seerr/api/v1/tv/3');
    assert.equal(tv.runtime, 45);
    assert.equal(tv.originalTitle, 'Original series');
    assert.equal(tv.releaseDate, '2024-01-02');
    assert.equal(tv.rating, 7);
    assert.equal(tv.language, 'en');
    assert.equal(tv.mediaStatus, 'Not available in library');
    assert.deepEqual(tv.networks, ['Network']);
    assert.deepEqual(tv.seasons, [{ number: 1, name: 'One', episodeCount: 6,
      airDate: '2024-01-02', overview: 'Season', posterPath: '/s.jpg' }]);
  }
});

test('Seerr people retain full biography, normalize known-for and sort, deduplicate and cap credits at 36', async () => {
  const biography = 'A full biography. '.repeat(100);
  const { fetch } = mock([{
    id: 42, name: 'Person', biography, birthday: '1970-01-02', deathday: '2020-03-04',
    placeOfBirth: 'City', knownForDepartment: 'Acting', profilePath: '/p.jpg', popularity: 12,
    known_for: [{ id: 1, media_type: 'movie', title: 'Known', poster_path: '/k.jpg' }],
  }, { cast: [null, { id: 99, mediaType: 'tv', firstAirDate: '2026-01-01' },
    ...Array.from({ length: 40 }, (_, i) => ({ id: i, mediaType: 'movie', releaseDate: `2025-01-${String(i % 28 + 1).padStart(2, '0')}` }))],
    crew: [{ id: 99, media_type: 'tv', first_air_date: '2026-01-01' }] }]);
  const person = await createClients(settings, fetch).personSeerr(42);
  assert.equal(person.biography, biography);
  assert.equal(person.overview, biography);
  assert.equal(person.birthday, '1970-01-02');
  assert.equal(person.deathday, '2020-03-04');
  assert.equal(person.birthplace, 'City');
  assert.equal(person.department, 'Acting');
  assert.equal(person.profilePath, '/p.jpg');
  assert.equal(person.posterPath, '/p.jpg');
  assert.equal(person.popularity, 12);
  assert.equal(person.knownFor[0].posterPath, '/k.jpg');
  assert.equal(person.credits.length, 36);
  assert.equal(person.credits[0].id, '99');
  assert.equal(person.credits[1].id, '27');
  assert.equal(new Set(person.credits.map((item) => `${item.type}:${item.id}`)).size, 36);
});

test('Seerr person keeps successful biography when combined credits fails', async () => {
  const { fetch } = mock([{ id: 1, biography: 'Keep me', place_of_birth: 'Town',
    known_for_department: 'Directing', profile_path: '/person.jpg' }, new Error('secret-seerr')]);
  const person = await createClients(settings, fetch).personSeerr(1);
  assert.equal(person.biography, 'Keep me');
  assert.equal(person.birthplace, 'Town');
  assert.equal(person.department, 'Directing');
  assert.deepEqual(person.credits, []);
});

test('Seerr search is bounded and returns image paths, never remote image URLs', async () => {
  const { calls, fetch } = mock([{ results: Array.from({ length: 30 }, (_, id) => ({
    id, mediaType: 'person', profilePath: 'https://untrusted.example/image.jpg',
    backdrop_path: '//untrusted.example/image.jpg', knownForDepartment: 'Acting',
  })) }]);
  const items = await createClients(settings, fetch).searchSeerr('x');
  assert.equal(items.length, 20);
  assert.equal(items[0].posterPath, '');
  assert.equal(items[0].backdropPath, '');
  assert.equal(items[0].department, 'Acting');
  assert.equal(calls.length, 1);
});

test('Seerr enrichment maps verified movie ratings, financials and country-specific releases', async () => {
  const { fetch } = mock([{
    id: 8, voteAverage: 8, voteCount: 123, budget: 100000, revenue: 200000,
    originalLanguage: 'fr', status: 'Released', mediaInfo: { status: 5, requests: [{ id: 1 }] },
    releases: { results: [{ iso_3166_1: 'US', release_dates: [
      { certification: 'PG', release_date: '2025-03-04T00:00:00Z', type: 3 },
    ] }] },
  }, {
    rt: { criticsScore: 90, audienceScore: 85, url: 'https://www.rottentomatoes.com/m/film' },
    imdb: { criticsScore: 7.8, criticsScoreCount: 100, url: 'https://www.imdb.com/title/tt123' },
  }]);
  const movie = await createClients(settings, fetch).mediaSeerr('movie', 8);
  assert.deepEqual(movie.ratings, [
    { source: 'tmdb', label: 'TMDb', value: 8, max: 10 },
    { source: 'rottenTomatoes', label: 'Rotten Tomatoes critics', value: 90, max: 100, url: 'https://www.rottentomatoes.com/m/film' },
    { source: 'rottenTomatoes', label: 'Rotten Tomatoes audience', value: 85, max: 100, url: 'https://www.rottentomatoes.com/m/film' },
    { source: 'imdb', label: 'IMDb', value: 7.8, max: 10, url: 'https://www.imdb.com/title/tt123' },
  ]);
  assert.equal(movie.budget, 100000);
  assert.equal(movie.revenue, 200000);
  assert.equal(movie.voteCount, 123);
  assert.equal(movie.originalLanguage, 'fr');
  assert.equal(movie.productionStatus, 'Released');
  assert.equal(movie.mediaStatus, 'Available');
  assert.equal(movie.requestCount, 1);
  assert.deepEqual(movie.releaseDetails, [{ country: 'US', certification: 'PG', releaseDate: '2025-03-04T00:00:00Z', type: 3 }]);
});

test('Seerr TV ratings are unwrapped, country certifications and air dates are retained', async () => {
  const { calls, fetch } = mock([
    { id: 3, firstAirDate: '2020-01-01', lastAirDate: '2025-01-01',
      contentRatings: { results: [{ iso_3166_1: 'US', rating: 'TV-14' }] } },
    { criticsScore: 0, audienceScore: 100, imdb: { criticsScore: 9 } },
  ]);
  const tv = await createClients(settings, fetch).mediaSeerr('tv', 3);
  assert.equal(calls[1].url.pathname, '/proxy/seerr/api/v1/tv/3/ratings');
  assert.deepEqual(tv.ratings.map(({ value }) => value), [0, 100]);
  assert.deepEqual(tv.releaseDetails, [{ country: 'US', certification: 'TV-14' }]);
  assert.equal(tv.firstAirDate, '2020-01-01');
  assert.equal(tv.lastAirDate, '2025-01-01');
  assert.equal(tv.budget, null);
  assert.equal(tv.requestCount, null);
});

test('Seerr optional ratings failures never discard base profiles', async () => {
  for (const type of ['movie', 'tv']) {
    for (const failure of ['http', 'network', 'json', 'timeout']) {
      const calls = [];
      const fetch = async (url, options) => {
        calls.push({ url: new URL(url), options });
        if (!url.endsWith('ratings') && !url.endsWith('ratingscombined')) {
          return { ok: true, json: async () => ({ id: 1, title: 'Retained', voteAverage: 6 }) };
        }
        if (failure === 'http') return { ok: false, status: 404 };
        if (failure === 'network') throw new Error('secret upstream error');
        return { ok: true, json: async () => {
          if (failure === 'json') throw new SyntaxError('secret');
          throw Object.assign(new Error('secret'), { name: 'TimeoutError' });
        } };
      };
      const movie = await createClients(settings, fetch).mediaSeerr(type, 1);
      assert.equal(movie.title, 'Retained');
      assert.deepEqual(movie.ratings, [{ source: 'tmdb', label: 'TMDb', value: 6, max: 10 }]);
      calls.forEach((call) => checkRequest(call, 'seerr'));
    }
  }
});

test('Seerr enrichment rejects invalid numbers and unsafe rating URLs without coercion', async () => {
  for (const value of [null, '9', {}, -1, NaN, Infinity, 101]) {
    const { fetch } = mock([{ id: 1, voteAverage: value, voteCount: value,
      budget: typeof value === 'number' && value === 101 ? 0 : value, revenue: '100',
      mediaInfo: { requests: {} }, releases: { results: [null, {}] } },
    { rt: { criticsScore: value, audienceScore: value, url: 'javascript:alert(1)' },
      imdb: { criticsScore: value, url: 'https://imdb.com.evil.example/' } }]);
    const movie = await createClients(settings, fetch).mediaSeerr('movie', 1);
    assert.deepEqual(movie.ratings, []);
    assert.equal(movie.budget, null);
    assert.equal(movie.revenue, null);
    assert.equal(movie.requestCount, null);
    assert.deepEqual(movie.releaseDetails, []);
  }
  for (const url of ['javascript:alert(1)', 'https://imdb.com.evil.example/', 'https://user:pass@imdb.com/', '//imdb.com/']) {
    const { fetch } = mock([{ id: 1 }, { imdb: { criticsScore: 8, url } }]);
    const movie = await createClients(settings, fetch).mediaSeerr('movie', 1);
    assert.deepEqual(movie.ratings, [{ source: 'imdb', label: 'IMDb', value: 8, max: 10 }]);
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
    const { fetch } = mock([{ Items: [] }, { Items: [] }, { results: [] }, { id: 1 }, { cast: [] }, { id: 1 }, {}, { id: 1 }, {}]);
    const clients = createClients(settings, fetch);
    await clients.searchJellyfin('x');
    await clients.searchSeerr('x');
    await clients.personSeerr(1);
    await clients.mediaSeerr('movie', 1);
    await clients.mediaSeerr('tv', 1);
    assert.deepEqual(durations, Array(9).fill(4000));
  } finally {
    AbortSignal.timeout = original;
  }
});
