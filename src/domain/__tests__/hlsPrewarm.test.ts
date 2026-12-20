import { describe, expect, test } from 'vitest';
import {
    extractHlsVariantUrl,
    MIN_HLS_PREWARM_START_SEC,
    selectHlsResumePrewarmSegment,
    shouldPrewarmHlsResume,
    type HlsPrewarmLoadSpec
} from '../hlsPrewarm';
import type { MediaLoadSpec } from '../metadata';

/**
 * Construct a valid buffered fMP4 HLS transcode MediaLoadSpec for resume pre-warm tests.
 * @param overrides - Optional top-level MediaLoadSpec field overrides.
 * @returns Full MediaLoadSpec structurally compatible with HlsPrewarmLoadSpec.
 */
function buildLoadSpec(overrides?: Partial<MediaLoadSpec>): MediaLoadSpec {
    return Object.freeze({
        activeTrackIds: Object.freeze([]),
        autoplay: true,
        contentId:
            'https://jellyfin.example/videos/movie-1/master.m3u8?PlaySessionId=ps-1',
        contentType: 'application/x-mpegurl',
        currentTime: 60,
        customData: Object.freeze({
            audioStreamIndex: 1,
            canClientSeek: true,
            itemId: 'movie-1',
            liveStreamId: null,
            mediaSourceId: 'src-1',
            playMethod: 'Transcode',
            playSessionId: 'ps-1',
            runtimeTicks: 36_000_000_000,
            startPositionTicks: 600_000_000,
            subtitleStreamIndex: null
        }),
        duration: 3600,
        hlsSegmentFormat: 'FMP4',
        metadata: Object.freeze({
            kind: 'movie',
            posterUrl: null,
            title: 'Test Movie'
        }),
        streamType: 'BUFFERED',
        tracks: Object.freeze([]),
        ...overrides
    });
}

describe('hlsPrewarm pure domain logic', () => {
    test('exposes MIN_HLS_PREWARM_START_SEC = 12 and evaluates shouldPrewarmHlsResume strictly', () => {
        expect(MIN_HLS_PREWARM_START_SEC).toBe(12);

        const eligible: MediaLoadSpec = buildLoadSpec({ currentTime: 12 });
        const minimalEligible: HlsPrewarmLoadSpec = {
            contentId: 'https://jellyfin.example/videos/1/master.m3u8',
            currentTime: 1800,
            customData: { playMethod: 'Transcode' },
            hlsSegmentFormat: 'FMP4',
            streamType: 'BUFFERED'
        };

        expect(shouldPrewarmHlsResume(eligible)).toBe(true);
        expect(shouldPrewarmHlsResume(minimalEligible)).toBe(true);

        // PlayMethod rejections
        expect(
            shouldPrewarmHlsResume(
                buildLoadSpec({
                    customData: {
                        ...eligible.customData,
                        playMethod: 'DirectPlay'
                    }
                })
            )
        ).toBe(false);
        expect(
            shouldPrewarmHlsResume(
                buildLoadSpec({
                    customData: {
                        ...eligible.customData,
                        playMethod: 'DirectStream'
                    }
                })
            )
        ).toBe(false);

        // Segment format and stream type rejections
        expect(
            shouldPrewarmHlsResume(buildLoadSpec({ hlsSegmentFormat: 'TS' }))
        ).toBe(false);
        expect(
            shouldPrewarmHlsResume(buildLoadSpec({ hlsSegmentFormat: null }))
        ).toBe(false);
        expect(
            shouldPrewarmHlsResume(buildLoadSpec({ streamType: 'LIVE' }))
        ).toBe(false);

        // Start position rejections
        expect(
            shouldPrewarmHlsResume(buildLoadSpec({ currentTime: undefined }))
        ).toBe(false);
        expect(shouldPrewarmHlsResume(buildLoadSpec({ currentTime: 0 }))).toBe(
            false
        );
        expect(
            shouldPrewarmHlsResume(buildLoadSpec({ currentTime: 11.999 }))
        ).toBe(false);
        expect(
            shouldPrewarmHlsResume(buildLoadSpec({ currentTime: -30 }))
        ).toBe(false);
        expect(
            shouldPrewarmHlsResume(buildLoadSpec({ currentTime: Number.NaN }))
        ).toBe(false);
        expect(
            shouldPrewarmHlsResume(
                buildLoadSpec({ currentTime: Number.POSITIVE_INFINITY })
            )
        ).toBe(false);

        // Empty contentId rejections
        expect(shouldPrewarmHlsResume(buildLoadSpec({ contentId: '' }))).toBe(
            false
        );
        expect(
            shouldPrewarmHlsResume(buildLoadSpec({ contentId: '   \t  ' }))
        ).toBe(false);
    });

    test('extractHlsVariantUrl requires #EXT-X-STREAM-INF:, resolves first same-origin HTTP(S) variant, and rejects direct media playlists, credentialed URLs, and off-origin URLs', () => {
        const masterUrl =
            'https://jellyfin.example/jellyfin/videos/m-1/master.m3u8?PlaySessionId=ps-1';
        const masterPlaylist = [
            '#EXTM3U',
            '#EXT-X-VERSION:7',
            '',
            'orphan-before-stream-inf.m3u8',
            '#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=1920x1080',
            '   main.m3u8?VideoCodec=h264&PlaySessionId=ps-1  ',
            '#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1280x720',
            'backup.m3u8'
        ].join('\r\n');

        expect(extractHlsVariantUrl(masterPlaylist, masterUrl)).toBe(
            'https://jellyfin.example/jellyfin/videos/m-1/main.m3u8?VideoCodec=h264&PlaySessionId=ps-1'
        );

        // Multi-variant playlist always selects the first #EXT-X-STREAM-INF variant
        const multiVariant = [
            '#EXTM3U',
            '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",URI="audio.m3u8"',
            '#EXT-X-STREAM-INF:BANDWIDTH=12000000,RESOLUTION=3840x2160',
            'uhd.m3u8?PlaySessionId=ps-1',
            '#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080',
            'hd.m3u8?PlaySessionId=ps-1'
        ].join('\n');

        expect(extractHlsVariantUrl(multiVariant, masterUrl)).toBe(
            'https://jellyfin.example/jellyfin/videos/m-1/uhd.m3u8?PlaySessionId=ps-1'
        );

        // Direct Media Playlist with #EXTINF: and NO #EXT-X-STREAM-INF: must return null
        const directMediaPlaylist = [
            '#EXTM3U',
            '#EXT-X-VERSION:7',
            '#EXT-X-TARGETDURATION:6',
            '#EXT-X-MAP:URI="init.mp4"',
            '#EXTINF:3.0,',
            'seg_0.mp4',
            '#EXTINF:3.0,',
            'seg_1.mp4',
            '#EXT-X-ENDLIST'
        ].join('\n');

        expect(extractHlsVariantUrl(directMediaPlaylist, masterUrl)).toBeNull();

        // Root-relative and http: origin support
        expect(
            extractHlsVariantUrl(
                '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000\n/videos/m-1/main.m3u8?a=1\n',
                'http://192.168.1.50:8096/videos/m-1/master.m3u8'
            )
        ).toBe('http://192.168.1.50:8096/videos/m-1/main.m3u8?a=1');

        // Same-origin absolute URL
        expect(
            extractHlsVariantUrl(
                '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000\nhttps://jellyfin.example/videos/m-1/main.m3u8',
                masterUrl
            )
        ).toBe('https://jellyfin.example/videos/m-1/main.m3u8');

        // Missing variant line
        expect(extractHlsVariantUrl('', masterUrl)).toBeNull();
        expect(
            extractHlsVariantUrl('#EXTM3U\n#EXT-X-VERSION:7\n   \n', masterUrl)
        ).toBeNull();
        expect(
            extractHlsVariantUrl(
                '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000\n',
                masterUrl
            )
        ).toBeNull();

        // Credentialed same-origin URLs (username + password, password-only, credentialed base URL) rejected
        expect(
            extractHlsVariantUrl(
                '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000\nhttps://user:pass@jellyfin.example/videos/m-1/main.m3u8',
                masterUrl
            )
        ).toBeNull();
        expect(
            extractHlsVariantUrl(
                '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000\nhttps://:secret@jellyfin.example/videos/m-1/main.m3u8',
                masterUrl
            )
        ).toBeNull();
        expect(
            extractHlsVariantUrl(
                '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000\nmain.m3u8',
                'https://user:pass@jellyfin.example/videos/m-1/master.m3u8'
            )
        ).toBeNull();

        // Cross-origin, scheme mismatch, protocol-relative, port mismatch, non-HTTP(S), and malformed URLs
        expect(
            extractHlsVariantUrl(
                '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000\nhttps://evil.example/main.m3u8',
                masterUrl
            )
        ).toBeNull();
        expect(
            extractHlsVariantUrl(
                '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000\n//evil.example/main.m3u8',
                masterUrl
            )
        ).toBeNull();
        expect(
            extractHlsVariantUrl(
                '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000\nhttp://jellyfin.example/videos/m-1/main.m3u8',
                masterUrl
            )
        ).toBeNull();
        expect(
            extractHlsVariantUrl(
                '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000\nhttps://jellyfin.example:8920/videos/m-1/main.m3u8',
                masterUrl
            )
        ).toBeNull();
        expect(
            extractHlsVariantUrl(
                '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000\njavascript:alert(1)',
                masterUrl
            )
        ).toBeNull();
        expect(
            extractHlsVariantUrl(
                '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000\nftp://jellyfin.example/main.m3u8',
                masterUrl
            )
        ).toBeNull();
        expect(
            extractHlsVariantUrl(
                '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000\nmain.m3u8',
                'ftp://jellyfin.example/master.m3u8'
            )
        ).toBeNull();
        expect(
            extractHlsVariantUrl(
                '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000\nmain.m3u8',
                'not-a-url'
            )
        ).toBeNull();
        expect(
            extractHlsVariantUrl(
                '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000\nhttp://[::1',
                masterUrl
            )
        ).toBeNull();
    });

    test('selectHlsResumePrewarmSegment picks exactIndex - 1 on fMP4 playlists with EXT-X-MAP and enforces all guardrails', () => {
        const playlistUrl =
            'https://jellyfin.example/videos/m-1/main.m3u8?PlaySessionId=ps-1';
        const fmp4Playlist = [
            '#EXTM3U',
            '#EXT-X-VERSION:7',
            '#EXT-X-TARGETDURATION:6',
            '#EXT-X-MEDIA-SEQUENCE:0',
            '#EXT-X-PLAYLIST-TYPE:VOD',
            '#EXT-X-MAP:URI="abc_-1.mp4?PlaySessionId=ps-1"',
            '',
            'orphan-without-extinf.mp4',
            '#EXTINF:not-a-number,',
            'bad-nan.mp4',
            '#EXTINF:0,',
            'bad-zero.mp4',
            '#EXTINF:-3.0,',
            'bad-neg.mp4',
            '#EXTINF:Infinity,',
            'bad-inf.mp4',
            '#EXTINF:3.000000,',
            'abc_0.mp4?PlaySessionId=ps-1',
            '#EXTINF:3.000000,',
            '#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:03Z',
            'abc_1.mp4?PlaySessionId=ps-1',
            '#EXTINF:3.000000,',
            'abc_2.mp4?PlaySessionId=ps-1',
            '#EXTINF:3.000000,',
            'abc_3.mp4?PlaySessionId=ps-1',
            '#EXTINF:3.000000,',
            'abc_4.mp4?PlaySessionId=ps-1',
            '#EXTINF:3.000000,',
            'abc_5.mp4?PlaySessionId=ps-1',
            '#EXT-X-ENDLIST'
        ].join('\r\n');

        // Start position < 12 or non-finite rejected immediately
        expect(
            selectHlsResumePrewarmSegment(fmp4Playlist, playlistUrl, 11.99)
        ).toBeNull();
        expect(
            selectHlsResumePrewarmSegment(fmp4Playlist, playlistUrl, 0)
        ).toBeNull();
        expect(
            selectHlsResumePrewarmSegment(fmp4Playlist, playlistUrl, Number.NaN)
        ).toBeNull();
        expect(
            selectHlsResumePrewarmSegment(
                fmp4Playlist,
                playlistUrl,
                Number.POSITIVE_INFINITY
            )
        ).toBeNull();

        // At 12s -> exactIndex = 4 ([12, 15)) -> targetIndex = 3 (abc_3.mp4)
        expect(
            selectHlsResumePrewarmSegment(fmp4Playlist, playlistUrl, 12)
        ).toBe(
            'https://jellyfin.example/videos/m-1/abc_3.mp4?PlaySessionId=ps-1'
        );

        // Mid-segment at 14.99s -> exactIndex = 4 -> targetIndex = 3
        expect(
            selectHlsResumePrewarmSegment(fmp4Playlist, playlistUrl, 14.99)
        ).toBe(
            'https://jellyfin.example/videos/m-1/abc_3.mp4?PlaySessionId=ps-1'
        );

        // In last segment at 16s -> exactIndex = 5 ([15, 18)) -> targetIndex = 4
        expect(
            selectHlsResumePrewarmSegment(fmp4Playlist, playlistUrl, 16)
        ).toBe(
            'https://jellyfin.example/videos/m-1/abc_4.mp4?PlaySessionId=ps-1'
        );

        // At or beyond total duration (18s) -> exactIndex = segments.length - 1 (5) -> targetIndex = 4
        expect(
            selectHlsResumePrewarmSegment(fmp4Playlist, playlistUrl, 18)
        ).toBe(
            'https://jellyfin.example/videos/m-1/abc_4.mp4?PlaySessionId=ps-1'
        );
        expect(
            selectHlsResumePrewarmSegment(fmp4Playlist, playlistUrl, 999)
        ).toBe(
            'https://jellyfin.example/videos/m-1/abc_4.mp4?PlaySessionId=ps-1'
        );

        // Variable-duration segments over http:
        const variablePlaylist = [
            '#EXTM3U',
            '#EXT-X-MAP:URI="init.mp4"',
            '#EXTINF:2.5,',
            'v0.mp4',
            '#EXTINF:4.0,',
            'v1.mp4',
            '#EXTINF:3.5,',
            'v2.mp4',
            '#EXTINF:5.0,',
            'v3.mp4',
            '#EXTINF:4.0,',
            'v4.mp4'
        ].join('\n');

        // Starts: 0, 2.5, 6.5, 10.0, 15.0 -> 14.9s is in v3 (exactIndex 3) -> targetIndex 2 (v2.mp4)
        expect(
            selectHlsResumePrewarmSegment(
                variablePlaylist,
                'http://192.168.1.50:8096/videos/1/main.m3u8',
                14.9
            )
        ).toBe('http://192.168.1.50:8096/videos/1/v2.mp4');

        // Missing #EXT-X-MAP (e.g. MPEG-TS playlist) returns null
        const tsPlaylist = [
            '#EXTM3U',
            '#EXTINF:3.0,',
            'seg0.ts',
            '#EXTINF:3.0,',
            'seg1.ts',
            '#EXTINF:3.0,',
            'seg2.ts',
            '#EXTINF:3.0,',
            'seg3.ts',
            '#EXTINF:3.0,',
            'seg4.ts'
        ].join('\n');

        expect(
            selectHlsResumePrewarmSegment(tsPlaylist, playlistUrl, 12)
        ).toBeNull();

        // Has #EXT-X-MAP but zero valid segments returns null
        expect(
            selectHlsResumePrewarmSegment(
                '#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:0,\nseg0.mp4\n',
                playlistUrl,
                12
            )
        ).toBeNull();

        // targetIndex === 0 (exactIndex === 0 or exactIndex === 1) returns null
        const singleLongSegment = [
            '#EXTM3U',
            '#EXT-X-MAP:URI="init.mp4"',
            '#EXTINF:20.0,',
            'seg0.mp4'
        ].join('\n');

        expect(
            selectHlsResumePrewarmSegment(singleLongSegment, playlistUrl, 15)
        ).toBeNull();

        const twoTenSecondSegments = [
            '#EXTM3U',
            '#EXT-X-MAP:URI="init.mp4"',
            '#EXTINF:10.0,',
            'seg0.mp4',
            '#EXTINF:10.0,',
            'seg1.mp4'
        ].join('\n');

        expect(
            selectHlsResumePrewarmSegment(twoTenSecondSegments, playlistUrl, 15)
        ).toBeNull();

        // Cross-origin or non-HTTP(S) target segment URI rejected
        const crossOriginSegmentPlaylist = [
            '#EXTM3U',
            '#EXT-X-MAP:URI="init.mp4"',
            '#EXTINF:6.0,',
            'seg0.mp4',
            '#EXTINF:6.0,',
            'https://evil.example/seg1.mp4',
            '#EXTINF:6.0,',
            'seg2.mp4'
        ].join('\n');

        expect(
            selectHlsResumePrewarmSegment(
                crossOriginSegmentPlaylist,
                playlistUrl,
                15
            )
        ).toBeNull();
        expect(
            selectHlsResumePrewarmSegment(
                fmp4Playlist,
                'ftp://jellyfin.example/videos/m-1/main.m3u8',
                15
            )
        ).toBeNull();
    });
});
