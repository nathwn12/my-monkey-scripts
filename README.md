# my-monkey-scripts

A collection of independent Tampermonkey userscripts.
Each script lives in one file and does one job.
Every script uses vanilla JavaScript.
The collection has no build step and no dependencies.

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/).
2. Open the raw URL of the script you want from the table below.
3. Accept the install prompt that Tampermonkey shows.

### Offline or pinned install

Install from a saved file instead.
Download the script file from the table below.
Enable **Allow access to file URLs** on the Tampermonkey details page.
Then drag the saved file into a browser window.
The saved file is your pin.
Its `@version` tag records the version you keep.
Disable automatic updates for that script on its Tampermonkey details page.
Or remove `@updateURL` and `@downloadURL` from the local copy.
Otherwise the manager can update the script away from the kept version.

## Usage

Install a script with the steps in [Install](#install) above.
Open the raw URL from the table below.
Accept the install prompt that Tampermonkey shows.
Then open the site the script you installed targets.
Nyaa Multi-Copy adds a checkbox to magnet-bearing rows.
Press its button to copy the selected magnet links to the clipboard.
TikTok Optimizer provides volume memory, a pause guard, and faster scrolling on www.tiktok.com pages.
Kick Optimizer provides position memory for recorded videos plus quality, volume, mute, and playback speed memory for live and recorded videos on kick.com.
YouTube Music Optimizer caches YouTube Music API responses, preloads playlists and albums on hover, remembers player volume, mute, and rate, and hints images on music.youtube.com pages.
NPM Stats adds last-month and all-time download counts to npm package pages.

## Scripts

| Script | What it does | Version | Install |
| --- | --- | --- | --- |
| Nyaa Multi-Copy | Acts only on pages containing torrent-list tables / magnet-bearing rows. Adds a checkbox to those rows and copies the selected magnet links to the clipboard. | 1.2.3 | [Raw file](https://github.com/nathwn12/my-monkey-scripts/raw/main/userscripts/nyaa-multi-copy.user.js) |
| TikTok Optimizer | Volume memory, pause guard, and faster scrolling for TikTok on www.tiktok.com pages. | 1.2.8 | [Raw file](https://github.com/nathwn12/my-monkey-scripts/raw/main/userscripts/tiktok-assist.user.js) |
| Kick Optimizer | Position memory for recorded Kick videos, plus highest quality and volume, mute, and speed memory for live and recorded videos on kick.com, with instant animations. | 1.2.8 | [Raw file](https://github.com/nathwn12/my-monkey-scripts/raw/main/userscripts/kick-optimizer.user.js) |
| YouTube Music Optimizer | API response cache and hover preload for playlists and albums, player volume, mute, and rate memory, and image hints on music.youtube.com pages. | 1.0.3 | [Raw file](https://github.com/nathwn12/my-monkey-scripts/raw/main/userscripts/ytm-optimizer.user.js) |
| NPM Stats | Adds last-month and all-time download counts to npm package pages. | 1.1.3 | [Raw file](https://github.com/nathwn12/my-monkey-scripts/raw/main/userscripts/npm-download-stats.user.js) |

## Update behavior

The script declares `@updateURL` and `@downloadURL` to its raw file.
Auto-update follows new `@version` bumps on this repository's `main` branch raw files.
Tampermonkey checks those URLs on its own schedule.
An update requires a higher `@version`.
Disabling automatic updates in Tampermonkey pins the installed copy.

## Permissions and privacy

Each script declares its grants in its own header.
Nyaa Multi-Copy declares `GM_setClipboard`.
It writes to the clipboard only when you press its button.
TikTok Optimizer declares `GM_getValue`, `GM_setValue`, and `GM_addStyle`.
Kick Optimizer declares `GM_getValue`, `GM_setValue`, `GM_registerMenuCommand`, and `GM_addStyle`.
YouTube Music Optimizer declares `GM_getValue`, `GM_setValue`, and `unsafeWindow`.
It stores only player volume, mute, and rate memory, and it has no settings or menu commands.
It patches page fetch and XMLHttpRequest only to cache and preload YouTube Music API responses on music.youtube.com.
The cache stays in memory, and no data leaves that origin.
NPM Stats declares `GM_xmlhttpRequest`, `GM_getValue`, and `GM_setValue` with `@connect api.npmjs.org`.
NPM Stats sends only the requested package name and public `from`/`to` date ranges to `api.npmjs.org` for a public download-count lookup.
It caches results locally via GM storage.
The scripts record no telemetry and send no user data elsewhere.
Tampermonkey update checks contact GitHub raw file URLs on the manager schedule.

## Repository layout

- `userscripts/` holds one file per script.
- `tests/` holds the dev-only stub harness (not shipped in userscripts).
- Each file is a self-contained userscript.
- The repository has no package manager.

## Development

Run the docs gate from the repository root.

```sh
node docs-check.mjs
```

The command runs in report mode by default.
Findings print to the output and do not fail the command.
Strict mode is earned by a clean report, per repository policy.
A claim without a command is unverified.
Report the command and its exit beside every result.

### Tests

Run the stub harness tests from the repository root.

```sh
node --test
```

The harness is zero-dependency and dev-only, like `docs-check.mjs`.
It lives under `tests/` and covers parse, init, idle, flood, metadata, storage, and regression checks.
Shipped scripts keep the promise above: no build step and no dependencies.
See [AGENTS.md](AGENTS.md) for the full policy.

## Links

- Repository: <https://github.com/nathwn12/my-monkey-scripts>
- Changelog: [CHANGELOG.md](CHANGELOG.md)
- License: [LICENSE](LICENSE) (MIT)

## License

This repository is released under the MIT License.
See [LICENSE](LICENSE) for the full text.

