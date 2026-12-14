const TIMEOUT_MS = 4000;
const failureReasons = new WeakMap();
const reasons = {
  timeout: 'Request timed out',
  json: 'Invalid JSON response',
  policy: 'Blocked by outgoing host policy',
  network: 'Network, TLS or redirect failure',
};

export class MediaLibraryError extends Error {
  constructor(kind = 'network', status) {
    const reason = kind === 'http' && Number.isInteger(status) && status >= 100 && status <= 599
      ? `HTTP ${status}` : Object.hasOwn(reasons, kind) ? reasons[kind] : reasons.network;
    super(reason);
    this.name = 'MediaLibraryError';
    failureReasons.set(this, reason);
  }
}

export function failureReason(error) {
  return failureReasons.get(error) || reasons.network;
}

function requestFailure(error) {
  // Inspect only known signals; never retain upstream messages, causes or properties.
  try {
    if (typeof error?.message === 'string' && error.message.startsWith('Outgoing host not allowed:')) {
      return new MediaLibraryError('policy');
    }
    if (['TimeoutError', 'AbortError'].includes(error?.name) ||
        ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(error?.cause?.code)) {
      return new MediaLibraryError('timeout');
    }
  } catch { /* Arbitrary thrown values may have throwing getters. */ }
  return new MediaLibraryError();
}

function preserveFailure(error) {
  return failureReasons.has(error) ? error : new MediaLibraryError();
}
const STATUSES = {
  1: 'Unknown',
  2: 'Requested',
  3: 'Processing',
  4: 'Partially available',
  5: 'Available',
};

function configuration(settings, prefix) {
  const value = settings[`${prefix}Url`];
  const key = settings[`${prefix}Key`];
  let base = null;
  if (value !== undefined && value !== null && value !== '') {
    try {
      if (typeof value !== 'string') throw new Error();
      base = new URL(value);
      if (!['http:', 'https:'].includes(base.protocol) || base.username ||
          base.password || base.search || base.hash || value.includes('?') ||
          value.includes('#')) throw new Error();
      base.pathname = base.pathname.replace(/\/+$/, '') + '/';
    } catch {
      throw new Error(`Invalid ${prefix} configuration`);
    }
  }
  if (key !== undefined && key !== null && typeof key !== 'string') {
    throw new Error(`Invalid ${prefix} configuration`);
  }
  return { base, key, enabled: Boolean(base && key) };
}

function endpoint(base, path) {
  // Append rather than resolve an absolute path, preserving reverse-proxy subpaths.
  const url = new URL(base);
  url.pathname += path;
  return url;
}

function segment(value) {
  const text = String(value);
  if (!text || text === '.' || text === '..') throw new Error('Invalid identifier');
  return encodeURIComponent(text);
}

function text(value) {
  return typeof value === 'string' ? value : '';
}

function year(value) {
  const match = /^(\d{4})/.exec(text(value));
  return match ? Number(match[1]) : null;
}

function jellyfinItem(item, base) {
  const type = { Movie: 'movie', Series: 'tv', Person: 'person' }[item.Type];
  if (!type || item.Id == null) return null;
  const href = endpoint(base, 'web/');
  href.hash = `/details?id=${encodeURIComponent(String(item.Id))}`;
  return {
    source: 'jellyfin',
    id: String(item.Id),
    type,
    title: text(item.Name),
    overview: text(item.Overview),
    year: item.ProductionYear ?? null,
    rating: item.CommunityRating ?? null,
    href: href.href,
    providerIds: item.ProviderIds && typeof item.ProviderIds === 'object'
      ? { ...item.ProviderIds } : {},
    cast: Array.isArray(item.People)
      ? item.People.map((person) => ({ name: text(person.Name), role: text(person.Role) }))
      : [],
    status: 'In your library',
  };
}

function seerrItem(item, base, forcedType) {
  const type = forcedType ?? item.media_type;
  if (!['movie', 'tv', 'person'].includes(type) || item.id == null) return null;
  return {
    source: 'seerr',
    id: String(item.id),
    type,
    title: text(item.title || item.name),
    overview: text(type === 'person' ? item.biography || item.overview : item.overview),
    year: year(item.release_date || item.first_air_date),
    rating: item.vote_average ?? null,
    href: endpoint(base, `${type}/${segment(item.id)}`).href,
    providerIds: { Tmdb: String(item.id) },
    cast: [],
    status: STATUSES[item.mediaInfo?.status] ?? 'Unknown',
  };
}

/** Server-side clients. Missing URL/key pairs disable the corresponding service. */
export function createClients(settings = {}, fetchFn = globalThis.fetch) {
  if (!settings || typeof settings !== 'object') throw new Error('Invalid configuration');
  const jellyfin = configuration(settings, 'jellyfin');
  const seerr = configuration(settings, 'seerr');
  const userId = settings.jellyfinUserId;
  if (userId != null && typeof userId !== 'string') {
    throw new Error('Invalid jellyfin configuration');
  }

  async function get(config, service, path, parameters = {}) {
    try {
      const url = endpoint(config.base, path);
      for (const [name, value] of Object.entries(parameters)) {
        url.searchParams.set(name, value);
      }
      const response = await fetchFn(url.href, {
        method: 'GET',
        headers: service === 'jellyfin'
          ? { Authorization: `MediaBrowser Client="degoog", Device="Server", DeviceId="degoog-media-library", Version="0.1.0", Token=${JSON.stringify(config.key.trim())}` }
          : { 'X-Api-Key': config.key },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error',
      });
      if (!response.ok) throw new MediaLibraryError('http', response.status);
      try {
        return await response.json();
      } catch (error) {
        // Body reads can time out as well as fail JSON parsing.
        const failure = requestFailure(error);
        if (failureReason(failure) !== reasons.network) throw failure;
        if (error?.name === 'SyntaxError') throw new MediaLibraryError('json');
        throw failure;
      }
    } catch (error) {
      throw failureReasons.has(error) ? error : requestFailure(error);
    }
  }

  return {
    async searchJellyfin(query) {
      if (!jellyfin.enabled) return [];
      try {
        const path = userId ? `Users/${segment(userId)}/Items` : 'Items';
        const [data, persons] = await Promise.all([
          get(jellyfin, 'jellyfin', path, {
            SearchTerm: query,
            Recursive: 'true',
            IncludeItemTypes: 'Movie,Series',
            Fields: 'Overview,ProviderIds,People',
            Limit: '12',
          }),
          get(jellyfin, 'jellyfin', 'Persons', {
            SearchTerm: query,
            Fields: 'Overview,ProviderIds',
            Limit: '6',
            ...(userId ? { UserId: userId } : {}),
          }),
        ]);
        const items = (Array.isArray(data.Items) ? data.Items : [])
          .filter((item) => item && ['Movie', 'Series'].includes(item.Type))
          .map((item) => jellyfinItem(item, jellyfin.base)).filter(Boolean).slice(0, 12);
        const people = (Array.isArray(persons.Items) ? persons.Items : [])
          .filter((item) => item && typeof item === 'object')
          .map((item) => jellyfinItem({ ...item, Type: item.Type ?? 'Person' }, jellyfin.base))
          .filter(Boolean).slice(0, 6);
        return [...items, ...people];
      } catch (error) {
        throw preserveFailure(error);
      }
    },

    async searchSeerr(query) {
      if (!seerr.enabled) return [];
      try {
        const data = await get(seerr, 'seerr', 'api/v1/search', { query, page: '1' });
        return (Array.isArray(data.results) ? data.results : [])
          .filter((item) => item && typeof item === 'object')
          .map((item) => seerrItem(item, seerr.base)).filter(Boolean);
      } catch (error) {
        throw preserveFailure(error);
      }
    },

    async personSeerr(id) {
      if (!seerr.enabled) return null;
      try {
        const path = `api/v1/person/${segment(id)}`;
        const [person, credits] = await Promise.all([
          get(seerr, 'seerr', path),
          get(seerr, 'seerr', `${path}/combined_credits`),
        ]);
        const normalized = seerrItem(person, seerr.base, 'person');
        if (!normalized) throw new Error();
        const seen = new Set();
        normalized.credits = [
          ...(Array.isArray(credits.cast) ? credits.cast : []),
          ...(Array.isArray(credits.crew) ? credits.crew : []),
        ].filter((item) => item && ['movie', 'tv'].includes(item.media_type))
          .map((item) => seerrItem(item, seerr.base)).filter(Boolean)
          .filter((item) => {
            const key = `${item.type}:${item.id}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          }).slice(0, 12);
        return normalized;
      } catch (error) {
        throw preserveFailure(error);
      }
    },
  };
}
