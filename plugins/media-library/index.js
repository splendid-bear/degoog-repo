import { createClients, failureReason } from './api.js';

let settings = {};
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
      match.seerrHref = item.href;
      match.overview ||= item.overview;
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

export const slot = {
  id: 'media-library',
  name: 'Jellyfin & Seerr',
  description: 'Movies, series and people from your Jellyfin library and Seerr catalogue.',
  position: 'above-results',
  isClientExposed: false,
  waitForResults: true,
  settingsSchema: [
    { key: 'jellyfinUrl', label: 'Jellyfin URL', type: 'text', placeholder: 'https://jellyfin.example.com' },
    { key: 'jellyfinKey', label: 'Jellyfin API key', type: 'password', secret: true },
    { key: 'jellyfinUserId', label: 'Jellyfin user ID (optional)', type: 'text', description: 'Scopes library queries to this user. An API key remains privileged.' },
    { key: 'seerrUrl', label: 'Seerr URL', type: 'text', placeholder: 'https://seerr.example.com' },
    { key: 'seerrKey', label: 'Seerr API key', type: 'password', secret: true },
    { key: 'searchAll', label: 'Search media for every query', type: 'checkbox', description: 'Otherwise only explicit movie, series or person queries and IMDb/TMDb results trigger lookups.' },
  ],
  async init(ctx) { if (ctx.template) wrapper = ctx.template; },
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
    const items = mergeResults(...outcomes.map((outcome) => outcome.status === 'fulfilled' ? outcome.value : [])).slice(0, 8);
    // Bound detail requests, including when a generic query returns many people.
    await Promise.all(items.filter((item) => item.source === 'seerr' && item.type === 'person').slice(0, 2).map(async (item) => {
      try { Object.assign(item, await clients.personSeerr(item.id)); } catch { /* Keep the search result if details fail. */ }
    }));
    if (!items.length && !failures.length) return empty();
    const warning = failures.length ? `<p role="status">${escapeHtml(failures.join('. '))}. Check connectivity and API settings.</p>` : '';
    return { title: '', html: wrapper.replace('{{content}}', () => `<h2>Your media</h2>${warning}<div class="media-library-grid">${items.map(renderCard).join('')}</div>`) };
  },
};
export default { slot };
