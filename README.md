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

## Scripts

| Script | What it does | Version | Install |
| --- | --- | --- | --- |
| Nyaa Multi-Copy | Adds a checkbox to each nyaa.si torrent row and copies the selected magnet links to the clipboard. | 1.1.0 | [Raw file](https://github.com/nathwn12/my-monkey-scripts/raw/main/userscripts/nyaa-multi-copy.user.js) |
| TikTok Assist | Remembers video volume, blocks pause on tab switch, adds auto-advance, faster scroll, and a reversible master off. | 1.0.0 | [Raw file](https://github.com/nathwn12/my-monkey-scripts/raw/main/userscripts/tiktok-assist.user.js) |
| npm Download Stats | Adds last-month and all-time download counts to npm package pages. | 1.0.0 | [Raw file](https://github.com/nathwn12/my-monkey-scripts/raw/main/userscripts/npm-download-stats.user.js) |

## Update behavior

The script declares `@updateURL` and `@downloadURL` to its raw file.
Tampermonkey checks those URLs on its own schedule.
An update requires a higher `@version`.

## Permissions and privacy

Each script declares its grants in its own header.
Nyaa Multi-Copy declares `GM_setClipboard`.
It writes to the clipboard only when you press its button.
TikTok Assist declares `GM_getValue`, `GM_setValue`, and `GM_addStyle` and sends no data to a server.
npm Download Stats declares `GM_xmlhttpRequest`, `GM_getValue`, and `GM_setValue` with `@connect api.npmjs.org` and reads the public npm API without sending data to a server.
The scripts send no data to a server.
They record no telemetry.

## Repository layout

- `userscripts/` holds one file per script.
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
See [AGENTS.md](AGENTS.md) for the full policy.

## Links

- Repository: <https://github.com/nathwn12/my-monkey-scripts>
- Changelog: [CHANGELOG.md](CHANGELOG.md)
- License: [LICENSE](LICENSE) (MIT)
