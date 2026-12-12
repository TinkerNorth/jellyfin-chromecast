import { beforeAll, describe, expect, test } from 'vitest';
import type {
    BaseItemDto,
    MediaSourceInfo
} from '@jellyfin/sdk/lib/generated-client';
import {
    buildExternalSubtitleTracks,
    buildStreamInfo,
    isHlsMediaSource,
    resolveHlsSegmentFormats,
    resolveInitialActiveTrackIds
} from '../streamBuilder';

class MockTrack {
    public language?: string;
    public name?: string;
    public subtype?: string;
    public trackContentId?: string;
    public trackContentType?: string;
    public readonly trackId: number;
    public readonly type: string;

    public constructor(trackId: number, type: string) {
        this.trackId = trackId;
        this.type = type;
    }
}

const resolveUrl = (path: string): string =>
    `https://jellyfin.example/${path.replace(/^\/+/, '')}`;

beforeAll(() => {
    // @ts-expect-error minimal CAF messages stub for pure streamBuilder unit tests
    global.cast = {
        framework: {
            messages: {
                HlsSegmentFormat: { FMP4: 'FMP4', TS: 'TS' },
                HlsVideoSegmentFormat: {
                    FMP4: 'FMP4',
                    MPEG2_TS: 'MPEG2_TS'
                },
                TextTrackType: { SUBTITLES: 'SUBTITLES' },
                Track: MockTrack,
                TrackType: { TEXT: 'TEXT' }
            }
        }
    };
});

describe('streamBuilder', () => {
    test('isHlsMediaSource checks TranscodingSubProtocol strictly', () => {
        expect(isHlsMediaSource({ TranscodingSubProtocol: 'hls' })).toBe(true);
        expect(isHlsMediaSource({ TranscodingSubProtocol: 'http' })).toBe(
            false
        );
        expect(isHlsMediaSource({})).toBe(false);
    });

    test('resolveHlsSegmentFormats selects FMP4 for mp4 and TS/MPEG2_TS otherwise', () => {
        expect(
            resolveHlsSegmentFormats({ TranscodingContainer: 'MP4' })
        ).toStrictEqual({
            hlsSegmentFormat: 'FMP4',
            hlsVideoSegmentFormat: 'FMP4'
        });

        expect(
            resolveHlsSegmentFormats({ TranscodingContainer: 'ts' })
        ).toStrictEqual({
            hlsSegmentFormat: 'TS',
            hlsVideoSegmentFormat: 'MPEG2_TS'
        });
    });

    test('resolveInitialActiveTrackIds returns empty array when subtitles are disabled', () => {
        expect(resolveInitialActiveTrackIds(null)).toStrictEqual([]);
        expect(resolveInitialActiveTrackIds(undefined)).toStrictEqual([]);
        expect(resolveInitialActiveTrackIds(-1)).toStrictEqual([]);
        expect(resolveInitialActiveTrackIds(0)).toStrictEqual([0]);
        expect(resolveInitialActiveTrackIds(3)).toStrictEqual([3]);
    });

    test('buildExternalSubtitleTracks builds VTT tracks and skips non-external or missing indices', () => {
        const tracks = buildExternalSubtitleTracks(
            [
                { Index: 0, Type: 'Video' },
                { DeliveryUrl: '/sub/no-idx.vtt', Type: 'Subtitle' },
                { Index: 1, Type: 'Subtitle' },
                {
                    DeliveryUrl: '/Videos/1/Subtitles/2/Stream.vtt',
                    DisplayTitle: 'English',
                    Index: 2,
                    IsExternalUrl: false,
                    Language: 'eng',
                    Type: 'Subtitle'
                },
                {
                    DeliveryUrl: 'https://cdn.example/fr.vtt',
                    Index: 3,
                    IsExternalUrl: true,
                    Type: 'Subtitle'
                }
            ],
            resolveUrl
        );

        expect(tracks).toHaveLength(2);
        expect(tracks[0].trackId).toBe(2);
        expect(tracks[0].trackContentId).toBe(
            'https://jellyfin.example/Videos/1/Subtitles/2/Stream.vtt'
        );
        expect(tracks[0].language).toBe('eng');
        expect(tracks[0].name).toBe('English');
        expect(tracks[0].trackContentType).toBe('text/vtt');
        expect(tracks[1].trackId).toBe(3);
        expect(tracks[1].trackContentId).toBe('https://cdn.example/fr.vtt');
    });

    test('buildStreamInfo handles video direct play, direct stream, HLS, and progressive transcode', () => {
        const videoItem: BaseItemDto = { Id: 'vid-1', MediaType: 'Video' };

        const directPlay = buildStreamInfo(
            videoItem,
            {
                Container: 'mp4',
                Path: 'https://media.example/movie.mp4',
                RunTimeTicks: 600_000_000,
                SupportsDirectPlay: true
            },
            30_000_000,
            resolveUrl,
            'tok'
        );

        expect(directPlay.url).toBe('https://media.example/movie.mp4');
        expect(directPlay.isStatic).toBe(true);
        expect(directPlay.canClientSeek).toBe(true);
        expect(directPlay.playerStartPositionTicks).toBe(30_000_000);

        const directStream = buildStreamInfo(
            videoItem,
            {
                Container: 'mp4',
                Id: 'ms-1',
                RunTimeTicks: 600_000_000,
                SupportsDirectPlay: false,
                SupportsDirectStream: true
            },
            150_000_000,
            resolveUrl,
            'tok'
        );

        expect(directStream.url).toBe(
            'https://jellyfin.example/videos/vid-1/stream.mp4?mediaSourceId=ms-1&api_key=tok&static=true#t=15'
        );
        expect(directStream.canClientSeek).toBe(true);

        const hls = buildStreamInfo(
            videoItem,
            {
                RunTimeTicks: 600_000_000,
                SupportsDirectPlay: false,
                SupportsDirectStream: false,
                TranscodingContainer: 'mp4',
                TranscodingSubProtocol: 'hls',
                TranscodingUrl: '/videos/vid-1/master.m3u8'
            },
            200_000_000,
            resolveUrl,
            'tok'
        );

        expect(hls.url).toBe(
            'https://jellyfin.example/videos/vid-1/master.m3u8#t=20'
        );
        expect(hls.contentType).toBe('application/x-mpegURL');
        expect(hls.hlsSegmentFormat).toBe('FMP4');
        expect(hls.canClientSeek).toBe(true);

        const progressive = buildStreamInfo(
            videoItem,
            {
                RunTimeTicks: 600_000_000,
                SupportsDirectPlay: false,
                SupportsDirectStream: false,
                TranscodingContainer: 'webm',
                TranscodingSubProtocol: 'http',
                TranscodingUrl: '/videos/vid-1/stream.webm?CopyTimestamps=true'
            },
            450_000_000,
            resolveUrl,
            'tok'
        );

        expect(progressive.contentType).toBe('video/webm');
        expect(progressive.canClientSeek).toBe(false);
        expect(progressive.playerStartPositionTicks).toBe(0);
        expect(progressive.startPositionTicks).toBe(0);
    });

    test('buildStreamInfo handles audio direct play, direct stream, and transcode', () => {
        const audioItem: BaseItemDto = { Id: 'aud-1', MediaType: 'Audio' };

        const directPlay = buildStreamInfo(
            audioItem,
            {
                Container: 'flac',
                Path: 'https://media.example/track.flac',
                RunTimeTicks: 180_000_000,
                SupportsDirectPlay: true
            },
            null,
            resolveUrl,
            'tok'
        );

        expect(directPlay.contentType).toBe('audio/flac');
        expect(directPlay.url).toBe('https://media.example/track.flac');

        const directStream = buildStreamInfo(
            audioItem,
            {
                Container: 'MP3',
                Id: 'ms-a',
                RunTimeTicks: 180_000_000,
                SupportsDirectStream: true
            },
            100_000_000,
            resolveUrl,
            'tok'
        );

        expect(directStream.url).toBe(
            'https://jellyfin.example/Audio/aud-1/stream.mp3?mediaSourceId=ms-a&api_key=tok&static=true#t=10'
        );

        const transcode: MediaSourceInfo = {
            RunTimeTicks: 0,
            SupportsDirectPlay: false,
            SupportsDirectStream: false,
            TranscodingContainer: 'mp3',
            TranscodingUrl: '/Audio/aud-1/stream.mp3'
        };
        const result = buildStreamInfo(
            audioItem,
            transcode,
            null,
            resolveUrl,
            'tok'
        );

        expect(result.contentType).toBe('audio/mp3');
        expect(result.canSeek).toBe(false);
        expect(result.canClientSeek).toBe(false);
        expect(Object.isFrozen(result)).toBe(true);
    });
});
