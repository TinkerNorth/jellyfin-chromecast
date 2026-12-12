import { beforeAll, describe, expect, test } from 'vitest';
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client';
import {
    buildMediaInformation,
    buildMediaMetadata,
    resolveMetadataPosterPath
} from '../mediaMetadata';
import type { StreamInfo } from '../../types/global';

class MockImage {
    public readonly url: string;
    public constructor(url: string) {
        this.url = url;
    }
}

class MockMetadataBase {
    public images?: MockImage[];
    public title?: string;
    public readonly kind: string;
    public constructor(kind: string) {
        this.kind = kind;
    }
}

class MockTvShowMetadata extends MockMetadataBase {
    public episode?: number;
    public originalAirdate?: string;
    public season?: number;
    public seriesTitle?: string;
    public constructor() {
        super('tv');
    }
}

class MockPhotoMetadata extends MockMetadataBase {
    public creationDateTime?: string;
    public constructor() {
        super('photo');
    }
}

class MockMusicMetadata extends MockMetadataBase {
    public albumArtist?: string;
    public albumName?: string;
    public artist?: string;
    public composer?: string;
    public discNumber?: number;
    public releaseDate?: string;
    public songName?: string;
    public trackNumber?: number;
    public constructor() {
        super('music');
    }
}

class MockMovieMetadata extends MockMetadataBase {
    public releaseDate?: string;
    public studio?: string;
    public constructor() {
        super('movie');
    }
}

class MockGenericMetadata extends MockMetadataBase {
    public releaseDate?: string;
    public constructor() {
        super('generic');
    }
}

class MockMediaInformation {
    public contentId?: string;
    public contentType?: string;
    public customData?: Record<string, unknown>;
    public duration?: number;
    public hlsSegmentFormat?: string;
    public hlsVideoSegmentFormat?: string;
    public metadata?: unknown;
    public streamType?: string;
    public tracks?: unknown[];
}

const resolveUrl = (path: string): string =>
    `https://jellyfin.example/${path.replace(/^\/+/, '')}`;

beforeAll(() => {
    // @ts-expect-error minimal CAF messages stub for pure mediaMetadata tests
    global.cast = {
        framework: {
            messages: {
                GenericMediaMetadata: MockGenericMetadata,
                Image: MockImage,
                MediaInformation: MockMediaInformation,
                MovieMediaMetadata: MockMovieMetadata,
                MusicTrackMediaMetadata: MockMusicMetadata,
                PhotoMediaMetadata: MockPhotoMetadata,
                StreamType: { BUFFERED: 'BUFFERED' },
                TvShowMediaMetadata: MockTvShowMetadata
            }
        }
    };
});

describe('mediaMetadata', () => {
    test('resolveMetadataPosterPath prioritizes Series, then Album, then Primary', () => {
        expect(
            resolveMetadataPosterPath({
                AlbumId: 'alb-1',
                AlbumPrimaryImageTag: 'alb-tag',
                Id: 'item-1',
                ImageTags: { Primary: 'pri-tag' },
                SeriesId: 'ser-1',
                SeriesPrimaryImageTag: 'ser-tag'
            })
        ).toBe('Items/ser-1/Images/Primary?tag=ser-tag');

        expect(
            resolveMetadataPosterPath({
                AlbumId: 'alb-1',
                AlbumPrimaryImageTag: 'alb-tag',
                Id: 'item-1',
                ImageTags: { Primary: 'pri-tag' }
            })
        ).toBe('Items/alb-1/Images/Primary?tag=alb-tag');

        expect(
            resolveMetadataPosterPath({
                Id: 'item-1',
                ImageTags: { Primary: 'pri-tag' }
            })
        ).toBe('Items/item-1/Images/Primary?tag=pri-tag');

        expect(resolveMetadataPosterPath({})).toBeNull();
    });

    test('builds Episode, Photo, Audio, Movie, and Generic metadata cleanly', () => {
        const episode = buildMediaMetadata(
            {
                Id: 'ep-1',
                IndexNumber: 5,
                Name: 'Pilot',
                ParentIndexNumber: 1,
                PremiereDate: '2024-03-01T00:00:00Z',
                SeriesId: 'ser-1',
                SeriesName: 'Test Show',
                SeriesPrimaryImageTag: 'stag',
                Type: 'Episode'
            },
            resolveUrl
        ) as unknown as MockTvShowMetadata;

        expect(episode.kind).toBe('tv');
        expect(episode.seriesTitle).toBe('Test Show');
        expect(episode.season).toBe(1);
        expect(episode.episode).toBe(5);
        expect(episode.originalAirdate).toBe('2024-03-01T00:00:00.000Z');
        expect(episode.images?.[0].url).toBe(
            'https://jellyfin.example/Items/ser-1/Images/Primary?tag=stag'
        );

        const photo = buildMediaMetadata(
            {
                Name: 'Sunset',
                PremiereDate: '2025-07-04T12:00:00Z',
                Type: 'Photo'
            },
            resolveUrl
        ) as unknown as MockPhotoMetadata;

        expect(photo.kind).toBe('photo');
        expect(photo.creationDateTime).toBe('2025-07-04T12:00:00.000Z');

        const audio = buildMediaMetadata(
            {
                Album: 'Greatest Hits',
                AlbumArtist: 'Artist One',
                Artists: ['Artist One', 'Artist Two'],
                IndexNumber: 3,
                Name: 'Song Title',
                ParentIndexNumber: 2,
                People: [
                    { Name: 'Someone Else', Type: 'Actor' },
                    { Name: 'John Williams', Type: 'Composer' }
                ],
                PremiereDate: '1999-01-01T00:00:00Z',
                Type: 'Audio'
            },
            resolveUrl
        ) as unknown as MockMusicMetadata;

        expect(audio.kind).toBe('music');
        expect(audio.artist).toBe('Artist One, Artist Two');
        expect(audio.composer).toBe('John Williams');
        expect(audio.trackNumber).toBe(3);
        expect(audio.discNumber).toBe(2);

        const movie = buildMediaMetadata(
            {
                Name: 'Scrooged',
                PremiereDate: '1988-11-23T00:00:00Z',
                Studios: [{ Name: 'Paramount' }],
                Type: 'Movie'
            },
            resolveUrl
        ) as unknown as MockMovieMetadata;

        expect(movie.kind).toBe('movie');
        expect(movie.studio).toBe('Paramount');
        expect(movie.releaseDate).toBe('1988-11-23T00:00:00.000Z');

        const generic = buildMediaMetadata(
            {
                PremiereDate: 'not-a-real-date',
                Type: 'Video'
            },
            resolveUrl
        ) as unknown as MockGenericMetadata;

        expect(generic.kind).toBe('generic');
        expect(generic.title).toBe('????');
        expect(generic.releaseDate).toBeUndefined();
    });

    test('buildMediaInformation populates customData, HLS segment formats, and duration', () => {
        const item: BaseItemDto = { Id: 'mov-1', Name: 'Movie', Type: 'Movie' };
        const streamInfo: StreamInfo = {
            audioStreamIndex: 1,
            canClientSeek: true,
            canSeek: true,
            contentType: 'application/x-mpegURL',
            hlsSegmentFormat:
                'FMP4' as unknown as framework.messages.HlsSegmentFormat,
            hlsVideoSegmentFormat:
                'FMP4' as unknown as framework.messages.HlsVideoSegmentFormat,
            isStatic: false,
            mediaSource: {
                Id: 'ms-1',
                LiveStreamId: 'live-1',
                RunTimeTicks: 3_600_500_000
            },
            startPositionTicks: 10_000_000,
            subtitleStreamIndex: 2,
            tracks: [],
            url: 'https://jellyfin.example/videos/mov-1/master.m3u8'
        };
        const metadata = buildMediaMetadata(item, resolveUrl);
        const mediaInfo = buildMediaInformation(
            'ps-1',
            item,
            streamInfo,
            metadata
        );

        expect(mediaInfo.contentId).toBe(streamInfo.url);
        expect(mediaInfo.duration).toBe(360);
        expect(mediaInfo.hlsSegmentFormat).toBe('FMP4');
        expect(mediaInfo.hlsVideoSegmentFormat).toBe('FMP4');
        expect(mediaInfo.customData?.playMethod).toBe('Transcode');
        expect(mediaInfo.customData?.playSessionId).toBe('ps-1');
    });
});
