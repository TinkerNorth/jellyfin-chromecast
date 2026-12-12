# Architecture

This document describes the module boundaries, state invariants, and verification layers of the TinkerNorth Jellyfin Cast Web Receiver (`v3.x`).

## High-Level Design

The receiver enforces a strict one-way dependency graph (**zero circular imports**, **zero `window.*` globals**, **zero static singletons**, and **zero runtime npm dependencies**):

```mermaid
flowchart TD
    Main["src/main.ts (DI Composition Root)"] --> App["src/app/receiver.ts & itemResolution.ts"]
    App --> Domain["src/domain/* (Pure Immutable FSM & Rules)"]
    App --> Jellyfin["src/jellyfin/client.ts (Zero-Dep fetch + AbortSignal)"]
    App --> Cast["src/cast/* (CAF v3 Runtime, ConnectSDK Adapter, Capability Probe)"]
    App --> UI["src/ui/renderer.ts (Pure ViewModel -> DOM)"]
    Domain --> Types["src/jellyfin/types.ts"]
    Cast --> Domain
    UI --> Domain
```

## Directory Layout

```text
src/
├── main.ts                  # Composition root wiring CAF runtime, DOM renderer, and receiver
├── app/
│   ├── receiver.ts          # DI runtime: pure FSM dispatch, AbortController effect runner, timers
│   └── itemResolution.ts    # Playlist, artist, genre, folder, shuffle, and smart episode queries
├── domain/                  # 100% pure, frozen, zero-DOM / zero-CAF / zero-network modules
│   ├── state.ts             # ReceiverState, ReceiverEvent, ReceiverEffect, and ViewModel types
│   ├── reducer.ts           # Pure (state, event, nowMs) -> { state, effects } FSM reducer
│   ├── queue.ts             # Immutable playback queue + RepeatMode transitions
│   ├── mediaSource.ts       # Non-mutating source selection, stream URLs, and VTT track specs
│   ├── metadata.ts          # Pure MediaMetadata and MediaLoadSpec builders
│   ├── subtitles.ts         # In-place vs burned-in subtitle switch policy and TextTrackStyle
│   ├── reporting.ts         # PlaybackSession, server-seek tick math, reporting & throttle windows
│   ├── formatting.ts        # Display titles, runtimes, artwork URLs, stats HUD, Up-Next preview
│   ├── viewModel.ts         # Pure ReceiverState -> ReceiverViewModel projection
│   └── deviceProfile.ts     # Pure DeviceCapabilitiesSnapshot -> Jellyfin DeviceProfile builder
├── jellyfin/
│   ├── client.ts            # Zero-dependency fetch client with MediaBrowser auth & AbortSignal
│   └── types.ts             # Readonly Jellyfin REST DTO definitions
├── cast/
│   ├── types.ts             # Strict CastRuntimePort interfaces (DI boundary)
│   ├── cafRuntime.ts        # Live Google Cast CAF v3 runtime + header-authenticated PlaybackConfig
│   ├── capabilityProbe.ts   # Declarative codec tables, DoVi/HDR probes, device bitrate ceilings
│   └── connectSdkAdapter.ts # Thin urn:x-cast:com.connectsdk parser & event translator
├── ui/
│   └── renderer.ts          # Pure ViewModel -> DOM projector with abortable image preloading
├── css/
│   └── receiver.css         # System-UI typography, loading HUD, stats HUD, and state visibility
├── img/                     # Static Jellyfin icons and Cast spinner/watermark assets
├── public/                  # Static files copied verbatim to dist/ (CNAME, favicon.ico)
└── index.html               # Explicit https:// CAF SDK script, zero external font imports
```

## Key Runtime Invariants

1. **Single-flight cancellation with true HTTP abort**: Every `PlayNow`, `Shuffle`, `InstantMix`, track skip, or stream reload increments `loadGeneration` and aborts the previous `AbortController`, immediately cancelling superseded `fetch()` calls and discarding late events.
2. **No black-screen audio-only transitions**: Switching from Movie A to Movie B never calls `stop()` before loading Movie B, suppresses stale `INTERRUPTED` `MEDIA_FINISHED` callbacks, shows the branded loading HUD (`#loading-overlay`) while resolving, and keeps `<cast-media-player>` visible through loading, buffering, playing, and paused phases.
3. **No leaked transcodes**: Leaving any `Transcode` session (movie switch, stop, audio/subtitle reload, fatal error) explicitly invokes `DELETE /Videos/ActiveEncodings` for the superseded `playSessionId` and clears keepalive timers.
4. **No eager MKV subtitle stalls**: External VTT tracks are registered upfront on `MediaInformation.tracks` for instant mid-playback toggling, while `LoadRequestData.activeTrackIds` remains `[]` when subtitles are off so CAF/Shaka never triggers full-file server subtitle extraction at startup.
5. **Origin-scoped auth headers & zero third-party leaks**: CAF `manifestRequestHandler`, `segmentRequestHandler`, and `captionsRequestHandler` attach the `Authorization: MediaBrowser` header only to requests targeting the authenticated Jellyfin server origin, and the receiver makes zero external font or telemetry requests.
6. **Zero suppressions & zero circular imports**: Enforced in CI via `import-x/no-cycle`, `eslint --max-warnings=0` (`strictTypeChecked`), `stylelint`, `tsc --noEmit`, and `scripts/check_no_suppressions.py`.

## Verification Pyramid

1. **Pure unit tests (`src/domain/__tests__/`, `src/jellyfin/__tests__/`, `src/cast/__tests__/`, `src/ui/__tests__/`)**: Fast, deterministic tests exercising every state transition, codec table, profile rule, and edge case with enforced Vitest V8 coverage thresholds (≥90% statements/lines/functions, ≥82% branches).
2. **DI integration tests (`src/app/__tests__/`)**: Exercise the full receiver runtime using the strongly typed `FakeCastRuntime` (`src/test/fakeCastRuntime.ts`), Happy DOM, and mock `fetch`, proving real `AbortSignal` cancellation, movie switching, live streams, subtitle/audio reloads, error fallback, and leak-free `dispose()`.
3. **Real-Chromium E2E tests (`e2e/receiver.spec.ts`)**: Serve the compiled `dist/` bundle to headless Chromium via Playwright with a mock Jellyfin HTTP server and CAF runtime stub, verifying zero external network requests, `MediaBrowser` auth headers, `elementFromPoint` player visibility, subtitle toggling, stats HUD, XSS-safe details rendering, and rapid switch cancellation.
