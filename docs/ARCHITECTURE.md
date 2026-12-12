# Architecture

This document describes the module boundaries, state invariants, and verification layers of the TinkerNorth Jellyfin Cast Web Receiver.

## High-Level Design

The receiver separates side-effectful Google Cast / Jellyfin I/O from pure, immutable decision logic:

```mermaid
flowchart TD
    S["Cast Senders (Jellyfin Web / Android / Native Cast)"] --> Legacy["src/cast/legacyConnectSdkAdapter.ts"]
    S --> Native["src/cast/cafInterceptors.ts"]
    Legacy --> Cmd["src/components/commandHandler.ts"]
    Cmd --> Ctrl["src/components/maincontroller.ts"]
    Native --> Ctrl
    Ctrl --> PM["src/components/playbackManager.ts"]
    Ctrl --> DM["src/components/documentManager.ts"]
    PM --> Playback["src/playback/* (Pure & Immutable)"]
    DM --> UI["src/ui/* (Pure & Immutable)"]
    PM --> API["src/components/jellyfinApi.ts & jellyfinActions.ts"]
    PM --> Profile["src/components/deviceprofileBuilder.ts & codecSupportHelper.ts"]
    PM --> CAF["CAF PlayerManager & <cast-media-player>"]
```

## Layer Responsibilities

### 1. Cast Transport Layer (`src/cast/`)

- **`legacyConnectSdkAdapter.ts`**: Isolates the `urn:x-cast:com.connectsdk` custom namespace used by Jellyfin Web and Android senders. Safely parses both object payloads (Android) and JSON strings (Chromium), handles `receiverName: null`, applies `maxBitrate` and `subtitleAppearance`, triggers once-per-server capability reporting, and forwards validated commands to `CommandHandler`.
- **`cafInterceptors.ts`**: Registers CAF v3 `PlayerManager` message interceptors for native Cast controls (`SEEK`, `EDIT_TRACKS_INFO`, `STOP`, `QUEUE_UPDATE`), returning an explicit cleanup function invoked on runtime disposal.

### 2. Pure Domain Modules (`src/playback/` & `src/ui/`)

All domain transitions follow an immutable, pure-function design with zero hidden DOM or CAF globals:

- **`generationGate.ts`**: Monotonically increasing single-flight token generator. Starting a new media load invalidates all earlier async fetches so stale responses are discarded before touching the player.
- **`playbackSession.ts`**: Frozen `PlaybackSession` snapshots, `withPlaybackSession()` patch updates, and server-seek-aware `computePositionTicks()`.
- **`playbackQueue.ts`**: Frozen `PlaybackQueue` operations (`createQueue`, `enqueueItems`, `advanceQueue`, `retreatQueue`, `getNextQueueItem`) honoring `RepeatNone`, `RepeatOne`, and `RepeatAll`.
- **`mediaSourceSelection.ts`**: Non-mutating `selectOptimalMediaSource()`, `isDirectPlayEligible()`, subtitle font scale and `TextTrackStyle` derivation, and reporting payload builders (`buildReportingParams`, `buildSenderReportingData`).
- **`streamBuilder.ts`**: Pure `buildStreamInfo()` (DirectPlay, DirectStream, HLS fMP4/TS, progressive transcode), `buildExternalSubtitleTracks()`, and `resolveInitialActiveTrackIds()` (returns `[]` when subtitles are off so CAF/Shaka never eagerly fetches embedded MKV subtitle streams).
- **`mediaMetadata.ts`**: Pure CAF `MediaMetadata` and `MediaInformation` builders for Movies, Episodes, MusicTracks, and Photos.
- **`subtitleSwitch.ts`**: Pure decision engine distinguishing in-place external text-track toggles (`activate-text-track`, `disable-text-track`), stream reloads for burned-in `Encode` subtitles (`reload-stream`), and `noop`.
- **`progressThrottle.ts`**: Pure time-window evaluator throttling sender broadcasts (1s) and server progress posts (5s).
- **`viewState.ts`**: Pure UI visibility derivation (`deriveReceiverViewState()`) enforcing that `<cast-media-player>` is visible whenever `isLoading` is true or CAF `PlayerState` is `PLAYING`, `PAUSED`, or `BUFFERING`.
- **`itemFormatting.ts`**: Pure URL resolution, display title formatting, runtime formatting, metadata badge derivation, played badges, progress bar state, and critic verdict mapping.

### 3. Stateful Orchestrators (`src/components/`)

- **`maincontroller.ts`**: Exports `startReceiver(context): ReceiverRuntime` returning a deterministic `dispose()` handle that tears down every CAF listener, interceptor, custom message listener, and `beforeunload` hook. Handles one-shot forced-transcode fallback on fatal direct-play/direct-stream errors, deduplicated `reportPlaybackStart` / `PAUSE` reporting, and guarded `MEDIA_FINISHED` handling.
- **`playbackManager.ts`**: Coordinates `GenerationGate`, immutable `PlaybackQueue`, and immutable `PlaybackSession`, ensuring previous transcoding sessions are explicitly stopped via `stopActiveEncodings()` on stop, item switch, or stream reload.
- **`documentManager.ts`**: Applies `deriveReceiverViewState()` and formatted metadata from `src/ui/itemFormatting.ts` to the receiver DOM and manages backdrop rotation timers cleanly.
- **`deviceprofileBuilder.ts` & `codecSupportHelper.ts`**: Probes Cast hardware via `canDisplayType()` and `getDeviceCapabilities()` to build an accurate Jellyfin `DeviceProfile`, announcing video codecs and profiles most-capable first (`av1,hevc,h264` for MP4/fMP4 HLS, `av1,vp9,vp8` for WebM) and restricting fMP4 HLS audio to MSE-safe `aac`.

## Key Runtime Invariants

1. **No black-screen audio-only transitions**: Switching from Movie A to Movie B never calls `playerManager.stop()` before loading Movie B, suppresses stale `INTERRUPTED` `MEDIA_FINISHED` events, and keeps the player surface visible throughout `isLoading === true`.
2. **No leaked transcodes**: Every transition away from a `Transcode` session (`Stop`, movie switch, audio/subtitle reload, fatal error) calls Jellyfin's `stopEncodingProcess` for the previous `playSessionId`.
3. **No eager MKV subtitle stalls**: External subtitle tracks remain registered on `MediaInformation.tracks` so users can toggle them mid-playback without reloading, while `loadRequestData.activeTrackIds` stays `[]` unless a subtitle stream is explicitly active.
4. **No DTO mutation**: `selectOptimalMediaSource()` clones and normalizes candidate `MediaSourceInfo` objects instead of mutating SDK responses in place.

## Verification Pyramid

1. **Pure unit tests (`src/playback/__tests__/`, `src/ui/__tests__/`, `src/components/__tests__/`)**: Fast, deterministic tests exercising every flow and branch with enforced Vitest V8 coverage thresholds (`vitest.config.ts`).
2. **Integration tests (`src/__tests__/`, `src/cast/__tests__/`)**: Drive the full receiver lifecycle using an in-memory CAF harness (`src/test/castTestHarness.ts`) and Happy DOM across movie switching, out-of-order async cancellation, subtitle toggles, error recovery, and CAF interceptors.
3. **Real-browser E2E tests (`e2e/receiver.spec.ts`)**: Serve the compiled production `dist/` bundle to headless Chromium via Playwright with a mock Jellyfin HTTP server and CAF runtime, verifying real DOM visibility, asset loading, movie switching, and error handling.
