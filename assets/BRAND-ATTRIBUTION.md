# Brand artwork attribution

`plugins/media-library/brands.js` embeds SVG artwork locally. There are no runtime network requests, fonts, images, gradients, or SVG IDs.

## Simple Icons

The Jellyfin, IMDb, The Movie Database (TMDb), and Rotten Tomatoes path data was retrieved from [Simple Icons](https://github.com/simple-icons/simple-icons) (`develop`) on 2026-12-14:

- [Jellyfin SVG](https://raw.githubusercontent.com/simple-icons/simple-icons/develop/icons/jellyfin.svg)
- [IMDb SVG](https://raw.githubusercontent.com/simple-icons/simple-icons/develop/icons/imdb.svg)
- [The Movie Database SVG](https://raw.githubusercontent.com/simple-icons/simple-icons/develop/icons/themoviedatabase.svg)
- [Rotten Tomatoes SVG](https://raw.githubusercontent.com/simple-icons/simple-icons/develop/icons/rottentomatoes.svg)

Simple Icons contributors release the collection under [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/); see the [upstream license and disclaimer](https://github.com/simple-icons/simple-icons/blob/develop/LICENSE.md). The artwork is supplied without warranty. CC0 does not grant trademark or patent rights; service names and marks remain the property of their respective owners. Use does not imply endorsement. Simple Icons renditions are not a claim that these files were obtained from official brand repositories.

Presentation modifications: decorative SVG attributes replace upstream titles and roles; static colors replace monochrome fills. Jellyfin's inner triangle is overlaid in blue using its original subpath. IMDb has an added yellow background behind its black path lettering. Rotten Tomatoes has an original green stem overlay on its red Simple Icons path. TMDb uses its unmodified wordmark path with a static mint fill.

## Original artwork (not official logos)

- **Seerr:** original service-inspired purple eye, not the official Seerr logo.
- **Yamtrack:** original service-inspired teal checklist/check symbol, not the official Yamtrack logo.
- **Rotten Tomatoes audience:** original red-and-white popcorn bucket, not an official audience mark.
- **Website:** original currentColor globe, not a service trademark.

These four drawings were created for this project. The eye and check deliberately serve as non-official fallbacks rather than reproductions of repository logos.
