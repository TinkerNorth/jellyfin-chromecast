import { describe, expect, test } from 'vitest';
import {
    formatDisplayName,
    formatMiscInfo,
    formatRunningTime,
    MISC_INFO_SEPARATOR,
    resolveBackdropImageUrl,
    resolveCriticVerdict,
    resolveLogoImageUrl,
    resolvePlayedIndicator,
    resolvePrimaryImageUrl,
    resolveProgressBarState
} from '../itemFormatting';

const buildImageUrl = (
    itemId: string,
    imageType: string,
    imageTag: string
): string =>
    `https://jf.local/Items/${itemId}/Images/${imageType}?tag=${imageTag}`;

describe('itemFormatting', () => {
    test('resolvePrimaryImageUrl handles album, primary, PercentPlayed, and folders', () => {
        expect(
            resolvePrimaryImageUrl(
                {
                    AlbumId: 'alb-1',
                    AlbumPrimaryImageTag: 'atag',
                    UserData: { PlayedPercentage: 42 }
                },
                buildImageUrl
            )
        ).toBe(
            'https://jf.local/Items/alb-1/Images/Primary?tag=atag&PercentPlayed=42'
        );

        expect(
            resolvePrimaryImageUrl(
                {
                    Id: 'fld-1',
                    ImageTags: { Primary: 'ptag' },
                    IsFolder: true,
                    UserData: { PlayedPercentage: 42 }
                },
                buildImageUrl
            )
        ).toBe('https://jf.local/Items/fld-1/Images/Primary?tag=ptag');

        expect(
            resolvePrimaryImageUrl(
                {
                    Id: 'mov-1',
                    ImageTags: { Primary: 'ptag' },
                    UserData: { PlayedPercentage: 100 }
                },
                buildImageUrl
            )
        ).toBe('https://jf.local/Items/mov-1/Images/Primary?tag=ptag');

        expect(resolvePrimaryImageUrl({}, buildImageUrl)).toBeNull();
    });

    test('resolveBackdropImageUrl and resolveLogoImageUrl fall back to parent artwork', () => {
        expect(resolveBackdropImageUrl(null, buildImageUrl)).toBeNull();
        expect(
            resolveBackdropImageUrl(
                { BackdropImageTags: ['b1'], Id: 'm1' },
                buildImageUrl
            )
        ).toBe('https://jf.local/Items/m1/Images/Backdrop?tag=b1');
        expect(
            resolveBackdropImageUrl(
                {
                    ParentBackdropImageTags: ['pb1'],
                    ParentBackdropItemId: 's1'
                },
                buildImageUrl
            )
        ).toBe('https://jf.local/Items/s1/Images/Backdrop?tag=pb1');

        expect(
            resolveLogoImageUrl(
                { Id: 'm1', ImageTags: { Logo: 'l1' } },
                buildImageUrl
            )
        ).toBe('https://jf.local/Items/m1/Images/Logo?tag=l1');
        expect(
            resolveLogoImageUrl(
                { ParentLogoImageTag: 'pl1', ParentLogoItemId: 's1' },
                buildImageUrl
            )
        ).toBe('https://jf.local/Items/s1/Images/Logo?tag=pl1');
        expect(resolveLogoImageUrl({}, buildImageUrl)).toBeNull();
    });

    test('formatDisplayName formats TvChannel, single/multi-part Episode, and standard titles', () => {
        expect(
            formatDisplayName({
                Name: 'CBC',
                Number: '5.1',
                Type: 'TvChannel'
            })
        ).toBe('5.1 CBC');
        expect(formatDisplayName({ Name: 'CBC', Type: 'TvChannel' })).toBe(
            'CBC'
        );
        expect(
            formatDisplayName({
                EpisodeTitle: 'The Finale',
                IndexNumber: 10,
                ParentIndexNumber: 3,
                Type: 'Episode'
            })
        ).toBe('S3, E10 - The Finale');
        expect(
            formatDisplayName({
                IndexNumber: 1,
                IndexNumberEnd: 2,
                Name: 'Two Parter',
                ParentIndexNumber: 1,
                Type: 'Episode'
            })
        ).toBe('S1, E1-2 - Two Parter');
        expect(formatDisplayName({ Name: 'Dune', Type: 'Movie' })).toBe('Dune');
        expect(formatDisplayName({})).toBe('');
    });

    test('formatRunningTime formats sub-hour and multi-hour durations with zero padding', () => {
        expect(formatRunningTime(65 * 10_000_000)).toBe('1:05');
        expect(formatRunningTime(3_665 * 10_000_000)).toBe('1:01:05');
        expect(formatRunningTime(4_215 * 10_000_000)).toBe('1:10:15');
    });

    test('formatMiscInfo covers Series ranges, Movies, Audio, Episodes, 3D, and invalid dates', () => {
        expect(
            formatMiscInfo({
                OfficialRating: 'TV-14',
                ProductionYear: 2020,
                Status: 'Continuing',
                Type: 'Series'
            })
        ).toBe(`2020-Present${MISC_INFO_SEPARATOR}TV-14`);

        expect(
            formatMiscInfo({
                EndDate: '2023-05-01T00:00:00Z',
                ProductionYear: 2019,
                Type: 'Series'
            })
        ).toBe('2019-2023');

        expect(
            formatMiscInfo({
                EndDate: '2019-12-01T00:00:00Z',
                ProductionYear: 2019,
                Type: 'Series'
            })
        ).toBe('2019');

        expect(
            formatMiscInfo({
                OfficialRating: 'PG-13',
                ProductionYear: 1988,
                RunTimeTicks: 60_600_000_000,
                Type: 'Movie',
                Video3DFormat: 'HalfSideBySide'
            })
        ).toBe(
            `1988${MISC_INFO_SEPARATOR}101min${MISC_INFO_SEPARATOR}PG-13${MISC_INFO_SEPARATOR}3D`
        );

        expect(
            formatMiscInfo({
                PremiereDate: '1995-06-15T12:00:00Z',
                RunTimeTicks: 205 * 10_000_000,
                Type: 'Audio'
            })
        ).toBe(`1995${MISC_INFO_SEPARATOR}3:25`);

        expect(
            formatMiscInfo({
                OfficialRating: 'TV-PG',
                PremiereDate: 'not-a-date',
                StartDate: 'also-bad',
                Type: 'Episode'
            })
        ).toBe('');
    });

    test('resolvePlayedIndicator, resolveProgressBarState, and resolveCriticVerdict cover all cases', () => {
        expect(
            resolvePlayedIndicator({ UserData: { Played: true } })
        ).toStrictEqual({
            kind: 'played'
        });
        expect(
            resolvePlayedIndicator({ UserData: { UnplayedItemCount: 7 } })
        ).toStrictEqual({
            count: 7,
            kind: 'count'
        });
        expect(resolvePlayedIndicator({})).toStrictEqual({ kind: 'hidden' });

        expect(
            resolveProgressBarState({ UserData: { PlayedPercentage: 35 } })
        ).toStrictEqual({
            percentage: 35,
            visible: true
        });
        expect(
            resolveProgressBarState({
                IsFolder: true,
                UserData: { PlayedPercentage: 35 }
            })
        ).toStrictEqual({
            percentage: 0,
            visible: false
        });
        expect(
            resolveProgressBarState({ UserData: { PlayedPercentage: 100 } })
        ).toStrictEqual({
            percentage: 0,
            visible: false
        });

        expect(resolveCriticVerdict(null)).toBeNull();
        expect(resolveCriticVerdict(undefined)).toBeNull();
        expect(resolveCriticVerdict(60)).toBe('fresh');
        expect(resolveCriticVerdict(59)).toBe('rotten');
    });
});
