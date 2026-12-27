import { describe, expect, test, vi } from 'vitest';
import { probeDeviceCapabilities } from '../../cast/capabilityProbe';
import {
    DEFAULT_RECEIVER_PREFERENCES,
    DEVICE_PROFILES_PREF_KEY,
    RECEIVER_PREFERENCES_CLIENT,
    RECEIVER_PREFERENCES_ID
} from '../../domain/preferences';
import {
    EMPTY_CAPABILITY_OVERRIDES,
    type CapabilityOverrides
} from '../../domain/recovery';
import type { ReceiverEvent } from '../../domain/state';
import { resolveVttRenderStyle } from '../../domain/subtitles';
import type { JellyfinClient } from '../../jellyfin/client';
import type {
    DisplayPreferencesDto,
    JellyfinItem,
    LyricResponseDto,
    MediaAttachment,
    MediaSegmentsResult,
    PlaybackInfoRequest,
    PlaybackInfoResponse
} from '../../jellyfin/types';
import type { CanvasSubtitleRenderer } from '../../subtitles/canvasSubtitleRenderer';
import { createMockJellyfinClient } from '../../test/fakeJellyfinClient';
import {
    createMediaEnricher,
    MAX_FONT_ATTACHMENTS,
    MAX_TRICKPLAY_CACHE_ENTRIES,
    PREFERENCES_WAIT_TIMEOUT_MS,
    quoteCssFontFamily
} from '../mediaEnricher';
import { createBitrateResolver } from '../playbackResolver';

const AUTH = Object.freeze({
    accessToken: 'tok-1',
    clientVersion: '4.0.0',
    deviceId: 'dev-1',
    deviceName: 'Cast',
    serverAddress: 'https://jf.example'
});

const CAPS = probeDeviceCapabilities(
    (mimeType, codecs) =>
        mimeType === 'video/mp4' &&
        (codecs === undefined ||
            codecs.length === 0 ||
            codecs.startsWith('avc1')),
    { displaySupported: true, hdrSupported: true }
);

/**
 * Minimal FontFace test double for verifying browser font registration and cleanup.
 */
class FakeFontFace {
    public readonly family: string;
    public readonly source: BufferSource;

    /**
     * Construct a FakeFontFace.
     * @param family - CSS font family name.
     * @param source - Raw font bytes.
     */
    public constructor(family: string, source: BufferSource) {
        this.family = family;
        this.source = source;
    }

    /**
     * Resolve the loaded FontFace instance.
     * @returns Promise resolving to this FakeFontFace.
     */
    public load(): Promise<FakeFontFace> {
        return Promise.resolve(this);
    }
}

const NEXT_EPISODE: JellyfinItem = {
    Id: 'ep-2',
    MediaType: 'Video',
    Name: 'Episode 2',
    RunTimeTicks: 24_000_000_000,
    Type: 'Episode'
};

const ANOTHER_EPISODE: JellyfinItem = {
    Id: 'ep-3',
    MediaType: 'Video',
    Name: 'Episode 3',
    RunTimeTicks: 24_000_000_000,
    Type: 'Episode'
};

const DIRECT_PLAY_INFO: PlaybackInfoResponse = {
    MediaSources: [
        {
            Container: 'mp4',
            Id: 'src-2',
            MediaStreams: [],
            Protocol: 'Http',
            RunTimeTicks: 24_000_000_000,
            SupportsDirectPlay: true,
            SupportsDirectStream: true,
            SupportsTranscoding: true
        }
    ],
    PlaySessionId: 'ps-next'
};

const SAMPLE_ASS = [
    '[Script Info]',
    'PlayResX: 1920',
    'PlayResY: 1080',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Default,Arial,48,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,2,2,10,10,10,1',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:01.00,0:00:05.00,Default,,0,0,0,,Hello ASS world'
].join('\n');

/**
 * Build a minimal valid PGS (.sup) binary stream containing a single 1x1 white cue starting at 1.0s.
 * @returns Uint8Array containing PCS + PDS + ODS + END packets.
 */
function buildMinimalPgsBytes(): Uint8Array {
    const packets: Uint8Array[] = [];

    const pushSegment = (
        ptsSec: number,
        type: number,
        payload: number[]
    ): void => {
        const packet = new Uint8Array(13 + payload.length);
        const view = new DataView(packet.buffer);

        packet[0] = 0x50;
        packet[1] = 0x47;
        view.setUint32(2, Math.round(ptsSec * 90_000), false);
        view.setUint32(6, 0, false);
        packet[10] = type;
        view.setUint16(11, payload.length, false);
        packet.set(payload, 13);
        packets.push(packet);
    };

    // PCS (Epoch Start, 1920x1080, palette 0, 1 object id=1 at (10,20))
    pushSegment(
        1,
        0x16,
        [
            0x07, 0x80, 0x04, 0x38, 0x10, 0x00, 0x01, 0x80, 0x00, 0x00, 0x01,
            0x00, 0x01, 0x00, 0x00, 0x00, 0x0a, 0x00, 0x14
        ]
    );
    // PDS (palette 0, entry 1 = white opaque)
    pushSegment(1, 0x14, [0x00, 0x00, 0x01, 0xeb, 0x80, 0x80, 0xff]);
    // ODS (object 1, first+last, 1x1 pixel of palette index 1)
    pushSegment(
        1,
        0x15,
        [0x00, 0x01, 0x00, 0xc0, 0x00, 0x00, 0x05, 0x00, 0x01, 0x00, 0x01, 0x01]
    );
    // END
    pushSegment(1, 0x80, []);

    const totalLength = packets.reduce((sum, p) => sum + p.byteLength, 0);
    const merged = new Uint8Array(totalLength);
    let offset = 0;

    for (const packet of packets) {
        merged.set(packet, offset);
        offset += packet.byteLength;
    }

    return merged;
}

/**
 * Create a spy-backed CanvasSubtitleRenderer mock.
 * @returns Spy CanvasSubtitleRenderer.
 */
function createMockSubtitleRenderer(): {
    readonly clear: ReturnType<typeof vi.fn<() => void>>;
    readonly dispose: ReturnType<typeof vi.fn<() => void>>;
    readonly loadVtt: ReturnType<
        typeof vi.fn<CanvasSubtitleRenderer['loadVtt']>
    >;
    readonly renderAtTime: ReturnType<typeof vi.fn<(timeSec: number) => void>>;
    readonly setAssTrack: ReturnType<
        typeof vi.fn<CanvasSubtitleRenderer['setAssTrack']>
    >;
    readonly setPgsTrack: ReturnType<
        typeof vi.fn<CanvasSubtitleRenderer['setPgsTrack']>
    >;
    readonly setVttStyle: ReturnType<
        typeof vi.fn<NonNullable<CanvasSubtitleRenderer['setVttStyle']>>
    >;
} {
    return {
        clear: vi.fn(),
        dispose: vi.fn(),
        loadVtt: vi.fn(),
        renderAtTime: vi.fn(),
        setAssTrack: vi.fn(),
        setPgsTrack: vi.fn(),
        setVttStyle: vi.fn()
    };
}

/**
 * Create a mock JellyfinClient with overridable enricher methods.
 * @param overrides - Partial method overrides.
 * @returns Mock JellyfinClient.
 */
function createMockClient(
    overrides: Partial<JellyfinClient> = {}
): JellyfinClient {
    return createMockJellyfinClient(AUTH, {
        detectBitrate: vi.fn(() => Promise.resolve(20_000_000)),
        fetchBinary: vi.fn(() => Promise.resolve(buildMinimalPgsBytes())),
        fetchText: vi.fn(() => Promise.resolve(SAMPLE_ASS)),
        getAudioLyrics: vi.fn(() => Promise.resolve({ Lyrics: [] })),
        getDisplayPreferences: vi.fn(() => Promise.resolve(null)),
        getItem: vi.fn(() => Promise.resolve(NEXT_EPISODE)),
        getMediaSegments: vi.fn(() => Promise.resolve({ Items: [] })),
        getPlaybackInfo: vi.fn(() => Promise.resolve(DIRECT_PLAY_INFO)),
        ...overrides
    });
}

/**
 * Flush queued microtasks.
 * @returns Promise resolving after microtask turns.
 */
async function flushMicrotasks(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
}

describe('mediaEnricher', () => {
    test('no-ops safely when disposed, unauthenticated, or missing required identifiers', async () => {
        const events: ReceiverEvent[] = [];
        const subtitleRenderer = createMockSubtitleRenderer();
        const client = createMockClient();
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );

        const unauthenticated = createMediaEnricher({
            bitrateResolver,
            dispatch: (e) => {
                events.push(e);
            },
            getCapabilities: () => CAPS,
            getCapabilityOverrides: () => EMPTY_CAPABILITY_OVERRIDES,
            getClient: () => null,
            getCurrentTimeSec: () => 0,
            getMaxBitrateOverride: () => null,
            isDisposed: () => false,
            subtitleRenderer
        });

        await unauthenticated.fetchPreferences();
        await unauthenticated.fetchMediaSegments('item-1');
        await unauthenticated.fetchLyrics('song-1');
        await unauthenticated.fetchTrickplayTile(
            'https://jf.example/Videos/1/Trickplay/320/0.jpg'
        );
        await unauthenticated.prefetchNextItem(NEXT_EPISODE);
        await unauthenticated.loadClientSubtitle('pgs', '/subs/1.sup');
        await unauthenticated.loadFontAttachments('item-1', 'ms-1', [
            { FileName: 'Font.ttf', Index: 1 }
        ]);
        expect(events).toHaveLength(0);

        const disposedEnricher = createMediaEnricher({
            bitrateResolver,
            dispatch: (e) => {
                events.push(e);
            },
            getCapabilities: () => CAPS,
            getCapabilityOverrides: () => EMPTY_CAPABILITY_OVERRIDES,
            getClient: () => client,
            getCurrentTimeSec: () => 0,
            getMaxBitrateOverride: () => null,
            isDisposed: () => true,
            subtitleRenderer
        });

        await disposedEnricher.fetchPreferences();
        await disposedEnricher.fetchMediaSegments('item-1');
        await disposedEnricher.fetchLyrics('song-1');
        await disposedEnricher.fetchTrickplayTile(
            'https://jf.example/Videos/1/Trickplay/320/0.jpg'
        );
        await disposedEnricher.prefetchNextItem(NEXT_EPISODE);
        await disposedEnricher.loadClientSubtitle('ass', '/subs/1.ass');
        await disposedEnricher.loadFontAttachments('item-1', 'ms-1', [
            { FileName: 'Font.ttf', Index: 1 }
        ]);
        expect(client.getDisplayPreferences).not.toHaveBeenCalled();

        const activeEnricher = createMediaEnricher({
            bitrateResolver,
            dispatch: (e) => {
                events.push(e);
            },
            getCapabilities: () => CAPS,
            getCapabilityOverrides: () => EMPTY_CAPABILITY_OVERRIDES,
            getClient: () => client,
            getCurrentTimeSec: () => 0,
            getMaxBitrateOverride: () => null,
            isDisposed: () => false,
            subtitleRenderer
        });

        await activeEnricher.fetchMediaSegments('');
        await activeEnricher.fetchLyrics('');
        await activeEnricher.fetchTrickplayTile('');
        await activeEnricher.prefetchNextItem({ Name: 'No ID' });
        await activeEnricher.loadClientSubtitle('pgs', '');
        await activeEnricher.loadFontAttachments('', 'ms-1', [
            { FileName: 'Font.ttf', Index: 1 }
        ]);
        await activeEnricher.loadFontAttachments('item-1', '', [
            { FileName: 'Font.ttf', Index: 1 }
        ]);
        expect(events).toHaveLength(0);
    });

    test('fetches DisplayPreferences, handles 404/null defaults, aborts superseded calls, and swallows failures', async () => {
        const events: ReceiverEvent[] = [];
        const subtitleRenderer = createMockSubtitleRenderer();
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );
        let disposed = false;
        let resolveSlow:
            ((dto: DisplayPreferencesDto | null) => void) | undefined;
        let mode: 'defaults' | 'error' | 'parsed' | 'slow' = 'parsed';

        const client = createMockClient({
            getDisplayPreferences: vi.fn((clientName, id) => {
                expect(clientName).toBe(RECEIVER_PREFERENCES_CLIENT);
                expect(id).toBe(RECEIVER_PREFERENCES_ID);

                if (mode === 'parsed') {
                    return Promise.resolve({
                        CustomPrefs: {
                            ambientClock24h: 'true',
                            autoSkipRecap: 'true',
                            maxBitrateCap: '12000000'
                        }
                    });
                }

                if (mode === 'defaults') {
                    return Promise.resolve(null);
                }

                if (mode === 'slow') {
                    return new Promise<DisplayPreferencesDto | null>(
                        (resolve) => {
                            resolveSlow = resolve;
                        }
                    );
                }

                return Promise.reject(new Error('network error'));
            })
        });

        const enricher = createMediaEnricher({
            bitrateResolver,
            dispatch: (e) => {
                events.push(e);
            },
            getCapabilities: () => CAPS,
            getCapabilityOverrides: () => EMPTY_CAPABILITY_OVERRIDES,
            getClient: () => client,
            getCurrentTimeSec: () => 0,
            getMaxBitrateOverride: () => null,
            isDisposed: () => disposed,
            subtitleRenderer
        });

        await enricher.fetchPreferences();
        expect(events[0]).toStrictEqual({
            preferences: {
                ...DEFAULT_RECEIVER_PREFERENCES,
                ambientClock24h: true,
                autoSkipRecap: true,
                maxBitrateCap: 12_000_000
            },
            type: 'PreferencesLoaded'
        });

        mode = 'defaults';
        await enricher.fetchPreferences();
        expect(events[1]).toStrictEqual({
            preferences: DEFAULT_RECEIVER_PREFERENCES,
            type: 'PreferencesLoaded'
        });

        mode = 'error';
        await enricher.fetchPreferences();
        expect(events).toHaveLength(2);

        await enricher.waitForPreferences();

        mode = 'slow';

        const firstSlow = enricher.fetchPreferences();
        const resolveFirst = resolveSlow;
        let originalWaitSettled = false;
        const waitingNormal = (async (): Promise<void> => {
            await enricher.waitForPreferences();
            originalWaitSettled = true;
        })();
        const abortController = new AbortController();
        const waitingAborted = enricher.waitForPreferences(
            abortController.signal
        );

        abortController.abort();
        await expect(waitingAborted).rejects.toThrow('Aborted');

        const secondSlow = enricher.fetchPreferences();
        const secondWait = enricher.waitForPreferences();

        resolveFirst?.(null);
        await firstSlow;

        let thirdWaitSettled = false;
        const thirdWait = (async (): Promise<void> => {
            await enricher.waitForPreferences();
            thirdWaitSettled = true;
        })();

        await flushMicrotasks();
        expect(thirdWaitSettled).toBe(false);
        expect(originalWaitSettled).toBe(false);

        resolveSlow?.({ CustomPrefs: { ambientClock24h: 'true' } });
        await Promise.all([waitingNormal, secondSlow, secondWait, thirdWait]);
        expect(originalWaitSettled).toBe(true);
        expect(thirdWaitSettled).toBe(true);

        const pendingAbort = enricher.fetchPreferences();

        enricher.dispose();
        resolveSlow?.({ CustomPrefs: { ambientClock24h: 'false' } });
        await pendingAbort;
        expect(subtitleRenderer.dispose).toHaveBeenCalledTimes(1);

        const pendingDisposed = enricher.fetchPreferences();

        disposed = true;
        resolveSlow?.({ CustomPrefs: { ambientClock24h: 'false' } });
        await pendingDisposed;
    });

    test('fetches MediaSegments and Audio Lyrics with normalization, abort protection, and error swallowing', async () => {
        const events: ReceiverEvent[] = [];
        const subtitleRenderer = createMockSubtitleRenderer();
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );
        let disposed = false;
        let segMode: 'error' | 'ok' | 'slow' = 'ok';
        let lyricMode: 'error' | 'null' | 'ok' | 'slow' = 'ok';
        let resolveSeg: ((res: MediaSegmentsResult) => void) | undefined;
        let resolveLyrics: ((res: LyricResponseDto | null) => void) | undefined;

        const client = createMockClient({
            getAudioLyrics: vi.fn(() => {
                if (lyricMode === 'ok') {
                    return Promise.resolve({
                        Lyrics: [
                            { Start: 50_000_000, Text: 'Line 2' },
                            { Start: 10_000_000, Text: 'Line 1' }
                        ]
                    });
                }

                if (lyricMode === 'null') {
                    return Promise.resolve(null);
                }

                if (lyricMode === 'slow') {
                    return new Promise<LyricResponseDto | null>((resolve) => {
                        resolveLyrics = resolve;
                    });
                }

                return Promise.reject(new Error('lyrics 500'));
            }),
            getMediaSegments: vi.fn((): Promise<MediaSegmentsResult> => {
                if (segMode === 'ok') {
                    return Promise.resolve({
                        Items: [
                            {
                                EndTicks: 600_000_000,
                                Id: 'seg-intro',
                                StartTicks: 100_000_000,
                                Type: 'Intro'
                            }
                        ]
                    });
                }

                if (segMode === 'slow') {
                    return new Promise<MediaSegmentsResult>((resolve) => {
                        resolveSeg = resolve;
                    });
                }

                return Promise.reject(new Error('segments 500'));
            })
        });

        const enricher = createMediaEnricher({
            bitrateResolver,
            dispatch: (e) => {
                events.push(e);
            },
            getCapabilities: () => CAPS,
            getCapabilityOverrides: () => EMPTY_CAPABILITY_OVERRIDES,
            getClient: () => client,
            getCurrentTimeSec: () => 0,
            getMaxBitrateOverride: () => null,
            isDisposed: () => disposed,
            subtitleRenderer
        });

        await enricher.fetchMediaSegments('ep-1');
        expect(events[0]).toStrictEqual({
            itemId: 'ep-1',
            segments: [
                { endSec: 60, id: 'seg-intro', startSec: 10, type: 'Intro' }
            ],
            type: 'MediaSegmentsLoaded'
        });

        await enricher.fetchLyrics('song-1');
        expect(events[1]).toStrictEqual({
            itemId: 'song-1',
            lines: [
                { startSec: 1, text: 'Line 1' },
                { startSec: 5, text: 'Line 2' }
            ],
            type: 'LyricsLoaded'
        });

        lyricMode = 'null';
        await enricher.fetchLyrics('song-2');
        expect(events[2]).toStrictEqual({
            itemId: 'song-2',
            lines: [],
            type: 'LyricsLoaded'
        });

        segMode = 'error';
        lyricMode = 'error';
        await enricher.fetchMediaSegments('ep-err');
        await enricher.fetchLyrics('song-err');
        expect(events).toHaveLength(3);

        segMode = 'slow';
        lyricMode = 'slow';

        const pendingSeg = enricher.fetchMediaSegments('ep-abort');
        const pendingLyrics = enricher.fetchLyrics('song-abort');

        enricher.cancelPlaybackEnrichments();
        resolveSeg?.({ Items: [] });
        resolveLyrics?.({ Lyrics: [] });
        await Promise.all([pendingSeg, pendingLyrics]);
        expect(events).toHaveLength(3);

        const pendingSegDispose = enricher.fetchMediaSegments('ep-dispose');
        const pendingLyricsDispose = enricher.fetchLyrics('song-dispose');

        disposed = true;
        resolveSeg?.({ Items: [] });
        resolveLyrics?.({ Lyrics: [] });
        await Promise.all([pendingSegDispose, pendingLyricsDispose]);
        expect(events).toHaveLength(3);
    });

    test('prefetches next item with overrides, deduplicates in-flight calls, supersedes on item change, and ignores failures/cancellations', async () => {
        const events: ReceiverEvent[] = [];
        const subtitleRenderer = createMockSubtitleRenderer();
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );
        const recordedRequests: PlaybackInfoRequest[] = [];
        let disposed = false;
        let resolveItem: ((item: JellyfinItem) => void) | undefined;
        let failPlaybackInfo = false;
        let getItemImpl: (id: string) => Promise<JellyfinItem> = () =>
            new Promise<JellyfinItem>((resolve) => {
                resolveItem = resolve;
            });

        const client = createMockClient({
            getItem: vi.fn((id: string) => getItemImpl(id)),
            getPlaybackInfo: vi.fn((_id: string, req: PlaybackInfoRequest) => {
                recordedRequests.push(req);

                if (failPlaybackInfo) {
                    return Promise.resolve({ ErrorCode: 'NoCompatibleStream' });
                }

                return Promise.resolve(DIRECT_PLAY_INFO);
            })
        });

        const overrides: CapabilityOverrides = {
            disableAv1: false,
            disableClientSubtitles: true,
            disableHdr: true,
            disableHevc: false,
            disableSurround: false
        };

        const enricher = createMediaEnricher({
            bitrateResolver,
            dispatch: (e) => {
                events.push(e);
            },
            getCapabilities: () => CAPS,
            getCapabilityOverrides: () => overrides,
            getClient: () => client,
            getCurrentTimeSec: () => 42,
            getMaxBitrateOverride: () => 18_000_000,
            isDisposed: () => disposed,
            subtitleRenderer
        });

        // Deduplicates concurrent prefetch for the same itemId
        const firstPrefetch = enricher.prefetchNextItem(NEXT_EPISODE);
        const duplicatePrefetch = enricher.prefetchNextItem(NEXT_EPISODE);

        await duplicatePrefetch;
        expect(client.getItem).toHaveBeenCalledTimes(1);

        resolveItem?.(NEXT_EPISODE);
        await firstPrefetch;

        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            prefetched: {
                item: NEXT_EPISODE,
                itemId: 'ep-2'
            },
            type: 'NextItemPrefetched'
        });
        expect(recordedRequests[0]?.MaxStreamingBitrate).toBe(18_000_000);
        expect(
            recordedRequests[0]?.DeviceProfile.SubtitleProfiles.map(
                (s) => s.Format
            )
        ).toStrictEqual(['vtt']);

        // A new playback context supersedes even a request for the same episode.
        let resolveFirstSlow: ((item: JellyfinItem) => void) | undefined;
        let resolveSecondSlow: ((item: JellyfinItem) => void) | undefined;
        let slowCount = 0;

        getItemImpl = (): Promise<JellyfinItem> => {
            slowCount += 1;

            return new Promise<JellyfinItem>((resolve) => {
                if (slowCount === 1) {
                    resolveFirstSlow = resolve;
                } else {
                    resolveSecondSlow = resolve;
                }
            });
        };

        const differentItem = enricher.prefetchNextItem(ANOTHER_EPISODE);
        const finishDifferent = resolveFirstSlow;

        slowCount = 0;

        const superseded = enricher.prefetchNextItem(NEXT_EPISODE);

        finishDifferent?.(ANOTHER_EPISODE);
        await differentItem;
        expect(events).toHaveLength(1);

        const replacement = enricher.prefetchNextItem(NEXT_EPISODE, 1, 1.5);

        resolveFirstSlow?.(NEXT_EPISODE);
        await superseded;
        expect(events).toHaveLength(1);

        resolveSecondSlow?.(NEXT_EPISODE);
        await replacement;
        expect(events).toHaveLength(2);
        expect(events[1]).toMatchObject({
            prefetched: {
                itemId: 'ep-2',
                loadSpec: { playbackRate: 1.5 },
                revision: 1
            },
            type: 'NextItemPrefetched'
        });

        // PlaybackResolutionFailed does not dispatch NextItemPrefetched
        getItemImpl = (): Promise<JellyfinItem> =>
            Promise.resolve(NEXT_EPISODE);
        failPlaybackInfo = true;
        await enricher.prefetchNextItem(NEXT_EPISODE);
        expect(events).toHaveLength(2);

        // Cancelled or disposed mid-flight does not dispatch
        failPlaybackInfo = false;

        let resolveDisposedItem: ((item: JellyfinItem) => void) | undefined;

        getItemImpl = (): Promise<JellyfinItem> =>
            new Promise<JellyfinItem>((resolve) => {
                resolveDisposedItem = resolve;
            });

        const cancelledPrefetch = enricher.prefetchNextItem(NEXT_EPISODE);

        disposed = true;
        resolveDisposedItem?.(NEXT_EPISODE);
        await cancelledPrefetch;
        expect(events).toHaveLength(2);
    });

    test('downloads, parses, and renders PGS and ASS client subtitles, dispatches ClientSubtitleLoadFailed on real errors, and ignores aborts/disposal', async () => {
        const events: ReceiverEvent[] = [];
        const subtitleRenderer = createMockSubtitleRenderer();
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );
        let disposed = false;
        let currentTimeSec = 2.5;
        let resolvePgs: ((bytes: Uint8Array) => void) | undefined;
        let rejectPgs: ((err: Error) => void) | undefined;
        let resolveAss: ((text: string) => void) | undefined;
        let rejectAss: ((err: Error) => void) | undefined;
        let fetchMode: 'abortError' | 'error' | 'ok' | 'slow' = 'ok';

        const client = createMockClient({
            fetchBinary: vi.fn(() => {
                if (fetchMode === 'ok') {
                    return Promise.resolve(buildMinimalPgsBytes());
                }

                if (fetchMode === 'slow') {
                    return new Promise<Uint8Array>((resolve, reject) => {
                        resolvePgs = resolve;
                        rejectPgs = reject;
                    });
                }

                if (fetchMode === 'abortError') {
                    const abortErr = new Error('Aborted');

                    abortErr.name = 'AbortError';

                    return Promise.reject(abortErr);
                }

                return Promise.reject(new Error('pgs 404'));
            }),
            fetchText: vi.fn(() => {
                if (fetchMode === 'ok') {
                    return Promise.resolve(SAMPLE_ASS);
                }

                if (fetchMode === 'slow') {
                    return new Promise<string>((resolve, reject) => {
                        resolveAss = resolve;
                        rejectAss = reject;
                    });
                }

                return Promise.reject(new Error('ass 404'));
            })
        });

        const enricher = createMediaEnricher({
            bitrateResolver,
            dispatch: (e) => {
                events.push(e);
            },
            getCapabilities: () => CAPS,
            getCapabilityOverrides: () => EMPTY_CAPABILITY_OVERRIDES,
            getClient: () => client,
            getCurrentTimeSec: () => currentTimeSec,
            getMaxBitrateOverride: () => null,
            isDisposed: () => disposed,
            subtitleRenderer
        });

        await enricher.loadClientSubtitle('pgs', 'https://jf.example/sub.sup');
        expect(subtitleRenderer.setPgsTrack).toHaveBeenCalledTimes(1);
        expect(subtitleRenderer.setPgsTrack.mock.calls[0]?.[0]).toHaveLength(1);
        expect(subtitleRenderer.renderAtTime).toHaveBeenLastCalledWith(2.5);

        currentTimeSec = 3.25;
        await enricher.loadClientSubtitle('ass', 'https://jf.example/sub.ass');
        expect(subtitleRenderer.setAssTrack).toHaveBeenCalledTimes(1);
        expect(
            subtitleRenderer.setAssTrack.mock.calls[0]?.[0].cues
        ).toHaveLength(1);
        expect(subtitleRenderer.renderAtTime).toHaveBeenLastCalledWith(3.25);

        fetchMode = 'error';
        await enricher.loadClientSubtitle('pgs', 'https://jf.example/bad.sup');
        await enricher.loadClientSubtitle('ass', 'https://jf.example/bad.ass');
        expect(subtitleRenderer.setPgsTrack).toHaveBeenCalledTimes(1);
        expect(subtitleRenderer.setAssTrack).toHaveBeenCalledTimes(1);
        expect(events).toStrictEqual([
            {
                currentMediaTimeSec: 3.25,
                type: 'ClientSubtitleLoadFailed'
            },
            {
                currentMediaTimeSec: 3.25,
                type: 'ClientSubtitleLoadFailed'
            }
        ]);

        fetchMode = 'abortError';
        await enricher.loadClientSubtitle(
            'pgs',
            'https://jf.example/aborted.sup'
        );
        expect(events).toHaveLength(2);

        fetchMode = 'slow';

        const abortedPgs = enricher.loadClientSubtitle(
            'pgs',
            'https://jf.example/slow.sup'
        );

        enricher.clearClientSubtitle();
        resolvePgs?.(buildMinimalPgsBytes());
        await abortedPgs;
        expect(subtitleRenderer.clear).toHaveBeenCalledTimes(1);
        expect(subtitleRenderer.setPgsTrack).toHaveBeenCalledTimes(1);

        const abortedErrorPgs = enricher.loadClientSubtitle(
            'pgs',
            'https://jf.example/slow-err.sup'
        );

        enricher.clearClientSubtitle();
        rejectPgs?.(new Error('network error after abort'));
        await abortedErrorPgs;
        expect(events).toHaveLength(2);

        const abortedAss = enricher.loadClientSubtitle(
            'ass',
            'https://jf.example/slow.ass'
        );

        enricher.clearClientSubtitle();
        resolveAss?.(SAMPLE_ASS);
        await abortedAss;
        expect(subtitleRenderer.clear).toHaveBeenCalledTimes(3);
        expect(subtitleRenderer.setAssTrack).toHaveBeenCalledTimes(1);

        const disposedPgs = enricher.loadClientSubtitle(
            'pgs',
            'https://jf.example/dispose.sup'
        );

        await flushMicrotasks();
        disposed = true;
        resolvePgs?.(buildMinimalPgsBytes());
        await disposedPgs;
        expect(subtitleRenderer.setPgsTrack).toHaveBeenCalledTimes(1);

        disposed = false;

        const disposedAss = enricher.loadClientSubtitle(
            'ass',
            'https://jf.example/dispose.ass'
        );

        await flushMicrotasks();
        disposed = true;
        resolveAss?.(SAMPLE_ASS);
        await disposedAss;
        expect(subtitleRenderer.setAssTrack).toHaveBeenCalledTimes(1);

        disposed = false;

        const disposedErrorAss = enricher.loadClientSubtitle(
            'ass',
            'https://jf.example/dispose-err.ass'
        );

        await flushMicrotasks();
        disposed = true;
        rejectAss?.(new Error('failed after dispose'));
        await disposedErrorAss;
        expect(events).toHaveLength(2);
    });

    test('uses optional getEffectiveTimeSec for client subtitle rendering while dispatching raw getCurrentTimeSec on failure', async () => {
        const events: ReceiverEvent[] = [];
        const subtitleRenderer = createMockSubtitleRenderer();
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );
        let shouldFail = false;
        const client = createMockClient({
            fetchText: vi.fn(() =>
                shouldFail
                    ? Promise.reject(new Error('subtitle timeout'))
                    : Promise.resolve(SAMPLE_ASS)
            )
        });
        const enricher = createMediaEnricher({
            bitrateResolver,
            dispatch: (e) => {
                events.push(e);
            },
            getCapabilities: () => CAPS,
            getCapabilityOverrides: () => EMPTY_CAPABILITY_OVERRIDES,
            getClient: () => client,
            getCurrentTimeSec: () => 12.5,
            getEffectiveTimeSec: () => 312.5,
            getMaxBitrateOverride: () => null,
            isDisposed: () => false,
            subtitleRenderer
        });

        await enricher.loadClientSubtitle('ass', 'https://jf.example/sub.ass');
        expect(subtitleRenderer.renderAtTime).toHaveBeenLastCalledWith(312.5);

        shouldFail = true;
        await enricher.loadClientSubtitle('ass', 'https://jf.example/bad.ass');
        expect(events).toStrictEqual([
            {
                currentMediaTimeSec: 12.5,
                type: 'ClientSubtitleLoadFailed'
            }
        ]);
    });

    test('bounds waitForPreferences with timeout, respects pre-aborted and live signals, and clears timers cleanly', async () => {
        expect(PREFERENCES_WAIT_TIMEOUT_MS).toBe(3_000);

        vi.useFakeTimers();

        try {
            const events: ReceiverEvent[] = [];
            const subtitleRenderer = createMockSubtitleRenderer();
            const bitrateResolver = createBitrateResolver(
                () => 40_000_000,
                () => 10_000
            );
            let resolvePrefs:
                ((dto: DisplayPreferencesDto | null) => void) | undefined;

            const client = createMockClient({
                getDisplayPreferences: vi.fn(
                    () =>
                        new Promise<DisplayPreferencesDto | null>((resolve) => {
                            resolvePrefs = resolve;
                        })
                )
            });

            const enricher = createMediaEnricher({
                bitrateResolver,
                dispatch: (e) => {
                    events.push(e);
                },
                getCapabilities: () => CAPS,
                getCapabilityOverrides: () => EMPTY_CAPABILITY_OVERRIDES,
                getClient: () => client,
                getCurrentTimeSec: () => 0,
                getMaxBitrateOverride: () => null,
                isDisposed: () => false,
                preferencesWaitTimeoutMs: 500,
                subtitleRenderer
            });

            const idlePreAborted = new AbortController();

            idlePreAborted.abort();
            await expect(
                enricher.waitForPreferences(idlePreAborted.signal)
            ).rejects.toMatchObject({ name: 'AbortError' });
            expect(vi.getTimerCount()).toBe(0);

            const inFlight = enricher.fetchPreferences();

            const preAborted = new AbortController();

            preAborted.abort();
            await expect(
                enricher.waitForPreferences(preAborted.signal)
            ).rejects.toMatchObject({ name: 'AbortError' });
            expect(vi.getTimerCount()).toBe(0);

            const liveAbort = new AbortController();
            const abortedWait = enricher.waitForPreferences(liveAbort.signal);

            expect(vi.getTimerCount()).toBe(1);
            liveAbort.abort();
            await expect(abortedWait).rejects.toMatchObject({
                name: 'AbortError'
            });
            expect(vi.getTimerCount()).toBe(0);

            let timedOutResolved = false;
            const boundedWait = (async (): Promise<void> => {
                await enricher.waitForPreferences();
                timedOutResolved = true;
            })();

            expect(vi.getTimerCount()).toBe(1);
            await vi.advanceTimersByTimeAsync(499);
            expect(timedOutResolved).toBe(false);

            await vi.advanceTimersByTimeAsync(1);
            await boundedWait;
            expect(timedOutResolved).toBe(true);
            expect(vi.getTimerCount()).toBe(0);

            const resolvedEarlyWait = enricher.waitForPreferences();

            expect(vi.getTimerCount()).toBe(1);
            resolvePrefs?.({ CustomPrefs: { ambientClock24h: 'true' } });
            await Promise.all([inFlight, resolvedEarlyWait]);
            expect(vi.getTimerCount()).toBe(0);
            expect(events).toHaveLength(1);
        } finally {
            vi.useRealTimers();
        }
    });

    test('fetches Trickplay tiles via fetchBinary, caches blob URLs, aborts stale fetches, and revokes on cancel/dispose', async () => {
        const events: ReceiverEvent[] = [];
        const subtitleRenderer = createMockSubtitleRenderer();
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );
        let disposed = false;
        let mode: 'error' | 'ok' | 'slow' = 'ok';
        let resolveSlow: ((bytes: Uint8Array) => void) | undefined;
        let nextBlobIndex = 0;

        const createdBlobs: Blob[] = [];
        const revokedUrls: string[] = [];
        const createObjectUrl = vi.fn((blob: Blob): string => {
            createdBlobs.push(blob);
            nextBlobIndex += 1;

            return `blob:https://jf.example/tile-${nextBlobIndex}`;
        });
        const revokeObjectUrl = vi.fn((url: string): void => {
            revokedUrls.push(url);
        });

        const tile0Url =
            'https://jf.example/Videos/m-1/Trickplay/320/0.jpg?mediaSourceId=ms-1';
        const tile1Url =
            'https://jf.example/Videos/m-1/Trickplay/320/1.jpg?mediaSourceId=ms-1';
        const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

        const client = createMockClient({
            fetchBinary: vi.fn(() => {
                if (mode === 'ok') {
                    return Promise.resolve(jpegBytes);
                }

                if (mode === 'slow') {
                    return new Promise<Uint8Array>((resolve) => {
                        resolveSlow = resolve;
                    });
                }

                return Promise.reject(new Error('trickplay 404'));
            })
        });

        const enricher = createMediaEnricher({
            bitrateResolver,
            createObjectUrl,
            dispatch: (e) => {
                events.push(e);
            },
            getCapabilities: () => CAPS,
            getCapabilityOverrides: () => EMPTY_CAPABILITY_OVERRIDES,
            getClient: () => client,
            getCurrentTimeSec: () => 0,
            getMaxBitrateOverride: () => null,
            isDisposed: () => disposed,
            revokeObjectUrl,
            subtitleRenderer
        });

        await enricher.fetchTrickplayTile(tile0Url);
        expect(client.fetchBinary).toHaveBeenCalledTimes(1);
        expect(createdBlobs[0]?.type).toBe('image/jpeg');
        expect(events[0]).toStrictEqual({
            blobUrl: 'blob:https://jf.example/tile-1',
            sourceUrl: tile0Url,
            type: 'TrickplayTileLoaded'
        });

        await enricher.fetchTrickplayTile(tile0Url);
        expect(client.fetchBinary).toHaveBeenCalledTimes(1);
        expect(createObjectUrl).toHaveBeenCalledTimes(1);
        expect(events[1]).toStrictEqual({
            blobUrl: 'blob:https://jf.example/tile-1',
            sourceUrl: tile0Url,
            type: 'TrickplayTileLoaded'
        });

        enricher.cancelPlaybackEnrichments();
        expect(revokedUrls).toStrictEqual([]);

        mode = 'error';
        await enricher.fetchTrickplayTile(tile1Url);
        expect(events).toHaveLength(2);

        mode = 'slow';

        const supersededTile1 = enricher.fetchTrickplayTile(tile1Url);

        await enricher.fetchTrickplayTile(tile0Url);
        expect(events[2]).toStrictEqual({
            blobUrl: 'blob:https://jf.example/tile-1',
            sourceUrl: tile0Url,
            type: 'TrickplayTileLoaded'
        });
        resolveSlow?.(jpegBytes);
        await supersededTile1;
        expect(events).toHaveLength(3);
        expect(createObjectUrl).toHaveBeenCalledTimes(1);

        const abortedTile = enricher.fetchTrickplayTile(tile1Url);

        enricher.clearTrickplayCache();
        expect(revokedUrls).toStrictEqual(['blob:https://jf.example/tile-1']);
        resolveSlow?.(jpegBytes);
        await abortedTile;
        expect(events).toHaveLength(3);
        expect(createObjectUrl).toHaveBeenCalledTimes(1);

        const disposedTile = enricher.fetchTrickplayTile(tile1Url);

        await flushMicrotasks();
        disposed = true;
        resolveSlow?.(jpegBytes);
        await disposedTile;
        expect(events).toHaveLength(3);

        disposed = false;
        mode = 'ok';
        await enricher.fetchTrickplayTile(tile0Url);
        expect(client.fetchBinary).toHaveBeenCalledTimes(6);
        expect(createObjectUrl).toHaveBeenCalledTimes(2);

        enricher.dispose();
        expect(revokedUrls).toStrictEqual([
            'blob:https://jf.example/tile-1',
            'blob:https://jf.example/tile-2'
        ]);

        const defaultUrlEvents: ReceiverEvent[] = [];
        const defaultEnricher = createMediaEnricher({
            bitrateResolver,
            dispatch: (e) => {
                defaultUrlEvents.push(e);
            },
            getCapabilities: () => CAPS,
            getCapabilityOverrides: () => EMPTY_CAPABILITY_OVERRIDES,
            getClient: () => client,
            getCurrentTimeSec: () => 0,
            getMaxBitrateOverride: () => null,
            isDisposed: () => false,
            subtitleRenderer
        });

        await defaultEnricher.fetchTrickplayTile(tile0Url);
        expect(defaultUrlEvents[0]?.type).toBe('TrickplayTileLoaded');

        if (defaultUrlEvents[0]?.type === 'TrickplayTileLoaded') {
            expect(defaultUrlEvents[0].blobUrl.startsWith('blob:')).toBe(true);
        }

        defaultEnricher.dispose();
    });

    test('evicts least-recently-used Trickplay tiles and revokes their object URLs when exceeding cache bound', async () => {
        expect(MAX_TRICKPLAY_CACHE_ENTRIES).toBe(12);

        const events: ReceiverEvent[] = [];
        const subtitleRenderer = createMockSubtitleRenderer();
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );
        let nextBlobIndex = 0;
        const revokedUrls: string[] = [];
        const createObjectUrl = vi.fn((): string => {
            nextBlobIndex += 1;

            return `blob:https://jf.example/lru-${nextBlobIndex}`;
        });
        const revokeObjectUrl = vi.fn((url: string): void => {
            revokedUrls.push(url);
        });
        const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
        const client = createMockClient({
            fetchBinary: vi.fn(() => Promise.resolve(jpegBytes))
        });
        const enricher = createMediaEnricher({
            bitrateResolver,
            createObjectUrl,
            dispatch: (e) => {
                events.push(e);
            },
            getCapabilities: () => CAPS,
            getCapabilityOverrides: () => EMPTY_CAPABILITY_OVERRIDES,
            getClient: () => client,
            getCurrentTimeSec: () => 0,
            getMaxBitrateOverride: () => null,
            isDisposed: () => false,
            maxTrickplayCacheEntries: 2,
            revokeObjectUrl,
            subtitleRenderer
        });

        const tile0 = 'https://jf.example/Videos/m-1/Trickplay/320/0.jpg';
        const tile1 = 'https://jf.example/Videos/m-1/Trickplay/320/1.jpg';
        const tile2 = 'https://jf.example/Videos/m-1/Trickplay/320/2.jpg';

        await enricher.fetchTrickplayTile(tile0);
        await enricher.fetchTrickplayTile(tile1);
        expect(revokedUrls).toStrictEqual([]);

        await enricher.fetchTrickplayTile(tile0);
        expect(client.fetchBinary).toHaveBeenCalledTimes(2);

        await enricher.fetchTrickplayTile(tile2);
        expect(client.fetchBinary).toHaveBeenCalledTimes(3);
        expect(revokedUrls).toStrictEqual(['blob:https://jf.example/lru-2']);

        await enricher.fetchTrickplayTile(tile0);
        expect(client.fetchBinary).toHaveBeenCalledTimes(3);

        await enricher.fetchTrickplayTile(tile1);
        expect(client.fetchBinary).toHaveBeenCalledTimes(4);
        expect(revokedUrls).toStrictEqual([
            'blob:https://jf.example/lru-2',
            'blob:https://jf.example/lru-3'
        ]);

        enricher.dispose();
        expect(revokedUrls).toStrictEqual([
            'blob:https://jf.example/lru-2',
            'blob:https://jf.example/lru-3',
            'blob:https://jf.example/lru-1',
            'blob:https://jf.example/lru-4'
        ]);
    });

    test('loads up to 8 origin-scoped MKV font attachments, skips non-fonts/invalid/cross-origin entries, and cleans up on clear/abort/dispose', async () => {
        expect(MAX_FONT_ATTACHMENTS).toBe(8);

        const subtitleRenderer = createMockSubtitleRenderer();
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );
        const fontBytes = new Uint8Array([0x00, 0x01, 0x00, 0x00]);
        const registeredFamilies: string[] = [];
        const cleanedFamilies: string[] = [];
        let disposed = false;
        let fetchMode: 'failOne' | 'ok' | 'slow' = 'ok';
        let resolveSlowFetch: ((bytes: Uint8Array) => void) | undefined;
        let resolveSlowRegister: ((cleanup: () => void) => void) | undefined;
        let slowRegister = false;

        const client = createMockClient({
            fetchBinary: vi.fn((url: string) => {
                if (fetchMode === 'failOne' && url.endsWith('/Attachments/2')) {
                    return Promise.reject(new Error('font 404'));
                }

                if (fetchMode === 'slow') {
                    return new Promise<Uint8Array>((resolve) => {
                        resolveSlowFetch = resolve;
                    });
                }

                return Promise.resolve(fontBytes);
            })
        });

        const registerFontFace = vi.fn(
            (family: string): Promise<(() => void) | undefined> => {
                registeredFamilies.push(family);

                if (slowRegister) {
                    return new Promise<() => void>((resolve) => {
                        resolveSlowRegister = resolve;
                    });
                }

                if (family === 'NoCleanup') {
                    return Promise.resolve(undefined);
                }

                return Promise.resolve(() => {
                    cleanedFamilies.push(family);
                });
            }
        );

        const enricher = createMediaEnricher({
            bitrateResolver,
            dispatch: vi.fn(),
            getCapabilities: () => CAPS,
            getCapabilityOverrides: () => EMPTY_CAPABILITY_OVERRIDES,
            getClient: () => client,
            getCurrentTimeSec: () => 0,
            getMaxBitrateOverride: () => null,
            isDisposed: () => disposed,
            registerFontFace,
            subtitleRenderer
        });

        await enricher.loadFontAttachments('item-1', 'ms-1', [
            { FileName: 'cover.jpg', Index: 0, MimeType: 'image/jpeg' }
        ]);
        expect(client.fetchBinary).not.toHaveBeenCalled();

        const mixedAttachments: MediaAttachment[] = [
            { FileName: 'cover.png', Index: 0, MimeType: 'image/png' },
            {
                FileName: 'fonts/OpenSans-Regular.ttf',
                Index: 1,
                MimeType: 'application/x-truetype-font'
            },
            {
                FileName: 'sub\\NotoSans.otf',
                Index: 2,
                MimeType: 'font/otf'
            },
            {
                DeliveryUrl: 'https://evil.example/evil.ttf',
                FileName: 'Evil.ttf',
                Index: 3,
                MimeType: 'font/ttf'
            },
            {
                FileName: '.ttf',
                Index: 4,
                MimeType: 'font/ttf'
            },
            {
                FileName: 'MissingIndex.ttf',
                MimeType: 'font/ttf'
            },
            {
                Codec: 'woff2',
                Index: 5
            },
            {
                FileName: 'NoCleanup.woff2',
                Index: 6,
                MimeType: 'font/woff2'
            },
            {
                DeliveryUrl: '/Videos/item-1/ms-1/Attachments/7',
                FileName: 'RelativePath.ttf',
                Index: 7,
                MimeType: 'font/ttf'
            },
            {
                FileName: 'CappedOut.ttf',
                Index: 8,
                MimeType: 'font/ttf'
            }
        ];

        fetchMode = 'failOne';
        await enricher.loadFontAttachments('item-1', 'ms-1', mixedAttachments);
        expect(registeredFamilies).toStrictEqual([
            'OpenSans-Regular',
            'NoCleanup',
            'RelativePath'
        ]);
        expect(cleanedFamilies).toStrictEqual([]);

        enricher.clearFontAttachments();
        expect(cleanedFamilies).toStrictEqual([
            'OpenSans-Regular',
            'RelativePath'
        ]);

        fetchMode = 'ok';
        await enricher.loadFontAttachments('item-1', 'ms-1', [
            { FileName: 'TrackOne.ttf', Index: 1, MimeType: 'font/ttf' }
        ]);
        await enricher.loadFontAttachments('item-1', 'ms-1', [
            { FileName: 'TrackTwo.ttf', Index: 2, MimeType: 'font/ttf' }
        ]);
        expect(cleanedFamilies).toContain('TrackOne');
        expect(cleanedFamilies).not.toContain('TrackTwo');

        enricher.dispose();
        expect(cleanedFamilies).toContain('TrackTwo');

        fetchMode = 'slow';

        const abortedFetch = enricher.loadFontAttachments('item-1', 'ms-1', [
            { FileName: 'AbortedFetch.ttf', Index: 1, MimeType: 'font/ttf' }
        ]);

        enricher.clearFontAttachments();
        resolveSlowFetch?.(fontBytes);
        await abortedFetch;
        expect(registeredFamilies).not.toContain('AbortedFetch');

        const disposedFetch = enricher.loadFontAttachments('item-1', 'ms-1', [
            { FileName: 'DisposedFetch.ttf', Index: 1, MimeType: 'font/ttf' }
        ]);

        await flushMicrotasks();
        disposed = true;
        resolveSlowFetch?.(fontBytes);
        await disposedFetch;
        expect(registeredFamilies).not.toContain('DisposedFetch');

        disposed = false;
        fetchMode = 'ok';
        slowRegister = true;

        let lateCleanupCalled = false;
        const abortedRegister = enricher.loadFontAttachments('item-1', 'ms-1', [
            { FileName: 'AbortedReg.ttf', Index: 1, MimeType: 'font/ttf' }
        ]);

        await flushMicrotasks();
        enricher.clearFontAttachments();
        resolveSlowRegister?.(() => {
            lateCleanupCalled = true;
        });
        await abortedRegister;
        expect(lateCleanupCalled).toBe(true);

        let lateDisposedCleanupCalled = false;
        const disposedRegister = enricher.loadFontAttachments(
            'item-1',
            'ms-1',
            [{ FileName: 'DisposedReg.ttf', Index: 1, MimeType: 'font/ttf' }]
        );

        await flushMicrotasks();
        disposed = true;
        resolveSlowRegister?.(() => {
            lateDisposedCleanupCalled = true;
        });
        await disposedRegister;
        expect(lateDisposedCleanupCalled).toBe(true);
    });

    test('uses browser FontFace API by default when available and no-ops safely when FontFace or document is missing', async () => {
        const subtitleRenderer = createMockSubtitleRenderer();
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );
        const fontBytes = new Uint8Array([0x00, 0x01, 0x00, 0x00]);
        const client = createMockClient({
            fetchBinary: vi.fn(() => Promise.resolve(fontBytes))
        });
        const enricher = createMediaEnricher({
            bitrateResolver,
            dispatch: vi.fn(),
            getCapabilities: () => CAPS,
            getCapabilityOverrides: () => EMPTY_CAPABILITY_OVERRIDES,
            getClient: () => client,
            getCurrentTimeSec: () => 0,
            getMaxBitrateOverride: () => null,
            isDisposed: () => false,
            subtitleRenderer
        });

        await enricher.loadFontAttachments('item-1', 'ms-1', [
            { FileName: 'Fallback.ttf', Index: 1, MimeType: 'font/ttf' }
        ]);
        expect(client.fetchBinary).toHaveBeenCalledTimes(1);

        const addedFaces: FakeFontFace[] = [];
        const deletedFaces: FakeFontFace[] = [];

        try {
            vi.stubGlobal('FontFace', FakeFontFace);
            await enricher.loadFontAttachments('item-1', 'ms-1', [
                { FileName: 'NoDoc.ttf', Index: 1, MimeType: 'font/ttf' }
            ]);
            expect(addedFaces).toHaveLength(0);

            vi.stubGlobal('document', {
                fonts: {
                    add: (face: FakeFontFace): void => {
                        addedFaces.push(face);
                    },
                    delete: (face: FakeFontFace): boolean => {
                        deletedFaces.push(face);

                        return true;
                    }
                }
            });

            await enricher.loadFontAttachments('item-1', 'ms-1', [
                { FileName: 'AnimeFont.ttf', Index: 1, MimeType: 'font/ttf' },
                { FileName: '04b_03.ttf', Index: 2, MimeType: 'font/ttf' },
                {
                    FileName: 'Noto Sans (Bold).otf',
                    Index: 3,
                    MimeType: 'font/otf'
                },
                {
                    FileName: 'Bad"Quote\r\nFont.ttf',
                    Index: 4,
                    MimeType: 'font/ttf'
                }
            ]);
            expect(addedFaces).toHaveLength(4);
            expect(
                addedFaces[0]?.source instanceof Uint8Array &&
                    addedFaces[0].source.buffer === fontBytes.buffer
            ).toBe(true);
            expect(addedFaces.map((face) => face.family)).toStrictEqual([
                '"AnimeFont"',
                '"04b_03"',
                '"Noto Sans (Bold)"',
                '"Bad\\"QuoteFont"'
            ]);
            expect(quoteCssFontFamily('Back\\Slash"Name\r\n')).toBe(
                '"Back\\\\Slash\\"Name"'
            );
            expect(deletedFaces).toHaveLength(0);

            enricher.clearFontAttachments();
            expect(deletedFaces).toStrictEqual(addedFaces);

            // SharedArrayBuffer-backed bytes are safely copied into an ArrayBuffer view for FontFace
            const sharedBytes = new Uint8Array(new SharedArrayBuffer(4));

            sharedBytes.set([1, 2, 3, 4]);

            const sharedClient = createMockClient({
                fetchBinary: vi.fn(() => Promise.resolve(sharedBytes))
            });
            const sharedEnricher = createMediaEnricher({
                bitrateResolver,
                dispatch: vi.fn(),
                getCapabilities: () => CAPS,
                getCapabilityOverrides: () => EMPTY_CAPABILITY_OVERRIDES,
                getClient: () => sharedClient,
                getCurrentTimeSec: () => 0,
                getMaxBitrateOverride: () => null,
                isDisposed: () => false,
                subtitleRenderer
            });

            await sharedEnricher.loadFontAttachments('item-1', 'ms-1', [
                { FileName: 'SharedFont.ttf', Index: 1, MimeType: 'font/ttf' }
            ]);

            const lastFace = addedFaces[addedFaces.length - 1];

            expect(
                lastFace?.source instanceof Uint8Array &&
                    lastFace.source.buffer instanceof ArrayBuffer
            ).toBe(true);
            sharedEnricher.dispose();
        } finally {
            vi.unstubAllGlobals();
        }
    });

    test('invalidates subtitle cache and redraws at effective time after registering MKV fonts, skipping redraw when zero fonts load or aborted/disposed', async () => {
        const callOrder: string[] = [];
        const invalidateCache = vi.fn(() => {
            callOrder.push('invalidateCache');
        });
        const renderAtTime = vi.fn((timeSec: number) => {
            callOrder.push(`renderAtTime:${timeSec}`);
        });
        const subtitleRenderer = {
            ...createMockSubtitleRenderer(),
            invalidateCache,
            renderAtTime
        };
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );
        const fontBytes = new Uint8Array([0x00, 0x01, 0x00, 0x00]);
        let disposed = false;
        let resolveSecond: ((bytes: Uint8Array) => void) | undefined;
        let holdSecond = false;

        const client = createMockClient({
            fetchBinary: vi.fn((url: string) => {
                if (holdSecond && url.endsWith('/Attachments/2')) {
                    return new Promise<Uint8Array>((resolve) => {
                        resolveSecond = resolve;
                    });
                }

                return Promise.resolve(fontBytes);
            })
        });

        let returnCleanup = true;
        const enricher = createMediaEnricher({
            bitrateResolver,
            dispatch: vi.fn(),
            getCapabilities: () => CAPS,
            getCapabilityOverrides: () => EMPTY_CAPABILITY_OVERRIDES,
            getClient: () => client,
            getCurrentTimeSec: () => 5,
            getEffectiveTimeSec: () => 125.5,
            getMaxBitrateOverride: () => null,
            isDisposed: () => disposed,
            registerFontFace: vi.fn(() =>
                Promise.resolve(returnCleanup ? vi.fn() : undefined)
            ),
            subtitleRenderer
        });

        await enricher.loadFontAttachments('item-1', 'ms-1', [
            { FileName: 'Custom.ttf', Index: 1, MimeType: 'font/ttf' }
        ]);
        expect(callOrder).toStrictEqual([
            'invalidateCache',
            'renderAtTime:125.5'
        ]);

        // Zero fonts registered does not invalidate or redraw
        callOrder.length = 0;
        returnCleanup = false;
        await enricher.loadFontAttachments('item-1', 'ms-1', [
            { FileName: 'NoOp.ttf', Index: 1, MimeType: 'font/ttf' }
        ]);
        expect(callOrder).toStrictEqual([]);

        // Aborted after first font registers must not redraw
        returnCleanup = true;
        holdSecond = true;

        const abortedDual = enricher.loadFontAttachments('item-1', 'ms-1', [
            { FileName: 'Fast.ttf', Index: 1, MimeType: 'font/ttf' },
            { FileName: 'Slow.ttf', Index: 2, MimeType: 'font/ttf' }
        ]);

        await flushMicrotasks();
        enricher.clearFontAttachments();
        resolveSecond?.(fontBytes);
        await abortedDual;
        expect(callOrder).toStrictEqual([]);

        // Disposed after first font registers must not redraw
        const disposedDual = enricher.loadFontAttachments('item-1', 'ms-1', [
            { FileName: 'Fast.ttf', Index: 1, MimeType: 'font/ttf' },
            { FileName: 'Slow.ttf', Index: 2, MimeType: 'font/ttf' }
        ]);

        await flushMicrotasks();
        disposed = true;
        resolveSecond?.(fontBytes);
        await disposedDual;
        expect(callOrder).toStrictEqual([]);
    });

    test('loads VTT client subtitles with optional VttRenderStyle and resolves per-device preference profiles', async () => {
        const events: ReceiverEvent[] = [];
        const subtitleRenderer = createMockSubtitleRenderer();
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );
        const sampleVtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nHello VTT';
        const customAuth = Object.freeze({
            ...AUTH,
            deviceName: '  Living Room   TV  '
        });
        const client = createMockJellyfinClient(customAuth, {
            fetchText: vi.fn(() => Promise.resolve(sampleVtt)),
            getDisplayPreferences: vi.fn(() =>
                Promise.resolve({
                    CustomPrefs: {
                        ambientClock24h: 'true',
                        [DEVICE_PROFILES_PREF_KEY]: JSON.stringify({
                            'Bedroom TV': { tvTheme: 'cinema' },
                            'living room tv': {
                                forceStereoDownmix: true,
                                maxResolutionCap: '1080p',
                                tvTheme: 'oled'
                            }
                        }),
                        tvTheme: 'nord'
                    }
                })
            )
        });
        const enricher = createMediaEnricher({
            bitrateResolver,
            dispatch: (e) => {
                events.push(e);
            },
            getCapabilities: () => CAPS,
            getCapabilityOverrides: () => EMPTY_CAPABILITY_OVERRIDES,
            getClient: () => client,
            getCurrentTimeSec: () => 2,
            getMaxBitrateOverride: () => null,
            isDisposed: () => false,
            subtitleRenderer
        });

        const vttStyle = resolveVttRenderStyle(
            { textColor: '#FFFFFF' },
            { hdrDimming: true, isHdr: true, verticalOffsetPct: -4 }
        );

        await enricher.loadClientSubtitle(
            'vtt',
            'https://jf.example/sub.vtt',
            vttStyle
        );
        expect(client.fetchText).toHaveBeenCalledWith(
            'https://jf.example/sub.vtt',
            expect.any(AbortSignal)
        );
        expect(subtitleRenderer.loadVtt).toHaveBeenCalledWith(
            sampleVtt,
            vttStyle
        );
        expect(subtitleRenderer.renderAtTime).toHaveBeenLastCalledWith(2);

        await enricher.fetchPreferences();
        expect(events).toStrictEqual([
            {
                preferences: {
                    ...DEFAULT_RECEIVER_PREFERENCES,
                    ambientClock24h: true,
                    forceStereoDownmix: true,
                    maxResolutionCap: '1080p',
                    tvTheme: 'oled'
                },
                type: 'PreferencesLoaded'
            }
        ]);
    });

    test('prefetchNextItem skips opening server LiveStreams when the next queued item requires opening', async () => {
        const events: ReceiverEvent[] = [];
        const subtitleRenderer = createMockSubtitleRenderer();
        const bitrateResolver = createBitrateResolver(
            () => 40_000_000,
            () => 10_000
        );
        const openLiveStream = vi.fn(() => Promise.resolve({}));
        const client = createMockClient({
            getPlaybackInfo: vi.fn(() =>
                Promise.resolve({
                    MediaSources: [
                        {
                            Container: 'ts',
                            Id: 'live-next',
                            OpenToken: 'tok-next',
                            RequiresOpening: true,
                            SupportsTranscoding: true,
                            TranscodingContainer: 'mp4',
                            TranscodingSubProtocol: 'hls',
                            TranscodingUrl: '/live-next.m3u8'
                        }
                    ],
                    PlaySessionId: 'ps-live-next'
                })
            ),
            openLiveStream
        });
        const enricher = createMediaEnricher({
            bitrateResolver,
            dispatch: (e) => {
                events.push(e);
            },
            getCapabilities: () => CAPS,
            getCapabilityOverrides: () => EMPTY_CAPABILITY_OVERRIDES,
            getClient: () => client,
            getCurrentTimeSec: () => 0,
            getMaxBitrateOverride: () => null,
            isDisposed: () => false,
            subtitleRenderer
        });

        await enricher.prefetchNextItem(NEXT_EPISODE);
        expect(openLiveStream).not.toHaveBeenCalled();
        expect(events).toHaveLength(0);
    });
});
