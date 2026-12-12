# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.0.0] - 2026-12-12

### Added

- Single-flight load generation gate (`GenerationGate`) to cancel superseded item loads cleanly during rapid media switching.
- Immutable playback state, playback queue, progress throttling, media source selection, stream building, media metadata, subtitle switching, and UI item formatting modules under `src/playback/` and `src/ui/`.
- Pure UI state derivation (`src/ui/viewState.ts`) guaranteeing the active `<cast-media-player>` stays visible whenever playback is loading, buffering, playing, or paused.
- CAF v3 native message interceptors (`SEEK`, `EDIT_TRACKS_INFO`, `STOP`, `QUEUE_UPDATE`) alongside the isolated legacy `urn:x-cast:com.connectsdk` adapter.
- Comprehensive Vitest unit test suite (21 test files, 126 tests) with enforced V8 coverage thresholds, plus Playwright real-Chromium end-to-end verification.
- Tag-based release pipeline (`.github/workflows/release.yml`) producing version-stamped GitHub Pages deployments, zip archives, SHA-256 checksums, and CycloneDX SBOMs.
- Supply-chain and security automation: pinned GitHub Actions SHAs, CodeQL static analysis, OSV-Scanner, Gitleaks full-history secret scanning, Dependabot, and local CI parity (`scripts/ci-local.sh`).

### Changed

- Reordered MP4/fMP4 HLS and WebM video codec announcements most-capable first (`av1,hevc,h264` and `av1,vp9,vp8`) so Jellyfin prefers modern hardware codecs during transcoding and direct play.
- Switched subtitle switching and media source selection to immutable, pure flows without mutating Jellyfin SDK DTOs in place.
- Migrated all event listeners, timers, and CAF interceptors into an explicit disposable `ReceiverRuntime` lifecycle.

### Fixed

- Fixed black-screen audio-only playback regression when switching directly from one playing movie to another by removing premature `stop()` calls before load, ignoring stale `INTERRUPTED` `MEDIA_FINISHED` events, and preventing idle screensaver overlays from hiding the player during active loads.
- Fixed null `receiverName` crash in `JellyfinApi.setServerInfo()` triggered by Android Jellyfin senders sending `receiverName: null`.
- Prevented CAF/Shaka from eagerly fetching embedded MKV external subtitle tracks when subtitles are disabled (`loadRequestData.activeTrackIds = []`), avoiding server-side FFmpeg subtitle extraction stalls before video playback begins.
- Stopped orphaned server-side FFmpeg transcode sessions cleanly on stop, movie switch, subtitle/audio reload, and fatal playback errors.
- Eliminated duplicate `reportPlaybackStart`, duplicate `PAUSE` reports, leaked timers/listeners, and double-seeking on server-seeked progressive transcodes.
- Added one-shot transcode fallback on fatal direct-play/direct-stream CAF playback errors.
