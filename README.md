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

| Video Playback OSD (4K HDR10, 3-Layer Telemetry HUD, Canvas ASS, Up Next) | Music Now Playing (FLAC 24-bit / 96 kHz + Synced Lyrics)     |
| ------------------------------------------------------------------------- | ------------------------------------------------------------ |
| ![Video Playback OSD](docs/screenshots/playback-osd.png)                  | ![Music Now Playing](docs/screenshots/music-now-playing.png) |

| Ambient Idle Screen (Clock + Continue Watching)           | Hosted Setup & Per-User Settings Companion (`/settings.html`)  |
| --------------------------------------------------------- | -------------------------------------------------------------- |
| ![Ambient Idle Screen](docs/screenshots/ambient-idle.png) | ![Settings Companion](docs/screenshots/settings-companion.png) |

_Screenshot media credits: Tears of Steel (Blender Foundation, CC BY 3.0), Spring (Blender Foundation, CC BY-SA 4.0), Charade (1963, Public Domain), and B.B. King live portrait (Wikimedia Commons, CC BY-SA 3.0)._

## Official Stable vs. TinkerNorth v4

| Capability                                 | Official Stable (`F007D354`)               | TinkerNorth v4 (`B6A716E6`)                                                                                               |
| ------------------------------------------ | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Movie-to-movie switching                   | Frequent black screen with audio only      | Fixed via single-flight generation gate + explicit FSM                                                                    |
| Orphaned FFmpeg & Live TV tuner teardown   | Often left running after switch/disconnect | `keepalive` transcode & `LiveStreams/Close` teardown on switch, stop, error, and `SHUTDOWN`                               |
| Surround sound (5.1 / 7.1) & audio tracks  | Often falls back to stereo AAC             | Prioritizes E-AC-3 / AC-3 / Opus / FLAC / ALAC / DTS over fMP4 HLS + in-place HLS `AudioTracksManager` switching          |
| Blu-ray PGS (`.sup`) & ASS/SSA subtitles   | Forces full video transcode burn-in        | Lazy on-demand `<canvas>` PGS (8-entry LRU) + animated ASS/SSA engine with MKV embedded font attachments                  |
| Playback error recovery                    | Fails hard or stalls indefinitely          | 15s stall watchdog + surgical downgrade (`retry -> stereo -> DV -> HDR10 -> SDR -> H.264 -> client subs -> transcode`)    |
| Remote control, SyncPlay & Stream Transfer | Basic Cast control only                    | Jellyfin WebSocket (`/socket`) remote & SyncPlay + CAF `STREAM_TRANSFER`, `PLAYBACK_RATE`, chapters & full queue controls |
| Binge-watching & Media Segments            | None                                       | Intro/Recap/Outro skip, Cinema Intros, chapters + pre-fetched gapless Up Next countdown                                   |
| Music & Audiobook casting                  | Basic audio screen                         | Touch-friendly Music Now Playing + synced 3-line LRC lyrics, gapless audio prefetch & `AudiobookChapterMediaMetadata`     |
| TV ergonomics & OLED safety                | Unprotected static UI                      | 180s OLED pixel-orbit anti-burn-in, 5% overscan safe margins, `clamp()` 720p–4K scaling & 1 GB GPU-light overlays         |
| Per-user receiver preferences              | None                                       | Persisted in Jellyfin `DisplayPreferences` via `/settings.html` (auto light/dark, Quick Connect & 1-click admin setup)    |
| Runtime npm dependencies                   | `@jellyfin/sdk` + `axios` (~220 kB)        | **0** runtime dependencies (~60 kB gzipped)                                                                               |
| Test coverage & CI gates                   | Minimal                                    | 100% Vitest V8 coverage across 38 modules + Playwright Chromium E2E + SLSA Build L2+ provenance & `rollback.yml`          |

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
2. Enter your Jellyfin server URL (must use `https://` due to browser mixed-content rules) and optionally click **Check Cast Reachability** to test `GET /System/Info/Public`, CORS, URL/DNS compatibility, and HTTPS readiness before signing in.
    - If you enter a plain `http://` LAN URL, the companion proactively detects browser mixed-content blocking and surfaces a 1-click-copyable Jellyfin Web Console snippet (see Method 2 below).
3. Sign in with a **Jellyfin Administrator** account using **Username & Password**, passwordless **Quick Connect** (approve the generated code in your Jellyfin app), or a user **Access Token**.
4. Click **Install Receiver (B6A716E6)** in the **Server Cast Receiver Setup** card. This registers TinkerNorth first in your server's `CastReceiverApplications` list immediately with no XML editing and no server restart.
5. Optionally adjust your personal playback defaults (Intro/Recap auto-skip, HDR/Surround toggles, bitrate cap, codec badges) and click **Save to Jellyfin** — temporary password and Quick Connect sessions are signed out automatically via `Sessions/Logout`.
6. On your phone or web browser, go to **User Settings -> Playback -> Google Cast version** and select **TinkerNorth** (or refresh if it is now the first default).

> **Privacy note:** `/settings.html` is a static client-side page with zero analytics or tracking, strict Content-Security-Policy and `no-referrer` meta hardening, and direct browser-to-Jellyfin requests only.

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

Any user on your Jellyfin server can visit [`https://jellyfin-cast.tinkernorth.com/settings.html`](https://jellyfin-cast.tinkernorth.com/settings.html) at any time and sign in with **Username & Password**, **Quick Connect**, or an **Access Token** to customize their own Cast preferences (auto-skip intros/recaps, HDR/Dolby Vision, surround sound, client-side ASS/PGS subtitles, maximum bitrate cap, codec badges, telemetry HUD, and 24-hour ambient clock). Non-admin accounts only see their personal preferences, stored directly inside Jellyfin under `DisplayPreferences/usersettings?client=tinkernorth-cast`, and password or Quick Connect sessions are signed out automatically after saving.

### Self-Hosting Your Own Receiver

1. Build the static bundle with `npm ci && npm run build` (or download a reproducible versioned release zip with `SHA256SUMS.txt`, dual runtime + full build-toolchain CycloneDX SBOMs, and SLSA Build L2+ provenance attestations from [GitHub Releases](https://github.com/TinkerNorth/jellyfin-chromecast/releases)).
2. Serve `dist/` over HTTPS (Google Cast requires a valid TLS certificate). If deploying to **Cloudflare Pages**, Vite automatically copies `src/public/_headers` to `dist/_headers` for HSTS, HTTP CSP (`frame-ancestors 'none'`), and immutable `/assets/*` caching (ignored harmlessly on GitHub Pages).
3. Register a Custom Receiver in the [Google Cast SDK Developer Console](https://cast.google.com/publish/) pointing to your HTTPS URL, and add your generated Application ID to Jellyfin's `CastReceiverApplications`.

## Local Network, HTTPS & Reverse-Proxy CORS

### Does Jellyfin Need Internet Exposure?

**No.** Your Jellyfin server does not need to be exposed to the internet and requires zero open router ports. All Jellyfin API calls, artwork, Trickplay tiles, subtitles, and media streams flow directly between your Chromecast and your Jellyfin server over your local network. Only Cast App ID resolution, loading the static receiver bundle (`https://jellyfin-cast.tinkernorth.com/`), and Google's CAF v3 SDK (`www.gstatic.com`) require outbound internet access from the Chromecast.

### Running Local-Only Trusted HTTPS (Zero Open Ports)

Google Cast devices reject **self-signed or private-CA certificates** and use **hardcoded Google DNS (`8.8.8.8` / `8.8.4.4`)**, so router-only hostnames such as `.local`, `.lan`, or `.home` fail to resolve on Chromecast. To run trusted HTTPS strictly on your LAN with zero port forwarding:

1. Point a DNS `A` record on a domain you own (for example `jellyfin.home.example.com`) to your server's **private LAN IP** (for example `192.168.1.50`). Chromecast resolves the name via `8.8.8.8`, while all traffic stays on your private LAN.
2. Terminate TLS in a local reverse proxy (Caddy, Nginx, Traefik, or HAProxy) using a **Let's Encrypt DNS-01 challenge** via your DNS provider's API so certificates renew automatically with no inbound ports (`80`/`443`) exposed.
3. Connect your Jellyfin apps and cast using `https://jellyfin.home.example.com` rather than `localhost` or `.local` hostnames.

> **Tip:** Run **Check Cast Reachability** on `/settings.html` to verify URL, loopback, `.local` DNS, HTTPS, and CORS status up front. During playback, the TV `#error-toast` also reports actionable diagnostics for timeouts, HTTP `401`/`403`/`5xx` errors, `localhost`, `.local` DNS, and TLS/CORS failures.

### Reverse-Proxy CORS Headers (HLS Header Auth)

The receiver authenticates Jellyfin REST requests, HLS manifests/segments, subtitles, and Trickplay tiles with `Authorization: MediaBrowser ...` headers instead of `?api_key=` query parameters. Jellyfin's built-in CORS middleware handles these cross-origin requests automatically when proxied cleanly, but if your reverse proxy overrides CORS or intercepts `OPTIONS` preflights, ensure it configures:

- `Access-Control-Allow-Origin` allowing `https://jellyfin-cast.tinkernorth.com` (or `*` when credentials/cookies are not used)
- `Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS`
- `Access-Control-Allow-Headers: Authorization, Range, Content-Type`
- Immediate `204 No Content` responses to `OPTIONS` preflight requests
- `Access-Control-Max-Age: 86400` to cache preflights and avoid per-segment HLS `OPTIONS` round-trips

## Highlights

- **Zero runtime npm dependencies (~60 kB gzipped):** Custom `fetch`-based Jellyfin client with strict origin+base-path `MediaBrowser` `Authorization` headers, Jellyfin WebSocket (`/socket`) remote control & SyncPlay watch-party support, bounded per-request timeouts (`15 s` critical / `3 s` optional enrichments), `keepalive` transcode and Live TV (`LiveStreams/Close`) teardown, and native `AbortSignal` cancellation.
- **Surround, HDR & Client-Side Subtitle Engine:** Probes CAF `EventType.READY` EDID flags (`IS_HDR_SUPPORTED`, `IS_DV_SUPPORTED`, `IS_DOLBY_ATMOS_SUPPORTED`, `HI_RES_AUDIO_SUPPORTED`), prioritizes 5.1/7.1 `eac3`/`ac3` over `aac`, switches HLS audio tracks in place via `AudioTracksManager`, and renders Blu-ray PGS (`.sup`, lazy on-demand RGBA decoding with 8-entry LRU cache, WDS clipping & BT.601/BT.709 color matrices) and animated ASS/SSA tracks (`requestAnimationFrame` `\t`/`\move`/`\fade`/`\clip`/karaoke, CJK/Thai wrapping, RTL/BiDi & origin-scoped MKV embedded font attachments) directly on a `<canvas>` overlay.
- **Smart Player Intelligence, Stream Transfer & Surgical Recovery:** Adaptive Shaka MSE buffers (`bufferingGoal: 12` / `bufferBehind: 6` for `>= 30 Mbps` 4K streams, `20` / `10` otherwise) with `initialBandwidth` hints sized cleanly for 1 GB RAM Chromecast Ultra devices, 15-second buffering stall watchdog, multi-step downgrade recovery (`retry -> stereo -> DV -> HDR10 -> SDR -> H.264 -> client subtitles -> transcode`), actionable TV `#error-toast` network diagnostics, real `STREAM_TRANSFER` (`SESSION_STATE`/`RESUME_SESSION`), variable playback speed (`PLAYBACK_RATE`), chapter navigation with Trickplay chapter labels, Media Segments Intro/Recap/Outro skip, Cinema Intros, multi-version `mediaSourceId` switching, full queue controls (`PlayNext`/remove/reorder/jump/shuffle), background video & music gapless prefetching with Up Next countdown, header-authenticated Trickplay `blob:` seek previews, and native CAF `QueueManager` sync preserving `QUEUE_PREV`.
- **Modern TV UX, OLED Safety, Music Mode & Ambient Idle Screen:** 180-second OLED pixel-orbit anti-burn-in with `prefers-reduced-motion` opt-out, 5% TV overscan title-safe margins, responsive `clamp()` 720p/1080p/4K typography, GPU-light overlays and resized Jellyfin artwork for 1 GB devices, `Source → Stream` codec badges, 7-line live telemetry HUD (`ToggleStats` showing Source, Stream, and TV Output), branded loading overlay, touch-friendly Music Now Playing view with 3-line synchronized lyrics, `AudiobookChapterMediaMetadata`, multi-locale UI strings (`en`/`de`/`es`/`fr`), and dual-layer Ken Burns Continue Watching ambient idle screen.
- **Explicit Immutable FSM Core:** Pure `(state, event) -> { state, effects }` transitions under `src/domain/`, memoized DOM diffing, strict dependency injection, zero `window.*` globals, and zero circular imports.
- **Zero-Suppression Engineering & Release Supply Chain:** ESLint 10 (`strictTypeChecked`, `--max-warnings=0`, `import-x/no-cycle`), Stylelint 18, Prettier 3.10, `tsc --noEmit`, automated zero-suppression checks across source/tests/scripts/workflows, 100% V8 coverage across all 38 runtime modules, Playwright Chromium E2E suites, Cloudflare Pages `_headers`, prerelease production deploy guard, immutable SHA-256-verified `rollback.yml`, signed SLSA Build L2+ provenance attestations, dual CycloneDX SBOMs, Dependabot 7-day cooldown, CodeQL, OSV-Scanner, Gitleaks, and SHA-pinned GitHub Actions.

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

Releases are cut strictly from semantic version tags (`vX.Y.Z` or prereleases `vX.Y.Z-<id>`) matching an entry in [`CHANGELOG.md`](CHANGELOG.md). Pushing a release tag triggers [`.github/workflows/release.yml`](.github/workflows/release.yml), which:

1. Runs the shared TinkerNorth security gates (`_security.yml`).
2. Verifies tag and `CHANGELOG.md` consistency.
3. Stamps `package.json` and `package-lock.json` with the tag version, verifies zero suppressions, runs `npm run check` and Playwright Chromium E2E tests, and builds `dist/`.
4. Packages a reproducible archive (`jellyfin-chromecast-<version>.zip` via `SOURCE_DATE_EPOCH` and deterministic `zip -X`), dual runtime (`jellyfin-chromecast-<version>.cdx.json`) and full build-toolchain (`jellyfin-chromecast-<version>-full.cdx.json`) CycloneDX SBOMs, `SHA256SUMS.txt`, and signed SLSA Build L2+ provenance attestations (`actions/attest-build-provenance`).
5. Deploys `dist/` to GitHub Pages (`https://jellyfin-cast.tinkernorth.com/`) for stable tags only (prerelease tags containing `-` skip live Pages deployment to protect `B6A716E6`) and atomically publishes the GitHub Release.

For emergency production recovery, maintainers can invoke [`.github/workflows/rollback.yml`](.github/workflows/rollback.yml) with any prior stable tag to download its immutable release archive, verify its SHA-256 digest against `SHA256SUMS.txt`, and redeploy straight to GitHub Pages.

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
