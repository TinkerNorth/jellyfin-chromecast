# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [4.8.0] - 2026-12-27

### Added

- A disposable Jellyfin playback test now checks the negotiated stream, HLS playlist and decoded video in CI and before release.

### Changed

- The lower of the sender and saved bitrate limits now applies. Automatic measurement remains available when neither supplies a limit.
- Video limits follow the probed container, codec, profile and resolution. A 4K30 limit can coexist with 1080p60 on the same receiver.

### Fixed

- A temporary codec downgrade stays with its movie. Next Track, Play Now and autoplay can use 4K HEVC again when supported.
- Changing playback settings discards outdated prefetches. A TV identified after connection picks up its own settings, and switching senders or servers releases stale constraints.
- A server switch releases the previous stream and prevents delayed results from starting on the new connection. Invalid transcode URLs are skipped, and partial HLS responses use the segment format specified in the stream URL.
- Network retries retain the pending source, tracks, position and fallback. Late decoder errors cannot replace a newer selection.

## [4.7.1] - 2026-12-27

### Fixed

- **4K HEVC playback on Chromecast Ultra** — The receiver now offers each fMP4 HLS video codec in a separate transcoding profile. Jellyfin can keep HEVC at 4K while respecting the Ultra’s 1080p limit when it falls back to H.264.

## [4.7.0] - 2026-12-21

### Added

- **Full 4-Locale Localization (`en`, `de`, `es`, `fr`) Across Companion & TV Surfaces (`src/domain/i18n/{de,en,es,fr}.ts`, `src/domain/settingsI18n/{de,en,es,fr}.ts`, `src/domain/recoveryErrors.ts`, `src/domain/settingsDiagnostics.ts`, `src/domain/timeFormatting.ts`, `src/domain/viewModelHelpers.ts`, `src/ui/settings/**`)**:
    - Split the TV (`121` keys) and Companion Settings (`186` keys) message catalogs into dedicated per-locale modules under `src/domain/i18n/` and `src/domain/settingsI18n/` with 100% 4-locale key and `{placeholder}` parity.
    - Routed all companion status banners, `SettingsAppError` messages, and Cast reachability / preference diagnostics through `ts(...)`, eliminating hardcoded English across `src/ui/settings/**` and `src/ui/settingsApp.ts`.
    - Localized TV recovery reasons, error guidance, Nerd Stats telemetry labels, Stage 4 media nouns, and date/year labels (`yearPresent`) across `en`, `de`, `es`, and `fr`.
- **Live TV Remote Background Session Refresh (`src/ui/settings/remoteDeckController.ts`)**: Triggered an immediate, deduplicated, non-blocking background `/Sessions` refresh after successful transport, audio/subtitle track, and subtitle-sync remote commands so Now Playing metadata and track selections update immediately without stalling button interactions.
- **Expanded Supply-Chain, Python & Architecture Quality Gates (`.github/workflows/codeql.yml`, `.github/dependabot.yml`, `.github/workflows/ci.yml`, `scripts/ci-local.sh`, `eslint.config.mjs`, `src/__tests__/architecture.test.ts`)**:
    - Expanded CodeQL static security analysis to a 3-language matrix covering `javascript-typescript`, `python`, and `actions`.
    - Added a 7-day release cooldown (`cooldown.default-days: 7`) to `github-actions` Dependabot updates alongside `npm`.
    - Added `ruff` (`check` + `format --check`) and `mypy --strict` linting/typechecking for Python helper scripts in CI and `scripts/ci-local.sh`.
    - Enforced ESLint `max-lines: 2500` across unit and E2E test files and banned `waitForTimeout(...)` calls in `e2e/**/*.ts`.
    - Expanded `src/__tests__/architecture.test.ts` with direct 4-locale catalog parity and zero-dead-key assertions, a TypeScript AST hardcoded-English guard for `src/ui/settings/**`, a dead-type / dead-state guard across `src/jellyfin/types.ts`, `src/cast/types.ts`, and `src/domain/stateTypes.ts`, CastOS CSS zero `filter: blur()`/`brightness()` and `box-shadow` blur `<= 24px` caps, an E2E `waitForTimeout` AST guard, and CI/supply-chain workflow contracts.

### Changed

- **Unified Cast & WebSocket Command Parsing (`src/domain/commandParsing.ts`, `src/cast/connectSdkAdapter.ts`, `src/app/wsCommandRouter.ts`)**: Consolidated shared RepeatMode, PlaybackRate, SleepTimer, SubtitleOffset, and sanitized Preferences patch parsing into a single pure domain module reused by both Cast custom namespaces and Jellyfin WebSocket command routing.
- **Narrowed CAF SDK & App-Layer Error Boundaries (`src/cast/cafSdkBoundary.ts`, `src/cast/cafRuntime.ts`, `src/cast/cafQueueSync.ts`, `src/app/**`)**: Isolated external Google Cast CAF SDK calls behind minimal `tryCafRead`/`tryCafCall` exception wrappers and narrowed app-layer `try/catch` scopes so domain and orchestration logic never swallows unexpected errors.
- **Deduplicated HTML SVG Sprites, Trimmed Stage-1 Boot CSS & CastOS Paint Hardening (`src/index.html`, `src/settings.html`, `src/css/receiver.css`)**: Consolidated repeated brand marks, loader rings, and icons into shared `<symbol>` SVG sprites referenced via `<use>`, trimmed redundant Stage-1 inline CSS, removed all `filter: blur()` and `filter: brightness()` declarations from `receiver.css`, and capped every `box-shadow` blur radius at `<= 24px` for Chrome 90 CastOS software rasterization.
- **Modularized Test Suites & Deterministic E2E Execution (`src/**/__tests__/`, `src/test/fakeJellyfinClient.ts`, `e2e/`)**: Split all mega unit and E2E test suites into focused files `<= 2,500` lines, introduced a shared `FakeJellyfinClient` test double under `src/test/fakeJellyfinClient.ts`, replaced all 17 Playwright `waitForTimeout` sleeps with deterministic assertions, and sustained 100.00% V8 coverage across all 123 covered runtime modules (132 runtime TS modules).

### Removed

- **Dead State, DOM & Unused Types (`src/domain/stateTypes.ts`, `src/domain/state.ts`, `src/ui/renderer/`, `src/index.html`, `src/css/receiver.css`, `src/jellyfin/types.ts`, `src/cast/types.ts`, `src/jellyfin/client.ts`)**: Removed dead `errorBanner` state and `#error-toast` DOM/CSS, duplicate `syncPlayGroupId` state, unused `QuickConnectResult`, `JellyfinWebSocketMessage`, and `CastQueueSyncItem.itemId` type fields, and the unreachable legacy `Users/{userId}/Items/{itemId}/Intros` fallback endpoint.

## [4.6.0] - 2026-12-21

### Added

- **TinkerNorth Strict Tooling & Layer Isolation Gates (`eslint.config.mjs`, `tsconfig.base.json`, `tsconfig.app.json`, `tsconfig.test.json`, `tsconfig.node.json`, `.stylelintrc.json`, `scripts/check_no_suppressions.py`, `.github/workflows/ci.yml`, `scripts/ci-local.sh`, `.githooks/pre-commit`)**:
    - Split TypeScript checking into strict ES2021 projects (`tsconfig.app.json` excluding `@types/node` from browser code, `tsconfig.test.json`, and `tsconfig.node.json`) enabling `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `noPropertyAccessFromIndexSignature`, `verbatimModuleSyntax`, and `erasableSyntaxOnly`.
    - Enforced ESLint `noInlineConfig: true`, zero `as` casts (`@typescript-eslint/consistent-type-assertions: never`), `strict-boolean-expressions` (all `allow*` disabled), one-way `LAYER_ZONES`, `PURE_DOMAIN_BANNED_GLOBALS` & `RUNTIME_BANNED_GLOBALS`, banned `innerHTML`/`outerHTML`/`insertAdjacentHTML`/`srcdoc`/`document.write`, zero `ClassExpression` / inner `ClassDeclaration` / anonymous `FunctionExpression`, and runtime complexity/size caps (`complexity <= 15`, `max-depth <= 4`, `max-lines <= 700`, `max-lines-per-function <= 100`, `max-params <= 6`).
    - Hardened Stylelint (`media-feature-range-notation: prefix`, `no-duplicate-selectors`, banning `backdrop-filter` / `-webkit-backdrop-filter`), expanded `scripts/check_no_suppressions.py` (blocking `v8`/`c8`/`istanbul` ignores, inline `eslint` off directives, `as any`, `as unknown as`, `<any>`, `prettier-ignore`, `gitleaks:allow`, and `pyright`/`mypy` ignores), added `shellcheck` linting to CI, local CI, and pre-commit hooks, and enabled `npm ci --ignore-scripts` in CI.
- **Architecture Contract, Adversarial Parser/FSM Fuzz & Boot Test Suites (`src/__tests__/architecture.test.ts`, `src/subtitles/__tests__/parsers.fuzz.test.ts`, `src/domain/__tests__/domain.fuzz.test.ts`, `src/app/__tests__/receiverBoot.test.ts`, `src/app/__tests__/inputBindings.test.ts`, `src/domain/__tests__/guardsAndServerUrl.test.ts`)**:
    - Added AST-verified code-shape rules, dead-asset & 4-locale i18n parity checks, HTML↔`_headers` CSP lockstep verification, CastOS CSS performance rules, `package.json`↔`THIRD_PARTY.md` parity, pure type-only transpilation checks, and ConnectSDK/TinkerNorth message translator fuzzing.
    - Added deterministic seeded PRNG & adversarial fuzz suites for ASS/PGS/VTT subtitle parsers (prototype pollution, 255-object & 4 MiB ODS OOM bombs, non-monotonic PTS resyncs, extreme ASS overrides) and domain modules (preferences, device profiles, breadcrumbs, playback error classification, and 500-step randomized `reduceReceiver` + `deriveViewModel` sequences).

### Changed

- **One-Way Architectural Decomposition Across All Runtime Layers (`src/domain/`, `src/app/`, `src/cast/`, `src/jellyfin/`, `src/subtitles/`, `src/ui/renderer/`, `src/ui/settings/`)**:
    - Made `src/domain/` 100% pure with zero browser globals or outer-layer imports, adding domain-owned pure type modules (`capabilities.ts`, `jellyfinTypes.ts`, `stateTypes.ts`), runtime guards (`guards.ts`), origin validation (`serverUrl.ts`), and 13 cohesive sub-reducers under `src/domain/reducer/` (replacing monolithic `playerEvents.ts`) while injecting browser storage via `src/app/breadcrumbStorage.ts`.
    - Decomposed large runtime modules across `src/app/` (boot, timers, effect executors, WebSocket router, input bindings), `src/cast/` (interceptors, metadata, player events, queue sync, ITU codec level caps), `src/jellyfin/` (transport, decoders, query helpers, session/WS parsers), `src/subtitles/` (ASS/PGS/VTT parsers & renderers plus WeakMap binary-search `cueIndex.ts`), `src/ui/renderer/` (14 view modules), and `src/ui/settings/` (9 controller modules), sustaining 100.00% V8 coverage across all 113 covered runtime modules.
- **Atomic Production Deploy & Provenance-Verified Rollback (`.github/workflows/release.yml`, `.github/workflows/rollback.yml`, `README.md`, `SECURITY.md`, `CONTRIBUTING.md`, `docs/ARCHITECTURE.md`, `THIRD_PARTY.md`)**:
    - Updated S3/CloudFront deploy and rollback workflows to sync new hashed `/assets/*` non-destructively before invalidating HTML entrypoints and pruning old assets afterward, added `gh attestation verify` SLSA provenance verification to `rollback.yml`, and reconciled all repository documentation to reflect AWS S3 + CloudFront + GitHub OIDC (`Rollback Production`) and deleted dead asset `src/img/spinner.svg`.

### Fixed

- **Word-Boundary Subtitle Error Classification (`src/domain/recovery.ts`)**: Anchored `pgs`/`ass`/`ssa` matching on word boundaries after underscore normalization so error codes containing `PASSTHROUGH`, `ASSET`, `CLASS`, or `ASSERTION` are never misclassified as `'subtitle'`.
- **PGS OOM Ceilings & Monotonic PTS Normalization (`src/subtitles/pgsParser.ts`, `src/subtitles/pgsRle.ts`)**: Enforced `MAX_PGS_OBJECT_PIXELS`, `MAX_PGS_CUE_PIXELS`, and `MAX_PGS_ODS_BYTES` (4 MiB) caps and sorted cues monotonically by `startSec` with clamped overlap bounds after non-monotonic PTS resyncs.
- **CastOS CSS Animation & Media-Query Hardening (`src/css/receiver.css`, `src/css/settings.css`)**: Eliminated animated `filter: drop-shadow(...)` and layout-thrashing `left:` mutations from `receiver.css` and `settings.css` `@keyframes` (`tn-relay-beam` now translates on GPU), removed dead `.paused` selectors, added idle-stage `display: none` / `animation: none` guards and `lyric-roll-up-alt` zero-reflow alternating keyframes, converted CSS Level 4 range media queries (`width <=`) in `settings.css` to Chrome-90-safe `max-width`, and removed unused `src/img/spinner.svg`.
- **FSM, Subtitle, Transport & Companion Runtime Hardening (`src/domain/reducer/`, `src/app/`, `src/cast/`, `src/jellyfin/`, `src/subtitles/`, `src/ui/settings/`)**: Fixed `END_OF_STREAM` swallowed during post-first-frame `buffering`, added FIFO event draining to `ReceiverController.dispatch()`, preserved value-equal `auth` contexts to stop unnecessary client/backdrop pool resets, gated ASS `requestAnimationFrame` strictly to active animated cues with clamped/reused/released scratch canvases and 24 MiB PGS LRU budgets, replaced untrusted plain-object lookups with `ReadonlyMap`/`readOwnProperty`, emitted `PlayerStop` on Video-to-Photo transitions, unified `autoSkipOutro` with manual skip, added `AbortSignal`/generation fencing for `PlayNext`/`PlayLast`/`ReportCapabilities` and lazy `<video>` listener binding in CAF, measured `BitrateTest` throughput using actual `arrayBuffer.byteLength`, cleared companion `apiToken` input on auth/sign-out/`pagehide`/`dispose`, and removed dead `i18n` keys.

## [4.5.6] - 2026-12-20

### Added

- **Initial Cast System Volume Sync on CAF `READY` (`src/cast/cafRuntime.ts`)**: Reads `CastReceiverContext.getSystemVolume()` on startup so Jellyfin and Cast senders receive the true receiver volume level and mute state immediately instead of hardcoded `100%` before the first `SYSTEM_VOLUME_CHANGED` event.

### Fixed

- **ITU H.264 / HEVC Level-to-Resolution Hardware Cap (`src/cast/capabilityProbe.ts`)**: Enforced spec-exact ITU-T H.264 Table A-1 (macroblock-aligned 16×16 `MaxFS` from Level 1.0 through 6.2) and H.265 Table A.1 (`MaxLumaPs` from Level 1.0 through 6.2) ceilings in `probeMaxResolution()`, preventing Chrome 90 CastOS's false-positive `canDisplayType('video/mp4', 'avc1.64002a', 3840, 2160)` from advertising 4K or >8,704-MB H.264 on Level 4.2 Chromecast Ultra hardware so H.264 fallbacks cleanly scale to 1080p instead of 38+ Mbps 4K H.264.
- **CAF `QueueManager` Raw-UUID Auto-Advance Error Avalanche & Load-Race Queue Sync (`src/cast/cafRuntime.ts`)**: Tagged synced metadata-only CAF `QueueItem` placeholders (`jellyfinQueuePlaceholder: true`, `autoplay: false`), intercepted `MessageType.LOAD` to cancel blind CAF placeholder loads cleanly, guarded `syncQueue()` / `loadMedia()` with `loadInFlight` and monotonic `activeLoadId` sequencing plus defensive `QueueManager` error/non-array guards so in-flight loads never mutate outgoing CAF queues or clobber superseding loads, and cleared queue placeholders on `stop()`, failed loads, and non-recoverable errors.
- **Cold-Start & Stream-Reload Transcode Buffering Watchdog & Pre-Ready Nudge Guard (`src/app/receiver.ts`, `src/domain/reducer/playerEvents.ts`)**: Extended the `Transcode` stall watchdog to `30 s` (`INITIAL_TRANSCODE_STALL_WATCHDOG_MS`) whenever playback has not rendered its first frame or is reloading a stream (`!state.hasRenderedFirstFrame || state.session.isChangingStream`) while keeping `15 s` (`STALL_WATCHDOG_MS`) for DirectPlay and steady-state mid-playback rebuffer stalls, and restricted the `+0.1 s` `PlayerSeek` stall nudge strictly to steady-state post-first-frame stalls (`state.hasRenderedFirstFrame && !state.session.isChangingStream`).

## [4.5.5] - 2026-12-20

### Changed

- **Instant Zero-Raster Stage 4 Unmount (`src/ui/renderer.ts`, `src/css/receiver.css`, `src/ui/__tests__/renderer.test.ts`)**: Removed the `.is-dissolving` / `stage4-dissolve-out` exit animation, dissolve cleanup timer, `#loading-overlay` CSS opacity/visibility transitions, and `transform: translateZ(0)` compositor hint after 29,384-event Chrome Tracing on physical Chromecast Ultra (`Chrome 90` CastOS) proved that software CPU tile rasterization (`OneCopyRasterBuffer::Playback` on a single ARM `CompositorTileWorker1` thread across 40 tiles at 1920×1080) invalidated `#loading-overlay` at `loading → playback`, triggering a 404 ms CPU JPEG re-decode and 2,004 ms 40-tile re-raster (2,414 ms total). Unmounting `#loading-overlay` immediately via `display: none` and clearing Stage 4 backdrop, poster, ClearLogo, and transcode-reason textures synchronously drops `Commit → ActivateLayerTree` from ~2.4 s to ~52 ms (0 tiles of `#loading-overlay`, 0 JPEG decodes).
- **CastOS Software-Raster-Friendly Gradients, Zero Stage 4 Layer Thrash & Tighter Overlay Shadows (`src/css/receiver.css`)**:
    - Replaced full-screen elliptical `radial-gradient()` layers on `.loadingCanvasBg` (770–950 ms CPU across 40 tiles vs ~60 ms for multi-stop linear washes), `.cornerLockup`, `.musicVignette`, and `.syncPlayScrim` with fast layered `linear-gradient()` equivalents while keeping the boot/idle `.tn-lockup-centered::before` Merged Dual-Brand Aura untouched.
    - Removed `transition: opacity` from `.loadingBackdrop`, `.loadingPosterSkeleton`, and `.loadingPosterImg` to eliminate 6 temporary compositor layer promotions (1,284 ms) and their subsequent collapse re-raster (1,563–2,935 ms) across fast `video:play` handoffs.
    - Tightened `box-shadow` blur radii on `.cornerLockup` (`0 3px 10px`), `.mediaBadge` (`0 2px 6px`), and `.rebufferCapsule` (`0 10px 24px`) to eliminate the remaining reveal-frame shadow repaint cost.
- **Documentation Sync (`README.md`, `docs/ARCHITECTURE.md`)**: Updated Stage 4 reveal, native `<video>` readiness promotion, and CastOS fast-raster gradient descriptions to reflect `v4.5.5`.

## [4.5.4] - 2026-12-20

### Changed

- **Pre-Composited 150 ms Stage 4 Dissolve & Lighter Chrome 90 CastOS Paint (`src/css/receiver.css`, `src/index.html`, `src/ui/renderer.ts`)**: Promoted `#loading-overlay` onto its own compositor layer while `body.loading` is active (`transform: translateZ(0)`) instead of allocating a fresh `will-change: opacity` layer at the moment 4K HEVC playback begins, tightened `stage4-dissolve-out` to `150ms` (`170ms` unmount/texture cleanup), removed `stage-fade-in` from `body.loading > #loading-overlay`, removed `box-shadow` from the continuously-animated `.tn-loader-shimmer-bar`, and lightened Stage 4 poster/clearlogo shadows—eliminating the 1.3–3.3 s GPU compositor freeze measured on Chromecast Ultra during playback reveal.
- **On-Demand `#subtitle-canvas` Mounting (`src/domain/reporting.ts`, `src/domain/state.ts`, `src/domain/viewModel.ts`, `src/domain/reducer/`, `src/ui/renderer.ts`, `src/css/receiver.css`)**: Tracked `hasActiveClientSubtitle` in lockstep with `LoadClientSubtitle` / `ClearClientSubtitle` on `PlaybackSession` and projected `body.has-client-subtitle` so the `1920×1080` `#subtitle-canvas` stays `display: none` (zero 8.3 MB GPU surface allocation) whenever no client-rendered subtitle track (VTT/ASS/PGS) is active, while staying resilient to mid-playback preference toggles.

### Fixed

- **Chromecast Ultra Premature `BUFFERING(false)`, Dead `requestVideoFrameCallback`, and Shaka `playbackRate === 0` Guards (`src/cast/cafRuntime.ts`)**: Replaced Chrome 90 CastOS's non-firing `requestVideoFrameCallback` + 80 ms fallback with immediate native `loadeddata`/`canplay`/`ratechange`/`timeupdate`/`playing` promotion gated on `readyState >= 2`, `!paused && !ended`, and `playbackRate > 0`; blocked premature CAF/Shaka `BUFFERING(false)` and `TIME_UPDATE` events during initial seeks (`readyState < 2`), pre-first-frame paused states, and Shaka `playbackRate === 0` buffering holds while preserving 0 ms native pause-to-resume acceleration.
- **CAF `InsertQueueItems` `INVALID_PARAMS` Console Error (`src/cast/cafRuntime.ts`)**: Omitted numeric `itemId` when constructing `cast.framework.messages.QueueItem` instances for `queueManager.insertItems()`, matching CAF v3's server-assigned ID contract.
- **Redundant Immediate `ReportProgress` After `ReportStart` (`src/domain/reducer/playerEvents.ts`)**: Seeded `progressThrottle` (`lastSenderReportMs` and `lastServerReportMs`) when emitting `ReportStart` so a `timeupdate` 50 ms later does not fire a duplicate `POST /Sessions/Playing/Progress`.

## [4.5.3] - 2026-12-20

### Changed

- **Parallel Cold-Start Playback Resolution (`src/app/playbackResolver.ts`, `src/app/receiver.ts`)**: Overlapped in-flight `DisplayPreferences` waiting with `getItem` and adaptive bitrate probing (`Promise.all`) before building `DeviceProfile` and requesting `PlaybackInfo`, eliminating a sequential HTTP round-trip on cold start while still applying saved capability and bitrate overrides.
- **GPU-Composited 180 ms Stage 4 Loading Dissolve (`src/css/receiver.css`, `src/ui/renderer.ts`)**: Isolated `#loading-overlay` with `contain: layout style paint`, tightened the `stage4-dissolve-out` exit transition from `200ms` to `180ms` (`200ms` DOM unmount/texture cleanup), and scoped `will-change: opacity` exclusively to `.is-dissolving` so Chrome 90 promotes a GPU layer only during the dissolve and releases VRAM immediately afterward.

### Fixed

- **Native `<video id="video-player">` First-Frame Reveal (`src/cast/cafRuntime.ts`)**: Wired native `<video>` `loadeddata`, `playing`, and `requestVideoFrameCallback` hooks (with an 80 ms hardware-overlay fallback, instant 0 ms audio-only path, non-`IDLE`-blocking behavior, and deduplication against late CAF `EventType.PLAYING`), eliminating the 0.5–2 s audio-before-video gap at playback start and accelerating pause/rebuffer overlay dismissal.

## [4.5.2] - 2026-12-20

### Fixed

- **Removed fMP4 HLS Resume Pre-Warm (`prewarmHlsResume`)**: CAF v3's Shaka Player unconditionally fetches segment `0.mp4` on initial fMP4 HLS load to probe `tfdt` before requesting the resume segment; pre-creating target segments ahead of `loadMedia` caused Jellyfin's `DynamicHlsController` to serve a stale pre-warmed segment via `File.Exists()` after restarting FFmpeg at segment `0`, stalling subsequent segment fetches until timeout. Resumed fMP4 HLS playback now hands off directly to CAF/Shaka so Jellyfin tracks segment seeks accurately.
- **Excluded `vp9` from HLS fMP4 `TranscodingProfiles` (`src/cast/capabilityProbe.ts`, `src/domain/deviceProfile.ts`)**: Kept `vp9` enabled in `mp4VideoCodecs` and `webmVideoCodecs` so Chromecast Ultra and other Cast devices continue to DirectPlay VP9 MP4/WebM streams, while excluding `vp9` from `hlsFmp4VideoCodecs` and HLS fMP4 `TranscodingProfiles`. When playback recovery disables HEVC (`disableHevc: true`), Jellyfin now falls back cleanly to `h264` instead of attempting `-codec:v:0 vp9` in fMP4 HLS and crashing FFmpeg with exit code `222`.

## [4.5.1] - 2026-12-20

### Added

- **Graceful Read-Only Live Status Mode (`/settings.html`)**: When a Jellyfin 10.10–12.4 server lacks a reverse-proxy `/socket` `Authorization` header rule and reports Chromecast sessions with `SupportsRemoteControl: false`, `/settings.html` falls back to strictly user-scoped (`UserId`) session discovery so active Chromecast TVs still appear in the TV picker with a localized read-only tag (`en`/`de`/`es`/`fr`) and live **Now Playing**, **PlayMethod**, and **TranscodeReasons** readout while disabling WebSocket-dependent remote/preview controls, showing actionable setup guidance, and keeping **Save to Jellyfin** (`DisplayPreferences`) fully enabled.
- **Jellyfin 10.10–12.4 `/socket` Reverse-Proxy Guide (`docs/DEPLOYMENT.md`)**: Documented a hardened nginx / Nginx Proxy Manager `location = /socket` snippet (strictly gated on empty `Authorization` + `client=Chromecast` and `^[A-Za-z0-9._~%-]+$` RFC 3986 character validation) to inject the `MediaBrowser` `Authorization` header upstream for native `SupportsRemoteControl: true` session binding.

### Changed

- **Single-FFmpeg fMP4 HLS Resume Pre-Warm**: Added a 1-byte (`Range: bytes=0-0`) target-segment pre-warm before CAF/Shaka loads resumed fMP4 HLS transcodes, eliminating Jellyfin's wasted `00:00` initial transcode pass on resume and cutting 4K resume latency by >50% with zero RAM buffering on 512 MB Chromecast Ultra devices.
- **WebSocket Session Identity Query Parameters**: Appended percent-encoded `client`, `device`, `version`, and `deviceId` query parameters alongside `ApiKey` on Jellyfin `/socket` WebSocket connections so reverse proxies can bind Chromecast sessions natively on Jellyfin 10.10–12.4.

## [4.5.0] - 2026-12-20

### Added

- **Live Subtitle Sync Offset (`±5s`)**: Adjust external client-rendered WebVTT/SRT, ASS/SSA, and Blu-ray PGS subtitle timing live in `±0.5s` increments (clamped `[-5000 ms, +5000 ms]`, guarded strictly to active video items with canvas subtitles) via keyboard/D-pad (`[`, `]`, `\`), Cast custom namespace (`SetSubtitleOffset`), WebSocket `SendString`, or `/settings.html` Live TV Remote, surfaced in `#pause-sub-offset`, OSD toasts, and Nerd Stats (`Subtitle Sync`).
- **Full Live TV Remote Transport, Track Picker & Revert Preview (`/settings.html`)**: Added relative Play/Pause, Stop, Previous, Next, Rewind (`-30s`), and FastForward (`+30s`) playstate controls (`POST /Sessions/{id}/Playing/{Command}`), live Audio & Subtitle track selectors (`SetAudioStreamIndex` / `SetSubtitleStreamIndex` populated from enriched `GET /Sessions` `MediaStreams`), live PlayMethod / TranscodeReasons session readout, Subtitle Sync Offset buttons, and **Revert Preview** (restoring saved global + per-TV preferences in memory and reloading saved preferences on the TV).
- **Plain-English Transcode Reason Chip**: Parses `TranscodeReasons` from `TranscodingUrl` (`src/domain/deliveredStream.ts`) into concise localized living-room explanations (`Tone-mapping HDR → SDR`, `Converting TrueHD → AAC`, `Burning in subtitles`, `Lowering bitrate`, `Remuxing container`) shown as warm-amber chips on Stage 4 (`#loading-transcode-reason`) and Rich Pause HUD (`#pause-transcode-reason`).
- **D-pad / Touch Chapter Stepping & Touch Progress Scrubbing**: Wired `PageUp`/`PageDown` (`Shift+ArrowRight`/`Shift+ArrowLeft`) and `#touch-prev-chapter` / `#touch-next-chapter` buttons with instant Trickplay chapter previews, plus direct tap/scrub seeking on `#pause-progress-track` for touch displays (guarded against Live TV, photo mode, and dimmed/hidden HUDs).
- **Custom Accent Color, Ambient Date & Localized `/settings.html` (`en`/`de`/`es`/`fr`)**: Added validated `customAccentHex` (6 curated Nord/Jellyfin swatches + native color/hex picker in `/settings.html` upholding strict `style-src 'self'` CSP), optional `showAmbientDate` (`#waiting-date` beside `#waiting-clock` via `Intl.DateTimeFormat`), and full companion settings localization (`src/domain/settingsI18n.ts`, `#settings-locale-select`, persisted in `localStorage['tinkernorth-settings-locale']`).
- **Crash-Surviving `localStorage` Breadcrumbs**: Persists the sanitized 20-entry diagnostic ring buffer (`src/domain/breadcrumbs.ts`) to `localStorage` (with `sessionStorage` fallback), scrubbing URLs (`http`/`https`/`ws`/`wss`), secret params, Bearer tokens, and omitting media titles from `playback_ready` so crash history survives Chromecast Ultra OOM tab relaunches without retaining viewing history.

### Changed

- Scoped Live TV Remote session discovery in `/settings.html` with `controllableByUserId` (`activeSession.userId`) for multi-user Jellyfin servers and hardened `sendPlaystateCommand` / `sendSessionCommand` against whitespace-only session IDs or parameterless `Seek` calls.
- Migrated production hosting of `https://jellyfin-cast.tinkernorth.com/` from GitHub Pages to **AWS S3 (private bucket + OAC) + CloudFront + ACM (`*.tinkernorth.com`) + Route53**, activating live HTTP security headers (`HSTS`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, and per-route `Content-Security-Policy` with `frame-ancestors 'none'`) and split `Cache-Control` (`no-cache` on HTML, `public, max-age=31536000, immutable` on `/assets/*`), deployed via keyless GitHub Actions OIDC (`docs/DEPLOYMENT.md`).
- Refreshed all 5 `README.md` screenshots in `docs/screenshots/` to showcase `v4.5.0` visuals using open-license media.

### Fixed

- Fixed a 23 px vertical overlap between `#waiting-description` and `#browse-shelf-heading` on the Ambient Idle screen when the Continue Watching shelf is visible (`src/css/receiver.css`), and unified TV theme card heights in `.themePickerGrid` (`src/css/settings.css`).

## [4.4.0] - 2026-12-20

### Added

- **Pure `<video id="video-player">` Player & Custom Input Controller**: Replaced `<cast-media-player>` and Google's `.tv-overlay` Shadow DOM (eliminating the ghost pause button and duplicate overlays) with direct CAF v3 `<video id="video-player">` attachment (`options.mediaElement`, `options.skipMplLoad = true`, `options.useShakaForHls = true`) plus a dedicated D-pad/keyboard and touch transport controller (`src/ui/inputController.ts`, `#touch-controls` hidden on non-touch TVs).
- **On-Demand Lazy External WebVTT & Unified Canvas Subtitle Engine**: Stopped Shaka from eagerly downloading all external `.vtt` subtitle tracks on episode start by keeping metadata-only tracks in CAF while rendering external WebVTT/SRT lazily through a zero-DOM, XSS-safe parser (`src/subtitles/vttParser.ts`) and Chrome-90-safe canvas compositor (`src/subtitles/canvasSubtitleRenderer.ts`) alongside ASS/SSA and Blu-ray PGS. Added full receiver subtitle styling overrides (`subtitleOverrideMode`, `subtitleFontSize`, `subtitleTextColor`, `subtitleEdgeStyle`, `subtitleBgOpacity`, `subtitleVerticalOffset`) plus automatic **HDR subtitle brightness dimming** (`subtitleHdrDimming`).
- **Enriched Pause HUD**: Added a custom Nord Frost pause emblem (`#pause-emblem`), chapter tick markers (`#pause-chapters`) with active chapter highlight on the scrub track, `"Ends at HH:MM"` (`#pause-ends-at`) and remaining time (`#pause-remaining`), active sleep timer pill (`#pause-sleep-badge`), and **Rich vs Minimal** Pause HUD layout (`pauseHudStyle`).
- **TV Themes & Couch-Distance UI Scale**: Added 4 pure CSS custom-property TV color presets (`nord`, `jellyfin`, `cinema`, `oled`) and 3 couch-distance UI scale presets (`compact`, `standard`, `large`) with zero extra DOM or GPU blur overhead.
- **Live Cast App Status & On-Device Diagnostics Breadcrumbs**: Wired `context.setApplicationState(...)` for Google Home / Android / iOS Cast tiles and added a 20-entry `sessionStorage`-persisted diagnostic breadcrumb ring buffer (`src/domain/breadcrumbs.ts`) surfaced in Nerd Stats (`#stats-breadcrumbs`) and the Error Screen (`#error-breadcrumbs`).
- **Binge, Segment, Ambient & Codec/Buffer Controls**: Added `autoPlayNext`, `upNextWindowSec` (`15`/`30`/`45`), `autoSkipOutro`, `codecBadgeDurationSec` (`0`/`3`/`5`/`8`), ambient feed selection (`ambientFeedSource`: `resume`/`latest`/`favorites`/`random`/`branded`), `ambientRotationSec` (`15`/`30`/`60`), `ambientMinimalMode`, and granular codec/HDR/audio/buffer overrides (`disableDolbyVision`, `disableHevc`, `maxResolutionCap`, `forceStereoDownmix`, `enableAssSubtitles`, `enablePgsSubtitles`, `bufferProfile`: `fast`/`balanced`/`stable` within 512 MB Chromecast Ultra ceilings).
- **Music Equalizer, Large Lyrics, Sleep Timer & Continue Watching Shelf**: Added a lightweight CSS 7-bar music equalizer visualizer (`#music-visualizer`, paused on pause, `display: none` outside Music mode, respects `prefers-reduced-motion`), large synced lyrics (`lyricsFontSize`), Sleep Timer (`off`/`15m`/`30m`/`60m`/`end_of_item` across video, audio, and photo slideshows with Cinema Intro awareness), and a clickable/D-pad-navigable Continue Watching horizontal poster shelf (`#browse-shelf`) on the idle screen.
- **Per-Device Settings Profiles & Opt-In Live TV Remote Deck (`/settings.html`)**: Added per-TV preference profile overrides stored under `CustomPrefs['deviceProfiles']` (up to 12 profiles, prototype-pollution safe) plus an opt-in **Live TV Remote & Real-Time Preview Deck** (default OFF to preserve instant auto-logout; when enabled, discovers active Cast sessions via `GET /Sessions?activeWithinSeconds=960`, keeps tokens strictly in memory with universal `pagehide` logout, and sends `ToggleStats` plus real-Jellyfin `GeneralCommandType.SendString`-tunneled `PreviewPreferences`, `ReloadPreferences`, and `SetSleepTimer` commands).

### Fixed

- **Permanent `"Buffering…"` overlay during active video playback**: Allowed smooth forward-advancing `PlayerTimeUpdate` ticks (`<= 2.5 s`) to recover `phase: 'buffering'` back to `'playing'` even after `hasRenderedFirstFrame` is true (`src/domain/reducer/playerEvents.ts`), and ignored spurious CAF `BUFFERING` events while `PAUSED` (`src/cast/cafRuntime.ts`), preventing `#rebuffer-scrim` from ever staying stuck over playing video.
- Fixed external TTML subtitle misclassification, `enableClientSubtitles: false` / `ClientSubtitleLoadFailed` fallback loops on external VTT, native Cast `onEditTracksInfo` HLS in-band track deselection, burned-in (`Encode`) double-subtitle language fallback, live subtitle style updates for CAF HLS tracks, and `MediaCustomData.bitrate` propagation for high-bitrate Shaka MSE buffer selection.
- Hardened `/settings.html` session hygiene so `window` `pagehide` logs out any owned Jellyfin session even when Live Remote is OFF, resets UI state cleanly for bfcache restoration, clears `#password` immediately after auth, and locks `#live-remote-toggle` while connected.

## [4.3.3] - 2026-12-20

### Fixed

- Fixed a 1–2 second audio-before-video lag at video start by properly reading CAF `EventType.BUFFERING`'s `isBuffering` flag (`false` immediately transitions out of buffering instead of re-entering buffering), syncing Stage 4 dismissal to `<cast-media-player>`'s `<video>` `requestVideoFrameCallback` on decoded Frame #1 (`EventType.LOADED_DATA` / `EventType.PLAYER_LOAD_COMPLETE`), adding a forward-ticking `PlayerTimeUpdate` first-frame safeguard, and filtering Shaka's internal `playbackRate = 0` startup buffering blips (`src/cast/cafRuntime.ts`, `src/domain/reducer/playerEvents.ts`).
- Replaced the Stage 4 → video exit cut with a smooth 200 ms opacity dissolve (`stage4-dissolve-out`, pausing the shimmer loader and retaining poster/backdrop textures during exit) followed immediately by full `display: none` unmount and texture cleanup after 220 ms to preserve zero hidden layers/animations/blurs during 4K Chromecast Ultra playback (`src/ui/renderer.ts`, `src/css/receiver.css`).

## [4.3.2] - 2026-12-20

### Changed

- Split `src/domain/networkDiagnostics.ts` into a minimal shared address classifier plus TV-only (`src/domain/recoveryErrors.ts`) and Settings-only (`src/domain/settingsDiagnostics.ts`) modules, reducing the shared `preferences` chunk by 57.3% (`33.92 kB` → `14.48 kB`) and Companion Settings total JS by 29.5% (`58.24 kB` → `41.06 kB`) with zero cross-chunk leakage.
- Removed unused legacy `src/img/banner.svg` and `src/img/logo.svg` assets and refreshed `README.md`, `docs/ARCHITECTURE.md`, `THIRD_PARTY.md`, and `docs/screenshots/*.png` for `v4.3`.

### Fixed

- Added a 60-second paused-session progress heartbeat (`POST /Sessions/Playing/Progress` with `IsPaused: true`) in `src/app/receiver.ts` so Jellyfin's 5-minute `SessionManager` inactivity sweep no longer marks long-paused Cast sessions as stopped while the receiver is still alive.
- Lowered the Shaka high-bitrate MSE buffer threshold (`HIGH_BITRATE_THRESHOLD_BPS` in `src/cast/cafRuntime.ts`) from `30 Mbps` to `15 Mbps` so 15–29 Mbps 4K HEVC/H.264 streams stay inside the tighter `12 s` ahead / `6 s` behind MSE memory envelope on 512 MB Chromecast Ultra devices.

## [4.3.1] - 2026-12-20

### Fixed

- Unified `#boot-stage` and `#waiting-branded-center` into a single stationary Merged Dual-Brand Aura lockup (`src/index.html`, `src/css/receiver.css`) so transitioning from startup (`Starting up…` / `Checking TV capabilities…`) to Branded Idle (`Ready to cast`) keeps the logos at `0.00 px` vertical/horizontal delta with zero brightness dip or split-second double-logo ghosting while smoothly fading out the Nord Shimmer loader and crossfading the status copy in place.
- Eliminated Chromecast Ultra (`Chrome/90`, 512 MB RAM) 4K HEVC playback OOM/GPU crashes by removing all `backdrop-filter: blur(...)` hardware-video-plane readback surfaces, replacing the `.tn-lockup-centered::before` `filter: blur(18px)` target with pure feathered radial gradients, unmounting all inactive full-screen stages with `display: none`, pausing hidden animations (`24 → 0` active animations and `0` GPU blur/hidden fixed layers during video playback), and restoring `position: absolute` on `#video-player` and `#subtitle-canvas`.

## [4.3.0] - 2026-12-20

### Added

- Rebuilt the TV Cast receiver with a cohesive Polar Night & Nord Frost design system across all 10 UI modes (`boot`, `waiting`, `details`, `loading`, `playback`, `music`, `audiobook`, `photo`, `syncplay_lobby`, and `error`) and Chrome 90–safe CSS (`vw`/`vh`/`clamp()`, zero container queries, `:has()`, or `color-mix()`).
- Added a zero-network-request Stage 1–3 boot sequence (`Starting up…` → `Checking TV capabilities…` → `Contacting Jellyfin…`) featuring the Merged Dual-Brand Aura (`Jellyfin` + `TinkerNorth`, inline vector SVGs, zero `×`), `defer` on `cast_receiver_framework.js`, dynamically loaded receiver stylesheet, and Vite production HTML whitespace minification for instant first paint.
- Added the app-wide **Nord Shimmer** (`shimmer-nord`) default indeterminate loader plus 5 selectable companion variants (`shimmer-dual`, `ring-nord`, `pulse-tn`, `dual-relay`, `dual-swap`), persisted via Jellyfin `DisplayPreferences`.
- Added the Stage 4 **Poster & Spec Split** loading screen with full Jellyfin backdrop, aspect-adaptive poster/episode-still/album cards, skeleton loading shimmer held until image load, ClearLogo `onerror` title fallback, quality badges, top-right frosted Corner Lockup pill, and a **0 ms hard drop** upon the first rendered playback frame (`hasRenderedFirstFrame`).
- Added dedicated TV modes for **Photo Viewer / Slideshow** (bypassing CAF `<video>` with dual-layer 900 ms crossfade, blurred ambient pillarbox, Ken Burns on landscape photos, auto-hiding captions, and next-photo prefetching), **Audiobook Playback** (chapter card, playback speed pill, rate-adjusted remaining time), **SyncPlay Watch Party** (Lobby card + synchronized countdown resync capsule & toasts), **Live TV Program EPG Bar**, and **Cinema Intros** pre-roll framing.
- Added a **Branded Pause HUD** with configurable **OLED Pause Dimmer** and pixel-orbit burn-in protection, 300 ms debounced mid-playback **Rebuffer / Stream-Switch / Recovery Capsule**, unified single-slot top-center **OSD toasts**, dynamic **subtitle canvas bottom-inset lift** (`-15vh`), Music **Up-Next Queue Preview** when lyrics are absent, structured **Polar Night Recovery & Auto-Reconnect Error Cards** with live 1-second ticking countdowns, **Nord Telemetry Nerd Card**, and device capability adaptation (`is-lite`, `is-touch`, `is-dpad`, plus `SENDER_CONNECTED`/`SENDER_DISCONNECTED` tracking).
- Upgraded the Companion Settings page (`src/settings.html`, `src/css/settings.css`, `src/ui/settingsApp.ts`) with Nord Polar Night Dark & Snow Storm Light palettes, a `System / Dark / Light` theme toggle, a live 2×3 **Default TV Loading Indicator** picker, and controls for Cinema Intros, ambient fanart, OSD toasts, OLED pause dim delay, and photo slideshow interval/Ken Burns while preserving strict `style-src 'self'` CSP.
- Added localized living-room strings across `de`, `en`, `es`, and `fr` (`src/domain/i18n.ts`), wiring `readyToCast` and all new TV states.

### Fixed

- Fixed premature `#loading-overlay` dismissal during `resolving` → `loading` → initial `buffering`, holding the branded Stage 4 card cleanly until `PlayerPlaying` renders frame 1 (and guarding against stale outgoing-item CAF events during `resolving` or post-`StopRequested` teardown).
- Fixed the waiting screensaver `#000` dip-to-black flash by retaining outgoing layers in `DomRenderer`'s dual-layer crossfade engine until the CSS dissolve finishes before clearing textures, and eliminated Ken Burns scale snaps on photo transitions.
- Fixed Live TV HLS transcode `canClientSeek` / `playerStartPositionTicks` (`src/domain/mediaSource.ts`), Live TV Pause HUD / OLED dimmer overlap, frozen ambient clocks during Music/Audiobook/Paused modes, and `LoadMediaOnPlayer` rejection bypassing the surgical recovery ladder.
- Fixed stuck Trickplay / segment / OSD toasts while paused, stale cross-transition error/pause/SyncPlay timer races, dropped `PlayOptions` across automatic network retries, `DisplayContent` loading skeleton / stale fetch races, shutdown fade-to-black teardown, missing `viewBox` on `src/img/rotten.svg`, and `#media-badges` overlapping Music mode.

## [4.2.1] - 2026-12-19

### Fixed

- Permitted `https://ajax.googleapis.com` in `script-src` on both `src/index.html` and `src/public/_headers` so Google Cast CAF v3's dynamic Shaka Player script loader (`//ajax.googleapis.com/ajax/libs/shaka-player/.../shaka-player.compiled.js`) is not blocked by Content-Security-Policy on real Cast devices (fixing immediate `905 LOAD_FAILED` playback errors on all HLS streams).
- Excluded in-band HLS subtitle tracks (`isHlsInband`) from initial `LoadRequestData.activeTrackIds` (`src/domain/mediaSource.ts`) so CAF's load validator never rejects media loads with `INVALID_PARAMS` before Shaka discovers HLS in-band text tracks.
- Replaced `Object.hasOwn` (Chrome 93+) with `Object.prototype.hasOwnProperty.call` in `src/domain/i18n.ts` and lowered Vite's build target to `chrome88` (`vite.config.ts`) for full compatibility with Chromecast Ultra (`Chrome/90.0.4430.225`).
- Switched Jellyfin WebSocket (`/socket`) and DirectPlay stream/photo download query authentication from legacy `?api_key=` to `?ApiKey=` (`src/jellyfin/websocket.ts`, `src/domain/mediaSource.ts`) so Jellyfin 12+ servers with `EnableLegacyAuthorization=false` accept connections without `401`/`403` errors while remaining backward-compatible with Jellyfin 10.x.
- Clamped playback speed multipliers to CAF v3's validated `[0.5, 2.0]` range (`src/domain/reducer/helpers.ts`, `src/cast/cafRuntime.ts`) so `LOAD` and `SET_PLAYBACK_RATE` requests are never rejected with `INVALID_PARAMS`.

## [4.2.0] - 2026-12-19

### Added

- Added a resilient Jellyfin WebSocket client (`src/jellyfin/websocket.ts`) connecting to `/socket` over `ws:`/`wss:` with `ForceKeepAlive`/`KeepAlive` heartbeats, exponential-backoff reconnection (`2 s`–`30 s`), and typed remote-control & SyncPlay dispatch (`Play`, `Playstate`, `GeneralCommand`, `SyncPlayCommand`, and `SyncPlayGroupUpdate`).
- Added real Google Cast `Command.STREAM_TRANSFER` support (`SESSION_STATE` and `RESUME_SESSION` interceptors in `src/cast/cafRuntime.ts` plus `handleResumeSessionRequested` in `src/domain/reducer/sessionCommands.ts`) transferring Jellyfin auth, preferences, playback queue, repeat mode, playback rate, and playhead position across Cast devices.
- Added variable playback speed support (`Command.PLAYBACK_RATE`, CAF `SET_PLAYBACK_RATE` interceptor, `SetPlaybackRate` TinkerNorth command, `RATE_CHANGE` tracking, and `PlaybackRate` Jellyfin progress reporting clamped to `0.25x`–`4.0x`).
- Added in-place HLS audio track switching via CAF `AudioTracksManager` (`findInPlaceAudioTrackId`, `applyAudioTrack`, and `EDIT_AUDIO_TRACKS` interceptor) without reloading the stream when CAF exposes a matching audio track.
- Added chapter navigation (`NextChapter` and `PreviousChapter` commands with a 3-second chapter-restart threshold) and active chapter labels on Trickplay seek previews (`resolveCurrentChapterName` in `src/domain/formatting.ts` and `src/domain/viewModel.ts`).
- Added `AudiobookChapterMediaMetadata` mapping for `AudioBook` / `book` items (`src/domain/metadata.ts`, `src/cast/cafRuntime.ts`) and DirectPlay `Photo` item support (`src/domain/mediaSource.ts`).
- Added Jellyfin Cinema Intros support (`client.getIntros` querying `/Items/{id}/Intros` with legacy `/Users/{userId}/Items/{id}/Intros` fallback and `resolveWithCinemaIntros` in `src/app/itemResolution.ts`).
- Added multi-version `mediaSourceId` switching (`SetMediaSourceId` command and `preferredMediaSourceId` selection in `selectOptimalMediaSource`).
- Added full queue management controls — `PlayNext` immediate next-item insertion (`insertNextItems`), `RemoveFromQueue`, `ReorderQueue`, `JumpToQueueIndex`, and `ShuffleQueue` (`src/domain/queue.ts`, `src/cast/connectSdkAdapter.ts`, `src/domain/reducer/playbackCommands.ts`) — plus `RepeatAll` wrap-around on previous-track navigation.
- Added origin-scoped MKV embedded font attachment loading (up to 8 attachments via `Videos/{itemId}/{mediaSourceId}/Attachments/{index}` registered through the browser `FontFace` API with deterministic cleanup) for client-rendered ASS/SSA subtitles (`src/app/mediaEnricher.ts`, `src/jellyfin/client.ts`).
- Added a pure multi-locale UI catalog (`src/domain/i18n.ts`) supporting `en`, `de`, `es`, and `fr` strings with safe `{param}` interpolation and `Intl.DateTimeFormat` locale-aware ambient clock formatting.
- Added a Cloudflare Pages HTTP security and split-caching manifest (`src/public/_headers`, copied into `dist/_headers` by Vite and ignored harmlessly by GitHub Pages) configuring HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, HTTP `Content-Security-Policy` with `frame-ancestors 'none'`, `Cache-Control: no-cache` on HTML entrypoints, and `public, max-age=31536000, immutable` on hashed `/assets/*`.
- Added a safe emergency rollback workflow (`.github/workflows/rollback.yml`) that downloads a prior stable release's immutable archive and `SHA256SUMS.txt` (rejecting prereleases), verifies its SHA-256 digest, and redeploys directly to GitHub Pages without rebuilding or mutating historical release assets.
- Added signed SLSA Build L2+ artifact provenance attestations (`actions/attest-build-provenance`) covering the release archive and `SHA256SUMS.txt`, alongside dual runtime (`*.cdx.json`, `--omit=dev`) and full build-toolchain (`*-full.cdx.json`) CycloneDX SBOMs in `.github/workflows/release.yml`.

### Changed

- Reworked the Blu-ray PGS (`.sup`) subtitle engine (`src/subtitles/pgsParser.ts`, `src/subtitles/canvasSubtitleRenderer.ts`) to store compact RLE payloads at parse time and lazily decode RGBA bitmaps on demand through an 8-entry LRU cache (`PGS_BITMAP_CACHE_MAX_SIZE = 8`), adding WDS (`0x17`) window clipping, BT.601 SD color matrix selection (`videoHeight <= 576`), palette-only animation preservation, and video aspect-ratio letterboxing/pillarboxing.
- Upgraded the client-side ASS/SSA subtitle engine (`src/subtitles/assParser.ts`, `src/subtitles/canvasSubtitleRenderer.ts`) with a smooth `requestAnimationFrame` animation loop for animated cues (`\t(...)`, `\move`, `\fad`/`\fade`, `\clip`/`\iclip`, `\k`/`\kf`/`\ko` karaoke fills), vertical collision stacking, CJK/Thai grapheme wrapping, RTL/BiDi paragraph direction detection, alpha-safe offscreen stroke+fill compositing, and lazy 2D canvas initialization with scratch-canvas memory release on clear/dispose.
- Hardened TV receiver visuals and 1 GB RAM Chromecast Ultra GPU memory discipline (`src/css/receiver.css`, `src/ui/renderer.ts`, `src/domain/formatting.ts`, `src/domain/metadata.ts`): added 180-second OLED pixel-orbit anti-burn-in animations (`@keyframes oled-pixel-orbit`) with `@media (prefers-reduced-motion: reduce)` opt-out, 5% TV overscan title-safe margins across all HUD/idle/loading/detail/toast/Up-Next/stats layers, responsive `clamp()` typography across 720p/1080p/4K screens, removed expensive `backdrop-filter: blur(...)` OSD layers, reduced `#music-backdrop` blur (`44px` → `20px`), scoped `will-change` strictly to `body.waiting`, cleared outgoing ambient backdrop images, and requested resized Jellyfin artwork (`maxWidth`/`quality`) for posters, backdrops, logos, and Up-Next thumbnails.
- Upgraded CAF/Shaka streaming configuration (`src/cast/cafRuntime.ts`) with adaptive per-load MSE buffers via `setMediaPlaybackInfoHandler` (`bufferingGoal: 12` / `bufferBehind: 6` for `>= 30 Mbps` high-bitrate streams, `20` / `10` otherwise), `initialBandwidth` / Shaka `abr.defaultBandwidthEstimate` hints from `BitrateTest`, `enableSmoothLiveRefresh: true`, and expanded `DeviceCapabilities` probing (`maxFramerate`, touch/D-pad/Cast Lite/group/sleep-timer flags, and touch-aware control slot assignment).
- Extended the surgical error recovery ladder (`src/domain/recovery.ts`, `src/domain/deviceProfile.ts`, `src/domain/reducer/playerEvents.ts`) with dedicated `Dolby Vision → HDR10 → SDR` stepping (`disableDolbyVision`) and client-subtitle fallback (`disableClientSubtitles` on subtitle errors or `ClientSubtitleLoadFailed`).
- Extended background `PrefetchNextItem` pre-resolution (`src/domain/reducer/playerEvents.ts`) to cover queued music tracks in the final 30 seconds for gapless audio handoffs while keeping the Up-Next overlay video-only, and added a 12-entry LRU bound (`MAX_TRICKPLAY_CACHE_ENTRIES = 12`) to the Trickplay `blob:` object-URL cache (`src/app/mediaEnricher.ts`).
- Enhanced `/settings.html` (`src/css/settings.css`, `src/settings.html`, `src/ui/settingsApp.ts`) with automatic `prefers-color-scheme: light` and dark themes, keyboard `:focus-visible` rings, `@media (prefers-reduced-motion: reduce)`, dynamic `role="alert"` / `aria-live="assertive"` error banners, `dir="auto"` dynamic labels, and keyboard focus management on Quick Connect code display and preference loading.
- Hardened supply-chain automation in `.github/dependabot.yml` (7-day npm release cooldown via `cooldown.default-days: 7` and grouped ESLint/Vitest/`@types`/GitHub Actions updates) and `.github/workflows/release.yml` (reproducible `SOURCE_DATE_EPOCH` timestamp normalization, deterministic sorted `zip -X` archives, and `package-lock.json` version stamping).

### Fixed

- Guarded `.github/workflows/release.yml` so prerelease tags containing `-` (such as `v4.2.0-rc.1`) skip GitHub Pages deployment and publish strictly as GitHub Pre-releases without affecting live production Cast App ID `B6A716E6`.
- Fixed 1080p PGS multi-object overlap erasure by compositing each decoded RGBA bitmap with source-over `drawImage` via a reusable scratch canvas instead of overwriting pixels directly via `putImageData` (`src/subtitles/canvasSubtitleRenderer.ts`).
- Fixed client-rendered PGS/ASS subtitle seek-offset desync on server-seeked streams by evaluating effective playback timestamps (`getEffectiveTimeSec` / `computePositionTicks`) instead of raw CAF media time (`src/app/mediaEnricher.ts`).
- Fixed ASS `\t(...)` nested override-tag corruption via balanced-parenthesis tokenization (`tokenizeAssTags`) and fixed `BorderStyle=3` opaque-box background rendering (`src/subtitles/assParser.ts`, `src/subtitles/canvasSubtitleRenderer.ts`).
- Fixed `PlayNext` queue ordering so requested items insert immediately after the active item (`insertNextItems` / `QueueItemsInsertedNext`) instead of appending to the end of the queue (`src/domain/queue.ts`, `src/domain/reducer/playbackCommands.ts`).
- Fixed Live TV tuner leaks by calling `POST /LiveStreams/Close?liveStreamId=...` (`client.closeLiveStream` / `CloseLiveStream`, with `keepalive: true` on shutdown) whenever a live stream is replaced, stopped, finished, exhausted on error, or shut down (`src/jellyfin/client.ts`, `src/domain/reducer/`).
- Fixed AV1 10-bit `Main` probing (`getCandidateBitDepths` checking `[10, 8]`), ALAC DirectPlay audio container mapping (`m4a,mp4`), and MP4 VP9 video profile advertisement (`src/cast/capabilityProbe.ts`, `src/domain/deviceProfile.ts`).
- Fixed `probeMaxResolution` IPC storm and `.5` fractional aspect-ratio heights by using coarse resolution step increments and flooring aspect-ratio dimensions to integers (`src/cast/capabilityProbe.ts`).
- Fixed VP9 codec levels to use integer levels (`10..62`), omitted invalid `VideoLevel` conditions when `maxLevel === 0` (VP8), corrected HEVC `Main`/`Main 10` RFC 6381 constraint flags (`hev1.1.6...` / `hev1.2.4...`, dropping invalid HEVC `high`/`high 10` profile probes), and gated FLAC DirectPlay sample rate (`96000` vs `48000`) and bit depth (`24` vs `16`) on `HI_RES_AUDIO_SUPPORTED` (`src/cast/capabilityProbe.ts`, `src/domain/deviceProfile.ts`).
- Fixed CAF `syncQueue()` (`src/cast/cafRuntime.ts`) to preserve `QUEUE_PREV` navigation by retaining the active `QueueItem` and inserting preceding items before `currentItemId` and upcoming items after it rather than wiping the queue.
- Fixed in-place HLS WebVTT subtitle switching (`DeliveryMethod === 'Hls'` in `resolveSubtitleSwitchAction` and inband/language fallback matching in `cafRuntime.applyTextTrack`), alongside registering client-rendered subtitle track metadata and TTML MIME types (`src/domain/subtitles.ts`, `src/domain/mediaSource.ts`, `src/cast/cafRuntime.ts`).
- Fixed dead `Outro` credits skipping (`'Outro'` included in `SKIPPABLE_TYPES` without skipping `skippableSegment` evaluation in `src/domain/segments.ts`) and fixed auto-skip / manual segment skipping on non-client-seekable progressive transcodes to reload at `segment.endSec` (`src/domain/reducer/playbackCommands.ts`, `src/domain/reducer/playerEvents.ts`).
- Fixed native Cast `SEEK` interceptors omitting Trickplay seek previews via `NativeSeekPerformed` (`src/domain/reducer/playbackCommands.ts`).
- Fixed `#music-overlay` blocking touch playback controls on Nest Hub and smart displays by setting `pointer-events: none` (`src/css/receiver.css`).
- Fixed mixed timed/untimed lyrics sorting in `normalizeLyrics()` (`src/domain/lyrics.ts`) by partitioning untimed entries from timestamped lines before sorting timed lyrics chronologically.
- Fixed DirectPlay container reporting (preserving source container instead of substituting `TranscodingContainer`) and removed artificial lossy audio bitrate clamping in `resolveDeliveredStream()` (`src/domain/deliveredStream.ts`).
- Fixed pre-existing CodeQL `js/missing-await` warnings in `src/app/mediaEnricher.ts` by tracking `preferencesGeneration` and checking `pending === null` explicitly.
- Fixed the missing `.sectionSub` CSS rule in `src/css/settings.css` and configured `cacheDir: '../node_modules/.vite'` in `vite.config.ts` to prevent stray `src/node_modules/.vite` cache directories.
- Reconciled stale documentation across `SECURITY.md`, `PRIVACY.md`, `THIRD_PARTY.md`, `CONTRIBUTING.md`, and `.github/ISSUE_TEMPLATE/bug_report.md`.

### Security

- Kept `src/index.html` `<meta http-equiv="Content-Security-Policy">` and `src/public/_headers` HTTP `Content-Security-Policy` in lockstep (permitting `ws:`/`wss:` for Jellyfin WebSockets and `blob:`/`http:`/`https:` `font-src` for MKV font attachments, plus `frame-ancestors 'none'` and HTTP security/split-caching headers on Cloudflare Pages).
- Added the prerelease production GitHub Pages deploy guard in `.github/workflows/release.yml` and immutable SHA-256-verified rollback workflow in `.github/workflows/rollback.yml`.
- Added signed SLSA Build L2+ provenance attestations (`actions/attest-build-provenance`), dual runtime + full build-toolchain CycloneDX SBOMs, and a 7-day Dependabot npm supply-chain cooldown (`cooldown.default-days: 7`).
- Reconciled `SECURITY.md`, `PRIVACY.md`, and `THIRD_PARTY.md` to document exact DirectPlay `?api_key=` vs header-authenticated HLS/REST/Trickplay boundaries, `/settings.html` Quick Connect and admin setup behavior, and full release verification artifacts.

## [4.1.0] - 2026-12-19

### Added

- Added pure network and Cast reachability diagnostics (`src/domain/networkDiagnostics.ts`) plus structured fetch-failure classification (`src/app/playbackResolver.ts`, `src/app/receiver.ts`, `src/domain/reducer/playerEvents.ts`) so TV `#error-toast` banners and sender `connectionerror` messages surface actionable guidance for connection failures, timeouts, HTTP 401/403/5xx responses, `localhost` loopback addresses, `.local`/local-only hostnames (Chromecast's hardcoded `8.8.8.8` DNS), and HTTPS/TLS/CORS issues.
- Added passwordless **Quick Connect** authentication (`QuickConnect/Enabled`, `QuickConnect/Initiate`, `QuickConnect/Connect` polling, and `Users/AuthenticateWithQuickConnect` with automatic `Sessions/Logout` after saving or disconnecting) to `/settings.html` (`src/ui/settingsApp.ts`).
- Added an on-demand **Check Cast Reachability** pre-check (`GET /System/Info/Public` plus URL, loopback, local-hostname DNS, HTTPS/mixed-content, and CORS diagnostics) and proactive HTTPS→HTTP mixed-content detection with a 1-click-copyable Jellyfin Web Console snippet to `/settings.html`.

### Changed

- Added bounded per-request HTTP timeouts in `createJellyfinClient()` (`src/jellyfin/client.ts`) and `/settings.html` via `createTimeoutSignal()` and `JellyfinTimeoutError` (`15 s` for critical API/resource requests, `3 s` for optional enrichments such as `DisplayPreferences`, `MediaSegments`, `Lyrics`, and `Resume` items, and `5 s` for `Playback/BitrateTest` probes), leaving `keepalive: true` shutdown flushes unencumbered.
- Bounded `mediaEnricher.waitForPreferences()` (`src/app/mediaEnricher.ts`) to a `3 s` timeout ceiling (`PREFERENCES_WAIT_TIMEOUT_MS`) so a stalled `DisplayPreferences` request can never hang playback startup.

### Security

- Switched Jellyfin Trickplay seek previews to header-authenticated binary fetches (`client.fetchBinary()` in `src/app/mediaEnricher.ts`) rendered from session-managed `blob:` object URLs with automatic `URL.revokeObjectURL()` cleanup on track switch, stop, or disposal, removing `?api_key=` from Trickplay URLs (`src/domain/trickplay.ts`).
- Added strict `<meta name="referrer" content="no-referrer">` and `<meta http-equiv="Content-Security-Policy">` hardening to both `src/index.html` and `src/settings.html`.

## [4.0.4] - 2026-12-13

### Fixed

- Fixed HEVC `Main 10` / `High 10` capability probing in `formatCodecString()` (`src/cast/capabilityProbe.ts`) to use ISO/IEC 14496-15 profile IDC `2` (`hev1.2.4...`) instead of 8-bit Main profile `1` (`hev1.1.4...`).
- Capped advertised video profiles and `VideoBitDepth` to 8-bit SDR when display output has neither HDR nor Dolby Vision enabled (including SDR-only TVs, user `enableHdr: false`, and surgical `disableHdr` recovery), preventing Chromecast Ultra hardware-decoder crashes/reboots caused by stream-copying raw 10-bit HEVC `Main 10` SDR (`yuv420p10le`) encodes into an 8-bit SDR display pipeline.
- Removed H.264 `High 10` (10-bit AVC) from `CODEC_PROFILE_ORDER` so Cast devices without hardware 10-bit H.264 decoding do not attempt broken Direct Play on Hi10P streams.
- Guarded `resolveDeliveredDimensions()` (`src/domain/deliveredStream.ts`) so audio-only tracks (`!videoStream`) ignore stale CAF video telemetry dimensions and never display a spurious video resolution badge on music playback.

## [4.0.3] - 2026-12-13

### Added

- Added pure delivered-stream resolution (`src/domain/deliveredStream.ts`) parsing Jellyfin `TranscodingUrl` parameters (`VideoCodec`, `AudioCodec`, `TranscodeReasons`, `VideoBitrate`, `AudioBitrate`, `MaxWidth`/`MaxHeight`, `<codec>-rangetype`, and `<codec>-audiochannels`) alongside negotiated Cast HDMI/audio capabilities and live Shaka/CAF playback telemetry.
- Added a dedicated `TV Output` layer to the playback diagnostics HUD (`#stats-overlay`) alongside inline `Source → Stream` transitions across video codec, HDR tone-mapping (`HDR10 → SDR (Tone-mapped)`), resolution, audio codec/channels, container, bitrate, human-readable transcode reasons, and burned-in subtitle indicators.

### Fixed

- Fixed transient codec badges (`#media-badges`), diagnostics stats (`#stats-overlay`), and music now-playing badges (`#music-badge`) displaying raw source MKV/FLAC metadata (such as `HDR10` and `7.1 TrueHD`) instead of showing accurate `Source → Delivered` transcode transitions (such as `HDR10 → SDR` and `7.1 TrueHD → 2.0 AAC`) when Jellyfin transcodes, tone-maps, downmixes, or downscales.
- Fixed surgical playback error recovery (`buildRecoveryContext`) inspecting raw source streams instead of the delivered stream, preventing redundant reload cycles attempting to disable HDR or surround on streams already transcoded to SDR stereo.
- Fixed AV1 and VP9 HDR capability probing (`probeVideoRanges`) to gate `HDR10`, `HDR10Plus`, and `HLG` on `hdrSupported` consistently with HEVC so SDR-only displays never advertise HDR ranges for AV1/VP9.
- Sampled live CAF/Shaka playback telemetry on `PlayerPlaying`, `PlayerPaused`, and `ToggleStatsRequested` in addition to `PlayerTimeUpdate`, and refreshed the transient codec badge timer on initial `PlayerPlaying` so badges do not expire during slow 4K transcode spin-up.

## [4.0.2] - 2026-12-12

### Added

- Added 1-click **Server Cast Receiver Setup** to the hosted companion page (`/settings.html`): Jellyfin administrators can register TinkerNorth (`B6A716E6`) first in `CastReceiverApplications`, promote an existing entry to default, or remove it cleanly via `/System/Configuration` without editing `system.xml` or restarting Jellyfin. Non-admin users continue to see only their personal receiver preferences.
- Added high-resolution receiver and settings screenshots (`docs/screenshots/`), a feature comparison table against the official Stable receiver, 3 server setup paths, and TinkerNorth project/support links to `README.md` and the `/settings.html` companion footer (keeping the TV receiver completely free of promotional or donation chrome).

## [4.0.1] - 2026-12-12

### Fixed

- Deferred live CAF device capability probing (`getRawDeviceCapabilities()` / `canDisplayType()`) to refresh on `EventType.READY` and removed the pre-`start()` `getRawDeviceCapabilities()` call in `src/main.ts`, ensuring HDMI EDID flags (HDR10, Dolby Vision, Atmos, AC-3, E-AC-3, and display support) are never locked to incomplete pre-`READY` values.
- Prioritized `eac3` and `ac3` ahead of `aac` in `hlsFmp4AudioCodecs`, `hlsTsAudioCodecs`, and `mp4AudioCodecs` so Jellyfin transcodes unsupported lossless surround tracks (TrueHD/DTS-HD) to 5.1 Dolby Digital Plus/Dolby Digital on surround-capable TVs/AVRs instead of falling back to the first-listed `aac` codec.
- Eliminated the first-play `DisplayPreferences` race condition by awaiting any in-flight preference fetch (`mediaEnricher.waitForPreferences`) before sending the initial `PlaybackInfo` request and re-reporting `Sessions/Capabilities/Full` whenever profile-affecting preferences (`enableHdr`, `enableSurroundSound`, `enableClientSubtitles`, `maxBitrateCap`) change.

### Changed

- Tightened Shaka MSE streaming buffers (`bufferingGoal: 20`, `bufferBehind: 10`) in `src/cast/cafRuntime.ts` to cut peak 4K HEVC segment buffer RAM roughly in half on 1 GB RAM Chromecast Ultra devices.
- Suppressed 30-second ambient `ClockTick` dispatches while playback is active (`phase !== 'idle'`) and refreshed the clock immediately upon returning to idle.

## [4.0.0] - 2026-12-12

### Added

- **Surround & Hi-Res Audio Passthrough**: Advertises 5.1/7.1 surround codecs (`eac3`, `ac3`, `opus`, `flac`, `alac`, `dts`) across fMP4 HLS, TS HLS, and MP4 DirectPlay/Transcoding profiles with per-codec multichannel `AudioChannels` ceilings, `BreakOnNonKeyFrames: true`, `CopyTimestamps: true`, and a 320 kbps music transcoding ceiling.
- **Explicit HDR / Dolby Vision / Atmos Probing**: Probes CAF `DeviceCapabilities` (`IS_HDR_SUPPORTED`, `IS_DV_SUPPORTED`, `IS_DOLBY_ATMOS_SUPPORTED`, `HI_RES_AUDIO_SUPPORTED`) alongside codec probes and composes `CapabilityOverrides` cleanly into `buildDeviceProfile`.
- **Zero-Dependency Client-Side PGS & ASS/SSA Subtitle Engine (`src/subtitles/`)**: Pure-TypeScript Blu-ray PGS (`.sup`) binary RLE decoder (`pgsParser.ts`), ASS/SSA styled subtitle parser (`assParser.ts`), and synchronized memoized `<canvas id="subtitle-canvas">` renderer (`canvasSubtitleRenderer.ts`) loaded on-demand only when selected — eliminating startup subtitle extraction stalls and 4K HDR burn-in transcodes.
- **Surgical Multi-Step Playback Recovery & Stall Watchdog (`src/domain/recovery.ts`)**: Escalates playback errors cleanly (`network retry → stereo downgrade → SDR downgrade → H.264 downgrade → forceTranscode → TV error toast`) and monitors sustained buffering stalls with a 15-second watchdog (`STALL_WATCHDOG_MS`).
- **Shaka Player & CAF Buffer Tuning**: Configures Shaka buffer targets, rebuffering goals, and segment retries, adapts `autoResumeDuration` dynamically (2 s DirectPlay / 5 s Transcode), and samples live `playerManager.getStats()` telemetry for the 6-line playback diagnostics HUD (`#stats-overlay`).
- **Media Segments Auto-Skip (`src/domain/segments.ts`)**: Queries Jellyfin's `/MediaSegments/{itemId}` endpoint to auto-skip Intro/Recap segments with an on-screen toast (`#segment-toast`), supports on-demand `SkipActiveSegment`, and surfaces Outro triggers.
- **Gapless Binge-Watching & Pre-Fetched Up Next**: Pre-resolves the next queued episode's `PlaybackInfo` and `MediaLoadSpec` in the background (`PrefetchNextItem`), displays a bottom-right **Up Next** countdown card (`#up-next-overlay`), and executes instant zero-fetch handoffs on `END_OF_STREAM` or Next.
- **Native CAF v3 `QueueManager` Sync**: Keeps Google Cast's native `QueueManager` synchronized with Jellyfin queue state (`syncQueue`) for Google Home, voice control, and Stream Transfer interoperability.
- **Jellyfin Trickplay Seek Previews (`src/domain/trickplay.ts`)**: Resolves authenticated Trickplay sprite tiles and crops (`#trickplay-preview`) during `SeekRequested` events.
- **Modern TV OSD & Codec Badges**: Displays transient glassmorphic stream badges (`#media-badges`: `4K`, `HDR10` / `Dolby Vision`, `HEVC`, `5.1 E-AC-3`, `Direct Stream`), `#segment-toast`, `#error-toast`, and 6-line live telemetry in `#stats-overlay`.
- **Music Now Playing & Synchronized Karaoke Lyrics (`src/domain/lyrics.ts`)**: Dedicated `body.music` layout (`#music-overlay`) featuring blurred album art backdrop, cover art, Hi-Res/FLAC codec badge, progress bar, and real-time 3-line synchronized lyrics via `/Audio/{id}/Lyrics`.
- **Upgraded Ambient Idle Mode**: Dual-layer Ken Burns backdrop crossfade (`#waiting-container-backdrop` / `#waiting-backdrop-alt`), live clock (`#waiting-clock` with 12h/24h support), and `"Continue Watching"` backdrop rotation (`/UserItems/Resume` with PG-13 library fallback).
- **Per-User Receiver Settings & Hosted Companion Page (`/settings.html`)**: Persists per-user receiver preferences in Jellyfin `DisplayPreferences/usersettings?client=tinkernorth-cast` (`src/domain/preferences.ts`), exposes an additive Cast namespace (`urn:x-cast:com.tinkernorth.jellyfin`), and ships a zero-dependency web companion at `https://jellyfin-cast.tinkernorth.com/settings.html` (`src/ui/settingsApp.ts`).

### Changed

- Upgraded Vite 8 production build to a multi-page build (`dist/index.html` + `dist/settings.html`) while keeping **zero runtime npm dependencies** (`dependencies: {}`).
- Expanded Vitest V8 test coverage to **100% statements, 100% branches, 100% functions, and 100% lines** across all **34** runtime modules (19 test files, 178 tests) and expanded Playwright real-Chromium E2E verification to 6 end-to-end scenarios covering both the receiver and the hosted settings companion page.

## [3.1.2] - 2026-12-12

### Fixed

- Prevented mid-stream `Playback/BitrateTest` re-probing when switching movies after the 10-minute cache TTL expires during active playback — reusing the idle-measured bitrate prevents active-stream congestion from artificially under-measuring bandwidth and downscaling 4K streams on subsequent switches.
- Scoped the bitrate cache per Jellyfin server address and guarded in-flight probes against cross-server cache overwrites.

### Changed

- Short-circuited `detectBitrate` once sustained throughput on a 1 MB+ probe meets the device's hardware bitrate ceiling (cutting fast-LAN cold-start probe downloads from 25.5 MB / 6 requests down to 1.5 MB / 2 requests).
- Parallelized `getItem` and bitrate resolution inside `resolvePlaybackForItem` to reduce cold-start latency.

## [3.1.1] - 2026-12-12

### Changed

- Enabled `noUncheckedIndexedAccess`, `noPropertyAccessFromIndexSignature`, `verbatimModuleSyntax`, and `isolatedModules` in `tsconfig.json` and hardened all indexed lookups and index-signature reads across `src/` with zero suppressions and 100% branch coverage preserved.
- Enabled Vite inlining for tiny vector assets (`assetsInlineLimit: 1024`), inlining `check.svg` (182 B), `spinner.svg` (307 B), and `rotten.svg` (833 B) directly into the HTML/CSS bundle to eliminate cold-start asset round-trips on Cast devices.

### Removed

- Removed unread `upNext` (`UpNextPreview` / `buildUpNextPreview`) and `showPlayer` view-model fields computed on every `TIME_UPDATE` tick.
- Removed unnecessary `export` on module-private `resolveNextMediaType`, legacy `crossorigin`/`preload` attributes on `<cast-media-player>`, and the deprecated `@typescript-eslint/prefer-ts-expect-error` rule from `eslint.config.mjs`.

## [3.1.0] - 2026-12-12

### Security

- Hardened CAF `Authorization` header scoping via strict `URL` origin and base-path boundary validation (`isSameServerOrigin` in `src/jellyfin/client.ts`), preventing URL prefix-bypass leaks.
- Hardened CSS `backgroundImage` and `--background-image` assignments with `formatSafeCssUrl` (`src/ui/renderer.ts`), permitting only `http:`/`https:` URLs and escaping quotes/backslashes.

### Added

- Cast `SHUTDOWN` (`cast.framework.system.EventType.SHUTDOWN`) and page `pagehide`/`beforeunload` cleanup dispatching `ShutdownRequested` with `keepalive: true` `reportPlaybackStopped` and `stopActiveEncodings` calls so Jellyfin terminates active transcode sessions immediately when casting disconnects.
- Modular domain reducer split under `src/domain/reducer/` (`helpers.ts`, `playbackCommands.ts`, `playerEvents.ts`, `sessionCommands.ts`) and modular app runtime split under `src/app/` (`playbackResolver.ts`, `overlayResolver.ts`, `castBindings.ts`).
- Full unit test coverage of `src/cast/cafRuntime.ts` (`cafRuntime.test.ts`), `src/cast/capabilityProbe.ts` (`capabilityProbe.test.ts`), `src/app/playbackResolver.ts`, `src/app/overlayResolver.ts`, and `src/app/castBindings.ts`, locking Vitest V8 coverage gates at **100% statements, 100% branches, 100% functions, and 100% lines** across all 24 runtime modules.
- Expanded `scripts/check_no_suppressions.py` to scan `scripts/` (`.py`, `.sh`) and `.github/workflows/` (`.yml`) for `shellcheck disable`, `noqa`, and `type: ignore` in addition to TypeScript/JavaScript/CSS/HTML suppressions.
- Expanded Playwright real-Chromium E2E tests verifying strict origin+base-path auth header scoping, vector spinner asset resolution, and Cast `SHUTDOWN` transcode cleanup.

### Changed

- Replaced the 19.2 kB raster `src/img/spinner.png` with a 307-byte vector `src/img/spinner.svg` (98.4% asset reduction, cutting the packaged release archive nearly in half).
- Added per-field memoized DOM diffing in `src/ui/renderer.ts` so unchanged `TIME_UPDATE` ticks perform zero redundant DOM/style mutations on Cast devices.
- Decoupled the shared device-level bitrate probe (`createBitrateResolver`) from individual movie load `AbortSignal`s so switching movies mid-probe no longer aborts the probe for the incoming movie.

### Fixed

- Forwarded `options.audioStreamIndex` and `options.subtitleStreamIndex` into `openLiveStream` instead of hardcoding `null`.
- Emitted `StopTranscoderPing` alongside `StopActiveEncodings` when superseding an active transcode with DirectPlay.
- Simplified `src/domain/mediaSource.ts` transcode seek math (`canClientSeek: hls`, `playerStartPositionTicks: hls ? requestedStart : 0`), added `Number.isFinite` guards on seek/progress/queue indices, guarded idle subtitle switches, and restored `playing` phase when an empty play resolution arrives during active playback.

## [3.0.1] - 2026-12-12

### Fixed

- Isolated `test_cli_print_notes_requires_tag` in `scripts/check_version_consistency_test.py` from ambient GitHub Actions `GITHUB_REF_*` tag environment variables so tag-triggered `Version consistency` runs pass cleanly.

### Changed

- Replaced the shellcheck suppression in `.github/workflows/release.yml` with a Bash array for prerelease flags.

### Removed

- Removed unused `hasNextQueueItem` helper from `src/domain/queue.ts`.

## [3.0.0] - 2026-12-12

### Added

- Clean-slate finite-state-machine architecture under `src/domain/` (`state.ts`, `reducer.ts`, `queue.ts`, `mediaSource.ts`, `metadata.ts`, `subtitles.ts`, `reporting.ts`, `formatting.ts`, `viewModel.ts`, `deviceProfile.ts`) with strict one-way dependencies and zero circular imports.
- Zero-dependency `fetch`-based Jellyfin client (`src/jellyfin/client.ts`) with `MediaBrowser` `Authorization` headers, native `AbortSignal` cancellation for superseded media loads, UTF-8 safe base64 device IDs, and bounded adaptive bitrate probing.
- Declarative Cast capability probe (`src/cast/capabilityProbe.ts`) with realistic per-device default bitrate ceilings (40 Mbps for 4K, 20 Mbps for 1080p, 1 Mbps for audio-only) while preserving explicit sender `maxBitrate` overrides.
- Header-authenticated CAF `PlaybackConfig` (`manifestRequestHandler`, `segmentRequestHandler`, `captionsRequestHandler`) attaching `Authorization` headers only to requests targeting the authenticated Jellyfin server origin.
- Branded loading/transcode overlay (`#loading-overlay`) displaying backdrop artwork, title, metadata, and spinner during item resolution before the first video frame arrives.
- Optional on-screen playback diagnostics HUD (`ToggleStats` / `#stats-overlay`) and Up-Next queue preview view models.
- Automated zero-suppression gate (`scripts/check_no_suppressions.py`) and `import-x/no-cycle` enforcement across CI, local CI, and git pre-commit hooks.

### Changed

- Removed `@jellyfin/sdk` and its transitive `axios` dependency — production runtime now has **zero** npm dependencies, cutting the compiled bundle from ~220 kB (54 kB gzip) across 336 modules down to ~62 kB (18 kB gzip) across 23 modules.
- Eliminated all `abstract class` static singletons, `window.*` runtime globals, circular imports, dead CSS rules (`.error-container`, `.metascore*`), and all lint/type suppressions across `src/`, `e2e/`, and build configs.
- Replaced deprecated CAF `ControlsSlot.SLOT_1..SLOT_4` with `SLOT_SECONDARY_1`, `SLOT_PRIMARY_1`, `SLOT_PRIMARY_2`, and `SLOT_SECONDARY_2`.
- Removed external Google Fonts `@import` from `src/index.html` and switched the CAF SDK script URL to explicit `https://`, eliminating all third-party font requests on Cast launch.
- Upgraded toolchain to ESLint 10 (`strictTypeChecked` + `eslint-plugin-import-x`), Stylelint 18, Prettier 3.10, Vite 8.4, Vitest 5.1.2, `@types/chromecast-caf-receiver` 7.0.1, and `ES2022` TypeScript target, with raised V8 coverage thresholds (90% statements/lines/functions, 82% branches).

### Removed

- Legacy upstream `src/components/`, `src/helpers.ts`, `src/app.ts`, `src/types/global.d.ts`, and `src/css/jellyfin.css`.

## [2.0.0] - 2026-12-12

### Added

- Single-flight load generation gate (`GenerationGate`) to cancel superseded item loads cleanly during rapid media switching.
- Immutable playback state, playback queue, progress throttling, media source selection, stream building, media metadata, subtitle switching, and UI item formatting modules.
- Pure UI state derivation guaranteeing `<cast-media-player>` stays visible whenever playback is loading, buffering, playing, or paused.
- CAF v3 native message interceptors (`SEEK`, `EDIT_TRACKS_INFO`, `STOP`, `QUEUE_UPDATE`) alongside the isolated legacy `urn:x-cast:com.connectsdk` adapter.
- Comprehensive Vitest unit test suite with enforced V8 coverage thresholds, plus Playwright real-Chromium end-to-end verification.
- Tag-based release pipeline (`.github/workflows/release.yml`) producing version-stamped GitHub Pages deployments, zip archives, SHA-256 checksums, and CycloneDX SBOMs.
- Supply-chain and security automation: pinned GitHub Actions SHAs, CodeQL static analysis, OSV-Scanner, Gitleaks full-history secret scanning, Dependabot, and local CI parity (`scripts/ci-local.sh`).

### Changed

- Reordered MP4/fMP4 HLS and WebM video codec announcements most-capable first (`av1,hevc,h264` and `av1,vp9,vp8`) so Jellyfin prefers modern hardware codecs during transcoding and direct play.
- Switched subtitle switching and media source selection to immutable, pure flows without mutating Jellyfin SDK DTOs in place.
- Migrated all event listeners, timers, and CAF interceptors into an explicit disposable runtime lifecycle.

### Fixed

- Fixed black-screen audio-only playback regression when switching directly from one playing movie to another by removing premature `stop()` calls before load, ignoring stale `INTERRUPTED` `MEDIA_FINISHED` events, and preventing idle screensaver overlays from hiding the player during active loads.
- Fixed null `receiverName` crash triggered by Android Jellyfin senders sending `receiverName: null`.
- Prevented CAF/Shaka from eagerly fetching embedded MKV external subtitle tracks when subtitles are disabled (`loadRequestData.activeTrackIds = []`), avoiding server-side FFmpeg subtitle extraction stalls before video playback begins.
- Stopped orphaned server-side FFmpeg transcode sessions cleanly on stop, movie switch, subtitle/audio reload, and fatal playback errors.
- Eliminated duplicate `reportPlaybackStart`, duplicate `PAUSE` reports, leaked timers/listeners, and double-seeking on server-seeked progressive transcodes.
- Added one-shot transcode fallback on fatal direct-play/direct-stream CAF playback errors.
