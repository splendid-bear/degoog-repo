# Jellyfin & Seerr for degoog

A starter **server-side slot plugin** following the extension structure used by [degoog-qol-improvements](https://codeberg.org/fccview/degoog-qol-improvements). It shows movie, series, and person results above web search results. Written independently, with no runtime dependencies. Requires a modern degoog server runtime with `fetch` and `AbortSignal.timeout` (Node 20+ for local tests).

## What works

- Jellyfin library search, cast, summaries, ratings, people search, and watch-page links.
- Seerr catalogue search for movies, series and people, availability/request status, person biographies and filmography.
- Cross-service merging using TMDb IDs and media type, never ambiguous title matching.
- Partial results if a server fails; escaped HTML and server-only credentials.
- Up to eight cards, with at most two person detail lookups per search.

This is an initial implementation, **not yet tested inside a running degoog instance or against live Jellyfin/Seerr servers**. It intentionally has no posters, playback, episode browser, or automatic request creation.

## Install and configure

1. Publish this repository to a Git host reachable by your degoog installation, then add its repository URL through degoog's extension repository workflow (the exact UI depends on your degoog version). The root `package.json` lists `plugins/media-library` as a slot plugin. Alternatively use your degoog version's documented local-plugin installation procedure; this project is not a standalone server.
2. Enable **Jellyfin & Seerr** and configure one or both URL/key pairs in the plugin settings.
3. For Jellyfin, create an API key in **Dashboard → API Keys**. Optionally enter a Jellyfin user ID to scope library searches. This does not turn the privileged key into a user-restricted credential.
4. For Seerr, obtain the API key from its general settings. Use its base URL, without `/api/v1`. Jellyseerr installations exposing the same API should also work, but have not been tested.
5. Search for `Alien movie`, `Breaking Bad series`, or `Sigourney Weaver actress`. You can enable **Search media for every query** for plain-title searches.

With the default setting, movie-related keywords or IMDb/TMDb web-result hosts trigger a **text search**. Result IDs are not resolved yet: unlike the reference extension, this version can show ambiguous matches. API and browser links currently share each service's configured URL; that URL must be reachable both from degoog's server and your browser. Reverse-proxy URL subpaths are supported. Avoid redirecting URLs: API redirects are rejected to protect credentials.

## Architecture

```text
query + web results → server-side degoog slot
                     ├─ Jellyfin Items + Persons (library)
                     └─ Seerr search + optional person details (catalogue)
                         → normalize → merge provider IDs → escaped HTML cards
```

- `plugins/media-library/api.js`: HTTP clients, timeouts, URL validation and normalized data.
- `plugins/media-library/index.js`: degoog lifecycle, query gating, merging and safe rendering.
- `plugins/media-library/template.html` and `style.css`: panel shell and responsive cards.
- `test/`: mocked API and rendering tests.

Jellyfin calls `Items` (or `Users/{id}/Items`) and `Persons`. Seerr calls `api/v1/search`, `api/v1/person/{id}`, and `api/v1/person/{id}/combined_credits`. No direct TMDb API key is required. **Seerr still generally fetches metadata from TMDb upstream**; self-hosting Seerr is not an entirely offline metadata solution. Jellyfin-only mode searches already indexed library metadata.

## Privacy and security

API keys are marked secret in degoog's settings schema and sent only as HTTP headers. The slot is not client-exposed. It does not embed credentials in links or fetch authenticated images. Use HTTPS unless you explicitly accept plaintext traffic on a trusted network. Keys are powerful: keep degoog and its plugin settings limited to trusted administrators.

All enabled-service searches send the search term to those services; Seerr may forward it upstream. In a shared degoog deployment the panel exposes the configured library to people who can search. There is **no per-degoog-user Jellyfin/Seerr authorization**. Do not expose this plugin to untrusted users without adding identity-aware authorization. Configured service URLs are administrator-controlled, not derived from search text. Configure URLs only for trusted servers.

## Development

```sh
npm test
```

Tests use Node's built-in runner and mocked fetch; no installation or real credentials are needed. Next integration step: install on your degoog version and verify lifecycle/settings compatibility, server-side authenticated fetch, and live API responses. Future additions could include an authenticated image proxy, result-ID resolution, detail/season panels, separate internal/public URLs, caching, and user-authenticated request creation with explicit confirmation. Request creation should not use the shared administrator key on behalf of arbitrary search users.
