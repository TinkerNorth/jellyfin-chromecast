# Jellyfin Cast Web Receiver

[![CI](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/ci.yml/badge.svg)](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/ci.yml)
[![Security](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/security.yml/badge.svg)](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/security.yml)
[![CodeQL](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/codeql.yml/badge.svg)](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/codeql.yml)
[![Release](https://img.shields.io/github/v/release/TinkerNorth/jellyfin-chromecast)](https://github.com/TinkerNorth/jellyfin-chromecast/releases)
[![License: GPL-2.0-or-later](https://img.shields.io/github/license/TinkerNorth/jellyfin-chromecast)](LICENSE.md)

A zero-dependency, clean-architecture Google Cast Web Receiver (CAF v3) for [Jellyfin](https://jellyfin.org), maintained by [TinkerNorth](https://github.com/TinkerNorth) and forked from [`jellyfin/jellyfin-chromecast`](https://github.com/jellyfin/jellyfin-chromecast) under the GPL-2.0-or-later license.

## Highlights

- **Zero runtime npm dependencies (~32 kB gzipped)** — Custom `fetch`-based Jellyfin client with strict origin-scoped `MediaBrowser` `Authorization` headers, `keepalive` shutdown reporting, and native `AbortSignal` cancellation; no `@jellyfin/sdk` or `axios` overhead.
- **Surround, HDR & Client-Side Subtitle Engine** — Advertises 5.1/7.1 surround passthrough (`eac3`, `ac3`, `opus`, `flac`, `alac`, `dts`) over fMP4 HLS & MP4, explicitly probes HDR10 / HLG / Dolby Vision / Atmos, and renders Blu-ray **PGS (`.sup`)** and styled **ASS/SSA** subtitles directly on a synchronized `<canvas>` overlay — eliminating 4K HDR burn-in transcodes and startup subtitle stalls.
- **Smart Player Intelligence & Surgical Recovery** — Shaka buffer/retry tuning, dynamic `autoResumeDuration`, 15-second buffering stall watchdog, multi-step surgical recovery (`retry → stereo → SDR → H.264 → transcode → error toast`), Media Segments Intro/Recap auto-skip, background next-episode prefetching with a gapless **Up Next** countdown card, Trickplay sprite seek previews, and native CAF v3 `QueueManager` sync.
- **Modern TV UX, Music Mode & Ambient Idle Screen** — Glassmorphic codec badges (`4K`, `Dolby Vision`, `HEVC`, `5.1 E-AC-3`), 6-line live telemetry HUD (`ToggleStats`), branded loading overlay, dedicated **Music Now Playing** view with blurred cover art and 3-line synchronized karaoke lyrics, and a dual-layer Ken Burns ambient idle screen with live clock and `"Continue Watching"` backdrop rotation.
- **Per-User Receiver Settings Companion (`/settings.html`)** — Zero-fork per-user preferences persisted directly in Jellyfin `DisplayPreferences` (`client=tinkernorth-cast`) and managed via the hosted companion page at [`https://jellyfin-cast.tinkernorth.com/settings.html`](https://jellyfin-cast.tinkernorth.com/settings.html) or the additive `urn:x-cast:com.tinkernorth.jellyfin` namespace.
- **Explicit immutable FSM core & server hygiene** — Pure `(state, event) → { state, effects }` transitions under `src/domain/`, memoized DOM diffing, strict dependency injection, zero `window.*` globals, zero circular imports, reliable movie-to-movie switching, and `keepalive: true` FFmpeg transcode teardown on switch, stop, error, and Cast `SHUTDOWN`.
- **Zero-suppression, 100%-covered engineering** — ESLint 10 (`strictTypeChecked`, `--max-warnings=0`, `import-x/no-cycle`), Stylelint 18, Prettier 3.10, `tsc --noEmit`, repo-wide zero-suppression checks (source, tests, scripts, and workflows), **100% Vitest V8 coverage gates** (statements, branches, functions, and lines across all 34 runtime modules), 6 Playwright real-Chromium E2E suites, CodeQL, OSV-Scanner, Gitleaks, SHA-pinned workflows, CycloneDX SBOMs, and automated tag releases.

## Using the Receiver with Jellyfin

### Option 1: Use the Hosted TinkerNorth Receiver

| Setting                      | Value                                                 |
| ---------------------------- | ----------------------------------------------------- |
| Cast Receiver Application ID | `B6A716E6`                                            |
| Receiver URL                 | `https://jellyfin-cast.tinkernorth.com/`              |
| Settings Companion URL       | `https://jellyfin-cast.tinkernorth.com/settings.html` |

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
