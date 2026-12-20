async function loadPhysicalStats(root) {
  const profile = root.querySelector('.ml-physical-stats[data-tmdb-id]');
  if (!profile || profile.dataset.loaded) return;
  profile.dataset.loaded = 'true';
  try {
    const response = await fetch(`/api/plugin/${__PLUGIN_ID__}/wikidata-physical-stats?tmdbId=${encodeURIComponent(profile.dataset.tmdbId)}`);
    if (!response.ok) throw new Error('Lookup failed');
    const result = await response.json();
    const stats = result?.stats;
    const values = { height: stats?.heightCm ? `${stats.heightCm} cm` : '', weight: stats?.weightKg ? `${stats.weightKg} kg` : '' };
    for (const [key, value] of Object.entries(values)) {
      const field = profile.querySelector(`[data-stat="${key}"]`);
      if (!field) continue;
      if (!value) field.remove();
      else field.textContent = `${key === 'height' ? 'Height' : 'Weight'} ${value}`;
    }
    if (!Object.values(values).some(Boolean)) profile.closest('div')?.remove();
    else if (typeof stats?.source === 'string' && /^https:\/\/www\.wikidata\.org\/entity\/Q\d+$/.test(stats.source)) {
      const row = document.createElement('span');
      row.className = 'ml-physical-source';
      const anchor = document.createElement('a');
      anchor.href = stats.source;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.textContent = 'Wikidata source';
      row.append(anchor);
      profile.append(row);
    }
  } catch {
    profile.closest('div')?.remove();
  }
}

function findPhysicalStats() {
  document.querySelectorAll('.ml-profile').forEach(loadPhysicalStats);
}

findPhysicalStats();
new MutationObserver(findPhysicalStats).observe(document.documentElement, { childList: true, subtree: true });
