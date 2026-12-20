const ENDPOINT = 'https://query.wikidata.org/sparql';

function quantity(binding, unitId) {
  const amount = Number(binding?.value);
  const unit = binding?.datatype === 'http://www.w3.org/2001/XMLSchema#decimal'
    ? binding.unit?.value : null;
  return Number.isFinite(amount) && amount > 0 && unit === `http://www.wikidata.org/entity/${unitId}`
    ? amount : null;
}

export async function wikidataPhysicalStats(tmdbId, fetchFn = globalThis.fetch) {
  if (!/^\d+$/.test(String(tmdbId))) return null;
  const query = `SELECT ?person ?height ?mass WHERE { ?person wdt:P4985 "${tmdbId}". OPTIONAL { ?person wdt:P2048 ?height. } OPTIONAL { ?person wdt:P2067 ?mass. } } LIMIT 1`;
  const url = new URL(ENDPOINT);
  url.searchParams.set('query', query);
  url.searchParams.set('format', 'json');
  try {
    const response = await fetchFn(url.href, {
      method: 'GET',
      headers: { Accept: 'application/sparql-results+json' },
      signal: AbortSignal.timeout(4000),
      redirect: 'error',
    });
    if (!response.ok) return null;
    const result = await response.json();
    const binding = result?.results?.bindings?.[0];
    if (!binding?.person?.value?.startsWith('http://www.wikidata.org/entity/Q')) return null;
    const heightMeters = quantity(binding.height, 'Q11573');
    const massKg = quantity(binding.mass, 'Q11570');
    if (heightMeters == null && massKg == null) return null;
    return {
      ...(heightMeters != null ? { heightCm: Math.round(heightMeters * 100) } : {}),
      ...(massKg != null ? { weightKg: Math.round(massKg * 10) / 10 } : {}),
      source: binding.person.value.replace(/^http:/, 'https:'),
    };
  } catch {
    return null;
  }
}
