# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Nothing yet.

## [1.1.0] - 2026-12-08

### Changed

- Minimal UI redesign: removed the injected style block and the navbar
  toolbar. The copy control moved into the Name column header with
  Bootstrap 3 classes. Copy behavior is unchanged.
- Renamed the script to Nyaa Multi-Copy. It now declares `@updateURL` and
  `@downloadURL` for automatic updates.

## [0.1.0] - 2026-10-19

### Added

- Initial release: `userscripts/nyaa-magnet-multicopy.user.js`, a Tampermonkey
  script that ticks torrents on nyaa.si list pages and copies every selected
  magnet link as one newline-separated block.
- A README covering what the repo holds, install, and usage.
