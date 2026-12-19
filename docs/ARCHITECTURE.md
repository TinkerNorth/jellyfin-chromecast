# Architecture

This document describes the module boundaries, state invariants, and verification layers of the TinkerNorth Jellyfin Cast Web Receiver (`v4.x`).

## High-Level Design

The receiver enforces a strict one-way dependency graph (**zero circular imports**, **zero `window.*` globals**, **zero static singletons**, and **zero runtime npm dependencies**):

```mermaid
flowchart TD
    Main["src/main.ts (Receiver Entry)"] --> App["src/app/* (Receiver, Enricher, Resolvers, Cast Bindings)"]
    SettingsEntry["src/settings.ts (Settings Companion Entry)"] --> SettingsUI["src/ui/settingsApp.ts"]
    App --> Domain["src/domain/* (Pure Immutable FSM & Rules)"]
    App --> Jellyfin["src/jellyfin/client.ts (Zero-Dep fetch + AbortSignal)"]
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
│   ├── receiver.ts          # DI coordinator: pure FSM dispatch, stall watchdog, effect executor, shutdown
│   ├── castBindings.ts      # CAF system/player/interceptor listeners, ConnectSDK & TinkerNorth namespaces
│   ├── mediaEnricher.ts     # Bounded preferences wait, segments, lyrics, prefetch, subtitles & Trickplay blobs
│   ├── playbackResolver.ts  # Device-level bitrate probe cache, PlaybackInfo/LiveStream resolver & failure classifier
│   ├── overlayResolver.ts   # Ambient clock, Continue Watching + fallback backdrop rotation, DisplayContent preloads
│   └── itemResolution.ts    # Playlist, artist, genre, folder, shuffle, and smart episode queries
├── domain/                  # 100% pure, frozen, zero-DOM / zero-CAF / zero-network modules
│   ├── state.ts             # ReceiverState, ReceiverEvent, ReceiverEffect, PlaybackTelemetry & ViewModel types
│   ├── reducer.ts           # Exhaustive top-level (state, event, nowMs) -> { state, effects } dispatcher
│   ├── reducer/             # Cohesive pure transition handlers (helpers, session, playback, playerEvents)
│   ├── queue.ts             # Immutable playback queue + RepeatMode transitions
│   ├── deliveredStream.ts   # Pure TranscodingUrl parser & delivered vs source stream resolver
│   ├── mediaSource.ts       # Non-mutating source selection, stream URLs, and external VTT track specs
│   ├── metadata.ts          # Pure MediaMetadata and MediaLoadSpec builders
│   ├── networkDiagnostics.ts # Server URL/DNS classification, TV failure banners, Cast reachability & mixed-content rules
│   ├── subtitles.ts         # In-place VTT / client PGS+ASS vs burned-in subtitle switch policy & TextTrackStyle
│   ├── reporting.ts         # PlaybackSession, server-seek tick math, reporting & throttle windows
│   ├── formatting.ts        # Display titles, Source → Stream codec badges, artwork URLs, ratings, and 7-line stats HUD
│   ├── viewModel.ts         # Pure ReceiverState -> ReceiverViewModel projection
│   ├── deviceProfile.ts     # Pure DeviceCapabilitiesSnapshot + CapabilityOverrides -> Jellyfin DeviceProfile
│   ├── preferences.ts       # DisplayPreferences parser/serializer for per-user receiver preferences
│   ├── recovery.ts          # Multi-step surgical error recovery ladder & capability override merging
│   ├── segments.ts          # MediaSegments normalization, Intro/Recap auto-skip & Outro detection
│   ├── lyrics.ts            # Synchronized & static audio lyric window resolver
│   └── trickplay.ts         # Header-authenticated Jellyfin Trickplay sprite tile & crop resolver
├── subtitles/               # Zero-dependency client-side bitmap/vector subtitle engine
│   ├── pgsParser.ts         # Pure TypeScript Blu-ray PGS (.sup) binary RLE & YCbCr->RGBA decoder
│   ├── assParser.ts         # Pure TypeScript ASS/SSA style, override-tag & dialogue parser
│   └── canvasSubtitleRenderer.ts # Memoized <canvas> subtitle compositor synchronized to playback time
├── jellyfin/
│   ├── client.ts            # Zero-dependency fetch client with MediaBrowser auth, bounded timeouts, keepalive & origin checks
│   └── types.ts             # Readonly Jellyfin REST DTO definitions
├── cast/
│   ├── types.ts             # Strict CastRuntimePort interfaces (DI boundary)
│   ├── cafRuntime.ts        # Live Google Cast CAF v3 runtime, Shaka config, QueueManager sync & stats
│   ├── capabilityProbe.ts   # Declarative codec tables, surround/HDR/DV/Atmos/Hi-Res probes, bitrate ceilings
│   └── connectSdkAdapter.ts # Thin urn:x-cast:com.connectsdk & urn:x-cast:com.tinkernorth.jellyfin translators
├── ui/
│   ├── renderer.ts          # Memoized ViewModel -> DOM projector with safe CSS URLs & abortable preloads
│   └── settingsApp.ts       # Zero-dependency companion UI: password/Quick Connect/token auth, Cast reachability & preferences
├── css/
│   ├── receiver.css         # TV typography, Ken Burns ambient, loading/music/Up-Next/OSD/stats layers
│   └── settings.css         # Responsive dark-theme styling for the hosted settings companion page
├── img/                     # Lightweight vector SVG icons, spinner, and watermark assets
├── public/                  # Static files copied verbatim to dist/ (CNAME, favicon.ico)
├── index.html               # Receiver page: strict CSP + no-referrer, explicit https:// CAF SDK, zero external font imports
└── settings.html            # Hosted settings companion page (/settings.html) with strict CSP + no-referrer hardening
```

## Key Runtime Invariants

1. **Single-flight cancellation with true HTTP abort**: Every `PlayNow`, `Shuffle`, `InstantMix`, track skip, or stream reload increments `loadGeneration` and aborts the previous `AbortController`, immediately cancelling superseded `fetch()` calls and discarding late events.
2. **No black-screen audio-only transitions**: Switching from Movie A to Movie B never calls `stop()` before loading Movie B, suppresses stale `INTERRUPTED` `MEDIA_FINISHED` callbacks, shows the branded loading HUD (`#loading-overlay`) while resolving, and keeps `<cast-media-player>` visible through loading, buffering, playing, and paused phases.
3. **No leaked transcodes**: Leaving any `Transcode` session (movie switch, stop, audio/subtitle reload, fatal error, or Cast `SHUTDOWN` / page unload) explicitly invokes `DELETE /Videos/ActiveEncodings` (with `keepalive: true` on shutdown) for the superseded `playSessionId` and clears keepalive timers.
4. **No eager MKV subtitle stalls & zero 4K burn-in**: External VTT tracks are registered upfront on `MediaInformation.tracks` while `LoadRequestData.activeTrackIds` remains `[]` when subtitles are off, and PGS/ASS/SSA tracks are downloaded and rendered on `<canvas id="subtitle-canvas">` only when explicitly selected.
5. **Bounded REST timeouts & actionable TV failure diagnostics**: `createJellyfinClient` (`src/jellyfin/client.ts`) bounds every non-`keepalive` request via `createTimeoutSignal()` (`15 s` critical REST/resource requests, `3 s` optional enrichments, `5 s` bitrate probes), `mediaEnricher.waitForPreferences()` is capped at `3 s` (`PREFERENCES_WAIT_TIMEOUT_MS`) so stalled preferences never hang playback startup, and `src/domain/networkDiagnostics.ts` formats timeouts, HTTP `401`/`403`/`5xx`, `localhost`, `.local` (`8.8.8.8` DNS), and HTTPS/TLS/CORS failures into actionable `#error-toast` banners and sender `connectionerror` messages.
6. **Origin-scoped auth headers & header-authenticated Trickplay `blob:` tiles**: CAF `manifestRequestHandler`, `segmentRequestHandler`, and `captionsRequestHandler` plus `client.fetchBinary()`/`fetchText()` enforce strict `URL` origin + base-path boundary validation (`isSameServerOrigin`) before attaching `Authorization: MediaBrowser` headers. Trickplay tiles omit `?api_key=` from URLs (`src/domain/trickplay.ts`), fetch via authenticated `fetchBinary()`, render through session-cached `blob:` object URLs (`formatSafeCssUrl(..., true)`), and automatically revoke every cached object URL with `URL.revokeObjectURL()` on playback switch, stop, or disposal.
7. **Strict `<meta>` CSP, `no-referrer` & zero third-party leaks**: Both `src/index.html` and `src/settings.html` enforce `<meta name="referrer" content="no-referrer">` and strict `<meta http-equiv="Content-Security-Policy">` policies (`object-src 'none'`, `base-uri 'self'`, `form-action 'none'`; `default-src 'none'` on `src/settings.html`), `formatSafeCssUrl` sanitizes all CSS image URLs, and neither page makes external font or telemetry requests.
8. **Zero suppressions & zero circular imports**: Enforced in CI across source, tests, scripts, and GitHub workflows via `import-x/no-cycle`, `eslint --max-warnings=0` (`strictTypeChecked`), `stylelint`, `tsc --noEmit`, and `scripts/check_no_suppressions.py`.

## Verification Pyramid

1. **Pure & adapter unit tests (`src/domain/__tests__/`, `src/subtitles/__tests__/`, `src/jellyfin/__tests__/`, `src/cast/__tests__/`, `src/ui/__tests__/`, `src/app/__tests__/`)**: Fast, deterministic tests exercising every state transition, binary PGS/ASS parser path, CAF binding, codec table, profile rule, network/reachability diagnostic, bounded timeout, Trickplay `blob:` cache lifecycle, companion settings flow (password, Quick Connect, token, Cast reachability, mixed-content helper), and recovery step with enforced Vitest V8 coverage thresholds (**100% statements, 100% branches, 100% functions, and 100% lines** across all 36 runtime modules including `cafRuntime.ts`).
2. **DI integration tests (`src/app/__tests__/receiver.integration.test.ts`)**: Exercise the full receiver runtime using the strongly typed `FakeCastRuntime` (`src/test/fakeCastRuntime.ts`), Happy DOM, and mock `fetch`, proving real `AbortSignal` cancellation, bounded preference waits, actionable resolution failure diagnostics, movie switching, live streams, client PGS/ASS subtitle rendering, header-authenticated Trickplay `blob:` tile revocation, Media Segments auto-skip, gapless prefetch handoffs, Music Now Playing + karaoke lyrics, stall watchdog + surgical recovery, `keepalive` shutdown cleanup, and leak-free `dispose()`.
3. **Real-Chromium E2E tests (`e2e/receiver.spec.ts`)**: Serve the compiled multi-page `dist/` bundle (`dist/index.html` and `dist/settings.html`) to headless Chromium via Playwright with a mock Jellyfin HTTP server and CAF runtime stub, verifying zero external network requests, strict CSP/`no-referrer` meta hardening, origin+base-path `MediaBrowser` auth headers, `elementFromPoint` player visibility, surround/subtitle capabilities, codec badges, Intro auto-skip, `<canvas>` ASS subtitle rendering, header-authenticated Trickplay `blob:` previews, gapless Up-Next prefetch, Music Now Playing + synchronized lyrics, TinkerNorth namespace telemetry, actionable error diagnostics, `SHUTDOWN` transcode cleanup, and `/settings.html` authentication, Cast reachability, and preference persistence.
