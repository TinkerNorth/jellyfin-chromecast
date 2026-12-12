import { describe, expect, test } from 'vitest';
import {
    PlayMethod,
    RepeatMode,
    type BaseItemDto,
    type MediaSourceInfo,
    type PlaybackProgressInfo
} from '@jellyfin/sdk/lib/generated-client';
import {
    buildReportingParams,
    buildSenderReportingData,
    isDirectPlayEligible,
    resolveSubtitleFontScale,
    resolveTextTrackStyleConfig,
    selectOptimalMediaSource
} from '../mediaSourceSelection';
import {
    createEmptyPlaybackSession,
    withPlaybackSession
} from '../playbackSession';

describe('mediaSourceSelection', () => {
    describe('isDirectPlayEligible', () => {
        test('accepts HTTP direct-play sources with no required headers', () => {
            expect(
                isDirectPlayEligible({
                    Protocol: 'Http',
                    RequiredHttpHeaders: {},
                    SupportsDirectPlay: true
                })
            ).toBe(true);
        });

        test('rejects non-HTTP sources and sources with SupportsDirectPlay disabled', () => {
            expect(
                isDirectPlayEligible({
                    Protocol: 'File',
                    SupportsDirectPlay: true
                })
            ).toBe(false);
            expect(
                isDirectPlayEligible({
                    Protocol: 'Http',
                    SupportsDirectPlay: false
                })
            ).toBe(false);
        });

        test('rejects HTTP sources carrying required headers array', () => {
            const source = {
                Protocol: 'Http',
                RequiredHttpHeaders: ['X-Custom'] as unknown as Record<
                    string,
                    string | null
                >,
                SupportsDirectPlay: true
            } as MediaSourceInfo;

            expect(isDirectPlayEligible(source)).toBe(false);
        });
    });

    describe('selectOptimalMediaSource', () => {
        test('prefers direct-play eligible source without mutating input array', () => {
            const fileSource: MediaSourceInfo = {
                Id: 'file-1',
                Protocol: 'File',
                SupportsDirectPlay: true,
                SupportsDirectStream: true
            };
            const httpSource: MediaSourceInfo = {
                Id: 'http-1',
                Protocol: 'Http',
                SupportsDirectPlay: true
            };
            const versions = [fileSource, httpSource];

            const selected = selectOptimalMediaSource(versions);

            expect(selected?.Id).toBe('http-1');
            expect(selected?.SupportsDirectPlay).toBe(true);
            expect(fileSource.SupportsDirectPlay).toBe(true);
        });

        test('falls back to direct stream with SupportsDirectPlay cleared', () => {
            const input: MediaSourceInfo = {
                Id: 'ds-1',
                Protocol: 'File',
                SupportsDirectPlay: true,
                SupportsDirectStream: true,
                SupportsTranscoding: true
            };

            const selected = selectOptimalMediaSource([input]);

            expect(selected?.Id).toBe('ds-1');
            expect(selected?.SupportsDirectPlay).toBe(false);
            expect(input.SupportsDirectPlay).toBe(true);
        });

        test('falls back to transcoding and returns null when nothing is playable', () => {
            const transcode: MediaSourceInfo = {
                Id: 'tx-1',
                Protocol: 'File',
                SupportsDirectPlay: false,
                SupportsDirectStream: false,
                SupportsTranscoding: true
            };

            expect(selectOptimalMediaSource([transcode])?.Id).toBe('tx-1');
            expect(
                selectOptimalMediaSource([
                    {
                        Id: 'none-1',
                        SupportsDirectPlay: false,
                        SupportsDirectStream: false,
                        SupportsTranscoding: false
                    }
                ])
            ).toBeNull();
            expect(selectOptimalMediaSource([])).toBeNull();
        });
    });

    describe('resolveSubtitleFontScale', () => {
        test('maps every preset and defaults unknown values to 1.0', () => {
            expect(resolveSubtitleFontScale('smaller')).toBe(0.6);
            expect(resolveSubtitleFontScale('small')).toBe(0.8);
            expect(resolveSubtitleFontScale('large')).toBe(1.15);
            expect(resolveSubtitleFontScale('larger')).toBe(1.3);
            expect(resolveSubtitleFontScale('extralarge')).toBe(1.45);
            expect(resolveSubtitleFontScale('normal')).toBe(1.0);
            expect(resolveSubtitleFontScale(undefined)).toBe(1.0);
            expect(resolveSubtitleFontScale(null)).toBe(1.0);
        });
    });

    describe('resolveTextTrackStyleConfig', () => {
        test('maps dropShadow empty string to default DROP_SHADOW and formats colors', () => {
            const dropShadow =
                'DROP_SHADOW' as framework.messages.TextTrackEdgeType;
            const config = resolveTextTrackStyleConfig(
                {
                    dropShadow: '',
                    font: 'Figtree',
                    textBackground: 'transparent',
                    textColor: '#ffeeaa',
                    textSize: 'large'
                },
                dropShadow
            );

            expect(config).toStrictEqual({
                backgroundColor: '#00000000',
                edgeColor: '#000000FF',
                edgeType: 'DROP_SHADOW',
                fontFamily: 'Figtree',
                fontScale: 1.15,
                foregroundColor: '#FFEEAAFF'
            });
            expect(Object.isFrozen(config)).toBe(true);
        });

        test('preserves explicit edgeType and omits unset optional properties', () => {
            const dropShadow =
                'DROP_SHADOW' as framework.messages.TextTrackEdgeType;
            const outline = 'OUTLINE' as framework.messages.TextTrackEdgeType;
            const config = resolveTextTrackStyleConfig(
                {
                    dropShadow: outline,
                    font: '',
                    textBackground: 'opaque',
                    textColor: 'invalid'
                },
                dropShadow
            );

            expect(config).toStrictEqual({
                backgroundColor: undefined,
                edgeColor: '#000000FF',
                edgeType: 'OUTLINE',
                fontFamily: undefined,
                fontScale: 1.0,
                foregroundColor: undefined
            });
        });
    });

    describe('buildReportingParams', () => {
        test('computes server-adjusted ticks, rounded volume, and mute/pause state', () => {
            const session = withPlaybackSession(createEmptyPlaybackSession(), {
                audioStreamIndex: 1,
                canClientSeek: false,
                canSeek: true,
                itemId: 'item-1',
                liveStreamId: 'live-1',
                mediaSourceId: 'ms-1',
                playMethod: PlayMethod.Transcode,
                playSessionId: 'ps-1',
                startPositionTicks: 100_000_000,
                subtitleStreamIndex: 2
            });

            const params = buildReportingParams(
                session,
                25,
                true,
                { level: 0.756, muted: true },
                RepeatMode.RepeatAll
            );

            expect(params).toStrictEqual({
                AudioStreamIndex: 1,
                CanSeek: true,
                IsMuted: true,
                IsPaused: true,
                ItemId: 'item-1',
                LiveStreamId: 'live-1',
                MediaSourceId: 'ms-1',
                PlayMethod: PlayMethod.Transcode,
                PlaySessionId: 'ps-1',
                PositionTicks: 350_000_000,
                RepeatMode: RepeatMode.RepeatAll,
                SubtitleStreamIndex: 2,
                VolumeLevel: 76
            });
        });

        test('defaults missing volume snapshot to unmuted and 0', () => {
            const params = buildReportingParams(
                createEmptyPlaybackSession(),
                0,
                false,
                undefined,
                RepeatMode.RepeatNone
            );

            expect(params.IsMuted).toBe(false);
            expect(params.VolumeLevel).toBe(0);
        });
    });

    describe('buildSenderReportingData', () => {
        test('returns minimal frozen payload when no item is loaded', () => {
            const session = withPlaybackSession(createEmptyPlaybackSession(), {
                itemId: 'item-empty',
                runtimeTicks: 500_000_000
            });
            const reportingData: PlaybackProgressInfo = {
                ItemId: 'item-empty'
            };

            const payload = buildSenderReportingData(session, reportingData);

            expect(payload.ItemId).toBe('item-empty');
            expect(payload.NowPlayingItem).toStrictEqual({
                Id: 'item-empty',
                RunTimeTicks: 500_000_000
            });
            expect(payload.NextMediaType).toBeUndefined();
            expect(Object.isFrozen(payload)).toBe(true);
        });

        test('resolves series, backdrop, thumb, logo, media streams, and NextMediaType', () => {
            const item: BaseItemDto = {
                BackdropImageTags: ['bd-1'],
                Chapters: [{ Name: 'Opening', StartPositionTicks: 0 }],
                Id: 'ep-1',
                ImageTags: { Logo: 'logo-1', Primary: 'pri-1', Thumb: 'th-1' },
                IndexNumber: 4,
                MediaSources: [
                    {
                        Id: 'ms-1',
                        MediaStreams: [{ Index: 0, Type: 'Video' }]
                    }
                ],
                MediaType: 'Video',
                Name: 'Episode Four',
                ParentIndexNumber: 2,
                SeriesId: 'series-1',
                SeriesName: 'Show Name',
                SeriesPrimaryImageTag: 'series-pri',
                ServerId: 'srv-1',
                Type: 'Episode'
            };
            const session = withPlaybackSession(createEmptyPlaybackSession(), {
                item,
                itemId: 'ep-1',
                mediaSourceId: 'ms-1',
                playNextItemBool: true,
                runtimeTicks: 2_000_000_000
            });
            const reportingData: PlaybackProgressInfo = {
                ItemId: 'ep-1',
                MediaSourceId: 'ms-1'
            };

            const payload = buildSenderReportingData(
                session,
                reportingData,
                'Video'
            );

            expect(payload.NextMediaType).toBe('Video');
            expect(payload.NowPlayingItem.PrimaryImageItemId).toBe('series-1');
            expect(payload.NowPlayingItem.PrimaryImageTag).toBe('series-pri');
            expect(payload.NowPlayingItem.BackdropItemId).toBe('ep-1');
            expect(payload.NowPlayingItem.BackdropImageTag).toBe('bd-1');
            expect(payload.NowPlayingItem.ThumbItemId).toBe('ep-1');
            expect(payload.NowPlayingItem.LogoItemId).toBe('ep-1');
            expect(payload.NowPlayingItem.MediaStreams).toHaveLength(1);
        });

        test('falls back to album primary, parent backdrop, and parent logo artwork', () => {
            const item: BaseItemDto = {
                AlbumId: 'alb-1',
                AlbumPrimaryImageTag: 'alb-pri',
                Id: 'trk-1',
                MediaType: 'Audio',
                Name: 'Track One',
                ParentBackdropImageTags: ['p-bd'],
                ParentBackdropItemId: 'p-1',
                ParentLogoImageTag: 'p-logo',
                ParentLogoItemId: 'p-1',
                Type: 'Audio'
            };
            const session = withPlaybackSession(createEmptyPlaybackSession(), {
                item,
                itemId: 'trk-1'
            });

            const payload = buildSenderReportingData(session, {
                ItemId: 'trk-1',
                MediaSourceId: 'missing'
            });

            expect(payload.NowPlayingItem.PrimaryImageItemId).toBe('alb-1');
            expect(payload.NowPlayingItem.PrimaryImageTag).toBe('alb-pri');
            expect(payload.NowPlayingItem.BackdropItemId).toBe('p-1');
            expect(payload.NowPlayingItem.BackdropImageTag).toBe('p-bd');
            expect(payload.NowPlayingItem.LogoItemId).toBe('p-1');
            expect(payload.NowPlayingItem.LogoImageTag).toBe('p-logo');
            expect(payload.NowPlayingItem.MediaStreams).toStrictEqual([]);
        });
    });
});
