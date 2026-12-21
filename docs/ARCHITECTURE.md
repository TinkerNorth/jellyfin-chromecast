# Architecture

This document describes the module boundaries, state invariants, and verification layers of the TinkerNorth Jellyfin Cast Web Receiver (`v4.5.x`).

## High-Level Design

The receiver enforces a strict one-way dependency graph (**zero circular imports**, **zero `window.*` globals**, **zero static singletons**, and **zero runtime npm dependencies**):

```mermaid
flowchart TD
    Main["src/main.ts (Receiver Entry)"] --> App["src/app/* (Receiver, Enricher, Resolvers, Cast Bindings)"]
    SettingsEntry["src/settings.ts (Settings Companion Entry)"] --> SettingsUI["src/ui/settingsApp.ts"]
    App --> Domain["src/domain/* (Pure Immutable FSM & Rules)"]
    App --> Jellyfin["src/jellyfin/* (Zero-Dep fetch Client & WebSocket/SyncPlay)"]
    App --> Cast["src/cast/* (CAF v3 Runtime, ConnectSDK & TinkerNorth Adapters, Capability Probe)"]
    App --> Subtitles["src/subtitles/* (Pure VTT/PGS/ASS Parsers & Canvas Renderer)"]
    App --> UI["src/ui/renderer.ts & inputController.ts (Pure ViewModel -> DOM + Input)"]
    SettingsUI --> Domain
    SettingsUI --> Jellyfin
    Domain --> Types["src/jellyfin/types.ts"]
    Cast --> Domain
    UI --> Domain
```

## Directory Layout

```text
src/
├── main.ts                      # Receiver composition root: dynamic receiver.css import, CAF runtime, renderer & unload hooks
├── settings.ts                  # Hosted companion settings entry point (/settings.html)
├── app/
│   ├── receiver.ts              # DI coordinator: pure FSM dispatch, stall watchdog, WebSocket/effect executor, shutdown
│   ├── castBindings.ts          # CAF system/player/interceptor listeners, ConnectSDK & TinkerNorth namespaces
│   ├── mediaEnricher.ts         # Bounded preferences wait, segments, lyrics, prefetch, MKV fonts, subtitles & Trickplay LRU
│   ├── playbackResolver.ts      # Device-level bitrate probe cache, PlaybackInfo/LiveStream resolver & failure classifier
│   ├── overlayResolver.ts       # Ambient clock, cached Continue Watching + fallback backdrop rotation, DisplayContent preloads
│   └── itemResolution.ts        # Playlist, artist, genre, folder, shuffle, Cinema Intros, and smart episode queries
├── domain/                      # 100% pure, frozen, zero-DOM / zero-CAF / zero-network modules
│   ├── state.ts                 # ReceiverState, ReceiverEvent, ReceiverEffect, PlaybackTelemetry, SleepTimer & ViewModel types
│   ├── breadcrumbs.ts           # Bounded 20-entry sanitized diagnostic ring buffer persisted to localStorage (sessionStorage fallback)
│   ├── reducer.ts               # Exhaustive top-level (state, event, nowMs) -> { state, effects } dispatcher
│   ├── reducer/                 # Cohesive pure transition handlers (helpers, session, playback, playerEvents)
│   ├── queue.ts                 # Immutable playback queue (PlayNext, remove, reorder, jump, shuffle) & RepeatMode transitions
│   ├── deliveredStream.ts       # Pure TranscodingUrl parser & delivered vs source stream resolver
│   ├── mediaSource.ts           # Non-mutating source/multi-version selection, stream URLs, audio & subtitle track specs
│   ├── metadata.ts              # Pure MediaMetadata (including AudiobookChapterMediaMetadata), MediaLoadSpec & Stream Transfer types
│   ├── networkDiagnostics.ts    # Shared Jellyfin server URL, IP/loopback & local-only hostname classifier
│   ├── recoveryErrors.ts        # TV structured Polar Night recovery cards (#error-screen), failure banners & countdown deadlines
│   ├── settingsDiagnostics.ts   # Companion Cast reachability checks, mixed-content detection & console install snippet builder
│   ├── settingsI18n.ts          # Companion /settings.html localization catalog (en/de/es/fr) & Auto browser locale resolver
│   ├── i18n.ts                  # Multi-locale living-room UI message catalog (en/de/es/fr) & Intl.DateTimeFormat clock formatter
│   ├── subtitles.ts             # In-place VTT/HLS / client PGS+ASS vs burned-in subtitle switch policy & TextTrackStyle
│   ├── reporting.ts             # PlaybackSession, server-seek tick math, PlaybackRate, reporting & throttle windows
│   ├── formatting.ts            # Display titles, Source → Stream badges, chapter names, resized artwork URLs & Nord telemetry card
│   ├── viewModel.ts             # Pure ReceiverState -> 10-mode ReceiverViewModel projection
│   ├── deviceProfile.ts         # Pure DeviceCapabilitiesSnapshot + CapabilityOverrides -> Jellyfin DeviceProfile
│   ├── preferences.ts           # DisplayPreferences parser/serializer (loaders, dimmer, toasts, fanart, slideshow, playback)
│   ├── recovery.ts              # Multi-step surgical recovery ladder (stereo, DV->HDR10->SDR, H.264, client subs, transcode)
│   ├── segments.ts              # MediaSegments normalization, Intro/Recap/Outro skip & Outro Up-Next detection
│   ├── lyrics.ts                # Synchronized & static audio lyric normalizer and 3-line window resolver
│   └── trickplay.ts             # Header-authenticated Jellyfin Trickplay sprite tile & crop resolver
├── subtitles/                   # Zero-dependency client-side bitmap/vector/text subtitle engine
│   ├── vttParser.ts             # Zero-DOM XSS-safe WebVTT/SRT cue parser for lazy on-demand external captions
│   ├── pgsParser.ts             # Pure TypeScript lazy Blu-ray PGS (.sup) RLE parser, WDS clipping & BT.601/BT.709 decoder
│   ├── assParser.ts             # Pure TypeScript ASS/SSA style, balanced-tag \t/\move/\fade/\clip/karaoke & dialogue parser
│   └── canvasSubtitleRenderer.ts # Lazy 2D <canvas> compositor for VTT (with HDR dimming), 8-LRU PGS & rAF animated ASS
├── jellyfin/
│   ├── client.ts                # Zero-dependency fetch client with MediaBrowser auth, timeouts, Intros, Sessions & origin checks
│   ├── websocket.ts             # Resilient Jellyfin /socket WebSocket client with KeepAlive heartbeats, backoff & SendString/SyncPlay
│   └── types.ts                 # Readonly Jellyfin REST & WebSocket DTO definitions
├── cast/
│   ├── types.ts                 # Strict CastRuntimePort interfaces (DI boundary)
│   ├── cafRuntime.ts            # Live CAF v3 runtime on pure <video> (skipMplLoad), adaptive Shaka buffers, STREAM_TRANSFER & app state
│   ├── capabilityProbe.ts       # Declarative codec tables, surround/HDR/DV/Atmos/Hi-Res/framerate probes & bitrate ceilings
│   └── connectSdkAdapter.ts     # Thin urn:x-cast:com.connectsdk & urn:x-cast:com.tinkernorth.jellyfin translators
├── ui/
│   ├── inputController.ts       # D-pad/keyboard, touch transport bar (#touch-controls) & Continue Watching shelf navigation
│   ├── renderer.ts              # Memoized 10-mode ViewModel -> DOM projector, themes/scales, Pause HUD, visualizer & zero-layer guard
│   └── settingsApp.ts           # Zero-dependency Nord companion UI: per-device profiles, Live TV Remote deck, 6-loader picker & auth
├── css/
│   ├── receiver.css             # Polar Night & Nord Frost 10-mode TV styles, 6 loaders, Chrome 90–safe CSS & zero-blur playback
│   └── settings.css             # Responsive Nord Dark & Light theme styling with focus-visible & reduced-motion support
├── img/                         # Lightweight vector SVG rating and spinner icons (check, fresh, rotten, spinner, stars)
├── public/                      # Static files copied verbatim to dist/ (_headers spec, favicon.ico)
├── index.html                   # Receiver shell: critical inline Stage 1 boot CSS + brand SVG symbols, defer CAF SDK, strict CSP
└── settings.html                # Hosted Nord settings companion (/settings.html) with inline brand SVGs, strict CSP & ARIA hardening
```

## Key Runtime Invariants

1. **Zero-render-blocking Stage 1–3 cold boot & zero-jump Boot → Branded Idle handoff**: `src/index.html` embeds critical Polar Night boot styles, the Merged Dual-Brand Aura (`Jellyfin` + `TinkerNorth`) inline SVG symbols, and the **Nord Shimmer** default loader directly in the initial HTML payload; loads `cast_receiver_framework.js` with `defer`; dynamically imports `src/css/receiver.css` from `src/main.ts`; and strips inter-tag HTML whitespace in production builds via the `minifyBuiltHtml()` plugin in `vite.config.ts`. `#boot-stage` and `#waiting-branded-center` share a single stationary lockup container so transitioning from startup (`Starting up…` → `Checking TV capabilities…` → `Contacting Jellyfin…`) into Branded Idle (`Ready to cast`) holds the logos at `0.00 px` delta with zero brightness dip or double-logo ghosting.
2. **Single-flight cancellation with true HTTP abort**: Every `PlayNow`, `Shuffle`, `InstantMix`, track skip, or stream reload increments `loadGeneration` and aborts the previous `AbortController`, immediately cancelling superseded `fetch()` calls and discarding late events.
3. **No black-screen audio-only transitions, pure `<video>` & instant zero-raster Stage 4 unmount**: Switching from Movie A to Movie B never calls `stop()` before loading Movie B and suppresses stale `INTERRUPTED` `MEDIA_FINISHED` callbacks. `cafRuntime.ts` binds CAF v3 directly to `<video id="video-player">` (`options.mediaElement`, `options.skipMplLoad = true`, `options.useShakaForHls = true`), eliminating `<cast-media-player>` and Google's `.tv-overlay` Shadow DOM. `deriveViewModel()` (`src/domain/viewModel.ts`) projects 10 explicit TV modes (`boot`, `waiting`, `details`, `loading`, `playback`, `music`, `audiobook`, `photo`, `syncplay_lobby`, `error`), holding Stage 4 cleanly across `resolving` → `loading` → initial `buffering` until native `<video>` readiness promotes playback (`loadeddata`/`canplay`/`ratechange`/`timeupdate`/`playing` gated on `readyState >= 2`, `!paused && !ended`, and `playbackRate > 0`, plus `PlayerPlaying` / advancing `PlayerTimeUpdate`), then immediately unmounting `#loading-overlay` via `display: none` and clearing Stage 4 textures synchronously with zero compositor re-raster. Smooth forward-advancing `PlayerTimeUpdate` ticks also recover `phase: 'buffering'` back to `'playing'` mid-playback so `#rebuffer-scrim` can never stick permanently over playing video.
4. **No leaked transcodes or Live TV tuners**: Leaving any `Transcode` session or active `LiveStreamId` (movie switch, stop, audio/subtitle reload, playback end, fatal error, or Cast `SHUTDOWN` / page unload) explicitly invokes `DELETE /Videos/ActiveEncodings` and `POST /LiveStreams/Close?liveStreamId=...` (with `keepalive: true` on shutdown) and clears keepalive timers.
5. **Lazy external VTT, 8-LRU PGS, animated ASS + MKV fonts, HDR dimming & zero 4K burn-in**: External VTT/SRT tracks are registered metadata-only on `MediaInformation.tracks` (omitting `trackContentId` so Shaka never eagerly downloads inactive tracks) and fetched on demand through `vttParser.ts` + `canvasSubtitleRenderer.ts` with receiver style overrides and automatic HDR brightness dimming (`applyHdrSubtitleDimming`). Blu-ray PGS tracks retain compact RLE payloads at parse time and decode RGBA bitmaps lazily through an 8-entry LRU cache (`PGS_BITMAP_CACHE_MAX_SIZE = 8`, with WDS clipping, BT.601/BT.709 color matrices, and source-over `drawImage` compositing). ASS/SSA tracks run a `requestAnimationFrame` loop only when animated cues are present, load up to 8 origin-scoped MKV embedded font attachments via `FontFace` with deterministic cleanup, and automatically lift `#subtitle-canvas` by `-15vh` (`body.hud-bottom-active`) whenever bottom HUDs appear.
6. **Chrome 90 / Chromecast Ultra 512 MB RAM GPU, fast-raster CSS, dual-layer crossfade & OLED discipline**: Built with `target: 'chrome88'` (`vite.config.ts`) and Chrome 90–safe CSS (`vw`/`vh`/`clamp()`, zero container queries, `:has()`, or `color-mix()`). All `backdrop-filter: blur(...)` video-plane readbacks are eliminated; Stage 4 (`.loadingCanvasBg`), `.cornerLockup`, `.musicVignette`, and `.syncPlayScrim` use CastOS software-raster-friendly `linear-gradient()` layers (preserving `.tn-lockup-centered::before`'s feathered radial dual-brand aura on boot/idle), Stage 4 backdrop/poster layers omit opacity-transition layer thrash, playback badges/overlays use tight `box-shadow` radii, all inactive full-screen stages unmount immediately with `display: none`, `#subtitle-canvas` mounts on demand via `body.has-client-subtitle`, hidden animations pause (`0` active CSS animations and `0` GPU blur/hidden fixed layers during video playback), and `#video-player` / `#subtitle-canvas` stay `position: absolute`. `DomRenderer`'s dual-layer crossfade engine (`src/ui/renderer.ts`) retains outgoing backdrop/cover/photo textures until CSS dissolves complete before clearing them (eliminating `#000` dip-to-black flashes). Static TV chrome applies 180-second `@keyframes oled-pixel-orbit` shifts (disabled under `prefers-reduced-motion: reduce`) and a configurable OLED Pause Dimmer inside 5% overscan safe margins. Jellyfin artwork requests pass `maxWidth`/`quality` caps, Trickplay `blob:` caches enforce a 12-entry LRU (`MAX_TRICKPLAY_CACHE_ENTRIES = 12`), and Shaka MSE buffers adapt per load (`bufferingGoal: 8` / `bufferBehind: 4` for `>= 15 Mbps` high-bitrate streams, `20` / `10` otherwise) with `initialBandwidth` hints.
7. **Resilient Jellyfin WebSocket & SyncPlay lifecycle**: `createJellyfinWebSocket` (`src/jellyfin/websocket.ts`) opens a single deduplicated `/socket` connection per authenticated session (`ws:`/`wss:` with Jellyfin 12+ compatible `?ApiKey=`), responds to `ForceKeepAlive` directives with periodic `KeepAlive` heartbeats, reconnects with capped exponential backoff (`2 s`–`30 s`), dispatches typed remote-control and SyncPlay commands (`Play`, `Playstate`, `GeneralCommand`, `SyncPlayCommand`, `SyncPlayGroupUpdate`), and releases all timers, listeners, and sockets cleanly on disconnect, `SHUTDOWN`, or `dispose()`.
8. **Bounded REST timeouts & structured Polar Night recovery cards**: `createJellyfinClient` (`src/jellyfin/client.ts`) bounds every non-`keepalive` request via `createTimeoutSignal()` (`15 s` critical REST/resource requests, `3 s` optional enrichments, `5 s` bitrate probes), and `mediaEnricher.waitForPreferences()` is capped at `3 s` (`PREFERENCES_WAIT_TIMEOUT_MS`) so stalled preferences never hang playback startup. Address diagnostics are split cleanly across three focused pure modules: `src/domain/networkDiagnostics.ts` (shared URL/loopback/local-hostname classification), `src/domain/recoveryErrors.ts` (TV structured `#error-screen` Polar Night recovery & auto-reconnect cards with live 1-second ticking countdowns, actionable troubleshooting steps, and sender `connectionerror` messages), and `src/domain/settingsDiagnostics.ts` (companion Cast reachability checks, mixed-content detection, and safe console snippet generation).
9. **Origin-scoped auth headers & header-authenticated Trickplay `blob:` tiles**: CAF `manifestRequestHandler`, `segmentRequestHandler`, and `captionsRequestHandler` plus `client.fetchBinary()`/`fetchText()` and MKV font attachment loads enforce strict `URL` origin + base-path boundary validation (`isSameServerOrigin`) before attaching `Authorization: MediaBrowser` headers. Trickplay tiles omit query API keys (`src/domain/trickplay.ts`), fetch via authenticated `fetchBinary()`, render through LRU-bounded `blob:` object URLs (`formatSafeCssUrl(..., true)`), and automatically revoke every cached object URL with `URL.revokeObjectURL()` on eviction, playback switch, stop, or disposal.
10. **Strict HTTP CSP, AWS S3 + CloudFront hosting, prerelease guard & SLSA provenance**: Both `src/index.html` and `src/settings.html` enforce `<meta name="referrer" content="no-referrer">` and strict `<meta http-equiv="Content-Security-Policy">` policies kept in lockstep with [src/public/_headers](../src/public/_headers) and enforced live on the wire by AWS CloudFront Response Headers Policies (permitting `https://ajax.googleapis.com` in `index.html` `script-src` for CAF's dynamic Shaka loader, keeping strict `style-src 'self'` on `/settings` & `/settings.html`, and enforcing HTTP `frame-ancestors 'none'`, HSTS preload, COOP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Permissions-Policy`, and split HTML/asset `Cache-Control`). `.github/workflows/release.yml` blocks prerelease tags (`-`) from deploying to production (`B6A716E6`), deploys keylessly via GitHub Actions OIDC to private S3 + CloudFront (`docs/DEPLOYMENT.md`), produces reproducible archives (`SOURCE_DATE_EPOCH` + `zip -X`) with dual CycloneDX SBOMs and signed SLSA Build L2+ provenance attestations (`actions/attest-build-provenance`), and `.github/workflows/rollback.yml` enables SHA-256-verified emergency rollbacks directly from immutable stable release assets.
11. **Zero suppressions & zero circular imports**: Enforced in CI across source, tests, scripts, and GitHub workflows via `import-x/no-cycle`, `eslint --max-warnings=0` (`strictTypeChecked`), `stylelint`, `tsc --noEmit`, and `scripts/check_no_suppressions.py`.

## Verification Pyramid

1. **Pure & adapter unit tests (`src/domain/__tests__/`, `src/subtitles/__tests__/`, `src/jellyfin/__tests__/`, `src/cast/__tests__/`, `src/ui/__tests__/`, `src/app/__tests__/`)**: Fast, deterministic tests exercising every state transition across all 10 UI modes, lazy VTT/PGS/animated ASS parser and canvas paths, live `±5s` subtitle sync, plain-English transcode reason parsing, WebSocket/SyncPlay/`SendString` client, `en`/`de`/`es`/`fr` receiver + companion i18n catalogs, CAF bindings (`STREAM_TRANSFER`, `PLAYBACK_RATE`, `AudioTracksManager`, `QueueManager`, pure `<video>`), codec tables, profile rules, per-device preferences, crash-surviving `localStorage` breadcrumbs, Sleep Timer, D-pad/touch chapter & scrub input controller, address/recovery/companion diagnostics, bounded timeouts, MKV font attachment & Trickplay `blob:` LRU cache lifecycles, Nord companion settings + full Live TV Remote flows, and recovery ladders with enforced Vitest V8 coverage thresholds (**100% statements, 100% branches, 100% functions, and 100% lines** across all **44** runtime modules).
2. **DI integration tests (`src/app/__tests__/receiver.integration.test.ts`)**: Exercise the full receiver runtime using the strongly typed `FakeCastRuntime` (`src/test/fakeCastRuntime.ts`), Happy DOM, and mock `fetch`, proving real `AbortSignal` cancellation, bounded preference waits, structured `#error-screen` recovery countdowns, movie switching, live streams, Photo Slideshow, Audiobook Mode, SyncPlay Lobby, client PGS/ASS subtitle rendering, header-authenticated Trickplay `blob:` tile revocation, Media Segments auto-skip, gapless prefetch handoffs, Music Now Playing + karaoke lyrics + queue preview, stall watchdog + surgical recovery, `keepalive` shutdown cleanup, and leak-free `dispose()`.
3. **Real-Chromium E2E tests (`e2e/receiver.spec.ts`)**: Serve the compiled multi-page `dist/` bundle (`dist/index.html` and `dist/settings.html`) to headless Chromium via Playwright with a mock Jellyfin HTTP/WebSocket server and CAF runtime stub, verifying zero external network requests, strict CSP/`no-referrer` meta hardening, zero-jump Boot → Branded Idle lockup alignment, Stage 4 loading hold + 0 ms hard drop + zero GPU blur/hidden playback layers, origin+base-path `MediaBrowser` auth headers, `elementFromPoint` player visibility, surround/subtitle capabilities, Nord Telemetry Nerd Card, codec badges, Intro auto-skip, `<canvas>` ASS subtitle rendering & `-15vh` lift, header-authenticated Trickplay `blob:` previews, gapless Up-Next prefetch, Pause HUD + OLED dimmer, 300 ms Rebuffer Capsule, Music Now Playing + synced lyrics + queue preview, Audiobook Mode, Photo Viewer, SyncPlay Lobby, structured `#error-screen` recovery cards, `SHUTDOWN` transcode cleanup, and Nord `/settings.html` theme toggle, live 6-loader picker, authentication, Cast reachability, and preference propagation.
