# Jellyfin Cast Web Receiver

[![CI](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/ci.yml/badge.svg)](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/ci.yml)
[![Security](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/security.yml/badge.svg)](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/security.yml)
[![CodeQL](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/codeql.yml/badge.svg)](https://github.com/TinkerNorth/jellyfin-chromecast/actions/workflows/codeql.yml)
[![Release](https://img.shields.io/github/v/release/TinkerNorth/jellyfin-chromecast)](https://github.com/TinkerNorth/jellyfin-chromecast/releases)
[![License: GPL-2.0-or-later](https://img.shields.io/github/license/TinkerNorth/jellyfin-chromecast)](LICENSE.md)
[![Sponsor](https://img.shields.io/badge/Sponsor-TinkerNorth-ea4aaa?logo=githubsponsors)](https://github.com/sponsors/TinkerNorth)

A ground-up, zero-dependency Google Cast Web Receiver (CAF v3) for [Jellyfin](https://jellyfin.org), maintained by [TinkerNorth](https://tinkernorth.com/) and forked from [`jellyfin/jellyfin-chromecast`](https://github.com/jellyfin/jellyfin-chromecast) under the GPL-2.0-or-later license.

Built to replace the black-screen movie-switching bug, Google's ghost `<cast-media-player>` overlay, eager multi-track subtitle downloads, subtitle burn-in transcodes, stereo-only surround fallback, and orphaned server FFmpeg sessions with a pure `<video>` Polar Night & Nord Frost 10-mode TV interface, deterministic immutable finite-state machine, unified lazy `<canvas>` VTT/ASS/PGS subtitle engine with HDR dimming, 5.1/7.1 surround passthrough, per-device settings profiles, opt-in Live TV Remote & Preview deck, and 100% V8 test coverage.

Read the full engineering deep dive: **[Rebuilding the Jellyfin Chromecast Receiver from Scratch](https://tinkernorth.com/rebuilding-jellyfin-chromecast/)**

## Screenshots

| Stage 4 Loading (Poster & Spec Split + Full Backdrop + Nord Shimmer + Transcode Reason) | Video Playback OSD (Enriched Pause HUD, Chapter Ticks, Ends At, Subtitle Sync, Telemetry & Lifted Canvas ASS) |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| ![Stage 4 Loading](docs/screenshots/loading-stage4.png)                                 | ![Video Playback OSD](docs/screenshots/playback-osd.png)                                                      |

| Music Now Playing (FLAC 24-bit / 96 kHz + 7-Bar Equalizer + Large Synced Lyrics + Sleep Timer + Date) | Ambient Idle Screen (Ready to Cast + Clock & Date + Continue Watching Shelf) |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| ![Music Now Playing](docs/screenshots/music-now-playing.png)                                          | ![Ambient Idle Screen](docs/screenshots/ambient-idle.png)                    |

### Hosted Setup & Nord Companion Settings (`/settings.html`)

<p align="center">
  <img src="docs/screenshots/settings-companion.png" alt="Nord Companion Settings (/settings.html)" width="520" />
</p>

_Screenshot media credits: Tears of Steel (Blender Foundation, CC BY 3.0), Spring (Blender Foundation, CC BY-SA 4.0), Charade (1963, Public Domain), and B.B. King live portrait (Wikimedia Commons, CC BY-SA 3.0)._

## Official Stable vs. TinkerNorth v4

| Capability                                 | Official Stable (`F007D354`)                 | TinkerNorth v4 (`B6A716E6`)                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------ | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Player surface & boot transitions          | `<cast-media-player>` ghost UI & blank flash | Pure `<video id="video-player">` (`skipMplLoad`), zero-network Stage 1–3 boot, zero-jump Boot → Idle handoff, instant zero-raster Stage 4 unmount + live Cast status                                                                                                                                                                                                                         |
| Movie-to-movie switching                   | Frequent black screen with audio only        | Fixed via single-flight generation gate + explicit 10-mode FSM                                                                                                                                                                                                                                                                                                                               |
| Orphaned FFmpeg & Live TV tuner teardown   | Often left running after switch/disconnect   | `keepalive` transcode & `LiveStreams/Close` teardown on switch, stop, error, and `SHUTDOWN`, plus 60 s paused session heartbeats                                                                                                                                                                                                                                                             |
| Surround sound (5.1 / 7.1) & codec control | Often falls back to stereo AAC               | E-AC-3 / AC-3 / Opus / FLAC / ALAC / DTS over fMP4 HLS, in-place `AudioTracksManager` switching & granular DV/HEVC/resolution/stereo/buffer overrides                                                                                                                                                                                                                                        |
| External VTT, ASS/SSA & Blu-ray PGS subs   | Eager VTT downloads & transcode burn-in      | Lazy on-demand `<canvas>` VTT + animated ASS (MKV fonts) + 8-LRU PGS, live `±5s` subtitle sync, style overrides, HDR dimming & `-15vh` HUD lift                                                                                                                                                                                                                                              |
| Playback error recovery & diagnostics      | Fails hard or stalls indefinitely            | 30s cold-start/stream-reload transcode watchdog (15s DirectPlay/steady-state), surgical downgrade ladder, permanent-buffering fix, plain-English transcode chips, `localStorage` crash breadcrumbs & Error Cards                                                                                                                                                                             |
| Pause HUD, themes, remote & Sleep Timer    | Basic Cast control only                      | Enriched Rich/Minimal Pause HUD (chapter ticks, Ends At, Nord emblem), 4 themes + custom accent, 3 scales, D-pad/touch scrub & chapters, Sleep Timer                                                                                                                                                                                                                                         |
| Binge-watching, segments & Continue shelf  | None                                         | Intro/Recap/Outro auto-skip, configurable Up Next (`15`/`30`/`45s`), Cinema Intros & clickable/D-pad Continue Watching shelf on idle                                                                                                                                                                                                                                                         |
| Music, Audiobook & Photo casting           | Basic audio screen                           | Music Now Playing (7-bar CSS equalizer, normal/large LRC lyrics, queue preview), Audiobook Mode & CAF-bypassing Photo Viewer / Slideshow                                                                                                                                                                                                                                                     |
| TV UX, OLED safety & low-RAM optimization  | Unprotected static UI                        | Polar Night & Nord Frost UI, Nord Shimmer loader, OLED Pause Dimmer, 180s pixel-orbit, zero `backdrop-filter` / `filter: blur`/`brightness`, `box-shadow` blur `<= 24px` & 512 MB Chromecast Ultra tuning                                                                                                                                                                                    |
| Per-user & per-device preferences + Remote | None                                         | Global + per-TV profiles in full `en`/`de`/`es`/`fr` `/settings.html`, plus opt-in Live TV Remote (transport, track pickers, subtitle sync, immediate background session refresh & preview)                                                                                                                                                                                                  |
| Runtime npm dependencies                   | `@jellyfin/sdk` + `axios` (~220 kB)          | **0** runtime dependencies (~127 kB gzipped JS+CSS / ~135 kB total receiver bundle)                                                                                                                                                                                                                                                                                                          |
| Test coverage & CI gates                   | Minimal                                      | 100% Vitest V8 coverage across 126 covered runtime modules (135 TS modules) + architecture contract & parser/FSM fuzz suites + 43 deterministic Playwright Chromium E2E tests (zero `waitForTimeout`) + split ES2021 `tsconfig`, zero `as` casts, `LAYER_ZONES`, Stylelint, `shellcheck`, `ruff`, `mypy`, 3-language CodeQL, GCP WIF OIDC deploy, SLSA Build L2+ provenance & `rollback.yml` |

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
5. Optionally adjust your personal receiver defaults (Default TV Loading Indicator, Intro/Recap auto-skip, Cinema Intros, HDR/Surround toggles, bitrate cap, codec badges, OSD toasts, ambient fanart, OLED pause dimmer delay, and photo slideshow controls) and click **Save to Jellyfin** — temporary password and Quick Connect sessions are signed out automatically via `Sessions/Logout`.
6. On your phone or web browser, go to **User Settings -> Playback -> Google Cast version** and select **TinkerNorth** (or refresh if it is now the first default).

> **Privacy & security note:** `/settings.html` is hosted on Google Cloud Storage + Cloudflare with zero analytics or tracking, live HTTP security headers (`HSTS`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`, `Permissions-Policy`, `Referrer-Policy: no-referrer`, and strict `Content-Security-Policy: style-src 'self'; frame-ancestors 'none'`), and direct browser-to-Jellyfin requests only. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for the hosting and OIDC release architecture.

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

Any user on your Jellyfin server can visit [`https://jellyfin-cast.tinkernorth.com/settings.html`](https://jellyfin-cast.tinkernorth.com/settings.html) at any time — switching freely between **System**, **Dark** (Polar Night), and **Light** (Snow Storm) themes — and sign in with **Username & Password**, **Quick Connect**, or an **Access Token** to customize their own Cast preferences:

- **Per-Device Profiles & Opt-In Live TV Remote:** Save per-TV overrides keyed by Cast device name (`CustomPrefs['deviceProfiles']`), switch `/settings.html` between **English**, **Deutsch**, **Español**, and **Français**, and optionally enable **Live TV Remote & Instant Preview** at sign-in (default OFF for instant auto-logout) to control Play/Pause, Stop, Rewind/FastForward (`±30s`), Next/Prev, Audio & Subtitle tracks, live Subtitle Sync Offset (`±5s`), Sleep Timer, Nerd Stats, and **Push/Revert Preview** on active Cast TVs scoped to your user (`controllableByUserId`).
- **Appearance, Themes & Loading:** Choose from 4 TV color themes (**Polar Night**, **Jellyfin Midnight**, **Cinema Tungsten**, **OLED True Black**), a **Custom Accent Color** (curated swatches or hex picker), 3 couch-distance UI scales (`Compact`, `Standard`, `Large`), **Rich vs Minimal** Pause HUD, codec badge duration, and the live 2×3 **Default TV Loading Indicator** picker (defaulting to **Nord Shimmer**).
- **Playback, Codecs & Buffer:** Max bitrate cap, max resolution cap (`Auto`, `1080p`, `4K`), Shaka MSE buffer profile (`Fast`, `Balanced`, `Stable`), HDR10/Dolby Vision toggles, HEVC override, surround sound passthrough, and forced stereo downmix.
- **Subtitles:** Follow Jellyfin server defaults or apply receiver overrides (size, color, edge style, background opacity, vertical offset), automatic **HDR subtitle brightness dimming**, live `±5s` subtitle sync adjustment, and granular client canvas VTT / ASS / PGS toggles.
- **Binge, Segments & Audio:** Auto-play next episode, configurable Up-Next window (`15s`/`30s`/`45s`), Intro/Recap/Outro auto-skip, Cinema Intros, Music 7-bar equalizer visualizer, and normal/large lyrics typography.
- **Ambient, OLED & Photo Slideshow:** Ambient feed source (`Continue Watching`, `Latest`, `Favorites`, `Random`, `Branded`), rotation interval (`15s`/`30s`/`60s`), minimal ambient mode, 24-hour clock, optional **Date beside ambient clock**, OLED Pause Dimmer delay, and photo slideshow interval & Ken Burns motion.

Non-admin accounts only see their personal preferences, stored directly inside Jellyfin under `DisplayPreferences/usersettings?client=tinkernorth-cast`, and password or Quick Connect sessions are signed out automatically after saving.

### Self-Hosting Your Own Receiver

1. Build the static bundle with `npm ci && npm run build` (or download a reproducible versioned release zip with `SHA256SUMS.txt`, dual runtime + full build-toolchain CycloneDX SBOMs, and SLSA Build L2+ provenance attestations from [GitHub Releases](https://github.com/TinkerNorth/jellyfin-chromecast/releases)).
2. Serve `dist/` over HTTPS (Google Cast requires a valid TLS certificate). If deploying to **Cloudflare Pages**, Vite automatically copies `src/public/_headers` to `dist/_headers` for HSTS, HTTP CSP (`frame-ancestors 'none'`), and immutable `/assets/*` caching; for **Google Cloud Storage + Cloudflare**, see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
3. Register a Custom Receiver in the [Google Cast SDK Developer Console](https://cast.google.com/publish/) pointing to your HTTPS URL, and add your generated Application ID to Jellyfin's `CastReceiverApplications`.

## Local Network, HTTPS & Reverse-Proxy CORS

### Does Jellyfin Need Internet Exposure?

**No.** Your Jellyfin server does not need to be exposed to the internet and requires zero open router ports. All Jellyfin API calls, artwork, Trickplay tiles, subtitles, and media streams flow directly between your Chromecast and your Jellyfin server over your local network. Only Cast App ID resolution, loading the static receiver bundle (`https://jellyfin-cast.tinkernorth.com/`), and Google's CAF v3 SDK (`www.gstatic.com`) require outbound internet access from the Chromecast.

### Running Local-Only Trusted HTTPS (Zero Open Ports)

Google Cast devices reject **self-signed or private-CA certificates** and use **hardcoded Google DNS (`8.8.8.8` / `8.8.4.4`)**, so router-only hostnames such as `.local`, `.lan`, or `.home` fail to resolve on Chromecast. To run trusted HTTPS strictly on your LAN with zero port forwarding:

1. Point a DNS `A` record on a domain you own (for example `jellyfin.home.example.com`) to your server's **private LAN IP** (for example `192.168.1.50`). Chromecast resolves the name via `8.8.8.8`, while all traffic stays on your private LAN.
2. Terminate TLS in a local reverse proxy (Caddy, Nginx, Traefik, or HAProxy) using a **Let's Encrypt DNS-01 challenge** via your DNS provider's API so certificates renew automatically with no inbound ports (`80`/`443`) exposed.
3. Connect your Jellyfin apps and cast using `https://jellyfin.home.example.com` rather than `localhost` or `.local` hostnames.

> **Tip:** Run **Check Cast Reachability** on `/settings.html` to verify URL, loopback, `.local` DNS, HTTPS, and CORS status up front. During playback, structured **Polar Night Error / Auto-Reconnect Cards** (`#error-screen`) also surface actionable diagnostics and live countdowns for timeouts, HTTP `401`/`403`/`5xx` errors, `localhost`, `.local` DNS, and TLS/CORS failures.

### Reverse-Proxy CORS Headers (HLS Header Auth)

The receiver authenticates Jellyfin REST requests, HLS manifests/segments, subtitles, and Trickplay tiles with `Authorization: MediaBrowser ...` headers instead of `?api_key=` query parameters (and uses Jellyfin 12+ compatible `?ApiKey=` only where browser WebSocket/media elements cannot attach custom headers). Jellyfin's built-in CORS middleware handles these cross-origin requests automatically when proxied cleanly, but if your reverse proxy overrides CORS or intercepts `OPTIONS` preflights, ensure it configures:

- `Access-Control-Allow-Origin` allowing `https://jellyfin-cast.tinkernorth.com` (or `*` when credentials/cookies are not used)
- `Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS`
- `Access-Control-Allow-Headers: Authorization, Range, Content-Type`
- Immediate `204 No Content` responses to `OPTIONS` preflight requests
- `Access-Control-Max-Age: 86400` to cache preflights and avoid per-segment HLS `OPTIONS` round-trips

## Highlights

- **Polar Night & Nord Frost 10-Mode TV UX & Instant Zero-Network Boot:** Cohesive living-room visual language across all 10 UI modes (`boot`, `waiting`, `details`, `loading`, `playback`, `music`, `audiobook`, `photo`, `syncplay_lobby`, `error`) localized across `en`, `de`, `es`, and `fr` (including TV recovery reasons, error guidance, telemetry labels, media nouns, and dates, plus 100%-localized companion status/error/diagnostic copy). Stage 1–3 startup (`Starting up…` → `Checking TV capabilities…` → `Contacting Jellyfin…`) renders instantly with zero blocking network requests (`defer` on CAF SDK, dynamic `receiver.css`, shared inline `<symbol>` SVG sprites & trimmed Stage-1 CSS, HTML minification) and hands off at `0.00 px` delta into Branded Idle. Stage 4 **Poster & Spec Split + Full Jellyfin Backdrop** holds cleanly through initial buffering (`hasRenderedFirstFrame`) with the app-wide **Nord Shimmer** default loader (6 selectable loaders in `/settings.html`) and drops in **0 ms** on frame 1.
- **Complete TV Media Modes & Living-Room Overlays:** Dedicated **Photo Viewer / Slideshow** (bypassing CAF `<video>` with 900 ms dual-layer crossfade, blurred pillarbox, landscape Ken Burns, auto-hiding captions, and next-photo prefetch), **Audiobook Mode** (chapter card, playback speed pill, rate-adjusted remaining time), **Music Now Playing** (synced 3-line LRC lyrics + **Up-Next Queue Preview** when lyrics are absent + gapless audio prefetch), **SyncPlay Watch Party** lobby & synchronized resync capsule, **Live TV EPG Bar**, **Cinema Intros** pre-roll framing, **Branded Pause HUD + OLED Pause Dimmer**, **300 ms debounced Rebuffer / Stream-Switch / Recovery Capsule**, unified top-center **OSD Toasts**, **Nord Telemetry Nerd Card** (3-layer Source → Stream → TV Output), dynamic **`-15vh` subtitle lift**, and structured **Polar Night Error / Auto-Reconnect Cards** (`#error-screen`) with live 1-second countdowns across `en`/`de`/`es`/`fr`.
- **Chrome 90 / Chromecast Ultra 512 MB RAM Hardening:** Built to `chrome88` Vite targets with zero `backdrop-filter: blur(...)` hardware video-plane readbacks, zero `filter: blur()`/`brightness()`, `box-shadow` blur radii capped at `<= 24px`, CastOS software-raster-friendly `linear-gradient()` washes across Stage 4, `.cornerLockup`, `.musicVignette`, and `.syncPlayScrim` (preserving the feathered boot/idle Merged Dual-Brand Aura), instant zero-raster `display: none` unmounting of inactive stages, on-demand `#subtitle-canvas` mounting, zero active hidden CSS animations/layers during video playback, 180-second OLED pixel-orbit burn-in protection, 5% overscan safe margins, `clamp()` 720p–4K typography, resized Jellyfin artwork caps, and adaptive Shaka MSE buffers (`bufferingGoal: 8` / `bufferBehind: 4` for `>= 15 Mbps` 4K streams, `20` / `10` otherwise).
- **Zero Runtime Dependencies, Surround, HDR & Client-Side Subtitles:** Custom `fetch` Jellyfin client (~127 kB gzipped JS+CSS / ~135 kB total receiver bundle) with origin+base-path `MediaBrowser` auth headers, resilient `/socket` WebSocket & SyncPlay client, bounded request timeouts (`15 s` critical / `3 s` enrichments), `keepalive` transcode and Live TV (`LiveStreams/Close`) teardown, CAF `EventType.READY` EDID probing (`IS_HDR_SUPPORTED`, `IS_DV_SUPPORTED`, `IS_DOLBY_ATMOS_SUPPORTED`, `HI_RES_AUDIO_SUPPORTED`), 5.1/7.1 `eac3`/`ac3` priority + in-place HLS `AudioTracksManager` switching, lazy `<canvas>` Blu-ray PGS (`.sup`, 8-entry LRU, WDS clipping, BT.601/BT.709, bounded pixel/ODS ceilings) and animated ASS/SSA (`rAF` `\t`/`\move`/`\fade`/`\clip`/karaoke, CJK/Thai wrapping, RTL/BiDi, origin-scoped MKV embedded fonts).
- **Smart Player Intelligence & Surgical Recovery:** 30-second cold-start/stream-reload transcode buffering stall watchdog (`15 s` DirectPlay/steady-state), multi-step downgrade recovery (`retry -> stereo -> DV -> HDR10 -> SDR -> H.264 -> client subtitles -> transcode`), real `STREAM_TRANSFER` (`SESSION_STATE`/`RESUME_SESSION`), CAF-validated `PLAYBACK_RATE`, chapter navigation with Trickplay chapter labels, Media Segments Intro/Recap/Outro skip, multi-version `mediaSourceId` switching, full queue controls (`PlayNext`/remove/reorder/jump/shuffle), background gapless prefetching with Up Next countdown, header-authenticated Trickplay `blob:` seek previews (12-entry LRU), and native CAF `QueueManager` sync preserving `QUEUE_PREV`.
- **Explicit Immutable FSM Core & Zero-Suppression Supply Chain:** 100% pure `(state, event) -> { state, effects }` transitions under `src/domain/` (banned browser globals, zero outer-layer imports, shared `commandParsing.ts`), narrowed CAF SDK exception boundaries (`cafSdkBoundary.ts`), memoized decomposed `DomRenderer`, strict dependency injection, zero `window.*` globals, zero circular imports, split ES2021 `tsconfig` (`tsconfig.app.json` / `tsconfig.test.json` / `tsconfig.node.json`), ESLint 10 (`strictTypeChecked`, `--max-warnings=0`, zero `as` casts, `strict-boolean-expressions`, `LAYER_ZONES`, zero inner/anonymous classes, complexity/size caps including `max-lines: 2500` on tests and zero `waitForTimeout` in `e2e/`, `import-x/no-cycle`), Stylelint 18, Prettier 3.10, `shellcheck`, `ruff` + `mypy --strict`, automated zero-suppression checks, architecture contract & parser/FSM fuzz suites, **100% V8 coverage across all 126 covered runtime modules** (135 TS modules), 43 deterministic Playwright Chromium E2E tests, Google Cloud Storage + Cloudflare OIDC deployment with atomic non-deleting-first asset sync, Cloudflare Pages `_headers` parity, prerelease production deploy guard, immutable SHA-256 + `gh attestation verify` `rollback.yml`, signed SLSA Build L2+ provenance attestations, dual CycloneDX SBOMs, Dependabot 7-day `npm` + `github-actions` cooldown, 3-language CodeQL (`javascript-typescript`, `python`, `actions`), OSV-Scanner, Gitleaks, and SHA-pinned GitHub Actions.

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

For playback changes, see [the playback decision record](docs/ADR-001-playback-planning.md). With Docker running, use `sh scripts/jellyfin-contract.sh` to check real Jellyfin negotiation, HLS playlists and decoded segments against generated media.

## Releases

Releases are cut strictly from semantic version tags (`vX.Y.Z` or prereleases `vX.Y.Z-<id>`) matching an entry in [`CHANGELOG.md`](CHANGELOG.md). Pushing a release tag triggers [`.github/workflows/release.yml`](.github/workflows/release.yml), which:

1. Runs the shared TinkerNorth security gates (`_security.yml`).
2. Verifies tag and `CHANGELOG.md` consistency.
3. Stamps `package.json` and `package-lock.json` with the tag version, verifies zero suppressions, runs `npm run check` and Playwright Chromium E2E tests, and builds `dist/`.
4. Packages a reproducible archive (`jellyfin-chromecast-<version>.zip` via `SOURCE_DATE_EPOCH` and deterministic `zip -X`), dual runtime (`jellyfin-chromecast-<version>.cdx.json`) and full build-toolchain (`jellyfin-chromecast-<version>-full.cdx.json`) CycloneDX SBOMs, `SHA256SUMS.txt`, and signed SLSA Build L2+ provenance attestations (`actions/attest-build-provenance`).
5. Deploys `dist/` to **Google Cloud Storage + Cloudflare** (`https://jellyfin-cast.tinkernorth.com/`) via keyless GitHub Actions Direct Workload Identity Federation with atomic non-deleting-first hashed-asset sync for stable tags only (prerelease tags containing `-` skip live production deployment to protect `B6A716E6`), and atomically publishes the GitHub Release. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

For emergency production recovery, maintainers can invoke [`.github/workflows/rollback.yml`](.github/workflows/rollback.yml) (**Actions → Rollback Production**) with any prior stable tag to download its immutable release archive, verify its SHA-256 digest against `SHA256SUMS.txt` and its SLSA build provenance via `gh attestation verify`, and redeploy straight to Google Cloud Storage via GitHub OIDC with atomic non-deleting-first asset sync.

## Documentation

- [Engineering Writeup (tinkernorth.com)](https://tinkernorth.com/rebuilding-jellyfin-chromecast/)
- [Architecture Overview](docs/ARCHITECTURE.md)
- [Production Hosting & Google Cloud Deployment](docs/DEPLOYMENT.md)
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
