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
  1: 'Not available in library',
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

function imagePath(value) {
  return typeof value === 'string' && /^\/(?!\/)/.test(value) && !/[?#\\]/.test(value)
    ? value : '';
}

function list(value) {
  return Array.isArray(value) ? value : [];
}

function names(value) {
  return list(value).map((item) => text(item?.name)).filter(Boolean);
}

function productionCompanies(value) {
  return list(value).map((item) => typeof item === 'string'
    ? { name: item, logoPath: '' }
    : { name: text(item?.name), logoPath: imagePath(item?.logoPath || item?.logo_path) })
    .filter((item) => item.name);
}

function releaseDate(item) {
  return text(item.releaseDate || item.release_date || item.firstAirDate || item.first_air_date);
}

function seerrItem(item, base, forcedType, includeKnownFor = true) {
  const type = forcedType ?? item.mediaType ?? item.media_type;
  if (!['movie', 'tv', 'person'].includes(type) || item.id == null) return null;
  return {
    source: 'seerr',
    id: String(item.id),
    type,
    title: text(item.title || item.name),
    overview: text(type === 'person' ? item.biography || item.overview : item.overview),
    year: year(releaseDate(item)),
    rating: item.voteAverage ?? item.vote_average ?? null,
    posterPath: imagePath(item.posterPath || item.poster_path || item.profilePath || item.profile_path),
    backdropPath: imagePath(item.backdropPath || item.backdrop_path),
    department: text(item.knownForDepartment || item.known_for_department),
    popularity: item.popularity ?? null,
    knownFor: includeKnownFor ? list(item.knownFor ?? item.known_for)
      .filter((credit) => credit && typeof credit === 'object')
      .slice(0, 20).map((credit) => seerrItem(credit, base, undefined, false)).filter(Boolean) : [],
    href: endpoint(base, `${type}/${segment(item.id)}`).href,
    providerIds: { Tmdb: String(item.id) },
    cast: [],
    status: STATUSES[item.mediaInfo?.status] ?? (item.mediaInfo?.status == null ? 'Not available in library' : 'Unknown'),
  };
}

function positiveNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function ratingUrl(value, host) {
  try {
    if (typeof value !== 'string') return '';
    const url = new URL(value);
    return url.protocol === 'https:' && [host, `www.${host}`].includes(url.hostname) &&
      !url.username && !url.password && !url.port ? url.href : '';
  } catch { return ''; }
}

// Seerr movie ratingscombined wraps rt/imdb; TV ratings returns RTRating directly.
function ratings(item, data, type) {
  const result = [];
  const add = (source, label, value, max, url = '') => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max) return;
    result.push({ source, label, value, max, ...(url ? { url } : {}) });
  };
  add('tmdb', 'TMDb', item.voteAverage ?? item.vote_average, 10);
  const rt = type === 'movie' ? data?.rt : data;
  add('rottenTomatoes', 'Rotten Tomatoes critics', rt?.criticsScore, 100,
    ratingUrl(rt?.url, 'rottentomatoes.com'));
  add('rottenTomatoes', 'Rotten Tomatoes audience', rt?.audienceScore, 100,
    ratingUrl(rt?.url, 'rottentomatoes.com'));
  if (type === 'movie') add('imdb', 'IMDb', data?.imdb?.criticsScore, 10,
    ratingUrl(data?.imdb?.url, 'imdb.com'));
  return result;
}

function releaseDetails(item, type) {
  if (type === 'tv') return list(item.contentRatings?.results).filter(Boolean)
    .map((entry) => ({ country: text(entry.iso_3166_1), certification: text(entry.rating) }))
    .filter((entry) => entry.country && entry.certification);
  return list(item.releases?.results).filter(Boolean).flatMap((entry) =>
    list(entry.release_dates).filter(Boolean).map((release) => ({
      country: text(entry.iso_3166_1), certification: text(release.certification),
      releaseDate: text(release.release_date),
      type: Number.isInteger(release.type) && release.type >= 1 && release.type <= 6 ? release.type : null,
    }))).filter((entry) => entry.country && (entry.certification || entry.releaseDate));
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
      // Seerr's OpenAPI validator rejects form-style '+' encoding for spaces.
      url.search = Object.entries(parameters).map(([name, value]) =>
        `${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`).join('&');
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
          .map((item) => seerrItem(item, seerr.base)).filter(Boolean).slice(0, 20);
      } catch (error) {
        throw preserveFailure(error);
      }
    },

    async mediaSeerr(type, id) {
      if (!seerr.enabled) return null;
      try {
        if (!['movie', 'tv'].includes(type)) throw new Error('Invalid media type');
        const path = `api/v1/${type}/${segment(id)}`;
        const [item, ratingData] = await Promise.all([
          get(seerr, 'seerr', path),
          get(seerr, 'seerr', `${path}/${type === 'movie' ? 'ratingscombined' : 'ratings'}`)
            .catch(() => null),
        ]);
        const normalized = seerrItem(item, seerr.base, type);
        if (!normalized) throw new Error();
        return {
          ...normalized,
          runtime: type === 'movie' ? item.runtime ?? null
            : list(item.episodeRunTime ?? item.episode_run_time)[0] ?? null,
          tagline: text(item.tagline),
          genres: names(item.genres),
          originalTitle: text(item.originalTitle || item.original_title || item.originalName || item.original_name),
          releaseDate: releaseDate(item),
          language: text(item.originalLanguage || item.original_language),
          productionCompanies: productionCompanies(item.productionCompanies ?? item.production_companies),
          networks: names(item.networks),
          homepage: text(item.homepage),
          imdbId: text(item.externalIds?.imdbId || item.external_ids?.imdb_id || item.imdbId || item.imdb_id),
          mediaStatus: normalized.status,
          productionStatus: text(item.status),
          budget: type === 'movie' ? positiveNumber(item.budget) : null,
          revenue: type === 'movie' ? positiveNumber(item.revenue) : null,
          voteCount: count(item.voteCount ?? item.vote_count),
          originalLanguage: text(item.originalLanguage || item.original_language),
          ratings: ratings(item, ratingData, type),
          requestCount: Array.isArray(item.mediaInfo?.requests) ? item.mediaInfo.requests.length : null,
          releaseDetails: releaseDetails(item, type),
          firstAirDate: text(item.firstAirDate || item.first_air_date),
          lastAirDate: text(item.lastAirDate || item.last_air_date),
          seasons: list(item.seasons).filter(Boolean).map((season) => ({
            number: season.seasonNumber ?? season.season_number ?? null,
            name: text(season.name),
            episodeCount: season.episodeCount ?? season.episode_count ?? null,
            airDate: text(season.airDate || season.air_date),
            overview: text(season.overview),
            posterPath: imagePath(season.posterPath || season.poster_path),
          })),
          cast: list(item.credits?.cast).filter((person) => person && person.id != null).map((person) => ({
            name: text(person.name), role: text(person.character), id: String(person.id),
            href: endpoint(seerr.base, `person/${segment(person.id)}`).href,
            posterPath: imagePath(person.profilePath || person.profile_path),
          })),
          crew: [...new Set(list(item.credits?.crew).filter((person) => person?.job === 'Director')
            .map((person) => text(person.name)).filter(Boolean))],
        };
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
          get(seerr, 'seerr', `${path}/combined_credits`).catch(() => ({})),
        ]);
        const normalized = seerrItem(person, seerr.base, 'person');
        if (!normalized) throw new Error();
        Object.assign(normalized, {
          birthday: text(person.birthday),
          deathday: text(person.deathday),
          birthplace: text(person.placeOfBirth || person.place_of_birth),
          biography: text(person.biography),
          profilePath: imagePath(person.profilePath || person.profile_path),
        });
        const seen = new Set();
        normalized.credits = [
          ...(Array.isArray(credits.cast) ? credits.cast : []),
          ...(Array.isArray(credits.crew) ? credits.crew : []),
        ].filter((item) => item && ['movie', 'tv'].includes(item.mediaType ?? item.media_type))
          .sort((a, b) => releaseDate(b).localeCompare(releaseDate(a)))
          .map((item) => seerrItem(item, seerr.base)).filter(Boolean)
          .filter((item) => {
            const key = `${item.type}:${item.id}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          }).slice(0, 36);
        return normalized;
      } catch (error) {
        throw preserveFailure(error);
      }
    },
  };
}
