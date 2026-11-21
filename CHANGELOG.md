# Changelog

This file records the notable changes to flex-patchbay, newest first. The format follows Keep a Changelog, and the project follows Semantic Versioning. `npm run bump <type>` promotes `## [Unreleased]` to a version on release.

## [Unreleased]

### Added

### Fixed

## [0.1.0] - 2026-11-21

### Added

- Project inception: the vision (an npm package that starts a local proxy and a settings page, connecting any agent harness to any model provider with fallback across free tiers), the declared stack, LF line endings, and a backlog of 7 epics and 32 tasks.
- Package scaffold: one package with `src/server` (CLI and settings logic, compiled by `tsc`) and `src/web` (the settings page, built by Vite). The `flex-patchbay` bin answers `--version` and `--help`. `npm run build`, `npm test` and `npm run lint` run on TypeScript 7, Vitest and Biome. Only `dist/` ships to npm, and the package runs on Node 24.12 or later.
- `npm run bump <type>`, which runs a versioned copy of the kit's bump script in `scripts/bump.mjs`, so a fresh clone can release without restoring the kit.
- A GitHub Actions workflow that runs lint, tests and the build on every push, on Ubuntu and Windows with Node 24 and 26.
- Settings loading from a per-user folder: `%APPDATA%\flex-patchbay` on Windows, `~/Library/Application Support/flex-patchbay` on macOS, `$XDG_CONFIG_HOME/flex-patchbay` or `~/.config/flex-patchbay` on Linux, or the folder `FLEX_PATCHBAY_HOME` names. Keys come from `.env` and options from `settings.json`. A missing file reads as empty settings, and a malformed one returns an error with the file, the line or key, and the fix.
