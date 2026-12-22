import { renderTracking } from './tracking.js';
import { brandIcon, brandClass } from './brands.js';
import { relativeTime } from './dates.js';

const escape = (value) => String(value ?? '').replace(/[&<>"']/g,
  (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const list = (value) => Array.isArray(value) ? value.filter(Boolean) : [];
const names = (value) => list(value).map((entry) => typeof entry === 'object' ? entry.name : entry).filter(Boolean).join(', ');

function safeUrl(value) {
  if (typeof value !== 'string' || /[\s\u0000-\u001f\u007f\\]/.test(value)) return '';
  if (value.startsWith('/') && !value.startsWith('//')) return value;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? value : '';
  } catch { return ''; }
}

function link(href, content, className = '') {
  const url = safeUrl(href);
  return url ? `<a class="${className}" href="${escape(url)}" target="_blank" rel="noopener noreferrer">${content}</a>` : content;
}

function image(path, title, size, signProxy, className = '') {
  let src = '';
  // Only TMDb paths may become image requests, even when a proxy is supplied.
  if (typeof path === 'string' && /^\/[A-Za-z0-9_./-]+$/.test(path) && !path.includes('..') && !path.includes('//')) {
    const url = `https://image.tmdb.org/t/p/${size}${path}`;
    try { src = safeUrl(typeof signProxy === 'function' ? signProxy(url) : url); } catch { /* Missing artwork remains a placeholder. */ }
  }
  return src ? `<img class="${className}" src="${escape(src)}" alt="${escape(title)}" loading="lazy" referrerpolicy="no-referrer">`
    : `<div class="ml-placeholder ${className}" role="img" aria-label="${escape(title ? `No image available for ${title}` : 'No image available')}"><span aria-hidden="true">◇</span></div>`;
}

function tile(item, signProxy, portrait = false) {
  const title = portrait ? item.name : item.title;
  const content = `${image(item.posterPath, title, 'w185', signProxy, 'ml-tile-image')}<span class="ml-tile-title">${escape(title || 'Untitled')}</span><span class="ml-muted">${escape(portrait ? item.role : item.year)}</span>`;
  return `<li class="ml-tile">${link(item.href, content, 'ml-tile-link')}</li>`;
}

function rail(title, items, render, expandable = true) {
  const entries = list(items);
  if (!entries.length) return '';
  const row = (values) => `<ul class="ml-rail">${values.map(render).join('')}</ul>`;
  return `<section class="ml-section"><h3>${escape(title)}</h3>${row(expandable ? entries.slice(0, 6) : entries)}${expandable && entries.length > 6 ? `<details class="ml-more"><summary>Show more ${escape(title.toLowerCase())} (${entries.length - 6})</summary>${row(entries.slice(6))}</details>` : ''}</section>`;
}

function biography(text) {
  if (!text) return '';
  const value = String(text);
  if (value.length <= 420) return `<section class="ml-biography"><h3>Biography</h3><p>${escape(value)}</p></section>`;
  const breakAt = value.lastIndexOf(' ', 420);
  const preview = value.slice(0, breakAt > 250 ? breakAt : 420);
  return `<section class="ml-biography"><h3>Biography</h3><p>${escape(preview)}…</p><details><summary>Read full biography</summary><p>${escape(value)}</p></details></section>`;
}

function facts(entries) {
  const rows = entries.filter(([, value]) => value !== '' && value != null && value !== false);
  return rows.length ? `<section class="ml-section ml-facts"><h3>Details</h3><dl>${rows.map(([label, value]) => `<div><dt>${escape(label)}</dt><dd>${value && typeof value === 'object' && 'relative' in value ? `${escape(value.date)}<span class="ml-muted">${escape(value.relative)}</span>` : value && typeof value === 'object' && 'html' in value ? value.html : escape(value)}</dd></div>`).join('')}</dl></section>` : '';
}

function relativeDate(value) {
  const relative = relativeTime(value);
  return relative ? { date: value, relative } : value;
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const money = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? usd.format(value) : '';
const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : '';

function ratings(item) {
  const entries = item.ratings == null
    ? [{ source: 'tmdb', label: 'TMDb', value: item.rating, max: 10 }]
    : list(item.ratings);
  const tiles = entries.filter((entry) => entry && typeof entry.value === 'number'
    && Number.isFinite(entry.value) && [10, 100].includes(entry.max)
    && entry.value >= 0 && entry.value <= entry.max).map((entry) => {
    const score = entry.max === 10 ? `${entry.value.toFixed(1)}/10` : `${entry.value}%`;
    const service = entry.source === 'rottenTomatoes' && /audience/i.test(entry.label || '') ? 'rottenTomatoesAudience' : entry.source;
    return `<li class="ml-score ${brandClass(service)}">${link(entry.url, `<span class="ml-score-heading">${brandIcon(service)}<span class="ml-score-label">${escape(entry.label || entry.source)}</span></span><strong class="ml-score-value">${escape(score)}</strong>`, 'ml-score-link')}</li>`;
  });
  return tiles.length ? `<section class="ml-section ml-ratings"><h3>Ratings</h3><ul class="ml-scores">${tiles.join('')}</ul></section>` : '';
}

function actions(item) {
  const jellyfin = item.jellyfinHref || (item.source === 'jellyfin' ? item.href : '');
  const seerr = item.seerrHref || (item.source !== 'jellyfin' ? item.href : '');
  const entries = item.source === 'jellyfin'
    ? [[jellyfin, 'Open in Jellyfin', 'jellyfin'], [seerr, 'Open in Seerr', 'seerr']]
    : [[seerr, 'Open in Seerr', 'seerr'], [jellyfin, 'Open in Jellyfin', 'jellyfin']];
  if (item.homepage) entries.push([item.homepage, 'Official website', 'website']);
  if (/^tt\d+$/.test(item.imdbId || '')) entries.push([`https://www.imdb.com/title/${item.imdbId}/`, 'IMDb', 'imdb']);
  return `<div class="ml-actions">${entries.filter(([href]) => safeUrl(href)).map(([href, label, service]) => link(href, `${brandIcon(service)}<span>${escape(label)}</span>`, `ml-button ${brandClass(service)}`)).join('')}</div>`;
}

function seasonCard(season, signProxy) {
  const title = season.name || (season.number != null ? `Season ${season.number}` : 'Season');
  const episodeCount = season.episodeCount != null ? `${season.episodeCount} episodes` : '';
  const airDate = relativeDate(season.airDate);
  const dateMarkup = airDate && typeof airDate === 'object'
    ? `<span class="ml-muted">${escape(airDate.date)}<span class="ml-muted">${escape(airDate.relative)}</span></span>`
    : airDate ? `<span class="ml-muted">${escape(airDate)}</span>` : '';
  return `<li class="ml-tile ml-season">${image(season.posterPath, title, 'w185', signProxy, 'ml-tile-image')}<span class="ml-tile-title">${escape(title)}</span>${episodeCount ? `<span class="ml-muted">${escape(episodeCount)}</span>` : ''}${dateMarkup}${season.overview ? `<p>${escape(season.overview)}</p>` : ''}</li>`;
}

function companySection(companies, signProxy) {
  const entries = list(companies).map((company) => typeof company === 'string'
    ? { name: company, logoPath: '' } : company)
    .filter((company) => company && typeof company.name === 'string' && company.name.trim());
  if (!entries.length) return '';
  return `<section class="ml-section ml-company-section"><h3>Production companies</h3><div class="ml-companies">${entries.map((company) => `<div class="ml-company"><div class="ml-company-mark">${company.logoPath ? image(company.logoPath, company.name, 'w185', signProxy, 'ml-company-logo') : `<span class="ml-company-nameplate">${escape(company.name)}</span>`}</div><span class="ml-company-label">${escape(company.name)}</span></div>`).join('')}</div></section>`;
}

export function renderProfile(item, signProxy = null) {
  if (!item || typeof item !== 'object') return '';
  const person = item.type === 'person';

  const directors = names(item.crew);
  const certifications = [];
  const seenCertifications = new Set();
  for (const entry of list(item.releaseDetails)) {
    if (!['GB', 'US'].includes(entry?.country) || !entry.certification) continue;
    if (seenCertifications.has(entry.country)) continue;
    seenCertifications.add(entry.country);
    certifications.push([`Certification (${entry.country})`, {
      html: `<span class="ml-certification-badge" aria-label="${escape(entry.country)} certification ${escape(entry.certification)}"><span class="ml-certification-country">${escape(entry.country)}</span><span>${escape(entry.certification)}</span></span>`,
    }]);
  }
  const certificationBadges = person ? '' : certifications.map(([, value]) => value.html).join('');
  const meta = person ? [item.department] : [item.type === 'tv' ? 'Series' : 'Movie', item.year,
    item.runtime != null && item.runtime !== '' ? `${item.runtime} min` : ''];
  const availability = person ? '' : item.mediaStatus || item.status;
  const details = person
    ? [['Known for', item.department], ['Born', relativeDate(item.birthday)], ['Died', relativeDate(item.deathday)], ['Birthplace', item.birthplace],
      ...(item.physicalStats?.heightCm ? [['Height', `${item.physicalStats.heightCm} cm`]] : []),
      ...(item.physicalStats?.weightKg ? [['Weight', `${item.physicalStats.weightKg} kg`]] : []),
      ...(item.physicalStats?.source ? [['Physical data source', { html: link(item.physicalStats.source, 'Wikidata') }]] : []),
      ...(item.physicalStats?.loading ? [['Physical data', { html: `<span class="ml-physical-stats" data-tmdb-id="${escape(item.physicalStats.tmdbId)}"><span class="ml-physical-stat" data-stat="height">Height <span class="ml-skeleton" aria-label="Loading height"></span></span><span class="ml-physical-stat" data-stat="weight">Weight <span class="ml-skeleton" aria-label="Loading weight"></span></span></span>` }]] : [])]
    : [['Original title', item.originalTitle], ['Release date', relativeDate(item.releaseDate)], ['Original language', item.originalLanguage || item.language], ['Runtime', item.runtime != null && item.runtime !== '' ? `${item.runtime} min` : ''], ['Directors', directors], ['Networks', names(item.networks)], ['Release/production status', item.productionStatus], ['Library status', item.status], ['Availability', item.mediaStatus], ['Budget', money(item.budget)], ['Box office', money(item.revenue)], ['Vote count', count(item.voteCount)], ['Requests', count(item.requestCount)], ...(item.type === 'tv' ? [['First air date', relativeDate(item.firstAirDate)], ['Last air date', relativeDate(item.lastAirDate)]] : [])];
  return `<article class="ml-profile${person ? ' ml-person' : ''}"><div class="ml-hero">${!person && item.backdropPath ? `<div class="ml-backdrop" aria-hidden="true">${image(item.backdropPath, '', 'w780', signProxy)}</div>` : ''}<div class="ml-hero-content"><div class="ml-main-poster">${image(item.posterPath, item.title, 'w342', signProxy)}</div><div class="ml-intro"><p class="ml-eyebrow">${escape(meta.filter(Boolean).join(' · '))}${certificationBadges ? `<span class="ml-certification-list">${certificationBadges}</span>` : ''}</p><h2>${escape(item.title || 'Untitled')}</h2>${availability ? `<span class="ml-availability">${escape(availability)}</span>` : ''}${item.tagline && !person ? `<p class="ml-tagline">${escape(item.tagline)}</p>` : ''}${!person && list(item.genres).length ? `<p class="ml-genres">${escape(names(item.genres))}</p>` : ''}${person ? biography(item.biography || item.overview) : `${item.overview ? `<section class="ml-plot"><h3>Overview</h3><p>${escape(item.overview)}</p></section>` : ''}${directors ? `<p><strong>Directed by</strong> ${escape(directors)}</p>` : ''}`}${actions(item)}</div></div></div><div class="ml-body">${person ? '' : `${ratings(item)}${renderTracking(item.tracking)}`}${person ? `${rail('Known for', item.knownFor, (entry) => tile(entry, signProxy))}${rail('Credits', item.credits, (entry) => tile(entry, signProxy))}` : `${rail('Cast', item.cast, (entry) => tile(entry, signProxy, true))}${item.type === 'tv' ? rail('Seasons', item.seasons, (entry) => seasonCard(entry, signProxy)) : ''}`}${facts(details)}${person ? '' : companySection(item.productionCompanies, signProxy)}</div></article>`;
}

let compactId = 0;

export function renderCompact(content, enabled = false) {
  if (!enabled || !content) return content;
  const id = `ml-expand-${++compactId}`;
  return `<div class="ml-compact"><input class="ml-expand-toggle" type="checkbox" id="${id}" aria-label="Show full media profile" aria-controls="${id}-content"><div class="ml-compact-content" id="${id}-content">${content}</div><div class="ml-expand-footer"><label class="ml-expand-control" for="${id}"><span class="ml-expand-more">Show more</span><span class="ml-expand-less">Show less</span><span class="ml-expand-chevron" aria-hidden="true">⌄</span></label></div></div>`;
}

export function renderAlternatives(items, signProxy = null) {
  const entries = list(items);
  return entries.length ? `<aside class="ml-alternatives" aria-label="Other matches">${rail('Other matches', entries, (entry) => tile(entry, signProxy), false)}</aside>` : '';
}
