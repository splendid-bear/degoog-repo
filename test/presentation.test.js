import test from 'node:test';
import assert from 'node:assert/strict';
import { renderProfile, renderAlternatives } from '../plugins/media-library/presentation.js';

const movie = { source: 'seerr', type: 'movie', title: 'Arrival', href: 'https://seerr.test/movie/1', posterPath: '/poster.jpg' };

test('service actions and rating tiles include bundled decorative brand marks', () => {
  const html = renderProfile({ ...movie, jellyfinHref: 'https://jellyfin.test/item/1', homepage: 'https://film.test', imdbId: 'tt1', ratings: [
    { source: 'tmdb', label: 'TMDb', value: 7.1, max: 10 },
    { source: 'imdb', label: 'IMDb', value: 7.2, max: 10 },
    { source: 'rottenTomatoes', label: 'Rotten Tomatoes critics', value: 73, max: 100 },
    { source: 'rottenTomatoes', label: 'Rotten Tomatoes audience', value: 72, max: 100 },
  ] });
  for (const service of ['seerr', 'jellyfin', 'website', 'tmdb', 'imdb', 'rottenTomatoes', 'rottenTomatoesAudience']) assert.ok(html.includes(`ml-brand-${service}`), service);
  assert.ok(html.includes('ml-score-heading'));
  assert.ok(html.includes('aria-hidden="true" focusable="false" class="ml-brand-icon"'));
  assert.ok(!html.includes('<use'));
});

test('movie profile includes cinematic artwork and normalized details', () => {
  const html = renderProfile({ ...movie, backdropPath: '/backdrop.jpg', overview: 'Visitors arrive.', tagline: 'Why are they here?', year: 2016, rating: 7.96, runtime: 116, genres: ['Drama', 'Science Fiction'], originalTitle: 'Arrival original', releaseDate: '2016-11-11', language: 'en', productionCompanies: ['Studio'], crew: ['Denis Villeneuve'], status: 'Released', mediaStatus: 'Available', homepage: 'https://film.test', imdbId: 'tt2543164', cast: [{ name: 'Amy Adams', role: 'Louise', href: '/person/1', posterPath: '/amy.jpg' }] });
  for (const text of ['Arrival', 'Visitors arrive.', 'Why are they here?', '2016', '8.0/10', '116 min', 'Drama, Science Fiction', 'Arrival original', '2016-11-11', 'en', 'Studio', 'Denis Villeneuve', 'Released', 'Available', 'Amy Adams', 'Louise', 'Official website', 'IMDb']) assert.ok(html.includes(text), text);
  assert.match(html, /https:\/\/image\.tmdb\.org\/t\/p\/w780\/backdrop.jpg/);
  assert.match(html, /w342\/poster.jpg/);
  assert.match(html, /w185\/amy.jpg/);
  assert.ok(!html.includes('style='));
});

test('production companies render in a centered logo section after Details', () => {
  for (const type of ['movie', 'tv']) {
    const html = renderProfile({ ...movie, type, productionCompanies: ['Studio'], networks: ['Network'], lastAirDate: '2025-01-01', releaseDetails: [
      { country: 'US', certification: 'PG-13' }, { country: 'US', certification: 'R' },
      { country: 'GB', certification: '15' }, { country: 'GB', certification: '12A' },
    ] });
    assert.ok(!html.includes('<dt>Production companies</dt>'));
    assert.ok(html.indexOf('<h3>Details</h3>') < html.indexOf('ml-company-section'));
    assert.ok(html.includes('ml-company-nameplate">Studio'));
    assert.equal((html.match(/aria-label="US certification/g) || []).length, 1);
    assert.equal((html.match(/aria-label="GB certification/g) || []).length, 1);
  }
});

test('production company logos use safe TMDb image paths and retain readable names', () => {
  const html = renderProfile({ ...movie, productionCompanies: [
    { name: 'Studio', logoPath: '/studio-logo.png' },
    { name: '<Unknown>', logoPath: 'https://evil.example/logo.png' },
  ] });
  assert.match(html, /https:\/\/image\.tmdb\.org\/t\/p\/w185\/studio-logo\.png/);
  assert.ok(html.includes('&lt;Unknown&gt;'));
  assert.ok(!html.includes('evil.example'));
});

test('person profile shows department, biography, facts and expandable poster credits', () => {
  const credits = Array.from({ length: 8 }, (_, i) => ({ title: `Film ${i}`, year: 2000 + i, href: `/movie/${i}`, posterPath: '/film.jpg' }));
  const bio = 'A long biography with interesting details. '.repeat(20);
  const html = renderProfile({ type: 'person', title: 'Actor', department: 'Acting', posterPath: '/actor.jpg', biography: bio, birthday: '1970-01-01', deathday: '2020-01-01', birthplace: 'London', knownFor: credits, credits });
  for (const text of ['Acting', 'Biography', 'Read full biography', bio, '1970-01-01', '2020-01-01', 'London', 'Known for', 'Credits', 'Film 7']) assert.ok(html.includes(text), text);
  assert.match(html, /Show more credits \(2\)/);
  assert.equal((html.split('<details')[0].match(/Film \d/g) || []).length, 0);
  assert.ok(!html.includes('Series'));
});

test('person birth and death dates include a relative time while invalid dates remain unchanged', () => {
  const html = renderProfile({ type: 'person', title: 'Person', birthday: '1900-01-01', deathday: 'invalid-date' });
  assert.match(html, /Born<\/dt><dd>1900-01-01<span class="ml-muted">.+<\/span>/);
  assert.ok(html.includes('Died</dt><dd>invalid-date'));
});

test('person physical stats render only available values with a safe Wikidata source link', () => {
  const html = renderProfile({ type: 'person', title: 'Person', physicalStats: {
    heightCm: 173, weightKg: 62.4, source: 'https://www.wikidata.org/entity/Q123',
  } });
  for (const text of ['Height</dt><dd>173 cm', 'Weight</dt><dd>62.4 kg', 'href="https://www.wikidata.org/entity/Q123"', '>Wikidata</a>']) assert.ok(html.includes(text), text);
  assert.ok(!renderProfile({ type: 'person', title: 'Unknown', physicalStats: null }).includes('Height'));
});

test('TV renders seasons, networks, cast and first six before show-more', () => {
  const cast = Array.from({ length: 8 }, (_, i) => ({ name: `Actor ${i}`, role: 'Character' }));
  const seasons = Array.from({ length: 7 }, (_, i) => ({ number: i, name: `Season ${i}`, episodeCount: 10, airDate: '2024-01-01', overview: 'Season story' }));
  const html = renderProfile({ ...movie, type: 'tv', networks: ['Network'], cast, seasons });
  for (const text of ['Series', 'Network', '10 episodes', '2024-01-01', 'Season story', 'Show more cast (2)', 'Show more seasons (1)']) assert.ok(html.includes(text), text);
  const castSection = html.slice(html.indexOf('<h3>Cast</h3>'));
  assert.ok(castSection.indexOf('Actor 5') < castSection.indexOf('<details'));
  assert.ok(castSection.indexOf('Actor 6') > castSection.indexOf('<details'));
});

test('metadata is escaped and unsafe navigation is never rendered as a link', () => {
  const html = renderProfile({ ...movie, title: '<script>"&', overview: '<img onerror="bad">', href: 'javascript:alert(1)', homepage: '//evil.test', imdbId: 'tt1" onclick="bad', genres: ['<b>'], cast: [{ name: '<svg>', role: '"role"', href: 'data:text/html,bad' }] });
  assert.ok(html.includes('&lt;script&gt;&quot;&amp;'));
  assert.ok(html.includes('&lt;img onerror=&quot;bad&quot;&gt;'));
  assert.ok(!/<script|<svg|<[^>]+\son(?:error|click)=/i.test(html));
  assert.ok(!html.includes('javascript:'));
  assert.ok(!html.includes('href="//'));
  assert.ok(!html.includes('data:text'));
});

test('only strict TMDb image paths are signed or requested', () => {
  for (const path of ['https://evil.test/image.jpg', '//evil.test/x', '/a//b.jpg', '/a/../b.jpg', '/x..jpg', '/x.jpg?q=1', '/x.jpg#hash', '/x%2ejpg', '/x\\a.jpg', '/x\n.jpg']) {
    let calls = 0;
    const html = renderProfile({ ...movie, posterPath: path }, () => { calls++; return '/proxy'; });
    assert.equal(calls, 0, path);
    assert.ok(!html.includes('<img'), path);
    assert.ok(html.includes('No image available'), path);
  }
  const calls = [];
  const html = renderProfile({ ...movie, posterPath: '/folder/a_B-1.jpg' }, (url) => { calls.push(url); return '/image-proxy?x=1&y=2'; });
  assert.deepEqual(calls, ['https://image.tmdb.org/t/p/w342/folder/a_B-1.jpg']);
  assert.match(html, /src="\/image-proxy\?x=1&amp;y=2"/);
  assert.match(html, /loading="lazy" referrerpolicy="no-referrer"/);
});

test('proxy results are validated and proxy failure produces no broken images', () => {
  for (const value of ['javascript:bad', 'data:image/png;base64,abc', '//evil.test/x', '/\\evil.test/x', '/\n/evil', '', null, undefined]) {
    assert.ok(!renderProfile(movie, () => value).includes('<img'), String(value));
  }
  assert.ok(!renderProfile(movie, () => { throw new Error('offline'); }).includes('<img'));
  assert.match(renderProfile(movie, () => 'https://proxy.test/image'), /src="https:\/\/proxy.test\/image"/);
  assert.match(renderProfile(movie), /src="https:\/\/image.tmdb.org/);
  assert.ok(!renderProfile({ title: 'Missing', cast: [{ name: 'Missing' }] }).includes('<img'));
});

test('source-appropriate primary links and all links have safe rel attributes', () => {
  const html = renderProfile({ ...movie, source: 'jellyfin', href: 'https://jellyfin.test/item/1', jellyfinHref: 'https://jellyfin.test/item/2', seerrHref: movie.href, homepage: 'https://film.test' });
  assert.ok(html.indexOf('Open in Jellyfin') < html.indexOf('Open in Seerr'));
  assert.ok(html.includes('https://jellyfin.test/item/2'));
  for (const anchor of html.match(/<a\b[^>]*>/g)) assert.match(anchor, /rel="noopener noreferrer"/);
  const seerr = renderProfile({ ...movie, jellyfinHref: 'https://jellyfin.test/item/1' });
  assert.ok(seerr.indexOf('Open in Seerr') < seerr.indexOf('Open in Jellyfin'));
  for (const href of ['javascript:x', '//evil.test', 'https://user:pass@evil.test', '/\\evil.test', 'https://ok.test/\n']) assert.ok(!renderProfile({ ...movie, href }).includes('<a '));
});

test('ratings show faithful provider labels, scales and safe optional links without duplicate TMDb', () => {
  const html = renderProfile({ ...movie, rating: 9, ratings: [
    { source: 'tmdb', label: 'TMDb', value: 7.9, max: 10 },
    { source: 'imdb', label: 'IMDb', value: 8, max: 10, url: 'https://imdb.com/title/tt1/?a=1&b=2' },
    { label: 'Rotten Tomatoes critics', value: 94, max: 100 },
    { label: 'Rotten Tomatoes audience <fans>', value: 0, max: 100, url: 'javascript:bad' },
  ] });
  for (const text of ['Ratings', '7.9/10', '8.0/10', '94%', '0%', 'Rotten Tomatoes critics', 'Rotten Tomatoes audience &lt;fans&gt;', '?a=1&amp;b=2']) assert.ok(html.includes(text), text);
  assert.equal((html.match(/>TMDb</g) || []).length, 1);
  assert.ok(!html.includes('9.0/10'));
  assert.ok(!html.includes('javascript:'));
  assert.match(html, /class="ml-score-link"[^>]+rel="noopener noreferrer"/);
});

test('ratings reject invalid numbers, scales and ranges; legacy fallback only when absent', () => {
  assert.match(renderProfile({ ...movie, rating: 8 }), /8.0\/10/);
  for (const ratings of [[], [null], [
    ...[-1, 11, NaN, Infinity, '8', null, false].map((value) => ({ value, max: 10 })),
    { value: 101, max: 100 }, { value: 5, max: 5 }, { value: 5, max: '10' },
  ]]) assert.ok(!renderProfile({ ...movie, rating: 8, ratings }).includes('<h3>Ratings</h3>'));
  for (const url of ['//evil.test', 'data:text/html,bad', 'https://user:pass@evil.test', '/\\evil.test', 'https://evil.test/\n']) {
    const html = renderProfile({ type: 'movie', ratings: [{ label: '<b>"&', value: 0, max: 10, url }] });
    assert.ok(!html.includes('<a '));
    assert.ok(html.includes('&lt;b&gt;&quot;&amp;'));
    assert.ok(html.includes('0.0/10'));
  }
});

test('enriched details separate statuses and preserve zero counts, TV dates and country certifications', () => {
  const html = renderProfile({ ...movie, type: 'tv', productionStatus: 'Returning <Series>', status: 'In library', mediaStatus: 'Available', originalLanguage: 'fr', voteCount: 0, requestCount: 0, firstAirDate: '2020-01-02', lastAirDate: '2025-03-04', releaseDetails: [{ country: 'US', certification: 'TV-14' }, { country: 'GB', certification: '<12>' }, { country: 'CA', certification: '14A', releaseDate: '2020-01-01' }] });
  for (const text of ['Release/production status</dt><dd>Returning &lt;Series&gt;', 'Library status</dt><dd>In library', 'Availability</dt><dd>Available', 'Original language</dt><dd>fr', 'Vote count</dt><dd>0', 'Requests</dt><dd>0', 'First air date</dt><dd>2020-01-02<span class="ml-muted">', 'Last air date</dt><dd>2025-03-04<span class="ml-muted">', 'aria-label="US certification TV-14"', 'aria-label="GB certification &lt;12&gt;"']) assert.ok(html.includes(text), text);
  assert.ok(!html.includes('Certification (CA)'));
});

test('financial details format positive finite USD only and omit missing metadata', () => {
  const html = renderProfile({ ...movie, budget: 47000000.4, revenue: 203388186 });
  assert.match(html, /Budget<\/dt><dd>\$47,000,000/);
  assert.match(html, /Box office<\/dt><dd>\$203,388,186/);
  assert.ok(!/profit/i.test(html));
  for (const value of [undefined, null, 0, -1, Infinity, -Infinity, NaN, '100', true]) {
    const missing = renderProfile({ ...movie, budget: value, revenue: value });
    for (const label of ['Budget', 'Box office', 'Vote count', 'Requests', 'First air date', 'Last air date', 'Certification', 'Release/production status', 'Ratings']) assert.ok(!missing.includes(`<h3>${label}</h3>`) && !missing.includes(`<dt>${label}</dt>`), label);
  }
});

test('alternatives are a compact labeled poster rail, not a switcher', () => {
  const html = renderAlternatives([movie, { title: '<Other>', href: 'javascript:bad' }], (url) => `/proxy?url=${encodeURIComponent(url)}`);
  assert.match(html, /Other matches/);
  assert.match(html, /ml-rail/);
  assert.match(html, /&lt;Other&gt;/);
  assert.match(html, /rel="noopener noreferrer"/);
  assert.ok(!/<button|onclick=|javascript:/.test(html));
  assert.equal(renderAlternatives([]), '');
  assert.equal(renderProfile(null), '');
});
