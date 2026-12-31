<h1 align="center">my-monkey-scripts</h1>

<p align="center"><strong>Daily-driver Tampermonkey userscripts in vanilla JavaScript — one file each, no build step.</strong></p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-blue.svg"></a>
  <a href="https://github.com/nathwn12/my-monkey-scripts/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/nathwn12/my-monkey-scripts/actions/workflows/ci.yml/badge.svg"></a>
</p>

Five independent userscripts: faster, better-remembering TikTok, Kick and YouTube Music; multi-copy magnet links on Nyaa; and npm download counts on package pages.

## Quick Start

1. Install [Tampermonkey](https://www.tampermonkey.net/).
2. Open the raw URL of the script you want from the table below.
3. Accept the install prompt, then open the site the script targets.

For a pinned copy, save the script file, enable **Allow access to file
URLs** on its Tampermonkey details page, and drag the file into a browser
window. Disable automatic updates for that script, or remove its
`@updateURL` and `@downloadURL` lines, or the manager will update it away
from the kept copy. The `@version` tag records the kept version.

## Scripts

| Script | What it does | Version | Install |
| --- | --- | --- | --- |
| Nyaa Multi-Copy | Adds a checkbox to magnet-bearing rows on torrent-list pages and copies the selected magnet links. | 1.2.4 | [Raw file](https://github.com/nathwn12/my-monkey-scripts/raw/main/userscripts/nyaa-multi-copy.user.js) |
| TikTok Optimizer | Volume memory, pause guard, and faster scrolling on www.tiktok.com. | 1.2.9 | [Raw file](https://github.com/nathwn12/my-monkey-scripts/raw/main/userscripts/tiktok-assist.user.js) |
| Kick Optimizer | Position memory for recorded Kick videos, plus quality, volume, mute, and speed memory for live and recorded videos. | 1.2.8 | [Raw file](https://github.com/nathwn12/my-monkey-scripts/raw/main/userscripts/kick-optimizer.user.js) |
| YouTube Music Optimizer | API response cache and hover preload, player volume, mute, and rate memory, and image hints on music.youtube.com. | 1.0.4 | [Raw file](https://github.com/nathwn12/my-monkey-scripts/raw/main/userscripts/ytm-optimizer.user.js) |
| NPM Stats | Adds last-month and all-time download counts to npm package pages. | 1.1.4 | [Raw file](https://github.com/nathwn12/my-monkey-scripts/raw/main/userscripts/npm-download-stats.user.js) |

## Platform notes

- Any browser that supports Tampermonkey (Chrome, Edge, Firefox, Brave, Safari and others) — install the manager first, then the script.
- Each script targets specific sites only; see the table's "What it does" column for which pages it runs on.
- No build step and no dependencies: every script is a single `.user.js` file.

## Update behavior

Each script declares `@updateURL` and `@downloadURL` to its raw file on
`main`. Tampermonkey checks those URLs on its own schedule. An update
requires a higher `@version`. Disabling automatic updates pins the copy.

## Permissions and privacy

Each header declares its own grants. Highlights: Nyaa Multi-Copy uses
`GM_setClipboard` on button press only; the three optimizers use GM storage
for their memory keys; YouTube Music Optimizer also patches page `fetch`
and `XMLHttpRequest` only to cache and preload YouTube Music API responses
on music.youtube.com, with the cache kept in memory; NPM Stats uses
`GM_xmlhttpRequest` to `api.npmjs.org` with `@connect api.npmjs.org` and
sends only the package name and public date ranges. No telemetry or user
data goes elsewhere. Tampermonkey update checks contact GitHub raw URLs on
the manager schedule.

## Development

```sh
npm ci                 # install dev dependencies for the property tests
node --test            # stub harness tests (parse, init, metadata, storage, regressions)
node docs-check.mjs    # docs gate, report mode
node docs-check.mjs --strict
```

`tests/` holds the dev-only stub harness; it is not part of the shipped
scripts. See [AGENTS.md](AGENTS.md) for policy.

## Links

- Repository: <https://github.com/nathwn12/my-monkey-scripts>
- [Changelog](CHANGELOG.md)
- [License](LICENSE) (MIT)

## License

MIT — see [LICENSE](LICENSE).
