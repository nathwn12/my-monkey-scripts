# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Versions are per script.

## [ytm-optimizer 1.0.4] - 2026-12-24

### Changed

- Removed code comments and redundant documentation. No behaviour change.

## [tiktok-assist 1.2.9] - 2026-12-24

### Changed

- Removed code comments and redundant documentation. No behaviour change.

## [nyaa-multi-copy 1.2.4] - 2026-12-24

### Changed

- Removed code comments and redundant documentation. No behaviour change.

## [npm-download-stats 1.1.4] - 2026-12-24

### Changed

- Removed code comments and redundant documentation. No behaviour change.

## [ytm-optimizer 1.0.3] - 2026-12-23

- The continuation token is now kept until its prefetch succeeds. A failed prefetch no longer loses the token, so the next scroll check retries the same continuation instead of waiting for a future response to capture a new one.

## [ytm-optimizer 1.0.1] - 2026-12-15

- Removed the app-wide animation squash layer (universal-selector transition and animation rules under `ytmusic-app`). Measured on Playwright against live music.youtube.com, it cost roughly 6x clean long-task time during hover and scroll interaction; without it the script runs at clean-page levels. Player-bar blur removal and content-visibility shelf rendering stay.

## [ytm-optimizer 1.0.0] - 2026-12-15

- Initial release: `userscripts/ytm-optimizer.user.js`, a Tampermonkey script for music.youtube.com with an in-memory youtubei API cache (browse, next, search, suggestions) with in-flight dedupe, hover/focus preload for playlists and albums, one-ahead continuation preload, instant animations, player volume/mute/rate memory, and image hints. Versions 1.2.3 (tiktok-assist), 1.1.0 (npm-download-stats), and 1.2.0 (nyaa-multi-copy) were unpublished intermediate bumps folded into 1.2.4, 1.1.1, and 1.2.1 respectively.

## [kick-optimizer 1.2.8] - 2026-12-23

- Resetting all Kick Optimizer memory now asks for confirmation first. Cancelling the prompt leaves every stored key untouched.

## [kick-optimizer 1.2.6] - 2026-12-20

- Saving a position no longer overwrites a stored position whose restore has not landed yet (until playback reaches it or the viewer seeks), so an ignored seek cannot replace the saved time with the opening seconds.

## [kick-optimizer 1.2.5] - 2026-12-19

- URL polling now handles navigation before enforcing media settings, so a reused player element is never seeked to the previous video's saved position or saved under the previous video's id.

## [kick-optimizer 1.2.4] - 2026-12-16

- Quality, volume, and seeking now also drive Kick's own IVS player instance (located through the page's React tree) instead of only the `<video>` element and menu DOM: auto-quality-mode is disabled and the top rendition is locked in, volume/mute are set where Kick actually keeps them (its element-level sync was reverting element-only changes), and restore escalates to the player's `seekTo` when element seeks are ignored. The menu-click and storage-seed paths remain as fallbacks, and the storage seed now writes both session and local storage.

## [kick-optimizer 1.2.3] - 2026-12-16

- Position restore no longer gets permanently blocked when Kick's player seeks on its own while you merely move the mouse: only real gestures (click, touch, keys, pointer held) count as your seek, and a landed restore clears the block.

## [kick-optimizer 1.2.2] - 2026-12-16

- Last-position saving no longer deletes the saved time when playback starts near zero: the under-3-seconds delete now requires a genuine user seek, SPA navigation no longer saves under the new video's id, and a playing replacement player can take over from a stale one.

## [kick-optimizer 1.2.1] - 2026-12-15

- Fast-animation style injection now retries until a document host exists instead of silently no-opping when it runs before `document.head` or `document.documentElement` is available.

## [tiktok-assist 1.2.8] - 2026-12-23

- The style-retry flag now resets when a retry run completes, on success and at the 100-try cap, so a later style check can schedule a fresh retry instead of hitting a permanent already-scheduled block.

## [tiktok-assist 1.2.6] - 2026-12-19

- Honors `prefers-reduced-motion`: when the user prefers reduced motion, the forced 80 ms transition and animation durations on `#column-list-container` now drop to 0 ms instead of overriding the user's setting with the 80 ms fast-scroll squash.

## [tiktok-assist 1.2.5] - 2026-12-15

- Style injection now waits for `document.head` (deferred to DOMContentLoaded with a bounded retry) and never appends to `document.documentElement` pre-parse, which could blank the TikTok document at document-start.

## [tiktok-assist 1.2.4] - 2026-12-11

- Video handling now tracks the intended video, validates the stored volume, and debounces volume persistence. Style injection falls back to a script-owned style element when `GM_addStyle` fails.

## [kick-optimizer 1.2.0] - 2026-12-14

- Auto-highest quality when no concrete quality is saved, auto-highest volume until you change it manually, one-second position saving plus saving on every completed seek, and near-instant animations and transitions across Kick.

## [kick-optimizer 1.1.0] - 2026-12-14

- Second pass: learns quality changes from Kick's own `stream_quality` key, falls back to the next lower menu quality, retries position restore for up to 10 seconds without fighting manual seeks, and reacts to in-page navigation instantly instead of only on the 500 ms poll.

## [kick-optimizer 1.0.0] - 2026-12-14

- Kick Optimizer remembers per-video playback position by video id, plus quality, volume, mute, and playback speed across Kick video pages.

## [tiktok-assist 1.2.2] - 2026-12-09

- Removed the comments pin because it did not work on the live site. The script returns to volume memory, the pause guard, and faster scrolling with zero UI.

## [tiktok-assist 1.2.1] - 2026-12-09

- The comments pin now finds the Comments tab by its label text inside the open panel. The previous button query matched no buttons on the live page, so the panel stayed on You may like.

## [tiktok-assist 1.2.0] - 2026-12-09

- Pins the side panel to the Comments tab on video pages with comments open, with zero transition and zero animation. The page is untouched when comments are hidden, and the script renders no UI.

## [tiktok-assist 1.1.0] - 2026-12-09

- Removed the auto-advance button, the power toggle, and every element the script rendered.

## [tiktok-assist 1.0.0] - 2026-12-08

- Remembers video volume across visits and blocks the pause that TikTok triggers on tab switch.

## [npm-download-stats 1.1.3] - 2026-12-23

- Cloned download panels no longer carry button semantics from the weekly block: role, tabindex, aria-expanded, and aria-haspopup are stripped from the clone root and its descendants, and the count element is a polite live region so screen readers announce loaded counts.

## [npm-download-stats 1.1.1] - 2026-12-11

- Cache reads and writes now validate counts, timestamps, and cache keys. Requests are deduplicated and retried, stale cache entries can be shown while fresh data loads, and navigation cancels superseded work. A non-retryable lifetime failure with no cache hides the panel, superseding the 1.0.2 row-retention behavior.

## [npm-download-stats 1.0.2] - 2026-12-09

- The lifetime count retries each API request up to three times with backoff and tolerates slow responses when several npm tabs are open. A failed request no longer removes the Lifetime row.

## [npm-download-stats 1.0.1] - 2026-12-09

- Renamed the script to "NPM Stats". The filename and update URL are unchanged.

## [npm-download-stats 1.0.0] - 2026-12-08

- Adds native-looking last-month and all-time download rows to npm package pages.

## [ytm-optimize] - 2026-12-08

- Removed `userscripts/ytm-optimize.user.js`. ytm-optimize is abandoned after the A/B found no speed gain beyond the press effect.

## [ytm-optimize 1.0.0] - 2026-12-08

- Initial release: `userscripts/ytm-optimize.user.js`, a Tampermonkey script that adds a press state to YouTube Music cards.

## [nyaa-multi-copy 1.2.3] - 2026-12-23

- The copy button and both checkboxes now get a 24px minimum target size inline at creation, so the injected controls stay usable touch targets without class changes.

## [nyaa-multi-copy 1.2.1] - 2026-12-11

- Selection handling now keeps per-table state, prunes disconnected rows, and shows the selected count on the copy button with a live status announcement.

## [nyaa-multi-copy 1.1.0] - 2026-12-08

- Minimal UI redesign: removed the injected style block and the top bar that held the copy control. The copy control moved into the Name column header with Bootstrap 3 classes. Copy behavior is unchanged. `@downloadURL` for automatic updates.

## [nyaa-multi-copy 0.1.0] - 2026-10-19

- Initial release: `userscripts/nyaa-magnet-multicopy.user.js`, a Tampermonkey script that ticks torrents on nyaa.si list pages and copies every selected magnet link as one newline-separated block. The file was later renamed to `userscripts/nyaa-multi-copy.user.js`.
