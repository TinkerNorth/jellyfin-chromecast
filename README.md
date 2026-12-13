# Jellyfin Cast Web Receiver

[![CI](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/ci.yml/badge.svg)](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/ci.yml)
[![Security](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/security.yml/badge.svg)](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/security.yml)
[![CodeQL](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/codeql.yml/badge.svg)](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/codeql.yml)
[![Release](https://img.shields.io/github/v/release/TinkerNorth/jellyfin-chromecast)](https://github.com/TinkerNorth/jellyfin-chromecast/releases)
[![License: GPL-2.0-or-later](https://img.shields.io/github/license/TinkerNorth/jellyfin-chromecast)](LICENSE.md)
[![Sponsor](https://img.shields.io/badge/Sponsor-TinkerNorth-ea4aaa?logo=githubsponsors)](https://github.com/sponsors/TinkerNorth)

A ground-up, zero-dependency Google Cast Web Receiver (CAF v3) for [Jellyfin](https://jellyfin.org), maintained by [TinkerNorth](https://tinkernorth.com/) and forked from [`jellyfin/jellyfin-chromecast`](https://github.com/jellyfin/jellyfin-chromecast) under the GPL-2.0-or-later license.

Built to replace the black-screen movie-switching bug, subtitle burn-in transcodes, stereo-only surround fallback, and orphaned server FFmpeg sessions with a deterministic immutable finite-state machine, client-side PGS/ASS subtitles, 5.1/7.1 surround passthrough, and 100% V8 test coverage.

Read the full engineering deep dive: **[Rebuilding the Jellyfin Chromecast Receiver from Scratch](https://tinkernorth.com/rebuilding-jellyfin-chromecast/)**

## Screenshots

| Video Playback OSD (4K HDR, Canvas ASS, Stats, Up Next, Intro Skip) | Music Now Playing (FLAC 24-bit / 96 kHz + Synced Lyrics)     |
| ------------------------------------------------------------------- | ------------------------------------------------------------ |
| ![Video Playback OSD](docs/screenshots/playback-osd.png)            | ![Music Now Playing](docs/screenshots/music-now-playing.png) |

| Ambient Idle Screen (Clock + Continue Watching)           | Hosted Setup & Per-User Settings Companion (`/settings.html`)  |
| --------------------------------------------------------- | -------------------------------------------------------------- |
| ![Ambient Idle Screen](docs/screenshots/ambient-idle.png) | ![Settings Companion](docs/screenshots/settings-companion.png) |

_Screenshot media credits: Tears of Steel (Blender Foundation, CC BY 3.0), Spring (Blender Foundation, CC BY-SA 4.0), Charade (1963, Public Domain), and B.B. King live portrait (Wikimedia Commons, CC BY-SA 3.0)._

_Screenshot media credits: Tears of Steel (Blender Foundation, CC BY 3.0), Spring (Blender Foundation, CC BY-SA 4.0), Charade (1963, Public Domain), and B.B. King live portrait (Wikimedia Commons, CC BY-SA 3.0)._

## Official Stable vs. TinkerNorth v4

| Capability                               | Official Stable (`F007D354`)               | TinkerNorth v4 (`B6A716E6`)                                                              |
| ---------------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------- |
| Movie-to-movie switching                 | Frequent black screen with audio only      | Fixed via single-flight generation gate + explicit FSM                                   |
| Orphaned server FFmpeg teardown          | Often left running after switch/disconnect | `keepalive` teardown on switch, stop, error, and `SHUTDOWN`                              |
| Surround sound (5.1 / 7.1)               | Often falls back to stereo AAC             | Prioritizes E-AC-3 / AC-3 / Opus / FLAC / ALAC / DTS over fMP4 HLS                       |
| Blu-ray PGS (`.sup`) & ASS/SSA subtitles | Forces full video transcode burn-in        | Zero-dependency `<canvas>` subtitle renderer loaded on demand                            |
| Playback error recovery                  | Fails hard or stalls indefinitely          | 15s stall watchdog + surgical downgrade (`retry -> stereo -> SDR -> H.264 -> transcode`) |
| Binge-watching & Media Segments          | None                                       | Intro/Recap auto-skip + pre-fetched gapless Up Next countdown                            |
| Music casting                            | Basic audio screen                         | Dedicated Music Now Playing view + synced 3-line LRC lyrics                              |
| Per-user receiver preferences            | None                                       | Persisted in Jellyfin `DisplayPreferences` via `/settings.html`                          |
| Runtime npm dependencies                 | `@jellyfin/sdk` + `axios` (~220 kB)        | **0** runtime dependencies (~32 kB gzipped)                                              |
| Test coverage & CI gates                 | Minimal                                    | 100% Vitest V8 coverage across 34 modules + 6 Chromium E2E suites                        |

## Quick Setup (Hosted TinkerNorth Receiver)

All existing official Jellyfin apps (Web, Android, iOS, Swiftfin, Findroid) work out of the box with no sender app forks required.

| Setting                      | Value                                                 |
| ---------------------------- | ----------------------------------------------------- |
| Cast Receiver Application ID | `B6A716E6`                                            |
| Receiver Name                | `TinkerNorth`                                         |
| Receiver URL                 | `https://jellyfin-cast.tinkernorth.com/`              |
| Setup & Settings Companion   | `https://jellyfin-cast.tinkernorth.com/settings.html` |

### Method 1: 1-Click Server Setup (Recommended for HTTPS Servers)

1. Open **[`https://jellyfin-cast.tinkernorth.com/settings.html`](https://jellyfin-cast.tinkernorth.com/settings.html)** in your browser.
2. Enter your Jellyfin server URL (must use `https://` due to browser mixed-content rules) and sign in with a **Jellyfin Administrator** account.
3. Click **Install Receiver (B6A716E6)** in the **Server Cast Receiver Setup** card. This registers TinkerNorth first in your server's `CastReceiverApplications` list immediately with no XML editing and no server restart.
4. Optionally adjust your personal playback defaults (Intro/Recap auto-skip, HDR/Surround toggles, bitrate cap, codec badges) and click **Save to Jellyfin** (password logins are signed out automatically).
5. On your phone or web browser, go to **User Settings -> Playback -> Google Cast version** and select **TinkerNorth** (or refresh if it is now the first default).

> **Privacy note:** `/settings.html` is a static client-side page with zero analytics or tracking. All API calls go directly from your browser to your Jellyfin server.

### Method 2: Zero-Restart Console One-Liner (Works on HTTP and HTTPS)

If your Jellyfin server is only reachable over plain `http://` on your LAN, open your Jellyfin Web dashboard as an administrator, press `F12` to open the browser Console, and run:

```js
ApiClient.getServerConfiguration().then((cfg) => {
    const others = (cfg.CastReceiverApplications || []).filter(
        (app) => app.Id.toUpperCase() !== 'B6A716E6'
    );
    cfg.CastReceiverApplications = [
        { Id: 'B6A716E6', Name: 'TinkerNorth' },
        ...others
    ];
    return ApiClient.updateServerConfiguration(cfg);
});
```

### Method 3: Manual `config/system.xml`

Add the entry to `<CastReceiverApplications>` in your Jellyfin server's `config/system.xml` and restart Jellyfin:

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

### Per-User Settings for Non-Admin Users

Any user on your Jellyfin server can visit [`https://jellyfin-cast.tinkernorth.com/settings.html`](https://jellyfin-cast.tinkernorth.com/settings.html) at any time to customize their own Cast preferences (auto-skip intros/recaps, HDR/Dolby Vision, surround sound, client-side ASS/PGS subtitles, maximum bitrate cap, codec badges, telemetry HUD, and 24-hour ambient clock). Non-admin accounts only see their personal preferences, stored directly inside Jellyfin under `DisplayPreferences/usersettings?client=tinkernorth-cast`.

### Self-Hosting Your Own Receiver

1. Build the static bundle with `npm ci && npm run build` (or download a versioned release zip with SHA-256 checksums and CycloneDX SBOM from [GitHub Releases](https://github.com/TinkerNorth/jellyfin-chromecast/releases)).
2. Serve `dist/` over HTTPS (Google Cast requires a valid TLS certificate).
3. Register a Custom Receiver in the [Google Cast SDK Developer Console](https://cast.google.com/publish/) pointing to your HTTPS URL, and add your generated Application ID to Jellyfin's `CastReceiverApplications`.

## Highlights

- **Zero runtime npm dependencies (~32 kB gzipped):** Custom `fetch`-based Jellyfin client with strict origin+base-path `MediaBrowser` `Authorization` headers, `keepalive` shutdown reporting, and native `AbortSignal` cancellation.
- **Surround, HDR & Client-Side Subtitle Engine:** Probes CAF `EventType.READY` EDID flags (`IS_HDR_SUPPORTED`, `IS_DV_SUPPORTED`, `IS_DOLBY_ATMOS_SUPPORTED`, `HI_RES_AUDIO_SUPPORTED`), prioritizes 5.1/7.1 `eac3`/`ac3` over `aac`, and renders Blu-ray PGS (`.sup`) and styled ASS/SSA tracks directly on a `<canvas>` overlay on demand.
- **Smart Player Intelligence & Surgical Recovery:** Tuned Shaka MSE buffers (`bufferingGoal: 20`, `bufferBehind: 10`) sized cleanly for 1 GB RAM Chromecast Ultra devices, 15-second buffering stall watchdog, multi-step downgrade recovery, Media Segments Intro/Recap auto-skip, background next-episode prefetching with Up Next countdown, Trickplay sprite seek previews, and native CAF `QueueManager` sync.
- **Modern TV UX, Music Mode & Ambient Idle Screen:** Glassmorphic codec badges, 6-line live telemetry HUD (`ToggleStats`), branded loading overlay, dedicated Music Now Playing view with blurred cover art and 3-line synchronized lyrics, and dual-layer Ken Burns Continue Watching ambient idle screen.
- **Explicit Immutable FSM Core:** Pure `(state, event) -> { state, effects }` transitions under `src/domain/`, memoized DOM diffing, strict dependency injection, zero `window.*` globals, and zero circular imports.
- **Zero-Suppression Engineering:** ESLint 10 (`strictTypeChecked`, `--max-warnings=0`, `import-x/no-cycle`), Stylelint 18, Prettier 3.10, `tsc --noEmit`, automated zero-suppression checks across source/tests/scripts/workflows, 100% V8 coverage across all 34 runtime modules, 6 Playwright Chromium E2E suites, CodeQL, OSV-Scanner, Gitleaks, and SHA-pinned GitHub Actions.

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

- [Engineering Writeup (tinkernorth.com)](https://tinkernorth.com/rebuilding-jellyfin-chromecast/)
- [Architecture Overview](docs/ARCHITECTURE.md)
- [Changelog](CHANGELOG.md)
- [Contributing Guide](CONTRIBUTING.md)
- [Security Policy](SECURITY.md)
- [Privacy Policy](PRIVACY.md)
- [Third-Party Attributions](THIRD_PARTY.md)
- [Code of Conduct](CODE_OF_CONDUCT.md)
- [License (GPL-2.0-or-later)](LICENSE.md)

## Support TinkerNorth

This receiver is free, open-source, and self-funded with zero ads, zero paywalls, and zero tracking. If it rescued your Chromecast setup and you want to support ongoing maintenance and other TinkerNorth open-source projects:

- **[GitHub Sponsors](https://github.com/sponsors/TinkerNorth)** (recommended)
- **[Ko-fi](https://ko-fi.com/tinkernorth)**
- **[Buy Me a Coffee](https://buymeacoffee.com/tinkernorth)**
- **[All TinkerNorth support options](https://tinkernorth.com/donate/)**
