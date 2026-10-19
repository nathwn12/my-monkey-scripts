<h1 align="center">monkeyscripts</h1>
<p align="center"><strong>Collects my daily-driver userscripts for Tampermonkey users — vanilla JavaScript.</strong></p>
<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/nathwn12/monkeyscripts" alt="License" /></a>
  <img src="https://img.shields.io/github/languages/top/nathwn12/monkeyscripts" alt="Language" />
  <img src="https://img.shields.io/badge/platform-chrome--brave-2b3137?logo=googlechrome&logoColor=white" alt="Platform" />
</p>

## Install

Install Tampermonkey in Chrome or Brave, then paste the script URL into your browser's address bar and accept Tampermonkey's install prompt:

```text
https://github.com/nathwn12/monkeyscripts/raw/main/userscripts/nyaa-magnet-multicopy.user.js
```

No further setup: open any nyaa.si list page and the torrent table gains a checkbox column and a Copy magnets button.

### Or let your AI install it

```text
Install the Nyaa Magnet Multi-Copy userscript from nathwn12/monkeyscripts with Tampermonkey, then prove it works.
1. Open https://github.com/nathwn12/monkeyscripts/raw/main/userscripts/nyaa-magnet-multicopy.user.js and accept the install prompt.
2. First run: open any nyaa.si list page; the torrent table gains a checkbox column and a Copy magnets button.
3. Done when: the Tampermonkey dashboard lists Nyaa Magnet Multi-Copy 1.0.0 as installed, and a nyaa.si list page shows the checkbox column with the button reading Copy magnets (0).
If it fails, stop and paste the full output; do not improvise a fix.
```

### Offline or pinned

Install from a saved file instead: download `userscripts/nyaa-magnet-multicopy.user.js`, enable **Allow access to file URLs** on Tampermonkey's extension details page, then drag the file into a browser window. The saved file is your pin — its `@version` line records which version you keep.

## Use it

Open a nyaa.si list page and check the box beside each torrent you want — or the one in the table header to take every row. Press Copy magnets (N); the selected rows' magnet links are copied to the clipboard, one per line, in the order the rows appear. The button stays disabled while nothing is selected.

## What you get

- `userscripts/nyaa-magnet-multicopy.user.js` — checkboxes on every nyaa.si torrent row, a header select-all, and a Copy magnets button that copies the selected magnet links newline-joined.

## Requirements

- Chrome or Brave, with Tampermonkey installed.
- No build step and no dependencies: the script is a single file.

## Links

- Repository: https://github.com/nathwn12/monkeyscripts
- Script: [userscripts/nyaa-magnet-multicopy.user.js](userscripts/nyaa-magnet-multicopy.user.js)
- Changelog: [CHANGELOG.md](CHANGELOG.md)
- License: [LICENSE](LICENSE) (MIT)
- Tampermonkey: https://www.tampermonkey.net/

<!-- nathwn12 house footer: identical in every repo. Do not edit. -->
<p align="center">
  <a href="https://github.com/nathwn12"><img src="assets/signature.svg" width="96" alt="nathwn12" /></a>
</p>
<p align="center">
  <sub>Built by <a href="https://github.com/nathwn12">nathwn12</a> · <a href="https://github.com/nathwn12?tab=repositories">All projects</a></sub>
</p>
