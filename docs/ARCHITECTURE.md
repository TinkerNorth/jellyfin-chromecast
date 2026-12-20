# Architecture

This document describes the module boundaries, state invariants, and verification layers of the TinkerNorth Jellyfin Cast Web Receiver (`v4.x`).

## High-Level Design

The receiver enforces a strict one-way dependency graph (**zero circular imports**, **zero `window.*` globals**, **zero static singletons**, and **zero runtime npm dependencies**):

```mermaid
flowchart TD
    Main["src/main.ts (Receiver Entry)"] --> App["src/app/* (Receiver, Enricher, Resolvers, Cast Bindings)"]
    SettingsEntry["src/settings.ts (Settings Companion Entry)"] --> SettingsUI["src/ui/settingsApp.ts"]
    App --> Domain["src/domain/* (Pure Immutable FSM & Rules)"]
    App --> Jellyfin["src/jellyfin/* (Zero-Dep fetch Client & WebSocket/SyncPlay)"]
    App --> Cast["src/cast/* (CAF v3 Runtime, ConnectSDK & TinkerNorth Adapters, Capability Probe)"]
    App --> Subtitles["src/subtitles/* (Pure PGS/ASS Parsers & Canvas Renderer)"]
    App --> UI["src/ui/renderer.ts (Pure ViewModel -> DOM)"]
    SettingsUI --> Domain
    SettingsUI --> Jellyfin
    Domain --> Types["src/jellyfin/types.ts"]
    Cast --> Domain
    UI --> Domain
```

## Directory Layout

```text
src/
├── main.ts                  # Receiver composition root wiring CAF runtime, renderer, and unload hooks
├── settings.ts              # Hosted companion settings entry point (/settings.html)
├── app/
│   ├── receiver.ts          # DI coordinator: pure FSM dispatch, stall watchdog, WebSocket/effect executor, shutdown
│   ├── castBindings.ts      # CAF system/player/interceptor listeners, ConnectSDK & TinkerNorth namespaces
│   ├── mediaEnricher.ts     # Bounded preferences wait, segments, lyrics, prefetch, MKV fonts, subtitles & Trickplay LRU
│   ├── playbackResolver.ts  # Device-level bitrate probe cache, PlaybackInfo/LiveStream resolver & failure classifier
│   ├── overlayResolver.ts   # Ambient clock, cached Continue Watching + fallback backdrop rotation, DisplayContent preloads
│   └── itemResolution.ts    # Playlist, artist, genre, folder, shuffle, Cinema Intros, and smart episode queries
├── domain/                  # 100% pure, frozen, zero-DOM / zero-CAF / zero-network modules
│   ├── state.ts             # ReceiverState, ReceiverEvent, ReceiverEffect, PlaybackTelemetry & ViewModel types
│   ├── reducer.ts           # Exhaustive top-level (state, event, nowMs) -> { state, effects } dispatcher
│   ├── reducer/             # Cohesive pure transition handlers (helpers, session, playback, playerEvents)
│   ├── queue.ts             # Immutable playback queue (PlayNext, remove, reorder, jump, shuffle) & RepeatMode transitions
│   ├── deliveredStream.ts   # Pure TranscodingUrl parser & delivered vs source stream resolver
│   ├── mediaSource.ts       # Non-mutating source/multi-version selection, stream URLs, audio & subtitle track specs
│   ├── metadata.ts          # Pure MediaMetadata (including AudiobookChapterMediaMetadata), MediaLoadSpec & Stream Transfer types
│   ├── networkDiagnostics.ts # Server URL/DNS classification, TV failure banners, Cast reachability & mixed-content rules
│   ├── i18n.ts              # Multi-locale UI message catalog (en/de/es/fr) & Intl.DateTimeFormat clock formatter
│   ├── subtitles.ts         # In-place VTT/HLS / client PGS+ASS vs burned-in subtitle switch policy & TextTrackStyle
│   ├── reporting.ts         # PlaybackSession, server-seek tick math, PlaybackRate, reporting & throttle windows
│   ├── formatting.ts        # Display titles, Source → Stream badges, chapter names, resized artwork URLs & 7-line stats HUD
│   ├── viewModel.ts         # Pure ReceiverState -> ReceiverViewModel projection
│   ├── deviceProfile.ts     # Pure DeviceCapabilitiesSnapshot + CapabilityOverrides -> Jellyfin DeviceProfile
│   ├── preferences.ts       # DisplayPreferences parser/serializer for per-user receiver preferences
│   ├── recovery.ts          # Multi-step surgical recovery ladder (stereo, DV->HDR10->SDR, H.264, client subs, transcode)
│   ├── segments.ts          # MediaSegments normalization, Intro/Recap/Outro skip & Outro Up-Next detection
│   ├── lyrics.ts            # Synchronized & static audio lyric normalizer and 3-line window resolver
│   └── trickplay.ts         # Header-authenticated Jellyfin Trickplay sprite tile & crop resolver
├── subtitles/               # Zero-dependency client-side bitmap/vector subtitle engine
│   ├── pgsParser.ts         # Pure TypeScript lazy Blu-ray PGS (.sup) RLE parser, WDS clipping & BT.601/BT.709 decoder
│   ├── assParser.ts         # Pure TypeScript ASS/SSA style, balanced-tag \t/\move/\fade/\clip/karaoke & dialogue parser
│   └── canvasSubtitleRenderer.ts # Lazy 2D <canvas> compositor with 8-entry PGS LRU cache & rAF animated ASS loop
├── jellyfin/
│   ├── client.ts            # Zero-dependency fetch client with MediaBrowser auth, timeouts, Intros, LiveStreams/Close & origin checks
│   ├── websocket.ts         # Resilient Jellyfin /socket WebSocket client with KeepAlive heartbeats, backoff & SyncPlay dispatch
│   └── types.ts             # Readonly Jellyfin REST & WebSocket DTO definitions
├── cast/
│   ├── types.ts             # Strict CastRuntimePort interfaces (DI boundary)
│   ├── cafRuntime.ts        # Live Google Cast CAF v3 runtime, adaptive Shaka config, AudioTracksManager, STREAM_TRANSFER & QueueManager sync
│   ├── capabilityProbe.ts   # Declarative codec tables, surround/HDR/DV/Atmos/Hi-Res/framerate probes & bitrate ceilings
│   └── connectSdkAdapter.ts # Thin urn:x-cast:com.connectsdk & urn:x-cast:com.tinkernorth.jellyfin translators
├── ui/
│   ├── renderer.ts          # Memoized ViewModel -> DOM projector with safe CSS URLs, chapter previews & backdrop cleanup
│   └── settingsApp.ts       # Zero-dependency companion UI: password/Quick Connect/token auth, Cast reachability & accessible preferences
├── css/
│   ├── receiver.css         # 5% overscan safe TV typography, OLED pixel-orbit, GPU-light overlays, Ken Burns & reduced motion
│   └── settings.css         # Responsive light/dark theme styling with focus-visible & reduced-motion support
├── img/                     # Lightweight vector SVG icons, spinner, and watermark assets
├── public/                  # Static files copied verbatim to dist/ (CNAME, _headers, favicon.ico)
├── index.html               # Receiver page: strict CSP (in lockstep with _headers) + no-referrer, explicit https:// CAF SDK
└── settings.html            # Hosted settings companion page (/settings.html) with strict CSP + no-referrer & ARIA hardening
```

## Key Runtime Invariants

1. **Single-flight cancellation with true HTTP abort**: Every `PlayNow`, `Shuffle`, `InstantMix`, track skip, or stream reload increments `loadGeneration` and aborts the previous `AbortController`, immediately cancelling superseded `fetch()` calls and discarding late events.
2. **No black-screen audio-only transitions**: Switching from Movie A to Movie B never calls `stop()` before loading Movie B, suppresses stale `INTERRUPTED` `MEDIA_FINISHED` callbacks, shows the branded loading HUD (`#loading-overlay`) while resolving, and keeps `<cast-media-player>` visible through loading, buffering, playing, and paused phases.
3. **No leaked transcodes or Live TV tuners**: Leaving any `Transcode` session or active `LiveStreamId` (movie switch, stop, audio/subtitle reload, playback end, fatal error, or Cast `SHUTDOWN` / page unload) explicitly invokes `DELETE /Videos/ActiveEncodings` and `POST /LiveStreams/Close?liveStreamId=...` (with `keepalive: true` on shutdown) and clears keepalive timers.
4. **Lazy PGS LRU, animated ASS + MKV font attachments & zero 4K burn-in**: External VTT/TTML tracks are registered upfront on `MediaInformation.tracks` while `LoadRequestData.activeTrackIds` remains `[]` when subtitles are off or client-rendered. Blu-ray PGS tracks retain compact RLE payloads at parse time and decode RGBA bitmaps lazily through an 8-entry LRU cache (`PGS_BITMAP_CACHE_MAX_SIZE = 8`, with WDS clipping, BT.601/BT.709 color matrices, and source-over `drawImage` compositing). ASS/SSA tracks run a `requestAnimationFrame` loop only when animated cues are present, load up to 8 origin-scoped MKV embedded font attachments via `FontFace` with deterministic cleanup, and lazily acquire/release 2D canvas and scratch resources.
5. **OLED safety, 5% overscan margins & 1 GB Chromecast Ultra GPU/MSE memory discipline**: Static TV UI layers (`#waiting-clock`, `.waitingContent`, `.waitingMeta`, `.musicContent`, `.statsOverlay`) apply a subtle 180-second `@keyframes oled-pixel-orbit` shift (disabled under `prefers-reduced-motion: reduce`) inside 5% TV overscan title-safe margins with responsive `clamp()` 720p–4K typography. OSD layers avoid expensive `backdrop-filter: blur(...)`, `#music-backdrop` uses a bounded `20px` blur, `will-change` is scoped to `body.waiting`, outgoing backdrop images are cleared, Jellyfin artwork URLs pass `maxWidth`/`quality` caps, Trickplay `blob:` caches enforce a 12-entry LRU (`MAX_TRICKPLAY_CACHE_ENTRIES = 12`), and Shaka MSE buffers adapt per load (`bufferingGoal: 12` / `bufferBehind: 6` for `>= 30 Mbps` high-bitrate streams, `20` / `10` otherwise) with `initialBandwidth` hints.
6. **Resilient Jellyfin WebSocket & SyncPlay lifecycle**: `createJellyfinWebSocket` (`src/jellyfin/websocket.ts`) opens a single deduplicated `/socket` connection per authenticated session (`ws:`/`wss:`), responds to `ForceKeepAlive` directives with periodic `KeepAlive` heartbeats, reconnects with capped exponential backoff (`2 s`–`30 s`), dispatches typed remote-control and SyncPlay commands (`Play`, `Playstate`, `GeneralCommand`, `SyncPlayCommand`, `SyncPlayGroupUpdate`), and releases all timers, listeners, and sockets cleanly on disconnect, `SHUTDOWN`, or `dispose()`.
7. **Bounded REST timeouts & actionable TV failure diagnostics**: `createJellyfinClient` (`src/jellyfin/client.ts`) bounds every non-`keepalive` request via `createTimeoutSignal()` (`15 s` critical REST/resource requests, `3 s` optional enrichments, `5 s` bitrate probes), `mediaEnricher.waitForPreferences()` is capped at `3 s` (`PREFERENCES_WAIT_TIMEOUT_MS`) so stalled preferences never hang playback startup, and `src/domain/networkDiagnostics.ts` formats timeouts, HTTP `401`/`403`/`5xx`, `localhost`, `.local` (`8.8.8.8` DNS), and HTTPS/TLS/CORS failures into actionable `#error-toast` banners and sender `connectionerror` messages.
8. **Origin-scoped auth headers & header-authenticated Trickplay `blob:` tiles**: CAF `manifestRequestHandler`, `segmentRequestHandler`, and `captionsRequestHandler` plus `client.fetchBinary()`/`fetchText()` and MKV font attachment loads enforce strict `URL` origin + base-path boundary validation (`isSameServerOrigin`) before attaching `Authorization: MediaBrowser` headers. Trickplay tiles omit `?api_key=` from URLs (`src/domain/trickplay.ts`), fetch via authenticated `fetchBinary()`, render through LRU-bounded `blob:` object URLs (`formatSafeCssUrl(..., true)`), and automatically revoke every cached object URL with `URL.revokeObjectURL()` on eviction, playback switch, stop, or disposal.
9. **Strict CSP, Cloudflare Pages `_headers`, prerelease guard & SLSA provenance**: Both `src/index.html` and `src/settings.html` enforce `<meta name="referrer" content="no-referrer">` and strict `<meta http-equiv="Content-Security-Policy">` policies kept in lockstep with `src/public/_headers` (adding HTTP `frame-ancestors 'none'`, HSTS, COOP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Permissions-Policy`, and split HTML/asset `Cache-Control` on Cloudflare Pages). `.github/workflows/release.yml` blocks prerelease tags (`-`) from deploying to live production Pages (`B6A716E6`), produces reproducible archives (`SOURCE_DATE_EPOCH` + `zip -X`) with dual CycloneDX SBOMs and signed SLSA Build L2+ provenance attestations (`actions/attest-build-provenance`), and `.github/workflows/rollback.yml` enables SHA-256-verified emergency Pages rollbacks from immutable stable release assets.
10. **Zero suppressions & zero circular imports**: Enforced in CI across source, tests, scripts, and GitHub workflows via `import-x/no-cycle`, `eslint --max-warnings=0` (`strictTypeChecked`), `stylelint`, `tsc --noEmit`, and `scripts/check_no_suppressions.py`.

## Verification Pyramid

1. **Pure & adapter unit tests (`src/domain/__tests__/`, `src/subtitles/__tests__/`, `src/jellyfin/__tests__/`, `src/cast/__tests__/`, `src/ui/__tests__/`, `src/app/__tests__/`)**: Fast, deterministic tests exercising every state transition, lazy PGS/animated ASS parser and canvas path, WebSocket/SyncPlay client, i18n catalog, CAF binding (`STREAM_TRANSFER`, `PLAYBACK_RATE`, `AudioTracksManager`, `QueueManager`), codec table, profile rule, network/reachability diagnostic, bounded timeout, MKV font attachment & Trickplay `blob:` LRU cache lifecycles, companion settings flow (password, Quick Connect, token, Cast reachability, mixed-content helper, ARIA focus), and recovery step with enforced Vitest V8 coverage thresholds (**100% statements, 100% branches, 100% functions, and 100% lines** across all 38 runtime modules including `cafRuntime.ts`, `i18n.ts`, and `websocket.ts`).
2. **DI integration tests (`src/app/__tests__/receiver.integration.test.ts`)**: Exercise the full receiver runtime using the strongly typed `FakeCastRuntime` (`src/test/fakeCastRuntime.ts`), Happy DOM, and mock `fetch`, proving real `AbortSignal` cancellation, bounded preference waits, actionable resolution failure diagnostics, movie switching, live streams, client PGS/ASS subtitle rendering, header-authenticated Trickplay `blob:` tile revocation, Media Segments auto-skip, gapless prefetch handoffs, Music Now Playing + karaoke lyrics, stall watchdog + surgical recovery, `keepalive` shutdown cleanup, and leak-free `dispose()`.
3. **Real-Chromium E2E tests (`e2e/receiver.spec.ts`)**: Serve the compiled multi-page `dist/` bundle (`dist/index.html` and `dist/settings.html`) to headless Chromium via Playwright with a mock Jellyfin HTTP server and CAF runtime stub, verifying zero external network requests, strict CSP/`no-referrer` meta hardening, origin+base-path `MediaBrowser` auth headers, `elementFromPoint` player visibility, surround/subtitle capabilities, codec badges, Intro auto-skip, `<canvas>` ASS subtitle rendering, header-authenticated Trickplay `blob:` previews, gapless Up-Next prefetch, Music Now Playing + synchronized lyrics, TinkerNorth namespace telemetry, actionable error diagnostics, `SHUTDOWN` transcode cleanup, and `/settings.html` authentication, Cast reachability, and preference persistence.
