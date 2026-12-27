# ADR 001 · Playback negotiation and ownership

Accepted on 2026-12-27 for v4.8.0.

## Context

A Cast receiver can outlive a movie, its sender and even a Jellyfin connection. A device might support HEVC at 4K30 and AVC at 1080p60. A single resolution or frame rate would describe neither decoder accurately. A decoder error during one movie adds a second constraint with a much shorter lifetime.

Two experiments exposed independent failure modes.

- With a generated 4K HEVC title, Jellyfin 12.4.0 selected a 1920 × 1080 AVC variant when offered a single combined HEVC and AVC fMP4 profile. Separate profiles preserved 3840 × 2160 HEVC. The split shipped in v4.7.1 and remains part of the wire contract.
- In the built v4.7.1 receiver, a simulated decoder error followed by Next Track, Play Now or prefetched autoplay carried the first title’s AVC fallback into the second. A network failure during the fallback lost the source, downgrade and 43-second position. Fresh autoplay took a different path.

## Decision

Keep the immutable receiver reducer and the injected Cast and Jellyfin adapters. The reducer owns selection, recovery and permission to reuse a result. Pure functions derive the effective constraints. The application runs cancellable work. Only Jellyfin selects the delivered stream.

| Input              | Owner and lifetime                       | Rule                                                                                                                                                                                                                           |
| ------------------ | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Decoder evidence   | Cast adapter, refreshed at CAF readiness | Keep container, codec, profile, resolution and frame rate together. A successful probe at one tier grants no extra capability to another codec.                                                                                |
| Preferences        | Authenticated server and TV identity     | Apply global settings and named-TV overrides. Ignore superseded reads. A missing TV name on a later command preserves the known identity. Bound the entire wait for replacement reads.                                         |
| Bitrate            | Current sender and saved settings        | Use the lower of two explicit ceilings, either one alone, or automatic measurement. Keep an active sender’s constraint through a token refresh. A different sender or server, or a new token after stop, starts independently. |
| Active request     | Current selection and load generation    | A fresh selection starts clean even if the item ID repeats. A same-item retry preserves the requested source, tracks, start ticks and decoder restrictions. Release closed live stream handles. Reject superseded completions. |
| Prepared next item | Queue and playback context revision      | Resolve with receiver preferences and the intended playback speed. Cancel stale work. Check the revision on arrival and again with the selected item at handoff. Ordinary cosmetic settings do not invalidate playback.        |

[Playback policy](../src/domain/playbackPlan.ts) derives the constraints applied to the [device profile](../src/domain/deviceProfile.ts). [Recovery](../src/domain/reducer/playerRecoveryEvents.ts) can restrict the active attempt only. Both [prefetch](../src/domain/reducer/prefetch.ts) and server capability reports use the fresh-item policy. A monotonic revision includes selection, queue, sender, authentication, effective profile, speed and repeat changes. It keeps credentials out of cache keys. At a server switch, stop reporting and release encoders and tuners using the old connection before binding the new one.

## TinkerNorth precedents

- [Dish Chromecast’s receiver reducer](https://github.com/TinkerNorth/dish-chromecast/blob/979ee202dcd0dc7e8a721f744f10e20972f7d383/src/domain/receiverReducer.ts) returns effects as data. This lets a test replay a complete transition without a Cast device.
- [Dish Android’s coordinator and session model](https://github.com/TinkerNorth/dish-android/blob/42a36e85d81a1799e44388ed8cf6055f1245e809/docs/ARCHITECTURE.md) separates orchestration from derived state and associates work with its owning session. Here a generation owns a load and a revision owns speculative work.
- [Satellite’s ports and adapters](https://github.com/TinkerNorth/satellite/blob/3589234c75ffed2c9162320f12ef36ec2b632159/docs/ARCHITECTURE.md) keep transport details outside policy and verify behavior at the real adapter boundary. The counterpart here is a disposable Jellyfin server and a decoded segment.
- [Parchment’s layout pipeline](https://github.com/TinkerNorth/parchment/blob/13ac561fe3cf41cc605478afde0f5f44573e2b6e/docs/ARCHITECTURE.md) derives dependent views from committed state. The receiver similarly computes its profile from the current state without keeping a second mutable settings store.

## Consequences and verification

A receiver-wide fallback would make future titles depend on playback history. Disabling prefetch would remove gapless handoff while leaving explicit queue changes and retry behavior unresolved. A second player state machine would duplicate the authority to accept or discard a result. The revision costs one integer and occasionally repeats a background request. Any new negotiation input must have an owner, an invalidation rule and a transition test.

- [Reducer tests](../src/domain/__tests__/reducer.playbackPlan.test.ts) cover stale arrivals, cache reuse, credential boundaries and retry continuity.
- [Browser tests](../e2e/playbackPlanning.spec.ts) compare outgoing requests from the production bundle through manual and automatic transitions, with controlled errors and delayed responses.
- [Server checks](../scripts/jellyfin/contract.test.ts) validate the negotiated URL, advertised HLS variant and first decoded segment independently. Run `sh scripts/jellyfin-contract.sh` with Docker after `npm ci`. The digest-pinned container has no external network, host mounts or published ports. Both CI and the release workflow require this check.
- Hardware validation checks the running receiver version, playback progression and Jellyfin’s active encoder telemetry. A profile ceiling, source dimensions or the simulated player’s stats alone cannot establish delivered resolution. A widescreen 3840 × 1606 video uses the full source width without padding it to 2160 lines.
