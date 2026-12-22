import { createClients, failureReason } from './api.js';
import { createYamtrackClient, YamtrackError } from './yamtrack.js';
import { renderProfile, renderAlternatives, renderCompact } from './presentation.js';
import { wikidataPhysicalStats } from './wikidata.js';

let settings = {};
let signProxy = null;
let outgoingFetch = globalThis.fetch;
let wrapper = '<section class="media-library">{{content}}</section>';
const empty = () => ({ title: '', html: '' });
const labels = { movie: 'Movie', tv: 'Series', person: 'Person' };
export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g,
  (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

function link(href, label) {
  try {
    if (!['https:', 'http:'].includes(new URL(href).protocol)) return '';
    return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
  } catch { return ''; }
}

// Only merge stable provider identifiers, never titles (remakes can share a name).
export function mergeResults(library, catalogue) {
  const results = library.map((item) => ({ ...item }));
  for (const item of catalogue) {
    const match = results.find((candidate) => candidate.type === item.type &&
      Object.entries(candidate.providerIds || {}).some(([key, value]) =>
        key.toLowerCase() === 'tmdb' && String(value) === String(item.providerIds?.Tmdb)));
    if (match) {
      const libraryHref = match.href;
      Object.assign(match, item, { jellyfinHref: libraryHref, seerrHref: item.href, status: 'In your library' });
    } else results.push({ ...item });
  }
  return results;
}

export function renderCard(item) {
  const meta = [labels[item.type], item.year, item.type !== 'person' && item.status,
    item.rating != null && item.type !== 'person' ? `Rating: ${item.rating}/10` : ''].filter(Boolean);
  const cast = (item.cast || []).slice(0, 8).map((person) =>
    `${escapeHtml(person.name)}${person.role ? ` (${escapeHtml(person.role)})` : ''}`).join(', ');
  const credits = (item.credits || []).slice(0, 8).map((credit) =>
    `<li>${link(credit.href, credit.title)}${credit.year ? ` (${escapeHtml(credit.year)})` : ''}</li>`).join('');
  return `<article class="media-library-card"><h3>${escapeHtml(item.title)}</h3>
    <p class="media-library-meta">${escapeHtml(meta.join(' · '))}</p>
    ${item.overview ? `<p>${escapeHtml(item.overview.slice(0, 900))}</p>` : ''}
    ${cast ? `<p><strong>Cast:</strong> ${cast}</p>` : ''}
    ${credits ? `<details><summary>Known for</summary><ul>${credits}</ul></details>` : ''}
    <p>${link(item.href, item.source === 'jellyfin' ? 'Open in Jellyfin' : 'Open in Seerr')}
    ${item.seerrHref ? ` · ${link(item.seerrHref, 'Open in Seerr')}` : ''}</p></article>`;
}

const normalized = (value) => String(value || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function rankResults(items, term, query, results = []) {
  const wanted = normalized(term);
  const personIntent = /\b(actor|actors|actress|actresses|filmography|director)\b/i.test(query);
  const tvIntent = /\b(series|season|seasons|tv|episode|episodes)\b/i.test(query);
  const movieIntent = /\b(movie|movies|film|films)\b/i.test(query);
  const targets = new Set();
  for (const result of results) {
    try {
      const url = new URL(result.url);
      if (!/(^|\.)themoviedb\.org$/.test(url.hostname)) continue;
      const hit = /^\/(movie|tv|person)\/(\d+)/.exec(url.pathname);
      if (hit) targets.add(`${hit[1]}:${hit[2]}`);
    } catch { /* Ignore malformed search-result URLs. */ }
  }
  const score = (item) => {
    const title = normalized(item.title);
    const id = Object.entries(item.providerIds || {}).find(([key]) => key.toLowerCase() === 'tmdb')?.[1];
    let value = title === wanted ? 100 : title.startsWith(`${wanted} `) ? 45 : title.includes(wanted) ? 20 : 0;
    if (targets.has(`${item.type}:${id}`)) value += 120;
    if (personIntent && item.type === 'person' || tvIntent && item.type === 'tv' || movieIntent && item.type === 'movie') value += 35;
    if (item.source === 'seerr') value += 5;
    return value;
  };
  return [...items].sort((a, b) => score(b) - score(a));
}

export const slot = {
  id: 'media-library',
  name: 'Jellyfin & Seerr',
  description: 'Movies, series and people from your Jellyfin library and Seerr catalogue.',
  position: 'full-width-above-results',
  slotPositions: ['full-width-above-results', 'at-a-glance', 'knowledge-panel', 'above-results'],
  isClientExposed: false,
  waitForResults: true,
  timeoutMs: 12000,
  settingsSchema: [
    { key: 'jellyfinUrl', label: 'Jellyfin URL (optional)', type: 'text', placeholder: 'https://jellyfin.example.com' },
    { key: 'jellyfinKey', label: 'Jellyfin API key (optional)', type: 'password', secret: true },
    { key: 'jellyfinUserId', label: 'Jellyfin user ID (optional)', type: 'text', description: 'Scopes library queries to this user. An API key remains privileged.' },
    { key: 'seerrUrl', label: 'Seerr URL', type: 'text', required: true, placeholder: 'https://seerr.example.com' },
    { key: 'seerrKey', label: 'Seerr API key', type: 'password', required: true, secret: true },
    { key: 'yamtrackEnabled', label: 'Enable Yamtrack tracking (optional)', type: 'toggle', default: 'false', description: 'Warning: Yamtrack’s REST API is still in development and may change. Release v0.26.3 does not include it; an API-capable build is required. Follow progress: https://github.com/FuzzyGrim/Yamtrack/issues/488 . This optional integration only reads data, but displays the token owner’s progress and history to everyone who can see this panel.' },
    { key: 'yamtrackUrl', label: 'Yamtrack URL (optional)', type: 'text', placeholder: 'https://yamtrack.example.com' },
    { key: 'yamtrackToken', label: 'Yamtrack API token (optional)', type: 'password', secret: true, description: 'User token from Yamtrack Settings → Integrations. Notes are never displayed. The token can have write permissions, though this plugin only reads.' },
    { key: 'compactProfile', label: 'Compact profile (370px preview)', type: 'toggle', default: 'false', description: 'Limit profile content to 370px with a Show more / Show less control. Disabled by default; applies to movies, series and people.' },
    { key: 'wikidataPhysicalStats', label: 'Show Wikidata height and weight (optional)', type: 'toggle', default: 'false', description: 'Looks up public Wikidata values for the matched person using their TMDb ID. Data may be missing or outdated; the Wikidata service receives that ID.' },
    { key: 'searchAll', label: 'Search media for every query', type: 'toggle', default: 'false', description: 'Off by default: only explicit movie, series or person queries and IMDb/TMDb results trigger lookups. When enabled, every query is sent to Seerr (and Jellyfin if configured); Seerr may forward it to TMDb.' },
  ],
  async init(ctx) {
    if (ctx.template) wrapper = ctx.template;
    signProxy = typeof ctx.signProxyUrl === 'function' ? (url) => ctx.signProxyUrl(url) : null;
    if (typeof ctx.fetch === 'function') outgoingFetch = ctx.fetch;
  },
  configure(value) { settings = { ...(value || {}) }; },
  trigger(query) { return typeof query === 'string' && query.trim().length >= 2 && query.trim().length <= 150; },
  async execute(query, context) {
    if (!slot.trigger(query)) return empty();
    const explicit = /\b(movies?|films?|series|tv|cast|actors?|actress(?:es)?|director|filmography|seasons?|episodes?)\b/i;
    const relevantResult = (context?.results || []).some((result) => {
      try { return /(^|\.)(imdb\.com|themoviedb\.org)$/.test(new URL(result.url).hostname); }
      catch { return false; }
    });
    if (!(settings.searchAll === true || settings.searchAll === 'true') && !explicit.test(query) && !relevantResult) return empty();
    const term = query.replace(/\b(movies?|films?|tv series|series|cast|actors?|actress(?:es)?|filmography|seasons?|episodes?)\b/gi, ' ').replace(/\s+/g, ' ').trim() || query.trim();
    let clients;
    try { clients = createClients(settings, context?.fetch || globalThis.fetch); }
    catch { return { title: '', html: wrapper.replace('{{content}}', '<p>Media panel: check your server URL settings.</p>') }; }
    const outcomes = await Promise.allSettled([clients.searchJellyfin(term), clients.searchSeerr(term)]);
    const failures = outcomes.flatMap((outcome, index) => outcome.status === 'rejected'
          ? [`${index === 0 ? 'Jellyfin' : 'Seerr'} unavailable: ${failureReason(outcome.reason)}`] : []);
    const items = rankResults(mergeResults(...outcomes.map((outcome) => outcome.status === 'fulfilled' ? outcome.value : [])), term, query, context?.results).slice(0, 9);
    const featured = items[0];
    if (featured) {
      const tmdbId = Object.entries(featured.providerIds || {}).find(([key]) => key.toLowerCase() === 'tmdb')?.[1];
      if (tmdbId) {
        const trackingTask = (async () => {
          if (!['movie', 'tv'].includes(featured.type) || !(settings.yamtrackEnabled === true || settings.yamtrackEnabled === 'true')) return;
          if (!settings.yamtrackUrl?.trim() || !settings.yamtrackToken?.trim()) {
            featured.tracking = { unavailable: true, reason: 'Configure both the Yamtrack URL and token' };
            return;
          }
          try {
            const client = createYamtrackClient(settings, context?.fetch || globalThis.fetch);
            featured.tracking = await client.profile(featured.type, tmdbId);
          } catch (error) {
            featured.tracking = { unavailable: true, reason: error instanceof YamtrackError ? error.reason : 'Request failed' };
          }
        })();
        try {
          const detail = featured.type === 'person'
            ? await clients.personSeerr(tmdbId)
            : await clients.mediaSeerr(featured.type, tmdbId);
          if (detail) {
            const jellyfinHref = featured.jellyfinHref || (featured.source === 'jellyfin' ? featured.href : '');
           Object.assign(featured, detail, jellyfinHref ? { jellyfinHref, status: 'In your library' } : {});
            if (featured.type === 'person' && (settings.wikidataPhysicalStats === true || settings.wikidataPhysicalStats === 'true')) {
              featured.physicalStats = { loading: true, tmdbId };
            }
          }
        } catch (error) {
          failures.push(`Seerr profile details unavailable: ${failureReason(error)}`);
        }
        await trackingTask;
      }
    }
    if (!items.length && !failures.length) return empty();
    const warning = failures.length ? `<p role="status">${escapeHtml(failures.join('. '))}. Check connectivity and API settings.</p>` : '';
    const content = `${featured ? renderProfile(featured, signProxy) : ''}${renderAlternatives(items.slice(1), signProxy)}`;
    const compact = settings.compactProfile === true || settings.compactProfile === 'true';
    return { title: '', html: wrapper.replace('{{content}}', () => `${warning}${renderCompact(content, compact)}`) };
  },
};

export const routes = [{
  method: 'get',
  path: '/wikidata-physical-stats',
  rateLimit: true,
  async handler(req) {
    const tmdbId = new URL(req.url).searchParams.get('tmdbId') || '';
    if (!/^\d{1,12}$/.test(tmdbId)) return Response.json({ error: 'Invalid person ID' }, { status: 400 });
    return Response.json({ stats: await wikidataPhysicalStats(tmdbId, outgoingFetch) });
  },
}];

export default { slot };
