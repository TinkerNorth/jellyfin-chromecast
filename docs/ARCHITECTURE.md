# Architecture

This document describes the module boundaries, state invariants, and verification layers of the TinkerNorth Jellyfin Cast Web Receiver (`v4.7.x`).

[ADR 001](ADR-001-playback-planning.md) records how device capabilities, sender constraints, preferences, retries and prefetch determine a playback request.

## High-Level Design

The receiver enforces a strict one-way dependency graph (**zero circular imports**, **zero `window.*` globals**, **zero static singletons**, **zero runtime npm dependencies**, and **100% pure `src/domain/`** with banned browser/Node globals and ESLint `LAYER_ZONES` enforcement):

```mermaid
flowchart TD
    Main["src/main.ts (Receiver Entry)"] --> App["src/app/* (Boot, Receiver, Effects, Enricher, Resolvers, Bindings)"]
    SettingsEntry["src/settings.ts (Settings Companion Entry)"] --> SettingsUI["src/ui/settingsApp.ts & src/ui/settings/*"]
    App --> Domain["src/domain/* (100% Pure Immutable FSM, Types & Rules)"]
    App --> Jellyfin["src/jellyfin/* (Zero-Dep fetch Client & WebSocket/SyncPlay)"]
    App --> Cast["src/cast/* (CAF v3 Runtime, ConnectSDK & TinkerNorth Adapters, Capability Probe)"]
    App --> Subtitles["src/subtitles/* (Pure VTT/PGS/ASS Parsers & Canvas Renderer)"]
    App --> UI["src/ui/renderer.ts, src/ui/renderer/* & inputController.ts"]
    SettingsUI --> Domain
    SettingsUI --> Jellyfin
    Jellyfin --> Domain
    Cast --> Domain
    Subtitles --> Domain
    UI --> Domain
    UI --> Subtitles
```

## Directory Layout

```text
src/
├── main.ts                      # Receiver composition root: dynamic receiver.css import & receiverBoot startup
├── settings.ts                  # Hosted companion settings entry point (/settings.html)
├── app/                         # DI orchestration, async effects, timers, storage & bindings
│   ├── receiver.ts              # Core DI coordinator wiring FSM dispatch, watchdog, WS routing & teardown
│   ├── receiverBoot.ts          # Testable receiver bootstrapper, CAF readiness, unload hooks & input wiring
│   ├── receiverHelpers.ts       # Shared receiver orchestration helpers and generation guards
│   ├── receiverTimers.ts        # Managed overlay, stall watchdog (30s cold-start transcode / 15s steady), and heartbeat timers
│   ├── effectExecutor.ts        # Synchronous & async ReceiverEffect dispatcher
│   ├── asyncEffectRunners.ts    # Abortable async runners for playback resolution, details, intros & prefetch
│   ├── wsCommandRouter.ts       # Jellyfin WebSocket Play / Playstate / GeneralCommand / SendString / SyncPlay router
│   ├── breadcrumbStorage.ts     # App-layer localStorage/sessionStorage adapter injected into pure domain breadcrumbs
│   ├── castBindings.ts          # CAF system/player/interceptor listeners, ConnectSDK & TinkerNorth namespaces
│   ├── inputBindings.ts         # D-pad/keyboard, touch bar & Continue Watching shelf bindings into FSM events
│   ├── mediaEnricher.ts         # Bounded preferences wait, segments, lyrics, prefetch, MKV fonts, subtitles & Trickplay LRU
│   ├── playbackResolver.ts      # Device-level bitrate probe cache, PlaybackInfo/LiveStream resolver & failure classifier
│   ├── overlayResolver.ts       # Ambient clock, cached Continue Watching + fallback backdrop rotation, DisplayContent preloads
│   └── itemResolution.ts        # Playlist, artist, genre, folder, shuffle, Cinema Intros, and smart episode queries
├── domain/                      # 100% pure, frozen, zero-DOM / zero-CAF / zero-network / zero-global modules
│   ├── capabilities.ts          # Pure type-only DeviceCapabilitiesSnapshot & codec/resolution contracts
│   ├── capabilityOverrides.ts   # Pure user preference & recovery override reconciliation helpers
│   ├── commandParsing.ts        # Shared Cast & WebSocket command payload parsers (repeat, rate, sleep, subtitle offset, prefs)
│   ├── jellyfinTypes.ts         # Pure type-only domain-owned Jellyfin media/item/stream contracts
│   ├── stateTypes.ts            # Pure type-only ReceiverState, overlay & 10-mode ViewModel interfaces
│   ├── state.ts                 # ReceiverEvent, ReceiverEffect & createInitialState factory
│   ├── guards.ts                # Zero-cast runtime type guards (isRecord, readOwnProperty, primitive validators)
│   ├── serverUrl.ts             # Origin+base-path validation (isSameServerOrigin) & JellyfinAuthContext
│   ├── reducer.ts               # Exhaustive top-level (state, event, nowMs) -> { state, effects } dispatcher
│   ├── reducer/                 # 15 pure reducer modules (helpers, prefetch, rebindPlayback, sessionCommands, ambientCommands, syncPlayCommands, playbackCommands, playbackLifecycle, queueCommands, seekCommands, streamTrackCommands, playerLifecycleEvents, playerProgressEvents, playerRecoveryEvents, enrichmentEvents)
│   ├── playbackPlan.ts          # Effective bitrate ceilings and per-attempt capability restrictions
│   ├── queue.ts                 # Immutable playback queue (PlayNext, remove, reorder, jump, shuffle) & RepeatMode transitions
│   ├── transcodingQuery.ts      # Pure TranscodingUrl query parameter & TranscodeReasons parser
│   ├── deliveredStream.ts       # Delivered vs source stream resolver & plain-English transcode reason chips
│   ├── mediaSource.ts           # Non-mutating source/multi-version selection, stream URLs, audio & subtitle track specs
│   ├── metadata.ts              # Pure MediaMetadata (including AudiobookChapterMediaMetadata), MediaLoadSpec & Stream Transfer
│   ├── networkDiagnostics.ts    # Shared Jellyfin server URL, IP/loopback & local-only hostname classifier
│   ├── recoveryErrors.ts        # TV structured Polar Night recovery cards (#error-screen), failure banners & countdowns
│   ├── settingsDiagnostics.ts   # Companion Cast reachability checks, mixed-content detection & console install snippet
│   ├── settingsI18n.ts          # Companion /settings.html localization facade, explicit-locale resolver & ts() interpolator
│   ├── settingsI18n/            # 4-locale companion catalogs (de.ts, en.ts, es.ts, fr.ts — 186 keys each)
│   ├── i18n.ts                  # Living-room TV localization facade, Intl.DateTimeFormat clock/date & t() interpolator
│   ├── i18n/                    # 4-locale TV UI catalogs (de.ts, en.ts, es.ts, fr.ts — 121 keys each)
│   ├── breadcrumbs.ts           # Bounded 20-entry sanitized diagnostic ring buffer (injected storage ports)
│   ├── subtitles.ts             # In-place VTT/HLS / client PGS+ASS vs burned-in subtitle switch policy & TextTrackStyle
│   ├── reporting.ts             # PlaybackSession, server-seek tick math, PlaybackRate, reporting & throttle windows
│   ├── imageUrls.ts             # Resized Jellyfin artwork & safe CSS URL builders
│   ├── timeFormatting.ts        # Pure duration, ticks, remaining-time & Ends-At formatters
│   ├── playbackStats.ts         # 3-layer Source -> Stream -> TV Output Nord Telemetry builder
│   ├── mediaViewModels.ts       # Pure Music, Audiobook, Photo & Live TV ViewModel projections
│   ├── pauseHudViewModel.ts     # Pure Rich & Minimal Pause HUD + chapter ticks ViewModel projection
│   ├── formatting.ts            # Facade re-exporting display titles, badges, chapter names, artwork & stats helpers
│   ├── viewModelHelpers.ts      # Boot, Details, Loading, Up-Next, Rebuffer Capsule & SyncPlay Lobby helpers
│   ├── viewModel.ts             # Pure ReceiverState -> 10-mode ReceiverViewModel projection
│   ├── deviceProfile.ts         # Pure DeviceCapabilitiesSnapshot + CapabilityOverrides -> Jellyfin DeviceProfile
│   ├── preferencesSchema.ts     # Typed ReceiverPreferences schema, enums & curated Nord/Jellyfin accent presets
│   ├── preferences.ts           # DisplayPreferences & per-device profile parser/serializer (prototype-pollution safe)
│   ├── recovery.ts              # Multi-step surgical recovery ladder & word-boundary error classification
│   ├── segments.ts              # MediaSegments normalization, Intro/Recap/Outro skip & Outro Up-Next detection
│   ├── lyrics.ts                # Synchronized & static audio lyric normalizer and 3-line window resolver
│   └── trickplay.ts             # Header-authenticated Jellyfin Trickplay sprite tile & crop resolver
├── subtitles/                   # Zero-dependency client-side bitmap/vector/text subtitle engine
│   ├── cueIndex.ts              # WeakMap-cached binary-search TimedCueIndex with prefix-max-end pruning
│   ├── subtitleLayout.ts        # Shared RTL/BiDi, CJK/Thai grapheme wrapping & safe-area layout helpers
│   ├── vttParser.ts             # Zero-DOM XSS-safe WebVTT/SRT cue parser for lazy on-demand external captions
│   ├── vttRenderer.ts           # Canvas WebVTT renderer with receiver style overrides & HDR subtitle dimming
│   ├── pgsRle.ts                # PGS RLE decompressor, WDS clipping, BT.601/BT.709 palette math & pixel OOM ceilings
│   ├── pgsParser.ts             # Pure TypeScript lazy Blu-ray PGS (.sup) parser (4 MiB ODS ceiling, monotonic PTS sort)
│   ├── pgsRenderer.ts           # 8-entry LRU PGS bitmap cache & source-over canvas compositor
│   ├── assStyles.ts             # ASS/SSA style records, &HAABBGGRR color math & timestamp parsing
│   ├── assTransformTags.ts      # Balanced-parenthesis \t(...) tag tokenizer and transform parser
│   ├── assTags.ts               # Inline ASS override tag parser (\pos, \move, \fad, \fade, \clip, karaoke, \r)
│   ├── assParser.ts             # Pure TypeScript ASS/SSA document parser & animated cue evaluators
│   ├── assLayout.ts             # Vertical collision stacking & multi-line ASS span measurement
│   ├── assRenderer.ts           # rAF animated ASS canvas renderer with alpha-safe offscreen stroke+fill
│   └── canvasSubtitleRenderer.ts # Unified lazy 2D <canvas> subtitle orchestrator (VTT, PGS & ASS)
├── jellyfin/                    # Zero-dependency HTTP & WebSocket transport layer
│   ├── types.ts                 # Pure type-only Jellyfin REST & WebSocket DTO definitions
│   ├── transport.ts             # Bounded-timeout fetch transport, MediaBrowser auth headers & keepalive teardown
│   ├── decoders.ts              # Zero-cast JSON response validators and DTO normalizers
│   ├── queryHelpers.ts          # Jellyfin query string & endpoint URL builders
│   ├── sessionParser.ts         # Enriched /Sessions & remote-control track option normalizer
│   ├── client.ts                # High-level Jellyfin REST client (PlaybackInfo, Intros, Sessions, Preferences, binary)
│   ├── wsParsers.ts             # Typed Jellyfin /socket incoming message decoders
│   └── websocket.ts             # Resilient /socket WebSocket client with KeepAlive heartbeats, backoff & SyncPlay
├── cast/                        # Google Cast CAF v3 runtime & protocol adapters
│   ├── types.ts                 # Pure type-only CastRuntimePort interfaces (DI boundary)
│   ├── cafRuntime.ts            # Live CAF v3 runtime on pure <video> (skipMplLoad), adaptive Shaka buffers & app state
│   ├── cafSdkBoundary.ts        # Narrowed CAF SDK tryCafRead / tryCafCall exception wrappers
│   ├── cafInterceptors.ts       # LOAD, SEEK, STOP, QUEUE, EDIT_TRACKS, PLAYBACK_RATE & STREAM_TRANSFER interceptors
│   ├── cafMetadata.ts           # Pure MediaLoadSpec -> CAF MediaInformation & metadata translator
│   ├── cafPlayerEvents.ts       # Native <video> first-frame readiness + CAF player event bridge
│   ├── cafQueueSync.ts          # Monotonic load-guarded CAF QueueManager synchronization
│   ├── capabilityLevels.ts      # Spec-exact ITU-T H.264 Table A-1 & H.265 Table A.1 level-to-resolution caps
│   ├── capabilityProbe.ts       # Declarative codec tables, surround/HDR/DV/Atmos/Hi-Res/framerate probes & ceilings
│   └── connectSdkAdapter.ts     # Thin urn:x-cast:com.connectsdk & urn:x-cast:com.tinkernorth.jellyfin translators
├── ui/                          # Memoized ViewModel -> DOM projection, input & companion settings
│   ├── inputController.ts       # D-pad/keyboard, touch transport bar (#touch-controls) & Continue Watching shelf navigation
│   ├── renderer.ts              # Memoized 10-mode ViewModel -> DOM projector facade
│   ├── renderer/                # 14 cohesive view & helper modules (types, constants, elements, domHelpers, imageHelpers, waitingView, loadingView, pauseHudView, musicView, audiobookView, photoView, overlaysView, secondaryScreensView, dispose)
│   ├── settingsApp.ts           # Zero-dependency Nord companion settings orchestrator (/settings.html)
│   └── settings/                # 9 cohesive controller & helper modules (types, elements, helpers, transport, authController, preferencesController, deviceProfilesController, diagnosticsController, remoteDeckController)
├── css/
│   ├── receiver.css             # Polar Night & Nord Frost 10-mode TV styles, 6 loaders, zero filter blur/brightness & <= 24px box-shadow blur
│   └── settings.css             # Responsive Nord Dark & Light theme styling with focus-visible & reduced-motion support
├── img/                         # Vector SVG rating and watched-status icons (check, fresh, rotten, stars)
├── public/                      # Static files copied verbatim to dist/ (_headers spec, favicon.ico)
├── index.html                   # Receiver shell: trimmed Stage 1 inline boot CSS, shared <symbol> SVG sprites, defer CAF SDK, strict CSP
└── settings.html                # Hosted Nord settings companion (/settings.html) with shared <symbol> SVG sprites, strict CSP & ARIA hardening
```

## Key Runtime Invariants

1. **Zero-render-blocking Stage 1–3 cold boot & zero-jump Boot → Branded Idle handoff**: `src/index.html` embeds critical Polar Night boot styles, the Merged Dual-Brand Aura (`Jellyfin` + `TinkerNorth`) inline SVG symbols, and the **Nord Shimmer** default loader directly in the initial HTML payload; loads `cast_receiver_framework.js` with `defer`; dynamically imports `src/css/receiver.css` from `src/main.ts`; and strips inter-tag HTML whitespace in production builds via the `minifyBuiltHtml()` plugin in `vite.config.ts`. `#boot-stage` and `#waiting-branded-center` share a single stationary lockup container so transitioning from startup (`Starting up…` → `Checking TV capabilities…` → `Contacting Jellyfin…`) into Branded Idle (`Ready to cast`) holds the logos at `0.00 px` delta with zero brightness dip or double-logo ghosting.
2. **Single-flight cancellation with true HTTP abort**: Every `PlayNow`, `Shuffle`, `InstantMix`, track skip, or stream reload increments `loadGeneration` and aborts the previous `AbortController`, immediately cancelling superseded `fetch()` calls and discarding late events.
3. **No black-screen audio-only transitions, pure `<video>`, 30 s cold-start transcode watchdog & instant zero-raster Stage 4 unmount**: Switching from Movie A to Movie B never calls `stop()` before loading Movie B and suppresses stale `INTERRUPTED` `MEDIA_FINISHED` callbacks. `cafRuntime.ts` binds CAF v3 directly to `<video id="video-player">` (`options.mediaElement`, `options.skipMplLoad = true`, `options.useShakaForHls = true`), eliminating `<cast-media-player>` and Google's `.tv-overlay` Shadow DOM. `deriveViewModel()` (`src/domain/viewModel.ts`) projects 10 explicit TV modes (`boot`, `waiting`, `details`, `loading`, `playback`, `music`, `audiobook`, `photo`, `syncplay_lobby`, `error`), holding Stage 4 cleanly across `resolving` → `loading` → initial `buffering` until native `<video>` readiness promotes playback (`loadeddata`/`canplay`/`ratechange`/`timeupdate`/`playing` gated on `readyState >= 2`, `!paused && !ended`, and `playbackRate > 0`, plus `PlayerPlaying` / advancing `PlayerTimeUpdate`), then immediately unmounting `#loading-overlay` via `display: none` and clearing Stage 4 textures synchronously with zero compositor re-raster. Cold-start and stream-reload `Transcode` loads receive a `30 s` stall watchdog (`15 s` for DirectPlay and steady-state stalls), and smooth forward-advancing `PlayerTimeUpdate` ticks recover `phase: 'buffering'` back to `'playing'` mid-playback so `#rebuffer-scrim` never sticks over playing video.
4. **No leaked transcodes or Live TV tuners**: Leaving any `Transcode` session or active `LiveStreamId` (movie switch, stop, audio/subtitle reload, playback end, fatal error, or Cast `SHUTDOWN` / page unload) explicitly invokes `DELETE /Videos/ActiveEncodings` and `POST /LiveStreams/Close?liveStreamId=...` (with `keepalive: true` on shutdown) and clears keepalive timers.
5. **Lazy external VTT, 8-LRU OOM-bounded PGS, animated ASS + MKV fonts, HDR dimming & zero 4K burn-in**: External VTT/SRT tracks are registered metadata-only on `MediaInformation.tracks` (omitting `trackContentId` so Shaka never eagerly downloads inactive tracks) and fetched on demand through `vttParser.ts` + `vttRenderer.ts` with receiver style overrides and automatic HDR brightness dimming (`applyHdrSubtitleDimming`). Blu-ray PGS tracks retain compact RLE payloads at parse time with hard DoS ceilings (`MAX_PGS_OBJECT_PIXELS`, `MAX_PGS_CUE_PIXELS`, `MAX_PGS_ODS_BYTES = 4 MiB`), monotonic `startSec` normalization across out-of-order PTS resyncs, and lazy RGBA decoding through an 8-entry LRU cache (`pgsRenderer.ts`, with WDS clipping, BT.601/BT.709 color matrices, and source-over `drawImage` compositing). ASS/SSA tracks run a `requestAnimationFrame` loop only when animated cues are present, load up to 8 origin-scoped MKV embedded font attachments via `FontFace` with deterministic cleanup, and automatically lift `#subtitle-canvas` by `-15vh` (`body.hud-bottom-active`) whenever bottom HUDs appear.
6. **Chrome 90 / Chromecast Ultra 512 MB RAM GPU, fast-raster CSS, dual-layer crossfade & OLED discipline**: Built with `target: 'chrome88'` (`vite.config.ts`) and Chrome 90–safe CSS (`vw`/`vh`/`clamp()`, prefix `@media` queries, zero container queries, `:has()`, or `color-mix()`). All `backdrop-filter: blur(...)` video-plane readbacks, `filter: blur(...)` / `filter: brightness(...)`, `box-shadow` blur radii `> 24px`, and animated `@keyframes` layout/filter mutations are banned in `receiver.css`; Stage 4 (`.loadingCanvasBg`), `.cornerLockup`, `.musicVignette`, and `.syncPlayScrim` use CastOS software-raster-friendly `linear-gradient()` layers (keeping `radial-gradient()` strictly inside `.tn-lockup-centered`), all inactive full-screen stages unmount immediately with `display: none`, `#subtitle-canvas` mounts on demand via `body.has-client-subtitle`, hidden animations pause (`0` active CSS animations and `0` GPU blur/hidden fixed layers during video playback), and `#video-player` / `#subtitle-canvas` stay `position: absolute`. Dual-layer crossfade helpers (`src/ui/renderer/`) retain outgoing backdrop/cover/photo textures until CSS dissolves complete before clearing them. Static TV chrome applies 180-second `@keyframes oled-pixel-orbit` shifts (disabled under `prefers-reduced-motion: reduce`) and a configurable OLED Pause Dimmer inside 5% overscan safe margins. Jellyfin artwork requests pass `maxWidth`/`quality` caps, Trickplay `blob:` caches enforce a 12-entry LRU (`MAX_TRICKPLAY_CACHE_ENTRIES = 12`), and Shaka MSE buffers adapt per load (`bufferingGoal: 8` / `bufferBehind: 4` for `>= 15 Mbps` high-bitrate streams, `20` / `10` otherwise) with `initialBandwidth` hints.
7. **Resilient Jellyfin WebSocket & SyncPlay lifecycle**: `createJellyfinWebSocket` (`src/jellyfin/websocket.ts`) opens a single deduplicated `/socket` connection per authenticated session (`ws:`/`wss:` with Jellyfin 12+ compatible `?ApiKey=` and encoded session identity query parameters), responds to `ForceKeepAlive` directives with periodic `KeepAlive` heartbeats, reconnects with capped exponential backoff (`2 s`–`30 s`), dispatches typed remote-control and SyncPlay commands (`Play`, `Playstate`, `GeneralCommand`, `SyncPlayCommand`, `SyncPlayGroupUpdate`), and releases all timers, listeners, and sockets cleanly on disconnect, `SHUTDOWN`, or `dispose()`.
8. **Bounded REST timeouts & structured Polar Night recovery cards**: `createJellyfinClient` (`src/jellyfin/client.ts`) bounds every non-`keepalive` request via `createTimeoutSignal()` (`15 s` critical REST/resource requests, `3 s` optional enrichments, `5 s` bitrate probes), and `mediaEnricher.waitForPreferences()` is capped at `3 s` (`PREFERENCES_WAIT_TIMEOUT_MS`) so stalled preferences never hang playback startup. Address diagnostics are split cleanly across `src/domain/networkDiagnostics.ts`, `src/domain/recoveryErrors.ts`, and `src/domain/settingsDiagnostics.ts`.
9. **Origin-scoped auth headers & header-authenticated Trickplay `blob:` tiles**: CAF `manifestRequestHandler`, `segmentRequestHandler`, and `captionsRequestHandler` plus `client.fetchBinary()`/`fetchText()` and MKV font attachment loads enforce strict `URL` origin + base-path boundary validation (`isSameServerOrigin` in `src/domain/serverUrl.ts`) before attaching `Authorization: MediaBrowser` headers. Trickplay tiles omit query API keys (`src/domain/trickplay.ts`), fetch via authenticated `fetchBinary()`, render through LRU-bounded `blob:` object URLs (`formatSafeCssUrl(..., true)`), and automatically revoke every cached object URL with `URL.revokeObjectURL()` on eviction, playback switch, stop, or disposal.
10. **Strict HTTP CSP, AWS S3 + CloudFront hosting, prerelease guard & SLSA provenance**: Both `src/index.html` and `src/settings.html` enforce `<meta name="referrer" content="no-referrer">` and strict `<meta http-equiv="Content-Security-Policy">` policies kept in exact lockstep with [`src/public/_headers`](../src/public/_headers) and enforced live on the wire by AWS CloudFront Response Headers Policies (permitting `https://ajax.googleapis.com` in `index.html` `script-src` for CAF's dynamic Shaka loader, keeping strict `style-src 'self'` on `/settings` & `/settings.html`, and enforcing HTTP `frame-ancestors 'none'`, HSTS preload, COOP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Permissions-Policy`, and split HTML/asset `Cache-Control`). `.github/workflows/release.yml` blocks prerelease tags (`-`) from deploying to production (`B6A716E6`), deploys keylessly via GitHub Actions OIDC to private S3 + CloudFront using atomic non-deleting-first `/assets/*` sync before HTML invalidation (`docs/DEPLOYMENT.md`), produces reproducible archives (`SOURCE_DATE_EPOCH` + `zip -X`) with dual CycloneDX SBOMs and signed SLSA Build L2+ provenance attestations (`actions/attest-build-provenance`), and `.github/workflows/rollback.yml` (**Rollback Production**) enables SHA-256 + `gh attestation verify` emergency rollbacks directly from immutable stable release assets.
11. **Zero suppressions, zero `as` casts, strict layer isolation & architecture contracts**: Enforced in CI across source, tests, scripts, and GitHub workflows via split ES2021 `tsconfig` projects (`tsconfig.app.json`, `tsconfig.test.json`, `tsconfig.node.json`), `eslint --max-warnings=0` (`strictTypeChecked`, `noInlineConfig: true`, `consistent-type-assertions: never`, `strict-boolean-expressions`, `LAYER_ZONES`, `PURE_DOMAIN_BANNED_GLOBALS`, `no-restricted-syntax`, `import-x/no-cycle`, runtime complexity/size caps, `max-lines: 2500` on test suites, and banned `waitForTimeout` in `e2e/`), `stylelint --max-warnings=0`, `shellcheck`, `ruff`, `mypy --strict`, 3-language CodeQL (`javascript-typescript`, `python`, `actions`), Dependabot 7-day cooldown on `npm` & `github-actions`, `scripts/check_no_suppressions.py`, and `src/__tests__/architecture.test.ts`.

## Verification Pyramid

1. **Pure, adapter & boot unit tests (`src/domain/__tests__/`, `src/subtitles/__tests__/`, `src/jellyfin/__tests__/`, `src/cast/__tests__/`, `src/ui/__tests__/`, `src/app/__tests__/`)**: Fast, deterministic suites (each file `<= 2,500` lines) exercising every state transition across all 10 UI modes, shared Cast/WebSocket `commandParsing.ts`, lazy VTT/PGS/animated ASS parser and canvas paths, live `±5s` subtitle sync, plain-English transcode reason parsing, WebSocket/SyncPlay/`SendString` client, split `en`/`de`/`es`/`fr` receiver (`121` keys) and companion (`186` keys) i18n catalogs, CAF bindings (`STREAM_TRANSFER`, `PLAYBACK_RATE`, `AudioTracksManager`, `QueueManager`, `cafSdkBoundary.ts`, pure `<video>`), ITU H.264/HEVC level caps, profile rules, per-device preferences, Live Remote immediate background session refresh, crash-surviving breadcrumbs, Sleep Timer, D-pad/touch chapter & scrub input controller, receiver boot wiring, runtime guards, and recovery ladders with enforced Vitest V8 coverage thresholds (**100% statements, 100% branches, 100% functions, and 100% lines** across all **126** covered runtime modules / 135 TS modules).
2. **Architecture contract & adversarial fuzz suites (`src/__tests__/architecture.test.ts`, `src/subtitles/__tests__/parsers.fuzz.test.ts`, `src/domain/__tests__/domain.fuzz.test.ts`)**: Compiler-AST code-shape rules, E2E `waitForTimeout` ban, dead-asset & dead-type/dead-state guards, direct 4-locale `MESSAGES`/`SETTINGS_MESSAGES` placeholder/usage parity, AST hardcoded-English guard for `src/ui/settings/**`, HTML↔`_headers` CSP lockstep, CastOS CSS performance rules (zero `backdrop-filter`, zero `filter: blur()`/`brightness()`, `box-shadow` blur `<= 24px`), CI/supply-chain workflow contracts (`codeql.yml`, `dependabot.yml`, `ci.yml`), `package.json`↔`THIRD_PARTY.md` parity, pure type-only transpilation checks, plus deterministic seeded & adversarial fuzzing across ASS/PGS/VTT parsers, preferences/device profiles, breadcrumbs, ConnectSDK/TinkerNorth message translators, playback error classification, and 500-step randomized `reduceReceiver` + `deriveViewModel` sequences.
3. **DI integration tests (`src/app/__tests__/receiver.*.test.ts`)**: Focused integration suites (`<= 2,500` lines each) exercising the full receiver runtime using the strongly typed `FakeCastRuntime` (`src/test/fakeCastRuntime.ts`), `FakeJellyfinClient` (`src/test/fakeJellyfinClient.ts`), `FakeWebSocket` (`src/test/fakeWebSocket.ts`), Happy DOM, and mock `fetch`, proving real `AbortSignal` cancellation, bounded preference waits, structured `#error-screen` recovery countdowns, movie switching, live streams, Photo Slideshow, Audiobook Mode, SyncPlay Lobby, client PGS/ASS subtitle rendering, header-authenticated Trickplay `blob:` tile revocation, Media Segments auto-skip, gapless prefetch handoffs, Music Now Playing + karaoke lyrics + queue preview, stall watchdog + surgical recovery, `keepalive` shutdown cleanup, and leak-free `dispose()`.
4. **Real-Chromium E2E tests (`e2e/`)**: Modular Playwright suites (`<= 2,500` lines each, zero `waitForTimeout` sleeps) serving the compiled multi-page `dist/` bundle (`dist/index.html` and `dist/settings.html`) to headless Chromium with a mock Jellyfin HTTP/WebSocket server and CAF runtime stub, verifying zero external network requests, strict CSP/`no-referrer` meta hardening, zero-jump Boot → Branded Idle lockup alignment, Stage 4 loading hold + 0 ms hard drop + zero GPU blur/hidden playback layers, origin+base-path `MediaBrowser` auth headers, `elementFromPoint` player visibility, surround/subtitle capabilities, Nord Telemetry Nerd Card, codec badges, Intro auto-skip, `<canvas>` ASS subtitle rendering & `-15vh` lift, header-authenticated Trickplay `blob:` previews, gapless Up-Next prefetch, Pause HUD + OLED dimmer, 300 ms Rebuffer Capsule, Music Now Playing + synced lyrics + queue preview, Audiobook Mode, Photo Viewer, SyncPlay Lobby, structured `#error-screen` recovery cards, `SHUTDOWN` transcode cleanup, and Nord `/settings.html` theme toggle, live 6-loader picker, authentication, Cast reachability, and preference propagation.
5. **Jellyfin playback contract**. CI and release run [the same read-only workflow](../.github/workflows/_jellyfin.yml) against a disposable Jellyfin server. The test generates synthetic video and checks the negotiated profile, playlist and decoded frames. [ADR 001](ADR-001-playback-planning.md) explains the boundary between browser and server evidence.
