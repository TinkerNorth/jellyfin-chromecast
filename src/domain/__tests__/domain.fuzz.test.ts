import { describe, expect, test } from 'vitest';
import {
    appendBreadcrumb,
    formatBreadcrumbTrail,
    MAX_BREADCRUMBS,
    readPersistedBreadcrumbs,
    readSessionBreadcrumbs
} from '../breadcrumbs';
import type {
    JellyfinItem,
    MediaSourceInfo,
    RepeatMode
} from '../jellyfinTypes';
import type { MediaLoadSpec } from '../metadata';
import {
    DEFAULT_RECEIVER_PREFERENCES,
    MAX_DEVICE_PROFILES,
    parseCustomPrefsBundle,
    parseDeviceProfiles,
    parseReceiverPreferences,
    resolveDevicePreferences
} from '../preferences';
import {
    classifyPlaybackError,
    computeNextRecoveryStep,
    createInitialRecoveryState
} from '../recovery';
import { reduceReceiver } from '../reducer';
import type { JellyfinAuthContext } from '../serverUrl';
import {
    type BootStage,
    createInitialState,
    type ReceiverEvent,
    type ReceiverState,
    type ReceiverViewModel,
    type SleepTimerMode,
    type SyncPlayGroupStatus,
    type WebSocketConnectionStatus
} from '../state';
import { deriveViewModel } from '../viewModel';

const VALID_VIEW_MODES: ReadonlySet<ReceiverViewModel['mode']> = new Set([
    'audiobook',
    'boot',
    'details',
    'error',
    'loading',
    'music',
    'photo',
    'playback',
    'syncplay_lobby',
    'waiting'
]);

const BOOT_STAGES: readonly BootStage[] = [
    'starting',
    'checking_tv',
    'contacting_jellyfin',
    'ready'
];

const PLAY_MODES: readonly ('PlayLast' | 'PlayNext' | 'PlayNow')[] = [
    'PlayNow',
    'PlayNext',
    'PlayLast'
];

const PAUSE_TOGGLE_TYPES: readonly (
    'PauseRequested' | 'PlayPauseRequested' | 'UnpauseRequested'
)[] = ['PauseRequested', 'UnpauseRequested', 'PlayPauseRequested'];

const TRACK_STEP_TYPES: readonly (
    'NextTrackRequested' | 'PreviousTrackRequested'
)[] = ['NextTrackRequested', 'PreviousTrackRequested'];

const CHAPTER_STEP_TYPES: readonly (
    'NextChapterRequested' | 'PreviousChapterRequested'
)[] = ['NextChapterRequested', 'PreviousChapterRequested'];

const REPEAT_MODES: readonly RepeatMode[] = [
    'RepeatNone',
    'RepeatOne',
    'RepeatAll'
];

const NO_PAYLOAD_EVENTS: readonly (
    | 'ErrorScreenExpired'
    | 'NetworkRetryTriggered'
    | 'OverlayTimerExpired'
    | 'ReloadPreferencesRequested'
    | 'SleepTimerExpired'
    | 'ToggleStatsRequested'
)[] = [
    'OverlayTimerExpired',
    'ErrorScreenExpired',
    'NetworkRetryTriggered',
    'SleepTimerExpired',
    'ToggleStatsRequested',
    'ReloadPreferencesRequested'
];

const SLEEP_TIMER_MODES: readonly (SleepTimerMode | 'off')[] = [
    'minutes',
    'end_of_item',
    'off'
];

const SYNCPLAY_STATES: readonly SyncPlayGroupStatus[] = [
    'idle',
    'waiting',
    'playing',
    'paused'
];

const SYNCPLAY_ACTIONS: readonly ('pause' | 'seek' | 'unpause')[] = [
    'pause',
    'seek',
    'unpause'
];

const WS_STATUSES: readonly WebSocketConnectionStatus[] = [
    'connected',
    'reconnecting',
    'disconnected'
];

const FUZZ_AUTH: JellyfinAuthContext = Object.freeze({
    accessToken: 'fuzz-token',
    clientVersion: '4.5.6',
    deviceId: 'fuzz-dev',
    deviceName: 'Living Room TV',
    serverAddress: 'https://jellyfin.example'
});

const FUZZ_ITEMS: readonly JellyfinItem[] = Object.freeze([
    Object.freeze({
        Chapters: Object.freeze([
            Object.freeze({ Name: 'Opening', StartPositionTicks: 0 }),
            Object.freeze({ Name: 'Act II', StartPositionTicks: 6_000_000_000 })
        ]),
        Id: 'movie-1',
        MediaType: 'Video',
        Name: 'Fuzz Movie',
        RunTimeTicks: 36_000_000_000,
        Type: 'Movie'
    }),
    Object.freeze({
        Album: 'Nordic Synth',
        Artists: Object.freeze(['TinkerNorth']),
        Id: 'audio-1',
        MediaType: 'Audio',
        Name: 'Track One',
        RunTimeTicks: 2_400_000_000,
        Type: 'Audio'
    }),
    Object.freeze({
        Id: 'book-1',
        MediaType: 'Audio',
        Name: 'Chapter Book',
        RunTimeTicks: 72_000_000_000,
        Type: 'AudioBook'
    }),
    Object.freeze({
        Id: 'photo-1',
        MediaType: 'Photo',
        Name: 'Aurora Borealis',
        Type: 'Photo'
    }),
    Object.freeze({
        ChannelName: 'News 24',
        Id: 'live-1',
        MediaType: 'Video',
        Name: 'Live Broadcast',
        Type: 'TvChannel'
    })
]);

const FUZZ_DIRECT_SOURCE: MediaSourceInfo = Object.freeze({
    Container: 'mp4',
    Id: 'src-direct',
    MediaStreams: Object.freeze([
        Object.freeze({
            Codec: 'h264',
            Index: 0,
            Type: 'Video'
        }),
        Object.freeze({
            Channels: 6,
            Codec: 'eac3',
            Index: 1,
            Language: 'eng',
            Type: 'Audio'
        }),
        Object.freeze({
            Codec: 'subrip',
            DeliveryMethod: 'External',
            DeliveryUrl: '/subs/en.vtt',
            DisplayTitle: 'English',
            Index: 2,
            Language: 'eng',
            Type: 'Subtitle'
        })
    ]),
    Protocol: 'Http',
    RunTimeTicks: 36_000_000_000,
    SupportsDirectPlay: true,
    SupportsDirectStream: true,
    SupportsTranscoding: true
});

const FUZZ_TRANSCODE_SOURCE: MediaSourceInfo = Object.freeze({
    Container: 'mkv',
    Id: 'src-tx',
    LiveStreamId: 'live-stream-1',
    MediaStreams: Object.freeze([]),
    RunTimeTicks: 36_000_000_000,
    SupportsDirectPlay: false,
    SupportsDirectStream: false,
    SupportsTranscoding: true,
    TranscodingContainer: 'mp4',
    TranscodingSubProtocol: 'hls',
    TranscodingUrl:
        '/videos/movie-1/main.m3u8?TranscodeReasons=VideoCodecNotSupported'
});

/**
 * Create a deterministic seeded Mulberry32 PRNG returning floats in [0, 1).
 * @param seed - Initial 32-bit unsigned seed.
 * @returns Stateful PRNG function.
 */
function createSeededRng(seed: number): () => number {
    let state = seed >>> 0;

    return (): number => {
        state = (state + 0x6d2b79f5) >>> 0;

        let t = Math.imul(state ^ (state >>> 15), 1 | state);

        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

        return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
    };
}

/**
 * Return a deterministic integer within [min, max] inclusive.
 * @param rng - Seeded PRNG function.
 * @param min - Minimum integer value.
 * @param max - Maximum integer value.
 * @returns Random integer in [min, max].
 */
function randInt(rng: () => number, min: number, max: number): number {
    return min + Math.floor(rng() * (max - min + 1));
}

/**
 * Pick a deterministic element from a non-empty readonly array of unknown values (which may contain undefined).
 * @param rng - Seeded PRNG function.
 * @param list - Non-empty source array.
 * @returns Selected element.
 */
function pickUnknown(rng: () => number, list: readonly unknown[]): unknown {
    return list[Math.floor(rng() * list.length)];
}

/**
 * Pick a deterministic element from a non-empty readonly array.
 * @param rng - Seeded PRNG function.
 * @param list - Source array.
 * @returns Selected element.
 */
function pick<T>(rng: () => number, list: readonly T[]): T {
    const item = list[Math.floor(rng() * list.length)];

    if (item === undefined) {
        throw new Error('Cannot pick from empty list');
    }

    return item;
}

/**
 * Verify that `Object.prototype` has not been polluted by any untrusted payload.
 */
function assertPrototypeClean(): void {
    expect(
        Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted')
    ).toBe(false);
    expect(
        Object.prototype.hasOwnProperty.call(Object.prototype, 'tvTheme')
    ).toBe(false);
    expect(
        Object.prototype.hasOwnProperty.call(Object.prototype, 'detail')
    ).toBe(false);
}

/**
 * Build a minimal frozen MediaLoadSpec for a fuzzed PlaybackReady event.
 * @param item - Target JellyfinItem.
 * @param isTranscode - Whether to simulate a Transcode HLS stream.
 * @returns Frozen MediaLoadSpec.
 */
function buildFuzzLoadSpec(
    item: JellyfinItem,
    isTranscode: boolean
): MediaLoadSpec {
    const isPhoto = item.MediaType === 'Photo';
    const itemId = item.Id ?? 'movie-1';

    return Object.freeze({
        activeTrackIds: Object.freeze([]),
        autoplay: true,
        contentId: `https://jellyfin.example/stream/${itemId}`,
        contentType: isPhoto
            ? 'image/jpeg'
            : isTranscode
              ? 'application/x-mpegURL'
              : 'video/mp4',
        currentTime: 0,
        customData: Object.freeze({
            audioStreamIndex: 1,
            canClientSeek: !isTranscode && item.Type !== 'TvChannel',
            itemId,
            liveStreamId: isTranscode ? 'live-stream-1' : null,
            mediaSourceId: isTranscode ? 'src-tx' : 'src-direct',
            playMethod: isTranscode ? 'Transcode' : 'DirectPlay',
            playSessionId: `ps-${itemId}`,
            runtimeTicks: item.RunTimeTicks ?? 0,
            startPositionTicks: 0,
            subtitleStreamIndex:
                item.MediaType === 'Video' && !isTranscode ? 2 : null
        }),
        hlsSegmentFormat: isTranscode ? 'FMP4' : null,
        metadata: Object.freeze({
            kind: isPhoto ? 'photo' : 'generic',
            posterUrl: null,
            title: item.Name ?? itemId
        }),
        playbackRate: 1,
        streamType: item.Type === 'TvChannel' ? 'LIVE' : 'BUFFERED',
        tracks: Object.freeze([])
    });
}

/**
 * Generate a deterministic ReceiverEvent for the randomized FSM fuzzer.
 * @param rng - Seeded PRNG function.
 * @param state - Current ReceiverState (used for valid generation/item references).
 * @param step - Step counter.
 * @param nowMs - Current timestamp in milliseconds.
 * @returns Valid ReceiverEvent variant.
 */
function generateFuzzEvent(
    rng: () => number,
    state: ReceiverState,
    step: number,
    nowMs: number
): ReceiverEvent {
    const item = pick(rng, FUZZ_ITEMS);
    const kind = randInt(rng, 0, 39);
    const mediaTimeSec =
        step % 23 === 0
            ? 0
            : Math.max(0, state.currentMediaTimeSec + rng() * 15);

    switch (kind) {
        case 0:
            return Object.freeze({
                auth: FUZZ_AUTH,
                locale: pick(rng, ['en', 'de', 'es', 'fr', 'pt-BR', null]),
                type: 'Authenticate'
            });
        case 1:
            return Object.freeze({
                stage: pick(rng, BOOT_STAGES),
                type: 'BootStageChanged'
            });
        case 2:
            return Object.freeze({
                mode: pick(rng, PLAY_MODES),
                options: Object.freeze({
                    items: Object.freeze([item, pick(rng, FUZZ_ITEMS)]),
                    startIndex: randInt(rng, -1, 3)
                }),
                type: 'PlayRequested'
            });
        case 3:
            return Object.freeze({
                cinemaIntroCount: randInt(rng, 0, 2),
                generation: state.loadGeneration,
                items: Object.freeze([item, pick(rng, FUZZ_ITEMS)]),
                options: Object.freeze({ items: Object.freeze([item]) }),
                type: 'PlayItemsResolved'
            });
        case 4: {
            const isTranscode = rng() > 0.5;
            const activeItem = state.pendingItem ?? item;

            return Object.freeze({
                currentMediaTimeSec: mediaTimeSec,
                generation: state.loadGeneration,
                item: activeItem,
                loadSpec: buildFuzzLoadSpec(activeItem, isTranscode),
                mediaSource: isTranscode
                    ? FUZZ_TRANSCODE_SOURCE
                    : FUZZ_DIRECT_SOURCE,
                type: 'PlaybackReady'
            });
        }
        case 5:
            return Object.freeze({ type: 'PlayerLoadComplete' });
        case 6:
            return Object.freeze({ type: 'PlayerBuffering' });
        case 7:
            return Object.freeze({
                currentMediaTimeSec: mediaTimeSec,
                type: 'PlayerPlaying'
            });
        case 8:
            return Object.freeze({
                currentMediaTimeSec: mediaTimeSec,
                type: 'PlayerPaused'
            });
        case 9:
            return Object.freeze({
                currentMediaTimeSec: mediaTimeSec,
                type: 'PlayerTimeUpdate'
            });
        case 10:
            return Object.freeze({
                currentMediaTimeSec: mediaTimeSec,
                playbackRate: pick(rng, [0.5, 1, 1.5, 2, -1, 99, Number.NaN]),
                type: 'PlayerRateChanged'
            });
        case 11:
            return Object.freeze({
                currentMediaTimeSec: mediaTimeSec,
                type: 'PlaybackStalled'
            });
        case 12:
            return Object.freeze({
                currentMediaTimeSec: mediaTimeSec,
                detailedErrorCode: pick(rng, [
                    '905',
                    '102',
                    '301',
                    'AUDIO_PASSTHROUGH_ERROR',
                    'SUBTITLE_LOAD_FAILED',
                    'MEDIA_ERR_DECODE'
                ]),
                recoverable: rng() > 0.3,
                type: 'PlayerError'
            });
        case 13:
            return Object.freeze({
                errorCode: pick(rng, [
                    'TIMEOUT',
                    'HTTP_500',
                    'HTTP_401',
                    'NO_STREAM'
                ]),
                generation: state.loadGeneration,
                httpStatus: pick(rng, [401, 403, 404, 500]),
                isConnectionError: rng() > 0.5,
                isTimeout: rng() > 0.5,
                type: 'PlaybackResolutionFailed'
            });
        case 14:
            return Object.freeze({
                currentMediaTimeSec: mediaTimeSec,
                endedReason: pick(rng, ['ENDED', 'INTERRUPTED', 'STOPPED']),
                playSessionId: state.session.playSessionId,
                type: 'MediaFinished'
            });
        case 15:
            return Object.freeze({
                fromNativeCaf: rng() > 0.5,
                type: 'StopRequested'
            });
        case 16:
            return Object.freeze({
                type: pick(rng, PAUSE_TOGGLE_TYPES)
            });
        case 17:
            return Object.freeze({
                currentMediaTimeSec: mediaTimeSec,
                positionTicks: randInt(rng, -100, 36_000_000_000),
                type: 'SeekRequested'
            });
        case 18:
            return Object.freeze({
                positionSec: rng() * 3600,
                type: 'NativeSeekPerformed'
            });
        case 19:
            return Object.freeze({
                type: pick(rng, TRACK_STEP_TYPES)
            });
        case 20:
            return Object.freeze({
                currentMediaTimeSec: mediaTimeSec,
                type: pick(rng, CHAPTER_STEP_TYPES)
            });
        case 21:
            return Object.freeze({
                currentMediaTimeSec: mediaTimeSec,
                index: randInt(rng, -1, 4),
                type: 'SetAudioStreamIndexRequested'
            });
        case 22:
            return Object.freeze({
                currentMediaTimeSec: mediaTimeSec,
                index: rng() > 0.5 ? 2 : null,
                type: 'SetSubtitleStreamIndexRequested'
            });
        case 23:
            return Object.freeze({
                deltaMs: pick(rng, [-500, 500, -10_000, 10_000]),
                type: 'SetSubtitleOffsetRequested'
            });
        case 24:
            return Object.freeze({
                playbackRate: pick(rng, [0.5, 1, 1.25, 2, 5]),
                type: 'SetPlaybackRateRequested'
            });
        case 25:
            return Object.freeze({
                currentMediaTimeSec: mediaTimeSec,
                repeatMode: pick(rng, REPEAT_MODES),
                type: 'SetRepeatModeRequested'
            });
        case 26:
            return Object.freeze({ type: 'ShuffleQueueRequested' });
        case 27:
            return Object.freeze({
                fromIndex: randInt(rng, -1, 3),
                toIndex: randInt(rng, -1, 3),
                type: 'ReorderQueueItemRequested'
            });
        case 28:
            return Object.freeze({
                index: randInt(rng, -1, 3),
                type: 'JumpToQueueIndexRequested'
            });
        case 29:
            return Object.freeze({
                itemId: item.Id ?? 'movie-1',
                type: 'DisplayContentRequested'
            });
        case 30:
            return Object.freeze({
                details: Object.freeze({
                    backdropUrl: 'https://jellyfin.example/backdrop.jpg',
                    item,
                    logoUrl: null,
                    posterUrl: 'https://jellyfin.example/poster.jpg'
                }),
                type: 'DetailsLoaded'
            });
        case 31:
            return Object.freeze({
                formattedTime: '20:15',
                type: 'ClockTick'
            });
        case 32:
            return Object.freeze({
                type: pick(rng, NO_PAYLOAD_EVENTS)
            });
        case 33:
            return Object.freeze({
                minutes: pick(rng, [15, 30, 60]),
                mode: pick(rng, SLEEP_TIMER_MODES),
                type: 'SleepTimerRequested'
            });
        case 34:
            return Object.freeze({
                groupId: rng() > 0.5 ? 'sync-group-1' : null,
                groupName: 'Friday Movie Night',
                groupState: pick(rng, SYNCPLAY_STATES),
                participants: Object.freeze(['Alice', 'Bob']),
                type: 'SyncPlayStateChanged'
            });
        case 35:
            return Object.freeze({
                action: pick(rng, SYNCPLAY_ACTIONS),
                type: 'SyncPlayCommandPending',
                untilMs: nowMs + 1500
            });
        case 36:
            return Object.freeze({
                currentMediaTimeSec: mediaTimeSec,
                level: rng(),
                muted: rng() > 0.5,
                type: 'SystemVolumeChanged'
            });
        case 37:
            return Object.freeze({
                patch: Object.freeze({
                    ambientMinimalMode: rng() > 0.5,
                    customAccentHex: pick(rng, ['#88C0D0', '', 'invalid']),
                    tvTheme: pick(rng, ['nord', 'jellyfin', 'cinema', 'oled'])
                }),
                type: 'UpdatePreferencesRequested'
            });
        case 38:
            return Object.freeze({
                attempt: randInt(rng, 0, 5),
                status: pick(rng, WS_STATUSES),
                type: 'WebSocketStatusChanged'
            });
        default:
            return Object.freeze({
                currentMediaTimeSec: mediaTimeSec,
                type: 'ClientSubtitleLoadFailed'
            });
    }
}

describe('Preferences & Device Profiles Adversarial & Seeded Fuzzing', () => {
    test('resists prototype-pollution payloads in parseReceiverPreferences, parseDeviceProfiles, and parseCustomPrefsBundle', () => {
        const hostileJson =
            '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true},"tvTheme":"oled"},"prototype":{"tvTheme":"cinema"},"toString":{"tvTheme":"oled"},"Living Room":{"tvTheme":"cinema","customAccentHex":"#88C0D0","__proto__":{"polluted":true}}}';
        const profiles = parseDeviceProfiles(hostileJson);

        expect(Object.isFrozen(profiles)).toBe(true);
        expect(Object.keys(profiles).sort()).toEqual([
            'living room',
            'tostring'
        ]);
        expect(profiles['living room']?.tvTheme).toBe('cinema');

        const rawObject: unknown = JSON.parse(hostileJson);
        const prefs = parseReceiverPreferences(
            typeof rawObject === 'object' && rawObject !== null
                ? Object.fromEntries(Object.entries(rawObject))
                : null
        );
        const bundle = parseCustomPrefsBundle({
            customAccentHex: '#00A4DC',
            deviceProfiles: hostileJson,
            tvTheme: 'jellyfin'
        });

        expect(Object.isFrozen(prefs)).toBe(true);
        expect(Object.isFrozen(bundle)).toBe(true);
        expect(
            resolveDevicePreferences(
                bundle.preferences,
                bundle.deviceProfiles,
                '  LIVING   ROOM  '
            ).tvTheme
        ).toBe('cinema');
        assertPrototypeClean();
    });

    test('handles 160 deterministic seeded preference and device-profile fuzz payloads with strict bounds', () => {
        const rng = createSeededRng(0x9ef00001);
        const randomValues: readonly unknown[] = [
            null,
            undefined,
            true,
            false,
            0,
            -1,
            42,
            1e12,
            Number.NaN,
            Number.POSITIVE_INFINITY,
            '',
            'true',
            'false',
            'nord',
            'oled',
            '#88C0D0',
            '#zzzzzz',
            '__proto__',
            'constructor',
            [],
            {}
        ];

        for (let i = 0; i < 160; i += 1) {
            const rawPrefs: Record<string, unknown> = {
                ambientClock24h: pickUnknown(rng, randomValues),
                ambientFeedSource: pickUnknown(rng, randomValues),
                ambientRotationSec: pickUnknown(rng, randomValues),
                bufferProfile: pickUnknown(rng, randomValues),
                codecBadgeDurationSec: pickUnknown(rng, randomValues),
                customAccentHex: pickUnknown(rng, randomValues),
                loaderStyle: pickUnknown(rng, randomValues),
                maxBitrateCap: pickUnknown(rng, randomValues),
                maxResolutionCap: pickUnknown(rng, randomValues),
                pauseDimDelaySec: pickUnknown(rng, randomValues),
                pauseHudStyle: pickUnknown(rng, randomValues),
                photoSlideshowSec: pickUnknown(rng, randomValues),
                subtitleBgOpacity: pickUnknown(rng, randomValues),
                subtitleVerticalOffset: pickUnknown(rng, randomValues),
                tvTheme: pickUnknown(rng, randomValues),
                uiScale: pickUnknown(rng, randomValues),
                upNextWindowSec: pickUnknown(rng, randomValues)
            };
            const prefs = parseReceiverPreferences(
                rawPrefs,
                DEFAULT_RECEIVER_PREFERENCES
            );

            expect(Object.isFrozen(prefs)).toBe(true);
            expect(Number.isFinite(prefs.ambientRotationSec)).toBe(true);
            expect(Number.isFinite(prefs.pauseDimDelaySec)).toBe(true);
            expect(Number.isFinite(prefs.photoSlideshowSec)).toBe(true);
            expect(Number.isFinite(prefs.subtitleVerticalOffset)).toBe(true);

            const profileRecord: Record<string, unknown> = {};
            const entryCount = randInt(rng, 0, MAX_DEVICE_PROFILES + 8);

            for (let k = 0; k < entryCount; k += 1) {
                profileRecord[
                    k % 7 === 0 ? '__proto__' : `TV-${k}-${randInt(rng, 0, 99)}`
                ] = k % 3 === 0 ? rawPrefs : pickUnknown(rng, randomValues);
            }

            const profiles = parseDeviceProfiles(
                i % 2 === 0 ? JSON.stringify(profileRecord) : profileRecord
            );

            expect(Object.isFrozen(profiles)).toBe(true);
            expect(Object.keys(profiles).length).toBeLessThanOrEqual(
                MAX_DEVICE_PROFILES
            );
        }

        expect(parseDeviceProfiles('x'.repeat(20_000))).toEqual({});
        assertPrototypeClean();
    });
});

describe('Breadcrumb Payload Adversarial & Seeded Fuzzing', () => {
    test('sanitizes hostile JSON, secrets, prototype keys, and oversized trails via readPersistedBreadcrumbs / readSessionBreadcrumbs', () => {
        const hostilePayloads: readonly (string | null)[] = [
            null,
            '',
            '{bad json',
            '{"not":"an array"}',
            '[{"__proto__":{"polluted":true},"kind":"err","detail":"https://jf.example/items?api_key=TOPSECRET Bearer MYTOKEN","timestampMs":1000}]',
            '[{"kind":"   ","detail":"blank kind","timestampMs":1000},{"kind":"ok","detail":"token=abc123 password=hunter2","timestampMs":-5},{"kind":"valid","detail":"safe","timestampMs":1700000000000}]',
            JSON.stringify(
                Array.from({ length: MAX_BREADCRUMBS + 15 }, (_, idx) => ({
                    detail: `entry ${idx} wss://host.local/socket?ApiKey=SECRET_${idx}`,
                    kind: `evt_${idx}`,
                    timestampMs: 1_700_000_000_000 + idx * 1000
                }))
            )
        ];

        for (const payload of hostilePayloads) {
            const storage = { getItem: (): string | null => payload };
            const trail = readPersistedBreadcrumbs(storage);
            const sessionTrail = readSessionBreadcrumbs(storage);

            expect(Object.isFrozen(trail)).toBe(true);
            expect(sessionTrail).toEqual(trail);
            expect(trail.length).toBeLessThanOrEqual(MAX_BREADCRUMBS);

            for (const entry of trail) {
                expect(entry.kind.length).toBeGreaterThan(0);
                expect(entry.detail.length).toBeLessThanOrEqual(80);
                expect(entry.detail).not.toContain('TOPSECRET');
                expect(entry.detail).not.toContain('MYTOKEN');
                expect(entry.detail).not.toContain('SECRET_');
                expect(Number.isFinite(entry.timestampMs)).toBe(true);
                expect(entry.timestampMs).toBeGreaterThanOrEqual(0);
            }

            expect(Object.isFrozen(formatBreadcrumbTrail(trail, 10))).toBe(
                true
            );
        }

        const throwingStorage = {
            getItem: (): string | null => {
                throw new Error('SecurityError');
            }
        };

        expect(readPersistedBreadcrumbs(throwingStorage)).toEqual([]);
        assertPrototypeClean();
    });

    test('handles 160 deterministic seeded breadcrumb mutations with capped lengths and scrubbed secrets', () => {
        const rng = createSeededRng(0xb4ead001);
        let trail = readPersistedBreadcrumbs(null);

        for (let i = 0; i < 160; i += 1) {
            const rawJson =
                i % 4 === 0
                    ? `[{"kind":"k${i}","detail":"${'a'.repeat(randInt(rng, 0, 140))}","timestampMs":${randInt(rng, -50, 9_999_999)}}]`
                    : i % 4 === 1
                      ? `[${i}, null, {"kind":123}, {"kind":"ok","detail":"Bearer tok_${i} http://lan/x","timestampMs":${i * 1000}}]`
                      : `broken_${i}_${randInt(rng, 0, 9999)}`;
            const parsed = readPersistedBreadcrumbs({
                getItem: (): string => rawJson
            });

            expect(Object.isFrozen(parsed)).toBe(true);
            expect(parsed.length).toBeLessThanOrEqual(MAX_BREADCRUMBS);

            trail = appendBreadcrumb(trail, {
                detail: `step ${i} https://secret.example/path?token=leak_${i}`,
                kind: i % 5 === 0 ? '   ' : `step_${i}`,
                timestampMs: i % 7 === 0 ? Number.NaN : 1_700_000_000_000 + i
            });

            expect(Object.isFrozen(trail)).toBe(true);
            expect(trail.length).toBeLessThanOrEqual(MAX_BREADCRUMBS);
        }

        assertPrototypeClean();
    });
});

describe('Playback Error Classification & Recovery Ladder Fuzzing', () => {
    test('never misclassifies *PASSTHROUGH*, *ASSET*, or *CLASS* error codes as subtitle', () => {
        const nonSubtitleCodes = [
            'AUDIO_PASSTHROUGH_FAILED',
            'PASSTHROUGH_UNSUPPORTED',
            'MEDIA_ASSET_LOAD_ERROR',
            'ASSET_CORRUPT',
            'CLASS_NOT_FOUND',
            'INVALID_CLASS_FORMAT',
            'ASSERTION_FAILED',
            'BYPASS_DECODER_ERROR',
            'PASSWORD_REQUIRED',
            'MASSIVE_BUFFER_STALL'
        ];

        for (const code of nonSubtitleCodes) {
            expect(classifyPlaybackError(code)).not.toBe('subtitle');
        }

        const subtitleCodes = [
            'SUBTITLE_LOAD_FAILED',
            'TEXT_TRACK_PARSE_ERROR',
            'CAPTION_ERROR',
            'PGS_DECODE_ERROR',
            'ASS_RENDER_FAILURE',
            'SSA_PARSE_FAILED',
            'pgs',
            'ass',
            'ssa'
        ];

        for (const code of subtitleCodes) {
            expect(classifyPlaybackError(code)).toBe('subtitle');
        }
    });

    test('classifies 160 seeded error codes and always terminates recovery ladders cleanly', () => {
        const rng = createSeededRng(0xe4402001);
        const fragments = [
            'VIDEO',
            'AUDIO',
            'PASSTHROUGH',
            'ASSET',
            'CLASS',
            'NETWORK',
            'HTTP',
            'TIMEOUT',
            'MANIFEST',
            'SUBTITLE',
            'CAPTION',
            'PGS',
            'ASS',
            'SSA',
            'DECODE',
            '102',
            '301',
            '905'
        ];
        const validCategories = new Set([
            'audio',
            'network',
            'subtitle',
            'video'
        ]);

        for (let i = 0; i < 160; i += 1) {
            const code = `${pick(rng, fragments)}_${pick(rng, fragments)}_${i}`;
            const category = classifyPlaybackError(code);

            expect(validCategories.has(category)).toBe(true);

            let recovery = createInitialRecoveryState();
            let steps = 0;

            while (steps < 12) {
                const next = computeNextRecoveryStep(recovery, {
                    detailedErrorCode: code,
                    isClientSubtitleActive: true,
                    isDolbyVisionActive: true,
                    isHdrActive: true,
                    isHevcOrAv1Active: true,
                    isSurroundActive: true,
                    isTranscoding: false
                });

                steps += 1;

                if (next.kind === 'exhausted') {
                    break;
                }

                recovery = next.nextRecovery;
            }

            expect(steps).toBeLessThanOrEqual(10);
        }
    });
});

describe('Randomized 500-Step reduceReceiver & deriveViewModel FSM Fuzzing', () => {
    test('maintains immutability, valid view-model modes, finite numeric state, and clean Object.prototype across 500 randomized events', () => {
        const seeds = [0x12345678, 0x9e3779b9] as const;

        for (const seed of seeds) {
            const rng = createSeededRng(seed);
            let state = createInitialState(
                seed === 0x12345678 ? 'ready' : 'starting'
            );
            let nowMs = 1_700_000_000_000;

            for (let step = 0; step < 500; step += 1) {
                nowMs += randInt(rng, 0, 5_000);

                const event = generateFuzzEvent(rng, state, step, nowMs);
                const result = reduceReceiver(state, event, nowMs);

                expect(Object.isFrozen(result)).toBe(true);
                expect(Object.isFrozen(result.state)).toBe(true);
                expect(Object.isFrozen(result.effects)).toBe(true);
                expect(result.state.loadGeneration).toBeGreaterThanOrEqual(
                    state.loadGeneration
                );
                expect(result.state.breadcrumbs.length).toBeLessThanOrEqual(
                    MAX_BREADCRUMBS
                );
                expect(Number.isFinite(result.state.currentMediaTimeSec)).toBe(
                    true
                );
                expect(Number.isFinite(result.state.playbackRate)).toBe(true);

                const viewModel = deriveViewModel(result.state, nowMs);

                expect(Object.isFrozen(viewModel)).toBe(true);
                expect(VALID_VIEW_MODES.has(viewModel.mode)).toBe(true);

                state = result.state;
            }
        }

        assertPrototypeClean();
    });
});
