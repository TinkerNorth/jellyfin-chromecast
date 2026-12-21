import { describe, expect, test } from 'vitest';
import {
    buildPauseChapterMarkers,
    buildPauseHudViewModel,
    buildPlaybackStats,
    formatCastApplicationState,
    formatEndsAtTime,
    formatRemainingTime,
    formatSubtitleOffsetLabel
} from '../formatting';
import { formatAmbientDate } from '../i18n';
import type { JellyfinItem, MediaSourceInfo } from '../jellyfinTypes';
import { createQueue } from '../queue';
import { createEmptySession, patchPlaybackSession } from '../reporting';
import { createInitialState } from '../state';
import { deriveViewModel } from '../viewModel';

const SERVER = 'https://jellyfin.example';

const MOVIE: JellyfinItem = {
    BackdropImageTags: ['bd-1'],
    CommunityRating: 8.4,
    CriticRating: 92,
    Genres: ['Sci-Fi', 'Drama'],
    Id: 'm-1',
    ImageTags: { Logo: 'logo-1', Primary: 'pri-1' },
    MediaType: 'Video',
    Name: 'Arrival',
    OfficialRating: 'PG-13',
    Overview: 'A linguist works with the military.',
    PremiereDate: '2016-11-11T00:00:00Z',
    ProductionYear: 2016,
    RunTimeTicks: 69_600_000_000,
    Type: 'Movie',
    UserData: { Played: false, PlayedPercentage: 42.6 }
};

describe('viewModel derivation and v4 overlays', () => {
    test('derives all 10 ReceiverViewModel modes and v4.3 overlays deterministically', () => {
        const bootStarting = createInitialState('starting');

        expect(deriveViewModel(bootStarting).mode).toBe('boot');
        expect(deriveViewModel(bootStarting).boot).toStrictEqual({
            stage: 'starting',
            statusLabel: 'Starting up…'
        });
        expect(
            deriveViewModel({ ...bootStarting, bootStage: 'checking_tv' }).boot
        ).toStrictEqual({
            stage: 'checking_tv',
            statusLabel: 'Checking TV capabilities…'
        });
        expect(
            deriveViewModel({
                ...bootStarting,
                bootStage: 'contacting_jellyfin'
            }).boot
        ).toStrictEqual({
            stage: 'contacting_jellyfin',
            statusLabel: 'Contacting Jellyfin…'
        });

        const initial = createInitialState();
        const auth = {
            accessToken: 'tok',
            clientVersion: '4.3.0',
            deviceId: 'dev',
            deviceName: 'TV',
            serverAddress: SERVER
        };

        const errorState = {
            ...bootStarting,
            recoveryError: {
                guidance: 'Check network.',
                headline: 'Having trouble reaching Jellyfin',
                kind: 'network' as const,
                techCode: 'ConnectionError'
            }
        };
        const errorVm = deriveViewModel(errorState);

        expect(errorVm.mode).toBe('error');
        expect(errorVm.recoveryError?.kind).toBe('network');
        expect('errorBanner' in errorVm).toBe(false);
        expect(errorVm.boot).toBeNull();

        const photoItem: JellyfinItem = {
            Id: 'p-1',
            ImageTags: { Primary: 'pt-1' },
            MediaType: 'Photo',
            Name: 'Sunset',
            Type: 'Photo'
        };

        expect(
            deriveViewModel({
                ...initial,
                auth,
                pendingItem: photoItem,
                phase: 'resolving'
            })
        ).toMatchObject({
            loading: { mediaNoun: 'PHOTO', statusLabel: 'Loading photo…' },
            mode: 'loading',
            photo: null
        });

        const photoPlayingVm = deriveViewModel(
            {
                ...initial,
                auth,
                phase: 'playing',
                photoCaptionVisibleUntilMs: 5_000,
                queue: createQueue([photoItem], 0),
                session: patchPlaybackSession(createEmptySession(), {
                    item: photoItem,
                    itemId: 'p-1'
                })
            },
            3_000
        );

        expect(photoPlayingVm.mode).toBe('photo');
        expect(photoPlayingVm.photo?.captionVisible).toBe(true);
        expect(
            deriveViewModel(
                {
                    ...initial,
                    auth,
                    phase: 'paused',
                    photoCaptionVisibleUntilMs: 0,
                    queue: createQueue([photoItem], 0),
                    session: patchPlaybackSession(createEmptySession(), {
                        item: photoItem,
                        itemId: 'p-1'
                    })
                },
                10_000
            ).photo?.captionVisible
        ).toBe(true);

        const audiobookItem: JellyfinItem = {
            Id: 'ab-1',
            MediaType: 'Audio',
            Name: 'Dune',
            RunTimeTicks: 36_000_000_000,
            Type: 'AudioBook'
        };
        const audiobookVm = deriveViewModel(
            {
                ...initial,
                auth,
                bufferingSinceMs: 1_000,
                phase: 'buffering',
                session: patchPlaybackSession(createEmptySession(), {
                    item: audiobookItem,
                    itemId: 'ab-1'
                })
            },
            1_500
        );

        expect(audiobookVm.mode).toBe('audiobook');
        expect(audiobookVm.audiobook?.isBuffering).toBe(true);
        expect(audiobookVm.mediaBadges).toStrictEqual([]);

        expect(
            deriveViewModel({
                ...initial,
                pendingItem: audiobookItem,
                phase: 'resolving'
            }).loading?.mediaNoun
        ).toBe('AUDIOBOOK');

        expect(
            deriveViewModel({
                ...initial,
                pendingItem: { ...MOVIE, Taglines: ['  Why are they here?  '] },
                phase: 'resolving'
            }).loading
        ).toMatchObject({
            mediaNoun: 'MOVIE',
            tagline: 'Why are they here?'
        });

        expect(
            deriveViewModel({
                ...initial,
                pendingItem: { Name: 'Ep 1', Type: 'Episode' },
                phase: 'resolving'
            }).loading?.mediaNoun
        ).toBe('EPISODE');

        expect(
            deriveViewModel({
                ...initial,
                pendingItem: {
                    MediaType: 'Audio',
                    Name: 'Song',
                    Type: 'Audio'
                },
                phase: 'resolving'
            }).loading?.mediaNoun
        ).toBe('TRACK');

        expect(
            deriveViewModel({
                ...initial,
                pendingItem: { Name: 'Clip', Type: 'Video' },
                phase: 'resolving'
            }).loading?.mediaNoun
        ).toBe('VIDEO');

        expect(
            deriveViewModel({
                ...initial,
                cinemaIntroFeatureTitle: 'Arrival',
                pendingItem: MOVIE,
                phase: 'resolving',
                recoveryReason: 'Switching to SDR'
            }).loading
        ).toMatchObject({
            isCinemaIntro: true,
            mediaNoun: 'CINEMA INTRO',
            recoveryReason: 'Switching to SDR',
            statusLabel: 'Optimizing stream for this TV…'
        });

        expect(
            deriveViewModel({
                ...initial,
                pendingItem: { Name: 'News', Type: 'TvChannel' },
                phase: 'resolving',
                session: patchPlaybackSession(createEmptySession(), {
                    itemId: 'ch-live',
                    mediaSource: {
                        MediaStreams: [
                            { Height: 1080, Type: 'Video', Width: 1920 }
                        ]
                    }
                })
            }).loading
        ).toMatchObject({
            badges: ['1080p'],
            isLiveTv: true,
            mediaNoun: 'LIVE TV'
        });

        const basePlaying = {
            ...initial,
            auth,
            cinemaIntroFeatureTitle: 'Arrival',
            connectedSenderCount: 2,
            hasRenderedFirstFrame: true,
            isShuttingDown: true,
            mediaBadgesVisibleUntilMs: 5_000,
            osdToast: {
                accent: 'frost' as const,
                expiresAtMs: 5_000,
                kind: 'volume' as const,
                label: 'Volume 60%'
            },
            phase: 'playing' as const,
            session: patchPlaybackSession(createEmptySession(), {
                item: MOVIE,
                itemId: 'm-1'
            }),
            volume: { level: 0.6, muted: true },
            wsReconnectAttempt: 2,
            wsStatus: 'reconnecting' as const
        };

        const playingRichVm = deriveViewModel(basePlaying, 2_000);

        expect(playingRichVm.mode).toBe('playback');
        expect(playingRichVm.cinemaIntroBanner).toBe(
            'Cinema Intro · Up next: Arrival'
        );
        expect(playingRichVm.osdToast?.label).toBe('Volume 60%');
        expect(playingRichVm.wsReconnecting).toBe(true);
        expect(playingRichVm.isMuted).toBe(true);
        expect(playingRichVm.isShuttingDown).toBe(true);
        expect(playingRichVm.connectedSenderCount).toBe(2);
        expect(playingRichVm.loaderStyle).toBe('shimmer-nord');
        expect(playingRichVm.showAmbientFanart).toBe(true);
        expect(playingRichVm.rebufferCapsule).toBeNull();
        expect(playingRichVm.pauseHud).toBeNull();
        expect(playingRichVm.liveTv).toBeNull();

        expect(
            deriveViewModel({ ...basePlaying, wsReconnectAttempt: 1 }, 6_000)
        ).toMatchObject({
            cinemaIntroBanner: null,
            osdToast: null,
            wsReconnecting: false
        });

        expect(
            deriveViewModel(
                {
                    ...basePlaying,
                    recoveryReason: 'Falling back to SDR video'
                },
                2_000
            ).rebufferCapsule
        ).toStrictEqual({
            accent: 'amber',
            badge: null,
            label: 'Optimizing stream for this TV…',
            sublabel: 'Falling back to SDR video'
        });

        expect(
            deriveViewModel(
                {
                    ...basePlaying,
                    syncPlay: {
                        groupId: 'sp-1',
                        groupName: 'Movie Night',
                        groupState: 'playing',
                        participants: ['Alex'],
                        pendingSyncUntilMs: 4_000
                    }
                },
                2_000
            ).rebufferCapsule
        ).toStrictEqual({
            accent: 'violet',
            badge: 'SYNCPLAY',
            label: 'Syncing with watch party…',
            sublabel: null
        });

        expect(
            deriveViewModel(
                {
                    ...basePlaying,
                    syncPlay: {
                        groupId: 'sp-1',
                        groupName: 'Movie Night',
                        groupState: 'waiting',
                        participants: ['Alex'],
                        pendingSyncUntilMs: null
                    }
                },
                2_000
            ).rebufferCapsule
        ).toStrictEqual({
            accent: 'violet',
            badge: 'SYNCPLAY',
            label: 'Waiting for watch party…',
            sublabel: null
        });

        expect(
            deriveViewModel(
                {
                    ...basePlaying,
                    bufferingSinceMs: 1_500,
                    phase: 'buffering'
                },
                1_700
            ).rebufferCapsule
        ).toBeNull();

        expect(
            deriveViewModel(
                {
                    ...basePlaying,
                    bufferingSinceMs: 1_500,
                    phase: 'buffering'
                },
                1_800
            ).rebufferCapsule
        ).toStrictEqual({
            accent: 'frost',
            badge: null,
            label: 'Buffering…',
            sublabel: null
        });

        expect(
            deriveViewModel(
                {
                    ...basePlaying,
                    hasRenderedFirstFrame: false,
                    pausedSinceMs: 1_000,
                    phase: 'paused'
                },
                121_000
            )
        ).toMatchObject({
            mode: 'playback',
            pauseHud: { isDimmed: true, title: 'Arrival' },
            rebufferCapsule: null
        });

        const liveTvPlayingVm = deriveViewModel(
            {
                ...basePlaying,
                session: patchPlaybackSession(createEmptySession(), {
                    item: {
                        ChannelName: 'CNN',
                        Id: 'ch-cnn',
                        Type: 'TvChannel'
                    },
                    mediaSource: { IsInfiniteStream: true }
                })
            },
            2_000
        );

        expect(liveTvPlayingVm.liveTv?.channelName).toBe('CNN');

        const syncPlayLobbyNamed = deriveViewModel({
            ...initial,
            auth,
            pendingItem: MOVIE,
            phase: 'idle',
            syncPlay: {
                groupId: 'sp-1',
                groupName: 'Friday Night',
                groupState: 'waiting',
                participants: ['Alex', 'Sam'],
                pendingSyncUntilMs: null
            }
        });

        expect(syncPlayLobbyNamed.mode).toBe('syncplay_lobby');
        expect(syncPlayLobbyNamed.syncPlayLobby).toStrictEqual({
            backdropUrl:
                'https://jellyfin.example/Items/m-1/Images/Backdrop/0?tag=bd-1&maxWidth=1920&quality=85',
            groupName: 'Friday Night',
            itemSubtitle: '2016  •  PG-13  •  1h 56m',
            itemTitle: 'Arrival',
            participants: ['Alex', 'Sam'],
            statusLabel: 'Waiting for watch party…'
        });

        const syncPlayLobbyFallback = deriveViewModel({
            ...initial,
            phase: 'idle',
            syncPlay: {
                groupId: 'sp-2',
                groupName: '   ',
                groupState: 'idle',
                participants: [],
                pendingSyncUntilMs: null
            }
        });

        expect(syncPlayLobbyFallback.syncPlayLobby).toStrictEqual({
            backdropUrl: null,
            groupName: 'Watch Party',
            itemSubtitle: '',
            itemTitle: null,
            participants: [],
            statusLabel: 'Waiting for watch party…'
        });
        expect(
            deriveViewModel({
                ...initial,
                phase: 'idle',
                syncPlay: {
                    groupId: 'sp-3',
                    groupName: null,
                    groupState: 'idle',
                    participants: [],
                    pendingSyncUntilMs: null
                }
            }).syncPlayLobby?.groupName
        ).toBe('Watch Party');

        const detailsSkeletonVm = deriveViewModel({
            ...initial,
            details: null,
            detailsLoadingItemId: 'item-loading',
            overlayIntent: 'details',
            phase: 'idle'
        });

        expect(detailsSkeletonVm.mode).toBe('details');
        expect(detailsSkeletonVm.details).toBeNull();
        expect(detailsSkeletonVm.detailsLoading).toBe(true);

        const trickplayTimeVm = deriveViewModel(
            {
                ...basePlaying,
                trickplayBlobUrl: 'blob:tile',
                trickplayPreview: {
                    height: 180,
                    offsetX: 0,
                    offsetY: 0,
                    tileIndex: 0,
                    timestampSec: 252,
                    url: 'https://jellyfin.example/t.jpg',
                    width: 320
                },
                trickplayVisibleUntilMs: 5_000
            },
            2_000
        );

        expect(trickplayTimeVm.trickplayTimeLabel).toBe('4:12');
    });

    test('protects OLED pause dimming, suppresses Live TV bar while paused, and derives pure errorCountdownSec', () => {
        const initial = createInitialState();
        const auth = {
            accessToken: 'tok',
            clientVersion: '4.3.0',
            deviceId: 'dev',
            deviceName: 'TV',
            serverAddress: SERVER
        };
        const movieWithVideo = patchPlaybackSession(createEmptySession(), {
            item: MOVIE,
            itemId: 'm-1',
            mediaSource: {
                MediaStreams: [{ Height: 1080, Type: 'Video', Width: 1920 }]
            }
        });

        const pausedActiveVm = deriveViewModel(
            {
                ...initial,
                auth,
                hasRenderedFirstFrame: true,
                mediaBadgesVisibleUntilMs: 5_000,
                pausedSinceMs: 10_000,
                phase: 'paused',
                session: movieWithVideo
            },
            20_000
        );

        expect(pausedActiveVm.pauseHud?.isDimmed).toBe(false);
        expect(pausedActiveVm.mediaBadges).toStrictEqual(['1080p']);
        expect(pausedActiveVm.errorCountdownSec).toBeNull();

        const pausedDimmedVm = deriveViewModel(
            {
                ...initial,
                auth,
                hasRenderedFirstFrame: true,
                mediaBadgesVisibleUntilMs: 5_000,
                pausedSinceMs: 10_000,
                phase: 'paused',
                session: movieWithVideo
            },
            130_000
        );

        expect(pausedDimmedVm.pauseHud?.isDimmed).toBe(true);
        expect(pausedDimmedVm.mediaBadges).toStrictEqual([]);

        const liveTvSession = patchPlaybackSession(createEmptySession(), {
            item: {
                ChannelName: 'BBC One',
                Id: 'ch-bbc',
                Type: 'TvChannel'
            },
            itemId: 'ch-bbc',
            mediaSource: {
                IsInfiniteStream: true,
                MediaStreams: [{ Height: 1080, Type: 'Video', Width: 1920 }]
            }
        });

        const liveTvPlayingVm = deriveViewModel(
            {
                ...initial,
                auth,
                hasRenderedFirstFrame: true,
                mediaBadgesVisibleUntilMs: 5_000,
                phase: 'playing',
                session: liveTvSession
            },
            2_000
        );

        expect(liveTvPlayingVm.pauseHud).toBeNull();
        expect(liveTvPlayingVm.liveTv?.channelName).toBe('BBC One');

        const liveTvPausedVm = deriveViewModel(
            {
                ...initial,
                auth,
                hasRenderedFirstFrame: true,
                mediaBadgesVisibleUntilMs: 5_000,
                pausedSinceMs: 2_000,
                phase: 'paused',
                session: liveTvSession
            },
            3_000
        );

        expect(liveTvPausedVm.pauseHud?.isLive).toBe(true);
        expect(liveTvPausedVm.pauseHud?.isDimmed).toBe(false);
        expect(liveTvPausedVm.liveTv).toBeNull();
        expect(liveTvPausedVm.mediaBadges).toStrictEqual(['1080p']);

        const liveTvDimmedVm = deriveViewModel(
            {
                ...initial,
                auth,
                hasRenderedFirstFrame: true,
                mediaBadgesVisibleUntilMs: 5_000,
                pausedSinceMs: 2_000,
                phase: 'paused',
                session: liveTvSession
            },
            122_000
        );

        expect(liveTvDimmedVm.pauseHud?.isDimmed).toBe(true);
        expect(liveTvDimmedVm.liveTv).toBeNull();
        expect(liveTvDimmedVm.mediaBadges).toStrictEqual([]);

        expect(
            deriveViewModel(
                {
                    ...initial,
                    recoveryError: {
                        guidance: 'Check network.',
                        headline: 'Network error',
                        kind: 'network',
                        techCode: 'ERR'
                    }
                },
                10_000
            ).errorCountdownSec
        ).toBeNull();

        expect(
            deriveViewModel(
                {
                    ...initial,
                    recoveryError: {
                        autoReturnAtMs: 70_000,
                        guidance: 'Check network.',
                        headline: 'Network error',
                        kind: 'network',
                        nextRetryAtMs: 13_200,
                        techCode: 'ERR'
                    }
                },
                10_000
            ).errorCountdownSec
        ).toBe(4);

        expect(
            deriveViewModel(
                {
                    ...initial,
                    recoveryError: {
                        guidance: 'Not found.',
                        headline: 'Missing',
                        kind: 'not_found',
                        skipNextAtMs: 10_001,
                        techCode: '404'
                    }
                },
                10_000
            ).errorCountdownSec
        ).toBe(1);

        expect(
            deriveViewModel(
                {
                    ...initial,
                    recoveryError: {
                        autoReturnAtMs: 70_000,
                        guidance: 'Fatal.',
                        headline: 'Failed',
                        kind: 'fatal',
                        techCode: '500'
                    }
                },
                10_000
            ).errorCountdownSec
        ).toBe(60);

        expect(
            deriveViewModel(
                {
                    ...initial,
                    recoveryError: {
                        autoReturnAtMs: 10_000,
                        guidance: 'Fatal.',
                        headline: 'Failed',
                        kind: 'fatal',
                        techCode: '500'
                    }
                },
                10_000
            ).errorCountdownSec
        ).toBe(0);

        expect(
            deriveViewModel(
                {
                    ...initial,
                    recoveryError: {
                        guidance: 'Network.',
                        headline: 'Offline',
                        kind: 'network',
                        nextRetryAtMs: 9_000,
                        techCode: 'ERR'
                    }
                },
                10_000
            ).errorCountdownSec
        ).toBe(0);
    });

    test('covers v4.4 formatting helpers (remaining time, ends-at clock, chapter markers, Cast app status) and viewModel fields', () => {
        expect(formatRemainingTime(0)).toBe('');
        expect(formatRemainingTime(-5)).toBe('');
        expect(formatRemainingTime(Number.NaN)).toBe('');
        expect(formatRemainingTime(90)).toBe('-01:30');
        expect(formatRemainingTime(125, 2)).toBe('-01:03');
        expect(formatRemainingTime(3_700, 0)).toBe('-1:01:40');

        const fixedNow = Date.UTC(2026, 0, 15, 20, 0, 0);

        expect(formatEndsAtTime(Number.NaN, 600, 1, true, 'en')).toBe('');
        expect(formatEndsAtTime(fixedNow, 0, 1, true, 'en')).toBe('');
        expect(formatEndsAtTime(fixedNow, -10, 1, true, 'en')).toBe('');
        expect(formatEndsAtTime(fixedNow, 1e16, 1, true, 'en')).toBe('');

        const endsAt24 = formatEndsAtTime(fixedNow, 1_800, 1, true, 'en');
        const endsAtFast = formatEndsAtTime(fixedNow, 1_800, 2, false, 'de');
        const endsAtZeroRate = formatEndsAtTime(fixedNow, 600, 0, true, 'en');

        expect(endsAt24).toContain('Ends at ');
        expect(endsAtFast).toContain('Endet um ');
        expect(endsAtZeroRate).toContain('Ends at ');

        expect(buildPauseChapterMarkers(null, 10, 100)).toStrictEqual([]);
        expect(
            buildPauseChapterMarkers({ Chapters: [] }, 10, 100)
        ).toStrictEqual([]);
        expect(
            buildPauseChapterMarkers(
                { Chapters: [{ Name: 'Start', StartPositionTicks: 0 }] },
                10,
                0
            )
        ).toStrictEqual([]);
        expect(
            buildPauseChapterMarkers(
                {
                    Chapters: [
                        { Name: 'Start', StartPositionTicks: 0 },
                        { Name: 'End', StartPositionTicks: 1_000_000_000 },
                        { Name: 'Bad', StartPositionTicks: Number.NaN }
                    ]
                },
                50,
                100
            )
        ).toStrictEqual([]);

        const chapterItem: JellyfinItem = {
            ...MOVIE,
            Chapters: [
                { Name: 'Intro', StartPositionTicks: 0 },
                { Name: '  Act II  ', StartPositionTicks: 500_000_000 },
                { StartPositionTicks: 250_000_000 },
                { Name: 'Finale', StartPositionTicks: 750_000_000 },
                { Name: 'EOF', StartPositionTicks: 1_000_000_000 }
            ]
        };

        expect(buildPauseChapterMarkers(chapterItem, 60, 100)).toStrictEqual([
            { isActive: false, name: '', positionPct: 25 },
            { isActive: true, name: 'Act II', positionPct: 50 },
            { isActive: false, name: 'Finale', positionPct: 75 }
        ]);
        expect(
            buildPauseChapterMarkers(chapterItem, Number.NaN, 100)
        ).toStrictEqual([
            { isActive: false, name: '', positionPct: 25 },
            { isActive: false, name: 'Act II', positionPct: 50 },
            { isActive: false, name: 'Finale', positionPct: 75 }
        ]);

        expect(
            formatCastApplicationState({
                groupName: '  Friday Night  ',
                locale: 'en',
                mode: 'syncplay_lobby'
            })
        ).toBe('SyncPlay • Friday Night');
        expect(
            formatCastApplicationState({
                groupName: '   ',
                locale: 'en',
                mode: 'syncplay_lobby'
            })
        ).toBe('SyncPlay • Watch Party');
        expect(
            formatCastApplicationState({
                item: MOVIE,
                locale: 'en',
                mode: 'loading'
            })
        ).toBe('Loading: Arrival');
        expect(
            formatCastApplicationState({
                item: null,
                locale: 'en',
                mode: 'loading'
            })
        ).toBe('Ready to cast • TinkerNorth');
        expect(
            formatCastApplicationState({
                isPaused: false,
                item: MOVIE,
                locale: 'en',
                mode: 'music'
            })
        ).toBe('Listening: Arrival');
        expect(
            formatCastApplicationState({
                isPaused: true,
                item: MOVIE,
                locale: 'en',
                mode: 'audiobook'
            })
        ).toBe('Paused: Arrival');
        expect(
            formatCastApplicationState({
                item: null,
                locale: 'en',
                mode: 'music'
            })
        ).toBe('Ready to cast • TinkerNorth');
        expect(
            formatCastApplicationState({
                isPaused: false,
                item: MOVIE,
                locale: 'en',
                mode: 'photo'
            })
        ).toBe('Viewing: Arrival');
        expect(
            formatCastApplicationState({
                isPaused: true,
                item: MOVIE,
                locale: 'en',
                mode: 'photo'
            })
        ).toBe('Paused: Arrival');
        expect(
            formatCastApplicationState({
                item: null,
                locale: 'en',
                mode: 'photo'
            })
        ).toBe('Ready to cast • TinkerNorth');
        expect(
            formatCastApplicationState({
                item: MOVIE,
                locale: 'en',
                mode: 'details'
            })
        ).toBe('Viewing: Arrival');
        expect(
            formatCastApplicationState({
                item: null,
                locale: 'en',
                mode: 'details'
            })
        ).toBe('Ready to cast • TinkerNorth');
        expect(
            formatCastApplicationState({
                isPaused: false,
                item: MOVIE,
                locale: 'en',
                mode: 'playback'
            })
        ).toBe('Playing: Arrival');
        expect(
            formatCastApplicationState({
                isPaused: true,
                item: MOVIE,
                locale: 'en',
                mode: 'playback'
            })
        ).toBe('Paused: Arrival');
        expect(
            formatCastApplicationState({
                item: null,
                locale: 'en',
                mode: 'playback'
            })
        ).toBe('Ready to cast • TinkerNorth');
        expect(
            formatCastApplicationState({
                locale: 'en',
                mode: 'waiting'
            })
        ).toBe('Ready to cast • TinkerNorth');

        const pauseWithExtras = buildPauseHudViewModel(
            patchPlaybackSession(createEmptySession(), {
                canClientSeek: true,
                item: chapterItem,
                runtimeTicks: 1_000_000_000
            }),
            50,
            SERVER,
            {
                clock24h: true,
                isDimmed: false,
                isSyncPlay: false,
                locale: 'en',
                nowMs: fixedNow,
                pauseHudStyle: 'minimal',
                playbackRate: 1,
                sleepTimerLabel: '  Sleep in 15m  '
            }
        );

        expect(pauseWithExtras?.chapters).toHaveLength(3);
        expect(pauseWithExtras?.endsAtLabel).toContain('Ends at ');
        expect(pauseWithExtras?.remainingLabel).toBe('-00:50');
        expect(pauseWithExtras?.sleepTimerLabel).toBe('Sleep in 15m');
        expect(pauseWithExtras?.style).toBe('minimal');

        const blankSleepPause = buildPauseHudViewModel(
            patchPlaybackSession(createEmptySession(), {
                item: MOVIE,
                runtimeTicks: 1_000_000_000
            }),
            50,
            SERVER,
            {
                isDimmed: false,
                isSyncPlay: false,
                playbackRate: 1,
                sleepTimerLabel: '   '
            }
        );

        expect(blankSleepPause?.sleepTimerLabel).toBeNull();

        const shelfItems = Object.freeze([
            Object.freeze({
                id: 'm-1',
                imageUrl: 'https://jellyfin.example/img.jpg',
                item: MOVIE,
                progressPct: 45,
                subtitle: '2016',
                title: 'Arrival'
            })
        ]);
        const initial = createInitialState();
        const waitingVm = deriveViewModel(
            {
                ...initial,
                breadcrumbs: Object.freeze([
                    Object.freeze({
                        detail: 'DirectPlay Arrival',
                        kind: 'playback_ready',
                        timestampMs: fixedNow
                    })
                ]),
                browseItems: shelfItems,
                preferences: {
                    ...initial.preferences,
                    ambientMinimalMode: true,
                    lyricsFontSize: 'large',
                    pauseHudStyle: 'minimal',
                    showMusicVisualizer: false,
                    tvTheme: 'oled',
                    uiScale: 'large'
                },
                sleepTimer: Object.freeze({
                    expiresAtMs: null,
                    mode: 'end_of_item',
                    totalMinutes: null
                })
            },
            fixedNow
        );

        expect(waitingVm.ambientMinimalMode).toBe(true);
        expect(waitingVm.breadcrumbs).toHaveLength(1);
        expect(waitingVm.breadcrumbs[0]).toContain(
            'playback_ready: DirectPlay Arrival'
        );
        expect(waitingVm.browseShelf).toStrictEqual([]);
        expect(waitingVm.castAppStatusText).toBe('Ready to cast • TinkerNorth');
        expect(waitingVm.lyricsFontSize).toBe('large');
        expect(waitingVm.showMusicVisualizer).toBe(false);
        expect(waitingVm.sleepTimerLabel).toBe('Sleep after current');
        expect(waitingVm.tvTheme).toBe('oled');
        expect(waitingVm.uiScale).toBe('large');

        const waitingWithShelfVm = deriveViewModel(
            {
                ...initial,
                browseItems: shelfItems,
                preferences: {
                    ...initial.preferences,
                    ambientMinimalMode: false
                }
            },
            fixedNow
        );

        expect(waitingWithShelfVm.mode).toBe('waiting');
        expect(waitingWithShelfVm.browseShelf).toBe(shelfItems);

        const detailsVm = deriveViewModel(
            {
                ...initial,
                browseItems: shelfItems,
                details: {
                    backdropUrl: null,
                    item: MOVIE,
                    logoUrl: null,
                    posterUrl: null
                },
                overlayIntent: 'details'
            },
            fixedNow
        );

        expect(detailsVm.mode).toBe('details');
        expect(detailsVm.browseShelf).toStrictEqual([]);
        expect(detailsVm.castAppStatusText).toBe('Viewing: Arrival');

        const detailsLoadingVm = deriveViewModel(
            {
                ...initial,
                detailsLoadingItemId: 'm-1',
                overlayIntent: 'details'
            },
            fixedNow
        );

        expect(detailsLoadingVm.mode).toBe('details');
        expect(detailsLoadingVm.castAppStatusText).toBe(
            'Ready to cast • TinkerNorth'
        );

        const sleepMinutesVm = deriveViewModel(
            {
                ...initial,
                hasRenderedFirstFrame: true,
                phase: 'paused',
                preferences: {
                    ...initial.preferences,
                    ambientClock24h: true,
                    pauseHudStyle: 'minimal'
                },
                session: patchPlaybackSession(createEmptySession(), {
                    canClientSeek: true,
                    item: chapterItem,
                    runtimeTicks: 1_000_000_000
                }),
                sleepTimer: Object.freeze({
                    expiresAtMs: fixedNow + 12 * 60_000 + 1_000,
                    mode: 'minutes',
                    totalMinutes: 15
                })
            },
            fixedNow
        );

        expect(sleepMinutesVm.sleepTimerLabel).toBe('Sleep in 13m');
        expect(sleepMinutesVm.pauseHud?.sleepTimerLabel).toBe('Sleep in 13m');
        expect(sleepMinutesVm.pauseHud?.style).toBe('minimal');
        expect(sleepMinutesVm.pauseHud?.endsAtLabel).toContain('Ends at ');
        expect(sleepMinutesVm.castAppStatusText).toBe('Paused: Arrival');

        const sleepNullExpiryVm = deriveViewModel(
            {
                ...initial,
                sleepTimer: Object.freeze({
                    expiresAtMs: null,
                    mode: 'minutes',
                    totalMinutes: 1
                })
            },
            fixedNow
        );

        expect(sleepNullExpiryVm.sleepTimerLabel).toBe('Sleep in 1m');
    });

    test('covers v4.5 subtitle sync formatting, pause HUD/stats sync + transcode reasons, and viewModel ambientDate/customAccentHex/subtitleOffsetMs', () => {
        expect(formatSubtitleOffsetLabel(0)).toBe('0.0s');
        expect(formatSubtitleOffsetLabel(-0)).toBe('0.0s');
        expect(formatSubtitleOffsetLabel(Number.NaN)).toBe('0.0s');
        expect(formatSubtitleOffsetLabel(Number.POSITIVE_INFINITY)).toBe(
            '0.0s'
        );
        expect(formatSubtitleOffsetLabel(Number.NEGATIVE_INFINITY)).toBe(
            '0.0s'
        );
        expect(formatSubtitleOffsetLabel(3)).toBe('0.0s');
        expect(formatSubtitleOffsetLabel(-4)).toBe('0.0s');
        expect(formatSubtitleOffsetLabel(50)).toBe('+0.05s');
        expect(formatSubtitleOffsetLabel(500)).toBe('+0.5s');
        expect(formatSubtitleOffsetLabel(-500)).toBe('-0.5s');
        expect(formatSubtitleOffsetLabel(1_250)).toBe('+1.25s');
        expect(formatSubtitleOffsetLabel(-1_250)).toBe('-1.25s');
        expect(formatSubtitleOffsetLabel(2_000)).toBe('+2.0s');
        expect(formatSubtitleOffsetLabel(-2_000)).toBe('-2.0s');
        expect(formatSubtitleOffsetLabel(5_000)).toBe('+5.0s');
        expect(formatSubtitleOffsetLabel(-5_000)).toBe('-5.0s');

        const transcodeSource: MediaSourceInfo = {
            Bitrate: 24_000_000,
            Container: 'mkv',
            Id: 'src-tx-v45',
            MediaStreams: [
                {
                    Codec: 'hevc',
                    Height: 2160,
                    Index: 0,
                    Type: 'Video',
                    VideoRange: 'HDR',
                    VideoRangeType: 'HDR10',
                    Width: 3840
                },
                {
                    Channels: 8,
                    Codec: 'truehd',
                    Index: 1,
                    Type: 'Audio'
                },
                {
                    Codec: 'vtt',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/en.vtt',
                    DisplayTitle: 'English',
                    Index: 2,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'vtt',
                    DeliveryMethod: 'Hls',
                    DisplayTitle: 'English (HLS)',
                    Index: 3,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'pgssub',
                    DeliveryMethod: 'Encode',
                    DisplayTitle: 'English (Burn)',
                    Index: 4,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'ass',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/en.ass',
                    DisplayTitle: 'English (ASS)',
                    Index: 5,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'pgssub',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/en.sup',
                    DisplayTitle: 'English (PGS)',
                    Index: 6,
                    Type: 'Subtitle'
                }
            ],
            SupportsDirectPlay: false,
            SupportsDirectStream: false,
            SupportsTranscoding: true,
            TranscodingContainer: 'mp4',
            TranscodingSubProtocol: 'hls',
            TranscodingUrl:
                '/videos/m-1/main.m3u8?TranscodeReasons=VideoRangeTypeNotSupported,AudioCodecNotSupported&VideoCodec=h264&AudioCodec=aac'
        };
        const transcodeSession = patchPlaybackSession(createEmptySession(), {
            audioStreamIndex: 1,
            canClientSeek: true,
            hasActiveClientSubtitle: true,
            item: MOVIE,
            itemId: 'm-1',
            mediaSource: transcodeSource,
            mediaSourceId: 'src-tx-v45',
            playMethod: 'Transcode',
            playSessionId: 'ps-tx-v45',
            runtimeTicks: 69_600_000_000,
            subtitleStreamIndex: 2
        });
        const vmAuth = Object.freeze({
            accessToken: 'tok-v45',
            clientVersion: '4.5.0',
            deviceId: 'dev-v45',
            deviceName: 'Living Room',
            serverAddress: SERVER
        });

        const pauseWithSyncAndReason = buildPauseHudViewModel(
            transcodeSession,
            1_000,
            SERVER,
            {
                isDimmed: false,
                isSyncPlay: false,
                locale: 'en',
                playbackRate: 1,
                subtitleOffsetMs: 500,
                transcodeReasonLabel: '  Tone-mapping HDR → SDR  '
            }
        );

        expect(pauseWithSyncAndReason?.subtitleOffsetLabel).toBe(
            'Subtitle sync: +0.5s'
        );
        expect(pauseWithSyncAndReason?.transcodeReasonLabel).toBe(
            'Tone-mapping HDR → SDR'
        );

        const pauseDeSync = buildPauseHudViewModel(
            transcodeSession,
            1_000,
            SERVER,
            {
                isDimmed: false,
                isSyncPlay: false,
                locale: 'de',
                playbackRate: 1,
                subtitleOffsetMs: -1_250,
                transcodeReasonLabel: '   '
            }
        );

        expect(pauseDeSync?.subtitleOffsetLabel).toBe(
            'Untertitel-Sync: -1.25s'
        );
        expect(pauseDeSync?.transcodeReasonLabel).toBeNull();

        const pauseZeroSync = buildPauseHudViewModel(
            transcodeSession,
            1_000,
            SERVER,
            {
                isDimmed: false,
                isSyncPlay: false,
                playbackRate: 1,
                subtitleOffsetMs: 0
            }
        );

        expect(pauseZeroSync?.subtitleOffsetLabel).toBeNull();
        expect(pauseZeroSync?.transcodeReasonLabel).toBeNull();

        const statsDefault = buildPlaybackStats(transcodeSession);
        const statsZero = buildPlaybackStats(transcodeSession, null, 0);
        const statsNan = buildPlaybackStats(transcodeSession, null, Number.NaN);
        const statsTiny = buildPlaybackStats(transcodeSession, null, 2);
        const statsShifted = buildPlaybackStats(transcodeSession, null, 500);
        const statsNeg = buildPlaybackStats(transcodeSession, null, -1_250);

        expect(statsZero).toStrictEqual(statsDefault);
        expect(statsNan).toStrictEqual(statsDefault);
        expect(statsTiny).toStrictEqual(statsDefault);
        expect(statsDefault?.subtitleSync).toBeUndefined();
        expect(statsShifted?.subtitleSync).toBe('+0.5s');
        expect(statsNeg?.subtitleSync).toBe('-1.25s');

        const initial = createInitialState();
        const loadingTranscodeVm = deriveViewModel(
            {
                ...initial,
                locale: 'en',
                pendingItem: MOVIE,
                phase: 'loading',
                session: transcodeSession
            },
            1_000
        );

        expect(loadingTranscodeVm.mode).toBe('loading');
        expect(loadingTranscodeVm.hasClientSubtitle).toBe(false);
        expect(loadingTranscodeVm.loading?.transcodeReasonLabel).toBe(
            'Tone-mapping HDR → SDR · Converting TrueHD → AAC'
        );

        const directStreamRemuxSession = patchPlaybackSession(
            createEmptySession(),
            {
                item: MOVIE,
                itemId: 'm-1',
                mediaSource: {
                    Container: 'mkv',
                    Id: 'src-ds-v45',
                    TranscodingUrl:
                        '/videos/m-1/main.m3u8?TranscodeReasons=ContainerNotSupported'
                },
                mediaSourceId: 'src-ds-v45',
                playMethod: 'DirectStream'
            }
        );
        const loadingRemuxVm = deriveViewModel(
            {
                ...initial,
                locale: 'fr',
                pendingItem: MOVIE,
                phase: 'loading',
                session: directStreamRemuxSession
            },
            1_000
        );

        expect(loadingRemuxVm.loading?.transcodeReasonLabel).toBe(
            'Remuxage du conteneur'
        );

        const directPlaySession = patchPlaybackSession(createEmptySession(), {
            item: MOVIE,
            itemId: 'm-1',
            mediaSource: {
                Container: 'mp4',
                Id: 'src-dp-v45',
                MediaStreams: []
            },
            mediaSourceId: 'src-dp-v45',
            playMethod: 'DirectPlay'
        });
        const loadingDirectVm = deriveViewModel(
            {
                ...initial,
                pendingItem: MOVIE,
                phase: 'loading',
                session: directPlaySession
            },
            1_000
        );

        expect(loadingDirectVm.loading?.transcodeReasonLabel).toBeNull();

        const pausedTranscodeVm = deriveViewModel(
            {
                ...initial,
                auth: vmAuth,
                hasRenderedFirstFrame: true,
                locale: 'en',
                phase: 'paused',
                session: transcodeSession,
                statsVisible: true,
                subtitleOffsetMs: 750
            },
            1_000
        );

        expect(pausedTranscodeVm.pauseHud?.transcodeReasonLabel).toBe(
            'Tone-mapping HDR → SDR · Converting TrueHD → AAC'
        );
        expect(pausedTranscodeVm.pauseHud?.subtitleOffsetLabel).toBe(
            'Subtitle sync: +0.75s'
        );
        expect(pausedTranscodeVm.stats?.subtitleSync).toBe('+0.75s');
        expect(pausedTranscodeVm.subtitleOffsetMs).toBe(750);
        expect(pausedTranscodeVm.hasClientSubtitle).toBe(true);

        // ASS and PGS client-rendered subtitles also enable hasClientSubtitle during active playback
        for (const clientIdx of [2, 5, 6]) {
            const activeClientSubVm = deriveViewModel(
                {
                    ...initial,
                    auth: vmAuth,
                    hasRenderedFirstFrame: true,
                    locale: 'en',
                    phase: 'playing',
                    session: patchPlaybackSession(transcodeSession, {
                        subtitleStreamIndex: clientIdx
                    })
                },
                1_000
            );

            expect(activeClientSubVm.mode).toBe('playback');
            expect(activeClientSubVm.hasClientSubtitle).toBe(true);
        }

        // Outside playback mode (e.g. loading with auth), hasClientSubtitle stays false so #subtitle-canvas stays unmounted
        expect(
            deriveViewModel(
                {
                    ...initial,
                    auth: vmAuth,
                    hasRenderedFirstFrame: false,
                    pendingItem: MOVIE,
                    phase: 'loading',
                    session: transcodeSession
                },
                1_000
            ).hasClientSubtitle
        ).toBe(false);

        // Effective subtitleOffsetMs resets to 0 and hasClientSubtitle is false whenever no client-rendered subtitle is active on the session
        for (const nonClientIdx of [-1, 3, 4]) {
            const suppressedVm = deriveViewModel(
                {
                    ...initial,
                    auth: vmAuth,
                    hasRenderedFirstFrame: true,
                    locale: 'en',
                    phase: 'paused',
                    session: patchPlaybackSession(transcodeSession, {
                        hasActiveClientSubtitle: false,
                        subtitleStreamIndex: nonClientIdx
                    }),
                    statsVisible: true,
                    subtitleOffsetMs: 750
                },
                1_000
            );

            expect(suppressedVm.pauseHud?.subtitleOffsetLabel).toBeNull();
            expect(suppressedVm.stats?.subtitleSync).toBeUndefined();
            expect(suppressedVm.subtitleOffsetMs).toBe(0);
            expect(suppressedVm.hasClientSubtitle).toBe(false);
        }

        // Toggling client subtitle preferences off mid-playback MUST NOT strip hasClientSubtitle or subtitleOffsetMs while the session's CanvasSubtitleRenderer is still active
        const livePrefToggledOffVm = deriveViewModel(
            {
                ...initial,
                auth: vmAuth,
                hasRenderedFirstFrame: true,
                locale: 'en',
                phase: 'paused',
                preferences: {
                    ...initial.preferences,
                    enableAssSubtitles: false,
                    enableClientSubtitles: false,
                    enablePgsSubtitles: false
                },
                session: transcodeSession,
                statsVisible: true,
                subtitleOffsetMs: 750
            },
            1_000
        );

        expect(livePrefToggledOffVm.pauseHud?.subtitleOffsetLabel).toBe(
            'Subtitle sync: +0.75s'
        );
        expect(livePrefToggledOffVm.stats?.subtitleSync).toBe('+0.75s');
        expect(livePrefToggledOffVm.subtitleOffsetMs).toBe(750);
        expect(livePrefToggledOffVm.hasClientSubtitle).toBe(true);

        const sampleDateMs = Date.UTC(2026, 11, 20, 19, 30, 0);

        expect(
            deriveViewModel(
                {
                    ...initial,
                    ambientClock: '7:30 PM',
                    preferences: {
                        ...initial.preferences,
                        customAccentHex: '#00A4DC',
                        showAmbientDate: false
                    }
                },
                sampleDateMs
            )
        ).toMatchObject({
            ambientDate: null,
            customAccentHex: '#00A4DC',
            subtitleOffsetMs: 0
        });

        expect(
            deriveViewModel(
                {
                    ...initial,
                    ambientClock: '',
                    preferences: {
                        ...initial.preferences,
                        showAmbientDate: true
                    }
                },
                sampleDateMs
            ).ambientDate
        ).toBeNull();

        expect(
            deriveViewModel(
                {
                    ...initial,
                    ambientClock: '7:30 PM',
                    preferences: {
                        ...initial.preferences,
                        showAmbientDate: true
                    }
                },
                0
            ).ambientDate
        ).toBeNull();

        expect(
            deriveViewModel(
                {
                    ...initial,
                    ambientClock: '7:30 PM',
                    preferences: {
                        ...initial.preferences,
                        showAmbientDate: true
                    }
                },
                Number.POSITIVE_INFINITY
            ).ambientDate
        ).toBeNull();

        expect(
            deriveViewModel(
                {
                    ...initial,
                    ambientClock: '19:30',
                    locale: 'de',
                    preferences: {
                        ...initial.preferences,
                        showAmbientDate: true
                    }
                },
                sampleDateMs
            ).ambientDate
        ).toBe(formatAmbientDate(sampleDateMs, 'de'));
    });

    test('localizes loading mediaNoun, continuing Series Present label, and photo dateTaken across de/es/fr', () => {
        const initial = createInitialState();
        const auth = {
            accessToken: 'tok',
            clientVersion: '4.7.0',
            deviceId: 'dev',
            deviceName: 'TV',
            serverAddress: SERVER
        };
        const continuingSeries: JellyfinItem = {
            Id: 'ser-1',
            Name: 'Severance',
            ProductionYear: 2022,
            Status: 'Continuing',
            Type: 'Series'
        };

        expect(
            deriveViewModel({
                ...initial,
                auth,
                details: {
                    backdropUrl: null,
                    item: continuingSeries,
                    logoUrl: null,
                    posterUrl: null
                },
                locale: 'de',
                overlayIntent: 'details'
            }).details?.miscInfo
        ).toBe('2022 - Heute');

        expect(
            deriveViewModel({
                ...initial,
                auth,
                locale: 'fr',
                pendingItem: { Id: 'm-fr', Name: 'Amélie', Type: 'Movie' },
                phase: 'resolving'
            }).loading?.mediaNoun
        ).toBe('FILM');

        expect(
            deriveViewModel({
                ...initial,
                auth,
                locale: 'es',
                pendingItem: { Id: 'ep-es', Name: 'Piloto', Type: 'Episode' },
                phase: 'resolving'
            }).loading?.mediaNoun
        ).toBe('EPISODIO');

        expect(
            deriveViewModel({
                ...initial,
                auth,
                cinemaIntroFeatureTitle: 'Dune',
                locale: 'de',
                pendingItem: { Id: 'ci-de', Name: 'Intro', Type: 'Movie' },
                phase: 'resolving'
            }).loading?.mediaNoun
        ).toBe('KINO-INTRO');

        expect(
            deriveViewModel({
                ...initial,
                auth,
                locale: 'fr',
                pendingItem: { Id: 'tv-fr', Name: 'Arte', Type: 'TvChannel' },
                phase: 'resolving'
            }).loading?.mediaNoun
        ).toBe('TV EN DIRECT');

        expect(
            deriveViewModel({
                ...initial,
                auth,
                locale: 'de',
                pendingItem: {
                    Id: 'ab-de',
                    MediaType: 'Audio',
                    Name: 'Dune',
                    Type: 'AudioBook'
                },
                phase: 'resolving'
            }).loading?.mediaNoun
        ).toBe('HÖRBUCH');

        expect(
            deriveViewModel({
                ...initial,
                auth,
                locale: 'es',
                pendingItem: {
                    Id: 'tr-es',
                    MediaType: 'Audio',
                    Name: 'Canción',
                    Type: 'Audio'
                },
                phase: 'resolving'
            }).loading?.mediaNoun
        ).toBe('PISTA');

        expect(
            deriveViewModel({
                ...initial,
                auth,
                locale: 'de',
                pendingItem: {
                    Id: 'ph-de',
                    MediaType: 'Photo',
                    Name: 'Berg',
                    PremiereDate: '2024-05-15T12:00:00Z',
                    Type: 'Photo'
                },
                phase: 'resolving'
            }).loading?.mediaNoun
        ).toBe('FOTO');

        expect(
            deriveViewModel({
                ...initial,
                auth,
                locale: 'fr',
                pendingItem: null,
                phase: 'resolving'
            }).loading?.mediaNoun
        ).toBe('VIDÉO');

        const photoFrVm = deriveViewModel({
            ...initial,
            auth,
            locale: 'fr',
            pendingItem: {
                Id: 'ph-fr',
                ImageTags: { Primary: 'pt-fr' },
                MediaType: 'Photo',
                Name: 'Paris',
                PremiereDate: '2024-05-15T12:00:00Z',
                Type: 'Photo'
            },
            phase: 'playing'
        });

        expect(photoFrVm.mode).toBe('photo');
        expect(photoFrVm.photo?.dateTaken).toBe(
            new Intl.DateTimeFormat('fr', {
                day: 'numeric',
                month: 'short',
                timeZone: 'UTC',
                year: 'numeric'
            }).format(new Date('2024-05-15T12:00:00Z'))
        );
    });
});
