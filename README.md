# Jellyfin & Seerr for degoog

A starter **server-side slot plugin** following the extension structure used by [degoog-qol-improvements](https://codeberg.org/fccview/degoog-qol-improvements). It shows movie, series, and person profiles across the page above both search results and sidebar, using degoog's native **Full width above results** position (`full-width-above-results`). The Position selector also supports **At a glance** (the left-column glance area), **Knowledge panel** (the right-side knowledge area), and **Above results**. Existing installations must select the full-width position after updating if they have saved a different position. No client-side DOM relocation is needed. Written independently, with no runtime dependencies. Requires a modern degoog server runtime with `fetch` and `AbortSignal.timeout` (Node 20+ for local tests).

## What works

- Jellyfin library search, cast, summaries, ratings, people search, and watch-page links.
- Seerr catalogue search for movies, series and people, availability/request status, person biographies and filmography.
- Cross-service merging using TMDb IDs and media type, never ambiguous title matching.
- Partial results if a server fails; escaped HTML and server-only credentials.
- A featured profile with poster/backdrop, genres, rounded rating, runtime, release date, directors and cast portraits.
- Separate TMDb, IMDb (movies), Rotten Tomatoes critics and audience rating tiles when returned by Seerr. Movies use Seerr's optional `ratingscombined` endpoint; TV uses `ratings`. Missing/failed ratings do not prevent profile rendering. Seerr may contact its upstream rating providers; the plugin needs no extra provider keys.
- Movie budget and box-office revenue in USD, TMDb vote counts, release/production status distinct from library/Seerr availability, request counts, regional certifications and TV first/last air dates when available. Budget/revenue values of zero or missing are omitted; financial data does not represent profit.
- Actor profiles with photographs, expandable biographies, personal facts and dated filmography poster rails.
- Series season cards, expandable collections and up to eight alternative matches.
- Exact title/name and media-intent ranking; TMDb result IDs boost matching candidates. Only the featured entry receives detail requests.

The basic library integration has been confirmed working by the user. The rich-profile update is covered by mocked tests but still needs live visual/API validation. It has no playback, individual episode browser, or automatic request creation. Missing metadata is omitted; it does not fabricate a complete profile.

## Install and configure

1. Publish this repository to a Git host reachable by your degoog installation, then add its repository URL through degoog's extension repository workflow (the exact UI depends on your degoog version). The root `package.json` lists `plugins/media-library` as a slot plugin. Alternatively use your degoog version's documented local-plugin installation procedure; this project is not a standalone server.
2. Enable **Jellyfin & Seerr** and configure the required **Seerr URL** and **Seerr API key**. Jellyfin is optional; provide its URL and API key only if you want library availability and watch links.
3. For Jellyfin, create an API key in **Dashboard → API Keys**. Optionally enter a Jellyfin user ID to scope library searches. This does not turn the privileged key into a user-restricted credential.
4. For Seerr, obtain the API key from its general settings. Use its base URL, without `/api/v1`. Jellyseerr installations exposing the same API should also work, but have not been tested.
5. Search for `Alien movie`, `Breaking Bad series`, or `Sigourney Weaver actress`. You can enable **Search media for every query** for plain-title searches.

With the default setting, movie-related keywords or IMDb/TMDb web-result hosts trigger a **text search**. TMDb result IDs boost candidates returned by text search; IMDb IDs are not resolved. This version can still show ambiguous matches, with alternatives below the featured profile. API and browser links currently share each service's configured URL; that URL must be reachable both from degoog's server and your browser. Reverse-proxy URL subpaths are supported. Avoid redirecting URLs: API redirects are rejected to protect credentials.

## Architecture

```text
query + web results → server-side degoog slot
                     ├─ Jellyfin Items + Persons (library)
                     └─ Seerr search + featured movie/TV/person details
                         → normalize → merge provider IDs → rank → rich profile
```

- `plugins/media-library/api.js`: HTTP clients, timeouts, URL validation and normalized data.
- `plugins/media-library/index.js`: degoog lifecycle, query gating, merging and safe rendering.
- `plugins/media-library/presentation.js`: escaped rich profiles, artwork and expandable rails.
- `plugins/media-library/template.html` and `style.css`: panel shell and responsive light/dark styling.
- `test/`: mocked API and rendering tests.

Jellyfin calls `Items` (or `Users/{id}/Items`) and `Persons`. Seerr calls `api/v1/search`, `api/v1/movie/{id}`, `api/v1/tv/{id}`, `api/v1/person/{id}`, and `api/v1/person/{id}/combined_credits`. No direct TMDb API key is required. **Seerr still generally fetches metadata from TMDb upstream**; self-hosting Seerr is not an entirely offline metadata solution. Jellyfin-only mode searches already indexed library metadata.

## Privacy and security

API keys are marked secret in degoog's settings schema and sent only as HTTP headers. The slot is not client-exposed. It does not embed credentials in links or fetch authenticated images. Artwork paths returned by Seerr are restricted to the fixed `image.tmdb.org` origin. When available, degoog's signed image proxy is used; otherwise browsers load artwork directly from TMDb with no referrer. Direct artwork loading shares the browser's IP with TMDb's image service. Use HTTPS unless you explicitly accept plaintext traffic on a trusted network. Keys are powerful: keep degoog and its plugin settings limited to trusted administrators.

All enabled-service searches send the search term to those services; Seerr may forward it upstream. In a shared degoog deployment the panel exposes the configured library to people who can search. There is **no per-degoog-user Jellyfin/Seerr authorization**. Do not expose this plugin to untrusted users without adding identity-aware authorization. Configured service URLs are administrator-controlled, not derived from search text. Configure URLs only for trusted servers.

## Development

```sh
npm test
```

Tests use Node's built-in runner and mocked fetch; no installation or real credentials are needed. Next integration step: install on your degoog version and verify lifecycle/settings compatibility, server-side authenticated fetch, and live API responses. Future additions could include full result-ID resolution, individual episode panels, separate internal/public URLs, caching, and user-authenticated request creation with explicit confirmation. Request creation should not use the shared administrator key on behalf of arbitrary search users.
