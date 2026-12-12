# Jellyfin Cast Web Receiver

[![CI](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/ci.yml/badge.svg)](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/ci.yml)
[![Security](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/security.yml/badge.svg)](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/security.yml)
[![CodeQL](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/codeql.yml/badge.svg)](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/codeql.yml)
[![Release](https://img.shields.io/github/v/release/TinkerNorth/jellyfin-chromecast)](https://github.com/TinkerNorth/jellyfin-chromecast/releases)
[![License: GPL-2.0-or-later](https://img.shields.io/github/license/TinkerNorth/jellyfin-chromecast)](LICENSE.md)

A zero-dependency, clean-architecture Google Cast Web Receiver (CAF v3) for [Jellyfin](https://jellyfin.org), maintained by [TinkerNorth](https://github.com/TinkerNorth) and forked from [`jellyfin/jellyfin-chromecast`](https://github.com/jellyfin/jellyfin-chromecast) under the GPL-2.0-or-later license.

## Highlights

- **Zero runtime npm dependencies (~19 kB gzipped)** — Custom `fetch`-based Jellyfin client with strict origin-scoped `MediaBrowser` `Authorization` headers, `keepalive` shutdown reporting, and native `AbortSignal` cancellation; no `@jellyfin/sdk` or `axios` overhead.
- **Explicit immutable FSM core** — Pure `(state, event) → { state, effects }` transitions under `src/domain/`, memoized DOM diffing, strict dependency injection, zero `window.*` globals, zero static singletons, and zero circular imports.
- **Reliable movie switching & TV UX** — Aborts superseded HTTP loads mid-flight, ignores stale `INTERRUPTED` events, displays a branded loading/transcode overlay while resolving, and keeps `<cast-media-player>` visible through playback.
- **Clean server resource hygiene** — Explicitly stops superseded FFmpeg transcode sessions on switch, stop, stream reload, fatal errors, and Cast `SHUTDOWN` / page unload (`keepalive: true`); deduplicates playback start and pause reports.
- **Fast startup & smart device profiles** — Keeps `activeTrackIds` empty when subtitles are off (preventing eager server-side MKV subtitle extraction stalls), orders video codecs most-capable first (`av1,hevc,h264` and `av1,vp9,vp8`), and applies realistic per-device bitrate ceilings while honoring explicit sender overrides.
- **Native CAF v3 + legacy ConnectSDK compatibility** — Wire-compatible with official Jellyfin Web and Android senders (`urn:x-cast:com.connectsdk`) plus native Cast `SEEK`, `EDIT_TRACKS_INFO`, `STOP`, and `QUEUE_UPDATE` interceptors and optional on-screen playback diagnostics (`ToggleStats`).
- **Zero-suppression, 100%-covered engineering** — ESLint 10 (`strictTypeChecked`, `--max-warnings=0`, `import-x/no-cycle`), Stylelint 18, Prettier 3.10, `tsc --noEmit`, repo-wide zero-suppression checks (source, tests, scripts, and workflows), **100% Vitest V8 coverage gates** (statements, branches, functions, and lines across all 24 runtime modules), Playwright real-Chromium E2E, CodeQL, OSV-Scanner, Gitleaks, SHA-pinned workflows, CycloneDX SBOMs, and automated tag releases.

## Using the Receiver with Jellyfin

### Option 1: Use the Hosted TinkerNorth Receiver

| Setting                      | Value                                    |
| ---------------------------- | ---------------------------------------- |
| Cast Receiver Application ID | `B6A716E6`                               |
| Receiver URL                 | `https://jellyfin-cast.tinkernorth.com/` |

On Jellyfin 10.9+ / 12.x, add a custom Cast Receiver entry in your Jellyfin server's `config/system.xml` (or via the Jellyfin API under `CastReceiverApplications`):

```xml
<CastReceiverApplications>
  <CastReceiverApplication>
    <Id>B6A716E6</Id>
    <Name>TinkerNorth</Name>
  </CastReceiverApplication>
  <CastReceiverApplication>
    <Id>F007D354</Id>
    <Name>Stable</Name>
  </CastReceiverApplication>
</CastReceiverApplications>
```

Then select **TinkerNorth** in each client under **User Settings → Playback → Google Cast version**.

### Option 2: Self-Host Your Own Receiver

1. Build the static receiver bundle with `npm ci && npm run build` (or download a versioned release archive from [GitHub Releases](https://github.com/TinkerNorth/jellyfin-chromecast/releases)).
2. Host the `dist/` directory over HTTPS (valid TLS certificate required by Google Cast devices).
3. Register a Custom Receiver in the [Google Cast SDK Developer Console](https://cast.google.com/publish/) pointing to your HTTPS URL, and add the generated Application ID to your Jellyfin server configuration.

## Development

Requires **Node.js 24+** (see `.nvmrc`) and **Python 3.12+** (for repository verification scripts).

```sh
npm ci
npm run hooks:install
npm run check
npm run test:e2e
```

Run the full local CI suite mirroring GitHub Actions:

```sh
sh scripts/ci-local.sh --allow-missing
```

Run fast iteration checks (skips Playwright E2E and external security scanners):

```sh
sh scripts/ci-local.sh --quick
```

Start the local Vite development server on port `9000`:

```sh
npm start
```

## Releases

Releases are cut strictly from semantic version tags (`vX.Y.Z`) matching an entry in [`CHANGELOG.md`](CHANGELOG.md). Pushing a release tag triggers [`.github/workflows/release.yml`](.github/workflows/release.yml), which:

1. Runs the shared TinkerNorth security gates (`_security.yml`).
2. Verifies tag and `CHANGELOG.md` consistency.
3. Stamps `package.json` with the tag version, verifies zero suppressions, runs `npm run check` and Playwright Chromium E2E tests, and builds `dist/`.
4. Packages `jellyfin-chromecast-<version>.zip`, a CycloneDX SBOM (`jellyfin-chromecast-<version>.cdx.json`), and `SHA256SUMS.txt`.
5. Deploys `dist/` to GitHub Pages (`https://jellyfin-cast.tinkernorth.com/`) and atomically publishes the GitHub Release.

## Documentation

- [Architecture Overview](docs/ARCHITECTURE.md)
- [Changelog](CHANGELOG.md)
- [Contributing Guide](CONTRIBUTING.md)
- [Security Policy](SECURITY.md)
- [Privacy Policy](PRIVACY.md)
- [Third-Party Attributions](THIRD_PARTY.md)
- [Code of Conduct](CODE_OF_CONDUCT.md)
- [License (GPL-2.0-or-later)](LICENSE.md)
