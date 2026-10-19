# monkeyscripts

A collection of Tampermonkey userscripts, kept in one place so they are easy to
find, install, and update.

## What it is

| Script | What it does |
|---|---|
| `userscripts/nyaa-magnet-multicopy.user.js` | Tick torrents on nyaa.si list pages and copy every magnet link at once. |

## Why

Nyaa.si gives you one magnet link at a time, behind a per-torrent page or one
click per row. This script adds a checkbox to every row of the torrent table
and a single copy button, so a batch of magnets lands on the clipboard as one
newline-separated block you can paste straight into a download client.

## Install

1. Install a userscript manager: [Tampermonkey](https://www.tampermonkey.net/)
   or [Violentmonkey](https://violentmonkey.github.io/get-it/).
2. Open the manager's dashboard and create a new script.
3. Paste the contents of `userscripts/nyaa-magnet-multicopy.user.js` over the
   template, then save.

This repository is private, so a raw install URL cannot be fetched by a browser
without credentials; update by pulling and re-pasting the file.

## Usage

Open any nyaa.si list page — search results, category listings, uploads. The
script adds:

- a checkbox at the start of every torrent row;
- a select-all checkbox in the table header;
- a "Copy magnets (n)" button above the table.

Tick the torrents you want (or the select-all box), then press the button. The
magnet links are copied one per line, in page order, and the button reports how
many were copied.

## License

MIT — see [LICENSE](LICENSE). Copyright (c) 2026 nathan.
