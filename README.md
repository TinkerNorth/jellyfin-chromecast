# Jellyfin Cast Web Receiver

[![CI](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/ci.yml/badge.svg)](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/ci.yml)
[![Security](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/security.yml/badge.svg)](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/security.yml)
[![CodeQL](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/codeql.yml/badge.svg)](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/codeql.yml)
[![Release](https://img.shields.io/github/v/release/TinkerNorth/jellyfin-chromecast)](https://github.com/TinkerNorth/jellyfin-chromecast/releases)
[![License: GPL-2.0-or-later](https://img.shields.io/github/license/TinkerNorth/jellyfin-chromecast)](LICENSE.md)

A hardened, modern Google Cast Web Receiver (CAF v3) for [Jellyfin](https://jellyfin.org), maintained by [TinkerNorth](https://github.com/TinkerNorth) and forked from [`jellyfin/jellyfin-chromecast`](https://github.com/jellyfin/jellyfin-chromecast) under the GPL-2.0-or-later license.

## Why This Fork Exists

Casting media from Jellyfin phones and browsers to Chromecast devices historically suffered from playback state races: switching directly from one movie to another could leave the screen stuck on the idle backdrop while audio played behind it, orphaned FFmpeg transcode processes piled up on the server, subtitle toggles could stall playback for tens of seconds, and codec profiles advertised older codecs before hardware-accelerated ones.

This repository addresses those root causes architecturally while remaining 100% wire-compatible with official Jellyfin Web, Android, and third-party Cast senders:

- **Single-flight playback lifecycle** — `GenerationGate` cancels superseded item fetches and ignores stale `INTERRUPTED` `MEDIA_FINISHED` callbacks when switching media rapidly.
- **Deterministic UI state** — Pure view-state derivation (`src/ui/viewState.ts`) guarantees `<cast-media-player>` stays visible whenever media is loading, buffering, playing, or paused.
- **Immutable domain modules** — Playback session state, queue management, media source selection, stream building, metadata generation, subtitle switching, and UI formatting live in small, pure, unit-tested TypeScript modules under `src/playback/` and `src/ui/`.
- **Clean server resource hygiene** — Active transcoding sessions are explicitly stopped on stop, track switch, stream reload, and fatal errors, and playback start/pause reporting is deduplicated.
- **Fast startup without eager subtitle stalls** — `loadRequestData.activeTrackIds` starts empty when subtitles are off so CAF/Shaka does not trigger full-file server subtitle extraction before video begins.
- **Most-capable-first codec profiles** — Announces `av1,hevc,h264` for MP4/fMP4 HLS and `av1,vp9,vp8` for WebM so Jellyfin selects modern hardware decoders first.
- **Native CAF v3 + legacy ConnectSDK support** — Supports native Cast `SEEK`, `EDIT_TRACKS_INFO`, `STOP`, and `QUEUE_UPDATE` interceptors alongside the `urn:x-cast:com.connectsdk` sender protocol.
- **Production release & supply-chain rigor** — Enforced Prettier, zero-warning ESLint, strict TypeScript, Stylelint, V8 coverage gates, Playwright real-Chromium E2E tests, CodeQL, OSV-Scanner, Gitleaks, SHA-pinned GitHub Actions, CycloneDX SBOMs, and tag-driven GitHub Pages deployments.

## Using the Receiver with Jellyfin

### Option 1: Use the Hosted TinkerNorth Receiver

| Setting                      | Value                                                |
| ---------------------------- | ---------------------------------------------------- |
| Cast Receiver Application ID | `B6A716E6`                                           |
| Receiver URL                 | `https://tinkernorth.github.io/jellyfin-chromecast/` |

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

To run the full local CI suite mirroring GitHub Actions (formatting, ESLint, TypeScript, Stylelint, action-pin check, allowlist check, version consistency, Python script tests, Vitest coverage thresholds, Vite build, Playwright E2E, OSV-Scanner, and Gitleaks):

```sh
sh scripts/ci-local.sh --allow-missing
```

For a fast iteration check during development (skips Playwright E2E and external security scanners):

```sh
sh scripts/ci-local.sh --quick
```

Start the local Vite development server on port `9000`:

```sh
npm start
```

## Releases

Releases are cut strictly from semantic version tags (`vX.Y.Z`) matching an entry in [`CHANGELOG.md`](CHANGELOG.md). Pushing a release tag triggers [`.github/workflows/release.yml`](.github/workflows/release.yml), which:

1. Runs the full TinkerNorth security gate suite (`_security.yml`).
2. Verifies tag and `CHANGELOG.md` consistency.
3. Stamps `package.json` with the tag version, runs `npm run check` and Playwright Chromium E2E tests, and builds `dist/`.
4. Packages `jellyfin-chromecast-<version>.zip`, a CycloneDX SBOM (`jellyfin-chromecast-<version>.cdx.json`), and `SHA256SUMS.txt`.
5. Deploys `dist/` to GitHub Pages and atomically publishes the GitHub Release.

## Documentation

- [Architecture Overview](docs/ARCHITECTURE.md)
- [Changelog](CHANGELOG.md)
- [Contributing Guide](CONTRIBUTING.md)
- [Security Policy](SECURITY.md)
- [Privacy Policy](PRIVACY.md)
- [Third-Party Attributions](THIRD_PARTY.md)
- [Code of Conduct](CODE_OF_CONDUCT.md)
- [License (GPL-2.0-or-later)](LICENSE.md)
