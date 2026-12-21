import { describe, expect, test } from 'vitest';
import type { JellyfinItem, MediaSourceInfo } from '../jellyfinTypes';
import {
    buildAudiobookViewModel,
    buildLiveTvViewModel,
    buildMediaBadges,
    buildMusicViewModel,
    buildPauseChapterMarkers,
    buildPauseHudViewModel,
    buildPhotoViewModel,
    buildPlaybackStats,
    buildUpcomingTracks,
    formatCastApplicationState,
    formatClockTime,
    formatDisplayName,
    formatDurationMmSs,
    formatEndsAtTime,
    formatMiscInfo,
    formatRemainingDuration,
    formatRemainingTime,
    formatRunningTime,
    formatSubtitleOffsetLabel,
    formatTimestampLabel,
    resolveBackdropImageUrl,
    resolveCriticVerdict,
    resolveCurrentChapterName,
    resolveItemLogoUrl,
    resolveItemPosterUrl,
    resolveLoadingStatusKey,
    resolveLogoImageUrl,
    resolvePlayedIndicator,
    resolvePosterAspect,
    resolvePrimaryImageUrl,
    resolveProgressBarState,
    resolveThumbnailImageUrl
} from '../formatting';
import { formatAmbientDate, formatLocaleClock } from '../i18n';
import { normalizeLyrics } from '../lyrics';
import {
    buildAudioTrackSpecs,
    buildExternalSubtitleTracks,
    buildStreamInfo,
    getStreamByIndex,
    isAudiobookItem,
    isDirectPlayEligible,
    isHlsMediaSource,
    isLiveTvItem,
    isPhotoItem,
    resolveHlsSegmentFormat,
    resolveInitialActiveTrackIds,
    secondsToTicks,
    selectOptimalMediaSource,
    ticksToSeconds
} from '../mediaSource';
import {
    buildMediaLoadSpec,
    buildMediaMetadataSpec,
    resolveMetadataPosterUrl
} from '../metadata';
import {
    advanceQueue,
    createEmptyQueue,
    createQueue,
    enqueueItems,
    getCurrentQueueItem,
    getNextQueueItem,
    hasPreviousQueueItem,
    insertNextItems,
    jumpToQueueIndex,
    removeQueueItem,
    reorderQueueItem,
    retreatQueue,
    shuffleRemainingQueue
} from '../queue';
import {
    buildReportingParams,
    buildSenderReportingData,
    computePositionTicks,
    createEmptySession,
    createPlaybackSession,
    createProgressThrottleState,
    evaluateProgressThrottle,
    patchPlaybackSession
} from '../reporting';
import { createInitialState, type PlaybackTelemetry } from '../state';
import {
    classifyClientSubtitleFormat,
    resolveClientSubtitleSpec,
    resolveExternalSubtitleUrl,
    resolveSubtitleFontScale,
    resolveSubtitleSwitchAction,
    resolveTextTrackStyle
} from '../subtitles';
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

describe('queue module', () => {
    test('handles empty, creation clamping, enqueue, advance/retreat, and repeat modes immutably', () => {
        const empty = createEmptyQueue();

        expect(getCurrentQueueItem(empty)).toBeNull();
        expect(getNextQueueItem(empty, 'RepeatNone')).toBeNull();
        expect(hasPreviousQueueItem(empty)).toBe(false);
        expect(retreatQueue(empty).item).toBeNull();
        expect(advanceQueue(empty, 'RepeatNone')).toStrictEqual({
            item: null,
            queue: empty
        });
        expect(createQueue([])).toBe(empty);

        const q = createQueue([MOVIE, { Id: 'm-2', Name: 'B' }], 99);

        expect(q.currentIndex).toBe(1);
        expect(getNextQueueItem(q, 'RepeatNone')).toBeNull();
        expect(advanceQueue(q, 'RepeatNone')).toStrictEqual({
            item: null,
            queue: q
        });
        expect(getNextQueueItem(q, 'RepeatAll')?.index).toBe(0);
        expect(getNextQueueItem(q, 'RepeatOne')?.index).toBe(1);
        expect(hasPreviousQueueItem(q)).toBe(true);

        const back = retreatQueue(q);

        expect(back.queue.currentIndex).toBe(0);
        expect(back.item?.Id).toBe('m-1');
        expect(q.currentIndex).toBe(1);
        expect(hasPreviousQueueItem(back.queue)).toBe(false);

        const grown = enqueueItems(back.queue, [{ Id: 'm-3', Name: 'C' }]);

        expect(grown.items).toHaveLength(3);
        expect(enqueueItems(grown, [])).toBe(grown);

        const next = advanceQueue(grown, 'RepeatNone');

        expect(next.queue.currentIndex).toBe(1);
        expect(next.item?.Id).toBe('m-2');
        expect(
            getNextQueueItem({ currentIndex: -1, items: [MOVIE] }, 'RepeatNone')
                ?.index
        ).toBe(0);
    });

    test('sanitizes negative, fractional, NaN, and out-of-range queue indices safely', () => {
        const items: readonly JellyfinItem[] = [
            MOVIE,
            { Id: 'm-2', Name: 'B' },
            { Id: 'm-3', Name: 'C' }
        ];

        expect(createQueue(items, -5).currentIndex).toBe(0);
        expect(createQueue(items, 1.9).currentIndex).toBe(1);
        expect(createQueue(items, Number.NaN).currentIndex).toBe(0);
        expect(createQueue(items, Number.POSITIVE_INFINITY).currentIndex).toBe(
            0
        );
        expect(getCurrentQueueItem({ currentIndex: 10, items })).toBeNull();
        expect(hasPreviousQueueItem({ currentIndex: 10, items })).toBe(false);
        expect(retreatQueue({ currentIndex: 10, items }).item).toBeNull();
    });

    test('supports insertNextItems, removeQueueItem, reorderQueueItem, jumpToQueueIndex, shuffleRemainingQueue, and RepeatAll retreat wrap-around', () => {
        const empty = createEmptyQueue();
        const itemB: JellyfinItem = { Id: 'm-2', Name: 'B' };
        const itemC: JellyfinItem = { Id: 'm-3', Name: 'C' };
        const itemD: JellyfinItem = { Id: 'm-4', Name: 'D' };
        const itemE: JellyfinItem = { Id: 'm-5', Name: 'E' };

        expect(insertNextItems(empty, [])).toBe(empty);

        const seededFromEmpty = insertNextItems(empty, [MOVIE, itemB]);

        expect(seededFromEmpty.currentIndex).toBe(-1);
        expect(seededFromEmpty.items.map((i) => i.Id)).toStrictEqual([
            'm-1',
            'm-2'
        ]);
        expect(Object.isFrozen(seededFromEmpty)).toBe(true);

        const startedFromEmpty = advanceQueue(seededFromEmpty, 'RepeatNone');

        expect(startedFromEmpty.item?.Id).toBe('m-1');
        expect(startedFromEmpty.queue.currentIndex).toBe(0);

        const insertedWhileUnstarted = insertNextItems(seededFromEmpty, [
            itemC
        ]);

        expect(insertedWhileUnstarted.currentIndex).toBe(-1);
        expect(insertedWhileUnstarted.items.map((i) => i.Id)).toStrictEqual([
            'm-3',
            'm-1',
            'm-2'
        ]);

        const insertedAfterCurrent = insertNextItems(startedFromEmpty.queue, [
            itemC,
            itemD
        ]);

        expect(insertedAfterCurrent.currentIndex).toBe(0);
        expect(insertedAfterCurrent.items.map((i) => i.Id)).toStrictEqual([
            'm-1',
            'm-3',
            'm-4',
            'm-2'
        ]);
        expect(Object.isFrozen(insertedAfterCurrent)).toBe(true);

        expect(removeQueueItem(insertedAfterCurrent, -1)).toBe(
            insertedAfterCurrent
        );
        expect(removeQueueItem(insertedAfterCurrent, 99)).toBe(
            insertedAfterCurrent
        );
        expect(removeQueueItem(insertedAfterCurrent, 1.5)).toBe(
            insertedAfterCurrent
        );
        expect(removeQueueItem(createQueue([MOVIE]), 0)).toBe(empty);

        const atMiddle = createQueue([MOVIE, itemB, itemC, itemD], 2);
        const removedBefore = removeQueueItem(atMiddle, 0);

        expect(removedBefore.currentIndex).toBe(1);
        expect(getCurrentQueueItem(removedBefore)?.Id).toBe('m-3');

        const removedAfter = removeQueueItem(atMiddle, 3);

        expect(removedAfter.currentIndex).toBe(2);
        expect(getCurrentQueueItem(removedAfter)?.Id).toBe('m-3');

        const removedCurrentMid = removeQueueItem(atMiddle, 2);

        expect(removedCurrentMid.currentIndex).toBe(2);
        expect(getCurrentQueueItem(removedCurrentMid)?.Id).toBe('m-4');

        const removedCurrentTail = removeQueueItem(
            createQueue([MOVIE, itemB], 1),
            1
        );

        expect(removedCurrentTail.currentIndex).toBe(0);
        expect(getCurrentQueueItem(removedCurrentTail)?.Id).toBe('m-1');

        const reorderBase = createQueue([MOVIE, itemB, itemC, itemD], 1);

        expect(reorderQueueItem(reorderBase, -1, 2)).toBe(reorderBase);
        expect(reorderQueueItem(reorderBase, 1, 99)).toBe(reorderBase);
        expect(reorderQueueItem(reorderBase, 1, 1)).toBe(reorderBase);

        const moveActive = reorderQueueItem(reorderBase, 1, 3);

        expect(moveActive.currentIndex).toBe(3);
        expect(moveActive.items.map((i) => i.Id)).toStrictEqual([
            'm-1',
            'm-3',
            'm-4',
            'm-2'
        ]);

        const moveBeforePastActive = reorderQueueItem(reorderBase, 0, 2);

        expect(moveBeforePastActive.currentIndex).toBe(0);
        expect(getCurrentQueueItem(moveBeforePastActive)?.Id).toBe('m-2');

        const moveAfterBeforeActive = reorderQueueItem(reorderBase, 3, 1);

        expect(moveAfterBeforeActive.currentIndex).toBe(2);
        expect(getCurrentQueueItem(moveAfterBeforeActive)?.Id).toBe('m-2');

        const moveUnrelated = reorderQueueItem(reorderBase, 2, 3);

        expect(moveUnrelated.currentIndex).toBe(1);
        expect(moveUnrelated.items.map((i) => i.Id)).toStrictEqual([
            'm-1',
            'm-2',
            'm-4',
            'm-3'
        ]);

        const invalidJump = jumpToQueueIndex(reorderBase, 5);

        expect(invalidJump).toStrictEqual({ item: null, queue: reorderBase });

        const validJump = jumpToQueueIndex(reorderBase, 3);

        expect(validJump.item?.Id).toBe('m-4');
        expect(validJump.queue.currentIndex).toBe(3);

        expect(shuffleRemainingQueue(empty)).toBe(empty);

        const atTail = createQueue([MOVIE, itemB], 1);

        expect(shuffleRemainingQueue(atTail)).toBe(atTail);

        const onlyOneRemaining = createQueue([MOVIE, itemB], 0);

        expect(shuffleRemainingQueue(onlyOneRemaining)).toBe(onlyOneRemaining);

        const shuffleBase = createQueue([MOVIE, itemB, itemC, itemD, itemE], 1);
        const shuffledZero = shuffleRemainingQueue(shuffleBase, () => 0);

        expect(shuffledZero.currentIndex).toBe(1);
        expect(shuffledZero.items.map((i) => i.Id)).toStrictEqual([
            'm-1',
            'm-2',
            'm-4',
            'm-5',
            'm-3'
        ]);

        const shuffledIdentity = shuffleRemainingQueue(shuffleBase, () => 0.99);

        expect(shuffledIdentity.items.map((i) => i.Id)).toStrictEqual([
            'm-1',
            'm-2',
            'm-3',
            'm-4',
            'm-5'
        ]);

        const shuffledDefault = shuffleRemainingQueue(shuffleBase);

        expect(shuffledDefault.currentIndex).toBe(1);
        expect(
            shuffledDefault.items.slice(0, 2).map((i) => i.Id)
        ).toStrictEqual(['m-1', 'm-2']);
        expect(
            shuffledDefault.items
                .slice(2)
                .map((i) => i.Id)
                .sort()
        ).toStrictEqual(['m-3', 'm-4', 'm-5']);

        const singleItem = createQueue([MOVIE], 0);

        expect(hasPreviousQueueItem(singleItem, 'RepeatAll')).toBe(false);
        expect(retreatQueue(singleItem, 'RepeatAll').item).toBeNull();

        const multiAtStart = createQueue([MOVIE, itemB, itemC], 0);

        expect(hasPreviousQueueItem(multiAtStart, 'RepeatNone')).toBe(false);
        expect(hasPreviousQueueItem(multiAtStart, 'RepeatOne')).toBe(false);
        expect(hasPreviousQueueItem(multiAtStart, 'RepeatAll')).toBe(true);
        expect(retreatQueue(multiAtStart, 'RepeatNone').item).toBeNull();
        expect(retreatQueue(multiAtStart, 'RepeatOne').item).toBeNull();

        const wrapped = retreatQueue(multiAtStart, 'RepeatAll');

        expect(wrapped.item?.Id).toBe('m-3');
        expect(wrapped.queue.currentIndex).toBe(2);

        const normalRepeatAllBack = retreatQueue(wrapped.queue, 'RepeatAll');

        expect(normalRepeatAllBack.item?.Id).toBe('m-2');
        expect(normalRepeatAllBack.queue.currentIndex).toBe(1);
    });
});

describe('subtitles module', () => {
    test('classifies client PGS/ASS formats, resolves external subtitle URLs, and chooses all subtitle switch actions', () => {
        expect(classifyClientSubtitleFormat('pgssub')).toBe('pgs');
        expect(classifyClientSubtitleFormat(' PGSSUB ')).toBe('pgs');
        expect(classifyClientSubtitleFormat('pgs')).toBe('pgs');
        expect(classifyClientSubtitleFormat('hdmv_pgs_subtitle')).toBe('pgs');
        expect(classifyClientSubtitleFormat('ass')).toBe('ass');
        expect(classifyClientSubtitleFormat('SSA')).toBe('ass');
        expect(classifyClientSubtitleFormat('vtt')).toBe('vtt');
        expect(classifyClientSubtitleFormat('subrip')).toBe('vtt');
        expect(classifyClientSubtitleFormat('ttml')).toBeNull();
        expect(classifyClientSubtitleFormat('dvdsub')).toBeNull();
        expect(classifyClientSubtitleFormat(null)).toBeNull();
        expect(classifyClientSubtitleFormat(undefined)).toBeNull();

        const vttExt = {
            Codec: 'vtt',
            DeliveryMethod: 'External' as const,
            DeliveryUrl: '/subs/en.vtt',
            Index: 2
        };
        const pgsExt = {
            Codec: 'pgssub',
            DeliveryMethod: 'External' as const,
            DeliveryUrl: '/subs/en.sup',
            Index: 5
        };
        const assExtAbsolute = {
            Codec: 'ass',
            DeliveryMethod: 'External' as const,
            DeliveryUrl: 'https://cdn.example/jp.ass',
            Index: 6,
            IsExternalUrl: true
        };
        const pgsNoUrl = {
            Codec: 'pgssub',
            DeliveryMethod: 'External' as const,
            Index: 7
        };
        const enc = { DeliveryMethod: 'Encode' as const, Index: 3 };
        const embed = { DeliveryMethod: 'Embed' as const, Index: 4 };

        expect(resolveExternalSubtitleUrl(pgsNoUrl, SERVER)).toBeNull();
        expect(resolveExternalSubtitleUrl(pgsExt, '')).toBeNull();
        expect(resolveExternalSubtitleUrl(pgsExt, SERVER)).toBe(
            'https://jellyfin.example/subs/en.sup'
        );
        expect(resolveExternalSubtitleUrl(assExtAbsolute, SERVER)).toBe(
            'https://cdn.example/jp.ass'
        );

        expect(resolveClientSubtitleSpec(undefined, SERVER)).toBeNull();
        expect(resolveClientSubtitleSpec(enc, SERVER)).toBeNull();
        expect(resolveClientSubtitleSpec(vttExt, SERVER)).toStrictEqual({
            format: 'vtt',
            url: 'https://jellyfin.example/subs/en.vtt'
        });
        expect(resolveClientSubtitleSpec(pgsNoUrl, SERVER)).toBeNull();
        expect(resolveClientSubtitleSpec(pgsExt, SERVER)).toStrictEqual({
            format: 'pgs',
            url: 'https://jellyfin.example/subs/en.sup'
        });
        expect(resolveClientSubtitleSpec(assExtAbsolute, SERVER)).toStrictEqual(
            {
                format: 'ass',
                url: 'https://cdn.example/jp.ass'
            }
        );

        expect(resolveSubtitleSwitchAction(undefined, -1, undefined)).toEqual({
            kind: 'disable'
        });
        expect(resolveSubtitleSwitchAction(undefined, null, undefined)).toEqual(
            {
                kind: 'disable'
            }
        );
        expect(resolveSubtitleSwitchAction(pgsExt, -1, undefined)).toEqual({
            kind: 'disable'
        });
        expect(resolveSubtitleSwitchAction(enc, -1, undefined)).toEqual({
            kind: 'reload-stream',
            targetIndex: -1
        });
        expect(resolveSubtitleSwitchAction(enc, null, undefined)).toEqual({
            kind: 'reload-stream',
            targetIndex: -1
        });
        expect(resolveSubtitleSwitchAction(undefined, 9, undefined)).toEqual({
            kind: 'noop'
        });
        expect(
            resolveSubtitleSwitchAction(undefined, 2, vttExt, SERVER)
        ).toEqual({
            format: 'vtt',
            kind: 'apply-client',
            trackIndex: 2,
            url: 'https://jellyfin.example/subs/en.vtt'
        });
        expect(resolveSubtitleSwitchAction(pgsExt, 2, vttExt, SERVER)).toEqual({
            format: 'vtt',
            kind: 'apply-client',
            trackIndex: 2,
            url: 'https://jellyfin.example/subs/en.vtt'
        });
        expect(resolveSubtitleSwitchAction(vttExt, 5, pgsExt, SERVER)).toEqual({
            format: 'pgs',
            kind: 'apply-client',
            trackIndex: 5,
            url: 'https://jellyfin.example/subs/en.sup'
        });
        expect(
            resolveSubtitleSwitchAction(undefined, 6, assExtAbsolute, SERVER)
        ).toEqual({
            format: 'ass',
            kind: 'apply-client',
            trackIndex: 6,
            url: 'https://cdn.example/jp.ass'
        });
        expect(
            resolveSubtitleSwitchAction(undefined, 7, pgsNoUrl, SERVER)
        ).toEqual({
            kind: 'reload-stream',
            targetIndex: 7
        });
        expect(resolveSubtitleSwitchAction(enc, 2, vttExt, SERVER)).toEqual({
            kind: 'reload-stream',
            targetIndex: 2
        });
        expect(resolveSubtitleSwitchAction(enc, 5, pgsExt, SERVER)).toEqual({
            kind: 'reload-stream',
            targetIndex: 5
        });
        expect(resolveSubtitleSwitchAction(vttExt, 3, enc, SERVER)).toEqual({
            kind: 'reload-stream',
            targetIndex: 3
        });
        expect(resolveSubtitleSwitchAction(vttExt, 4, embed, SERVER)).toEqual({
            kind: 'reload-stream',
            targetIndex: 4
        });

        const hlsSub = {
            Codec: 'vtt',
            DeliveryMethod: 'Hls' as const,
            Index: 8
        };

        expect(
            resolveSubtitleSwitchAction(undefined, 8, hlsSub, SERVER)
        ).toEqual({
            kind: 'apply-vtt',
            trackIndex: 8
        });
        expect(resolveSubtitleSwitchAction(vttExt, 8, hlsSub, SERVER)).toEqual({
            kind: 'apply-vtt',
            trackIndex: 8
        });
        expect(resolveSubtitleSwitchAction(enc, 8, hlsSub, SERVER)).toEqual({
            kind: 'reload-stream',
            targetIndex: 8
        });
        expect(resolveSubtitleSwitchAction(hlsSub, -1, undefined)).toEqual({
            kind: 'disable'
        });
    });

    test('maps font scales and CAF text track styles including fallback shadow and alpha hex values', () => {
        expect(resolveSubtitleFontScale('smaller')).toBe(0.75);
        expect(resolveSubtitleFontScale('small')).toBe(0.9);
        expect(resolveSubtitleFontScale('LARGE')).toBe(1.2);
        expect(resolveSubtitleFontScale('ExtraLarge')).toBe(1.4);
        expect(resolveSubtitleFontScale('medium')).toBe(1);
        expect(resolveSubtitleFontScale('')).toBe(1);
        expect(resolveSubtitleFontScale(null)).toBe(1);
        expect(resolveSubtitleFontScale(undefined)).toBe(1);

        const styled = resolveTextTrackStyle({
            dropShadow: 'uniform',
            fontSize: 'large',
            textBackground: '#112233',
            textColor: '#FAFAFA'
        });

        expect(styled).toStrictEqual({
            backgroundColor: '#112233FF',
            edgeColor: '#000000FF',
            edgeType: 'OUTLINE',
            fontFamily: 'sans-serif',
            fontScale: 1.2,
            foregroundColor: '#FAFAFAFF',
            windowColor: '#00000000',
            windowType: 'NONE'
        });

        const withAlphaAndUnknownShadow = resolveTextTrackStyle({
            dropShadow: 'unrecognized',
            fontSize: 'small',
            textBackground: '#11223380',
            textColor: '#AABBCCEE'
        });

        expect(withAlphaAndUnknownShadow.edgeType).toBe('DROP_SHADOW');
        expect(withAlphaAndUnknownShadow.backgroundColor).toBe('#11223380');
        expect(withAlphaAndUnknownShadow.foregroundColor).toBe('#AABBCCEE');

        expect(
            resolveTextTrackStyle({ dropShadow: 'depressed' }).edgeType
        ).toBe('DEPRESSED');
        expect(resolveTextTrackStyle({ dropShadow: 'raised' }).edgeType).toBe(
            'RAISED'
        );
        expect(resolveTextTrackStyle({ dropShadow: 'none' }).edgeType).toBe(
            'NONE'
        );

        const defaults = resolveTextTrackStyle(undefined);

        expect(defaults.edgeType).toBe('DROP_SHADOW');
        expect(defaults.fontScale).toBe(1);
        expect(defaults.backgroundColor).toBe('#00000000');
        expect(defaults.foregroundColor).toBe('#FFFFFFFF');
    });
});

describe('mediaSource and metadata modules', () => {
    test('selects optimal source (DirectPlay > DirectStream > Transcode) without mutating DTOs', () => {
        expect(ticksToSeconds(20_000_000)).toBe(2);
        expect(secondsToTicks(2.5)).toBe(25_000_000);

        const fileSource: MediaSourceInfo = {
            Id: 'file-1',
            Protocol: 'File',
            SupportsDirectPlay: true,
            SupportsDirectStream: false,
            SupportsTranscoding: true
        };
        const headerSource: MediaSourceInfo = {
            Id: 'hdr-1',
            Protocol: 'Http',
            RequiredHttpHeaders: { 'X-Custom': '1' },
            SupportsDirectPlay: true,
            SupportsDirectStream: true,
            SupportsTranscoding: true
        };
        const directPlaySource: MediaSourceInfo = {
            Id: 'dp-1',
            Protocol: 'Http',
            SupportsDirectPlay: true,
            SupportsDirectStream: true,
            SupportsTranscoding: true
        };
        const unplayableSource: MediaSourceInfo = {
            Id: 'none-1',
            Protocol: 'Http',
            SupportsDirectPlay: false,
            SupportsDirectStream: false,
            SupportsTranscoding: false
        };

        expect(isDirectPlayEligible(fileSource)).toBe(false);
        expect(isDirectPlayEligible(headerSource)).toBe(false);
        expect(isDirectPlayEligible({ Protocol: 'Http' })).toBe(true);
        expect(
            isDirectPlayEligible({ Protocol: 'Http', RequiredHttpHeaders: {} })
        ).toBe(true);

        expect(
            selectOptimalMediaSource([
                fileSource,
                headerSource,
                directPlaySource
            ])?.Id
        ).toBe('dp-1');

        const chosenDirectStream = selectOptimalMediaSource([
            fileSource,
            headerSource
        ]);

        expect(chosenDirectStream?.Id).toBe('hdr-1');
        expect(chosenDirectStream?.SupportsDirectPlay).toBe(false);
        expect(fileSource.SupportsDirectPlay).toBe(true);

        const chosenTranscode = selectOptimalMediaSource([
            unplayableSource,
            fileSource
        ]);

        expect(chosenTranscode?.Id).toBe('file-1');
        expect(chosenTranscode?.SupportsDirectPlay).toBe(false);
        expect(chosenTranscode?.SupportsTranscoding).toBe(true);

        expect(selectOptimalMediaSource([unplayableSource])).toBeNull();
        expect(selectOptimalMediaSource([])).toBeNull();

        expect(
            selectOptimalMediaSource(
                [directPlaySource, headerSource, fileSource],
                'hdr-1'
            )?.Id
        ).toBe('hdr-1');
        expect(
            selectOptimalMediaSource([directPlaySource, fileSource], 'file-1')
                ?.Id
        ).toBe('file-1');
        expect(
            selectOptimalMediaSource(
                [unplayableSource, directPlaySource],
                'dp-1'
            )?.Id
        ).toBe('dp-1');
        expect(
            selectOptimalMediaSource(
                [unplayableSource, directPlaySource],
                'none-1'
            )?.Id
        ).toBe('dp-1');
        expect(
            selectOptimalMediaSource(
                [directPlaySource, headerSource],
                'missing-id'
            )?.Id
        ).toBe('dp-1');
    });

    test('builds external subtitle tracks, HLS/DirectPlay/DirectStream/progressive StreamInfo, and consistent seek offsets', () => {
        const hlsSource: MediaSourceInfo = {
            Container: 'mkv',
            DefaultAudioStreamIndex: 1,
            DefaultSubtitleStreamIndex: null,
            Id: 'hls-1',
            MediaStreams: [
                {
                    Index: 0,
                    Type: 'Video'
                },
                {
                    DeliveryMethod: 'Encode',
                    DeliveryUrl: '/subs/burned.vtt',
                    Index: 1,
                    Type: 'Subtitle'
                },
                {
                    DeliveryMethod: 'External',
                    Index: 4,
                    Type: 'Subtitle'
                },
                {
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/no-index.vtt',
                    Type: 'Subtitle'
                },
                {
                    Codec: 'vtt',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/en.vtt',
                    DisplayTitle: 'English',
                    Index: 2,
                    Language: 'eng',
                    Type: 'Subtitle'
                },
                {
                    DeliveryMethod: 'External',
                    DeliveryUrl: 'https://cdn.example/fr.vtt',
                    Index: 3,
                    IsExternalUrl: true,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'pgssub',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/en.sup',
                    DisplayTitle: 'English PGS',
                    Index: 5,
                    Language: 'eng',
                    Type: 'Subtitle'
                },
                {
                    Codec: 'ass',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/jp.ass',
                    DisplayTitle: 'Japanese ASS',
                    Index: 6,
                    Language: 'jpn',
                    Type: 'Subtitle'
                },
                {
                    Codec: 'ssa',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/es.ssa',
                    DisplayTitle: 'Spanish SSA',
                    Index: 7,
                    Language: 'spa',
                    Type: 'Subtitle'
                }
            ],
            RunTimeTicks: 36_000_000_000,
            SupportsDirectPlay: false,
            SupportsDirectStream: false,
            SupportsTranscoding: true,
            TranscodingContainer: 'mp4',
            TranscodingSubProtocol: 'hls',
            TranscodingUrl: '/videos/m-1/main.m3u8'
        };

        expect(isHlsMediaSource(hlsSource)).toBe(true);
        expect(resolveHlsSegmentFormat(hlsSource)).toBe('FMP4');
        expect(
            resolveHlsSegmentFormat({
                TranscodingContainer: 'ts',
                TranscodingSubProtocol: 'HLS'
            })
        ).toBe('TS');
        expect(resolveHlsSegmentFormat({ TranscodingSubProtocol: 'hls' })).toBe(
            'TS'
        );
        expect(resolveHlsSegmentFormat({ Protocol: 'File' })).toBeNull();
        expect(resolveInitialActiveTrackIds(null)).toStrictEqual([]);
        expect(resolveInitialActiveTrackIds(-1)).toStrictEqual([]);
        expect(resolveInitialActiveTrackIds(0)).toStrictEqual([0]);
        expect(resolveInitialActiveTrackIds(2)).toStrictEqual([2]);

        expect(buildExternalSubtitleTracks({}, SERVER)).toStrictEqual([]);

        const tracks = buildExternalSubtitleTracks(hlsSource, SERVER);

        expect(tracks).toHaveLength(5);
        expect(resolveInitialActiveTrackIds(2, tracks)).toStrictEqual([]);
        expect(resolveInitialActiveTrackIds(5, tracks)).toStrictEqual([]);
        expect(resolveInitialActiveTrackIds(99, tracks)).toStrictEqual([]);
        expect(
            resolveInitialActiveTrackIds(20, [
                {
                    contentId: 'https://jellyfin.example/subs/native.vtt',
                    contentType: 'text/vtt',
                    language: 'eng',
                    name: 'Native VTT',
                    trackId: 20
                }
            ])
        ).toStrictEqual([20]);
        expect(tracks[0]).toStrictEqual({
            contentId: 'https://jellyfin.example/subs/en.vtt',
            contentType: 'text/vtt',
            isClientRendered: true,
            language: 'eng',
            name: 'English',
            trackId: 2
        });
        expect(tracks[1]).toStrictEqual({
            contentId: 'https://cdn.example/fr.vtt',
            contentType: 'text/vtt',
            language: 'und',
            name: 'Subtitle 3',
            trackId: 3
        });
        expect(resolveInitialActiveTrackIds(3, tracks)).toStrictEqual([3]);
        expect(tracks[2]).toStrictEqual({
            contentId: 'https://jellyfin.example/subs/en.sup',
            contentType: 'text/vtt',
            isClientRendered: true,
            language: 'eng',
            name: 'English PGS',
            trackId: 5
        });
        expect(tracks[3]).toStrictEqual({
            contentId: 'https://jellyfin.example/subs/jp.ass',
            contentType: 'text/vtt',
            isClientRendered: true,
            language: 'jpn',
            name: 'Japanese ASS',
            trackId: 6
        });
        expect(tracks[4]).toStrictEqual({
            contentId: 'https://jellyfin.example/subs/es.ssa',
            contentType: 'text/vtt',
            isClientRendered: true,
            language: 'spa',
            name: 'Spanish SSA',
            trackId: 7
        });

        const advancedSubSource: MediaSourceInfo = {
            MediaStreams: [
                {
                    Codec: 'ttml',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/de.xml',
                    DisplayTitle: 'German TTML',
                    Index: 10,
                    Language: 'deu',
                    Type: 'Subtitle'
                },
                {
                    Codec: 'subrip',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/it.ttml?api_key=1',
                    Index: 11,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'vtt',
                    DeliveryMethod: 'Hls',
                    DisplayTitle: 'HLS VTT',
                    Index: 12,
                    Language: 'eng',
                    Type: 'Subtitle'
                },
                {
                    Codec: 'webvtt',
                    DeliveryMethod: 'Hls',
                    Index: 13,
                    Type: 'Subtitle'
                },
                {
                    DeliveryMethod: 'Hls',
                    Index: 14,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'pgssub',
                    DeliveryMethod: 'Hls',
                    Index: 15,
                    Type: 'Subtitle'
                },
                {
                    Codec: 'pgssub',
                    DeliveryMethod: 'External',
                    DeliveryUrl: '/subs/anon.sup',
                    Index: 16,
                    Type: 'Subtitle'
                }
            ]
        };
        const advancedTracks = buildExternalSubtitleTracks(
            advancedSubSource,
            SERVER
        );

        expect(advancedTracks).toStrictEqual([
            {
                contentId: 'https://jellyfin.example/subs/de.xml',
                contentType: 'application/ttml+xml',
                language: 'deu',
                name: 'German TTML',
                trackId: 10
            },
            {
                contentId: 'https://jellyfin.example/subs/it.ttml?api_key=1',
                contentType: 'application/ttml+xml',
                language: 'und',
                name: 'Subtitle 11',
                trackId: 11
            },
            {
                contentId: '',
                contentType: 'text/vtt',
                isHlsInband: true,
                language: 'eng',
                name: 'HLS VTT',
                trackId: 12
            },
            {
                contentId: '',
                contentType: 'text/vtt',
                isHlsInband: true,
                language: 'und',
                name: 'Subtitle 13',
                trackId: 13
            },
            {
                contentId: '',
                contentType: 'text/vtt',
                isHlsInband: true,
                language: 'und',
                name: 'Subtitle 14',
                trackId: 14
            },
            {
                contentId: 'https://jellyfin.example/subs/anon.sup',
                contentType: 'text/vtt',
                isClientRendered: true,
                language: 'und',
                name: 'Subtitle 16',
                trackId: 16
            }
        ]);
        expect(resolveInitialActiveTrackIds(10, advancedTracks)).toStrictEqual([
            10
        ]);
        expect(resolveInitialActiveTrackIds(11, advancedTracks)).toStrictEqual([
            11
        ]);
        expect(resolveInitialActiveTrackIds(12, advancedTracks)).toStrictEqual(
            []
        );
        expect(resolveInitialActiveTrackIds(16, advancedTracks)).toStrictEqual(
            []
        );

        expect(buildAudioTrackSpecs({})).toStrictEqual([]);
        expect(
            buildAudioTrackSpecs({
                MediaStreams: [
                    { Index: 0, Type: 'Video' },
                    {
                        DisplayTitle: 'English 5.1',
                        Index: 1,
                        Language: 'eng',
                        Type: 'Audio'
                    },
                    { Index: 2, Type: 'Audio' },
                    { Type: 'Audio' }
                ]
            })
        ).toStrictEqual([
            { language: 'eng', name: 'English 5.1', trackId: 1 },
            { language: 'und', name: 'Audio 2', trackId: 2 }
        ]);
        expect(
            getStreamByIndex(hlsSource.MediaStreams ?? [], 'Subtitle', 2)?.Index
        ).toBe(2);
        expect(
            getStreamByIndex(hlsSource.MediaStreams ?? [], 'Audio', 2)
        ).toBeUndefined();

        const hlsInfo = buildStreamInfo(
            MOVIE,
            hlsSource,
            600_000_000,
            SERVER,
            'tok'
        );

        expect(hlsInfo.playMethod).toBe('Transcode');
        expect(hlsInfo.contentType).toBe('application/x-mpegurl');
        expect(hlsInfo.hlsSegmentFormat).toBe('FMP4');
        expect(hlsInfo.canClientSeek).toBe(true);
        expect(hlsInfo.playerStartPositionTicks).toBe(600_000_000);
        expect(hlsInfo.startPositionTicks).toBe(600_000_000);

        const hlsLive = buildStreamInfo(
            MOVIE,
            {
                ...hlsSource,
                IsInfiniteStream: true,
                TranscodingUrl: null
            },
            Number.NaN,
            SERVER,
            'tok'
        );

        // AudioBook items with MediaType: 'Book' must use Audio/ endpoint and audio/* contentType
        const bookAudiobookStream = buildStreamInfo(
            {
                Id: 'ab-book-1',
                MediaType: 'Book',
                Name: 'Project Hail Mary',
                Type: 'AudioBook'
            },
            {
                Container: 'm4b',
                Id: 'ms-book-1',
                Protocol: 'Http',
                SupportsDirectPlay: true
            },
            0,
            SERVER,
            'tok'
        );

        expect(bookAudiobookStream.url).toBe(
            'https://jellyfin.example/Audio/ab-book-1/stream.m4b?ApiKey=tok&MediaSourceId=ms-book-1&Static=true'
        );
        expect(bookAudiobookStream.contentType).toBe('audio/m4b');

        expect(hlsLive.canClientSeek).toBe(false);
        expect(hlsLive.isLive).toBe(true);
        expect(hlsLive.playerStartPositionTicks).toBe(0);
        expect(hlsLive.startPositionTicks).toBe(0);
        expect(hlsLive.url).toBe('');

        const hlsLiveWithStart = buildStreamInfo(
            { Id: 'ch-hls', Type: 'TvChannel' },
            {
                ...hlsSource,
                IsInfiniteStream: true
            },
            600_000_000,
            SERVER,
            'tok'
        );

        expect(hlsLiveWithStart.canClientSeek).toBe(false);
        expect(hlsLiveWithStart.playerStartPositionTicks).toBe(0);
        expect(hlsLiveWithStart.startPositionTicks).toBe(600_000_000);

        expect(isPhotoItem(null)).toBe(false);
        expect(isPhotoItem({ Type: 'Photo' })).toBe(true);
        expect(isPhotoItem({ MediaType: 'Photo' })).toBe(true);
        expect(isPhotoItem(MOVIE)).toBe(false);

        expect(isAudiobookItem(null)).toBe(false);
        expect(isAudiobookItem({ Type: 'AudioBook' })).toBe(true);
        expect(isAudiobookItem({ MediaType: 'Book' })).toBe(true);
        expect(isAudiobookItem(MOVIE)).toBe(false);

        expect(isLiveTvItem(null)).toBe(false);
        expect(isLiveTvItem({ Type: 'TvChannel' })).toBe(true);
        expect(isLiveTvItem({ Type: 'LiveTvChannel' })).toBe(true);
        expect(isLiveTvItem(MOVIE, { IsInfiniteStream: true })).toBe(true);
        expect(isLiveTvItem(MOVIE, { IsInfiniteStream: false })).toBe(false);

        const progressiveSeeked = buildStreamInfo(
            MOVIE,
            {
                Id: 'prog-1',
                IsInfiniteStream: false,
                SupportsTranscoding: true,
                TranscodingContainer: 'mp4',
                TranscodingSubProtocol: 'http',
                TranscodingUrl: '/videos/m-1/stream.mp4'
            },
            300_000_000,
            SERVER,
            'tok'
        );

        expect(progressiveSeeked.canClientSeek).toBe(false);
        expect(progressiveSeeked.playerStartPositionTicks).toBe(0);
        expect(progressiveSeeked.startPositionTicks).toBe(300_000_000);
        expect(progressiveSeeked.contentType).toBe('video/mp4');

        const progressiveDefaultContainer = buildStreamInfo(
            MOVIE,
            {
                Id: 'prog-2',
                IsInfiniteStream: true,
                SupportsTranscoding: true,
                TranscodingSubProtocol: 'http',
                TranscodingUrl: '/videos/m-1/live.mp4'
            },
            0,
            SERVER,
            'tok'
        );

        expect(progressiveDefaultContainer.canClientSeek).toBe(false);
        expect(progressiveDefaultContainer.isLive).toBe(true);
        expect(progressiveDefaultContainer.playerStartPositionTicks).toBe(0);
        expect(progressiveDefaultContainer.contentType).toBe('video/mp4');

        const directStreamM4v = buildStreamInfo(
            { MediaType: 'Video', Type: 'Movie' },
            {
                Container: 'm4v',
                Protocol: 'Http',
                SupportsDirectPlay: false,
                SupportsDirectStream: true
            },
            -100,
            SERVER,
            'tok'
        );

        expect(directStreamM4v.playMethod).toBe('DirectStream');
        expect(directStreamM4v.contentType).toBe('video/mp4');
        expect(directStreamM4v.startPositionTicks).toBe(0);
        expect(directStreamM4v.url).toContain('/Videos//stream.m4v?');

        const directVideoFallbackContainer = buildStreamInfo(
            MOVIE,
            {
                Container: '',
                Id: 'v-empty',
                Protocol: 'Http',
                SupportsDirectPlay: true
            },
            null,
            SERVER,
            'tok'
        );

        expect(directVideoFallbackContainer.contentType).toBe('video/mp4');

        const directVideoUndefinedContainer = buildStreamInfo(
            MOVIE,
            {
                Id: 'v-undef',
                Protocol: 'Http',
                SupportsDirectPlay: true
            },
            null,
            SERVER,
            'tok'
        );

        expect(directVideoUndefinedContainer.contentType).toBe('video/mp4');

        const audioM4a = buildStreamInfo(
            { Id: 'song-m4a', MediaType: 'Audio', Type: 'Audio' },
            {
                Container: 'm4a',
                Id: 'a-m4a',
                Protocol: 'Http',
                SupportsDirectPlay: true
            },
            0,
            SERVER,
            'tok'
        );

        expect(audioM4a.contentType).toBe('audio/mp4');

        const audioDefaultContainer = buildStreamInfo(
            { Id: 'song-1', MediaType: 'Audio', Type: 'Audio' },
            {
                Id: 'a-1',
                Protocol: 'Http',
                SupportsDirectPlay: true
            },
            0,
            SERVER,
            'tok'
        );

        expect(audioDefaultContainer.playMethod).toBe('DirectPlay');
        expect(audioDefaultContainer.contentType).toBe('audio/mpeg');
        expect(audioDefaultContainer.url).toContain(
            '/Audio/song-1/stream.mp3?'
        );

        const directLiveTv = buildStreamInfo(
            { Id: 'ch-1', MediaType: 'Video', Type: 'TvChannel' },
            {
                Container: 'ts',
                Id: 'live-dp',
                IsInfiniteStream: true,
                MediaStreams: [
                    {
                        DisplayTitle: 'English Stereo',
                        Index: 1,
                        Language: 'eng',
                        Type: 'Audio'
                    }
                ],
                Protocol: 'Http',
                SupportsDirectPlay: true
            },
            100_000_000,
            SERVER,
            'tok'
        );

        expect(directLiveTv.isLive).toBe(true);
        expect(directLiveTv.canClientSeek).toBe(false);
        expect(directLiveTv.playerStartPositionTicks).toBe(0);
        expect(directLiveTv.audioTracks).toStrictEqual([
            { language: 'eng', name: 'English Stereo', trackId: 1 }
        ]);

        const photoWithTag = buildStreamInfo(
            {
                Id: 'photo-1',
                ImageTags: { Primary: 'ptag-1' },
                MediaType: 'Photo',
                Type: 'Photo'
            },
            {},
            500,
            SERVER,
            'tok'
        );

        expect(photoWithTag).toMatchObject({
            audioTracks: [],
            canClientSeek: false,
            contentType: 'image/jpeg',
            isLive: false,
            playMethod: 'DirectPlay',
            tracks: [],
            url: 'https://jellyfin.example/Items/photo-1/Images/Primary/0?tag=ptag-1'
        });

        const photoDownloadFallback = buildStreamInfo(
            {
                Id: 'photo-2',
                MediaType: 'Photo',
                Type: 'Image'
            },
            {},
            0,
            SERVER,
            'tok'
        );

        expect(photoDownloadFallback.url).toBe(
            'https://jellyfin.example/Items/photo-2/Download?ApiKey=tok'
        );

        const photoNoId = buildStreamInfo(
            { Type: 'Photo' },
            {},
            0,
            SERVER,
            'tok'
        );

        expect(photoNoId.url).toBe('');
    });

    test('builds metadata specs and MediaLoadSpec for all item types, live streams, and missing optional fields', () => {
        expect(resolveMetadataPosterUrl({}, SERVER)).toBeNull();
        expect(
            resolveMetadataPosterUrl(
                { Id: 'm-1', ImageTags: { Primary: 'p-1' } },
                SERVER
            )
        ).toBe(
            'https://jellyfin.example/Items/m-1/Images/Primary/0?tag=p-1&maxWidth=600&quality=85'
        );
        expect(
            resolveMetadataPosterUrl(
                { AlbumId: 'al-1', AlbumPrimaryImageTag: 'ap-1' },
                SERVER
            )
        ).toBe(
            'https://jellyfin.example/Items/al-1/Images/Primary/0?tag=ap-1&maxWidth=600&quality=85'
        );
        expect(
            resolveMetadataPosterUrl(
                { SeriesId: 's-1', SeriesPrimaryImageTag: 'sp-1' },
                SERVER
            )
        ).toBe(
            'https://jellyfin.example/Items/s-1/Images/Primary/0?tag=sp-1&maxWidth=600&quality=85'
        );

        const episodeFull = buildMediaMetadataSpec(
            {
                IndexNumber: 4,
                Name: 'Pilot',
                ParentIndexNumber: 1,
                PremiereDate: '2017-12-01T00:00:00Z',
                SeriesId: 's-1',
                SeriesName: 'Dark',
                SeriesPrimaryImageTag: 'sp-1',
                Type: 'Episode'
            },
            SERVER
        );

        expect(episodeFull).toMatchObject({
            episode: 4,
            kind: 'tvShow',
            releaseDate: '2017-12-01T00:00:00Z',
            season: 1,
            seriesTitle: 'Dark',
            title: 'Pilot'
        });

        const episodeMinimal = buildMediaMetadataSpec(
            { Type: 'Episode' },
            SERVER
        );

        expect(episodeMinimal).toStrictEqual({
            kind: 'tvShow',
            posterUrl: null,
            title: ''
        });

        const movieMinimal = buildMediaMetadataSpec({ Type: 'Movie' }, SERVER);

        expect(movieMinimal).toStrictEqual({
            kind: 'movie',
            posterUrl: null,
            title: ''
        });

        const musicFull = buildMediaMetadataSpec(
            {
                Album: 'Kind of Blue',
                AlbumArtist: 'Miles Davis',
                AlbumId: 'al-1',
                AlbumPrimaryImageTag: 'ap-1',
                Artists: ['Miles Davis', 'John Coltrane'],
                Name: 'So What',
                PremiereDate: '1959-08-17T00:00:00Z',
                Type: 'Audio'
            },
            SERVER
        );

        expect(musicFull).toMatchObject({
            albumArtist: 'Miles Davis',
            albumName: 'Kind of Blue',
            artist: 'Miles Davis, John Coltrane',
            kind: 'music',
            releaseDate: '1959-08-17T00:00:00Z',
            title: 'So What'
        });

        const musicMinimal = buildMediaMetadataSpec({ Type: 'Audio' }, SERVER);

        expect(musicMinimal).toStrictEqual({
            kind: 'music',
            posterUrl: null,
            title: ''
        });

        expect(
            buildMediaMetadataSpec({ Name: 'Pic', Type: 'Photo' }, SERVER).kind
        ).toBe('photo');
        expect(
            buildMediaMetadataSpec(
                {
                    Name: 'Other',
                    PremiereDate: '2024-01-01T00:00:00Z',
                    Type: 'Video'
                },
                SERVER
            )
        ).toMatchObject({
            kind: 'generic',
            releaseDate: '2024-01-01T00:00:00Z'
        });
        expect(
            buildMediaMetadataSpec({ Name: 'NullType', Type: null }, SERVER)
                .kind
        ).toBe('generic');
        expect(
            buildMediaMetadataSpec({ Name: 'MissingType' }, SERVER).kind
        ).toBe('generic');

        const audiobookFull = buildMediaMetadataSpec(
            {
                Album: 'Dune',
                Artists: ['Frank Herbert', 'Scott Brick'],
                Chapters: [
                    { Name: '  Book One  ', StartPositionTicks: 0 },
                    { Name: 'Book Two', StartPositionTicks: 3_600_000_000 }
                ],
                Id: 'ab-1',
                ImageTags: { Primary: 'ab-tag' },
                IndexNumber: 2,
                MediaType: 'Audio',
                Name: 'Part 2',
                PremiereDate: '1965-08-01T00:00:00Z',
                Type: 'AudioBook'
            },
            SERVER
        );

        expect(audiobookFull).toStrictEqual({
            artist: 'Frank Herbert, Scott Brick',
            bookTitle: 'Dune',
            chapterNumber: 2,
            chapterTitle: 'Book One',
            kind: 'audiobook',
            posterUrl:
                'https://jellyfin.example/Items/ab-1/Images/Primary/0?tag=ab-tag&maxWidth=600&quality=85',
            releaseDate: '1965-08-01T00:00:00Z',
            title: 'Part 2'
        });

        const audiobookFallback = buildMediaMetadataSpec(
            {
                AlbumArtist: 'Narrator',
                Artists: [],
                Chapters: [{ Name: 'Prologue', StartPositionTicks: 0 }],
                MediaType: 'Book',
                Name: 'Standalone Book',
                Type: 'Book'
            },
            SERVER
        );

        expect(audiobookFallback).toStrictEqual({
            artist: 'Narrator',
            bookTitle: 'Standalone Book',
            chapterNumber: 1,
            chapterTitle: 'Prologue',
            kind: 'audiobook',
            posterUrl: null,
            title: 'Standalone Book'
        });

        const audiobookMinimal = buildMediaMetadataSpec(
            { Type: 'AudioBook' },
            SERVER
        );

        expect(audiobookMinimal).toStrictEqual({
            kind: 'audiobook',
            posterUrl: null,
            title: ''
        });

        const hlsInfo = buildStreamInfo(
            MOVIE,
            {
                Id: 'hls-1',
                LiveStreamId: 'live-7',
                MediaStreams: [
                    {
                        DisplayTitle: 'English',
                        Index: 1,
                        Language: 'eng',
                        Type: 'Audio'
                    }
                ],
                RunTimeTicks: 36_000_000_000,
                SupportsTranscoding: true,
                TranscodingContainer: 'mp4',
                TranscodingSubProtocol: 'hls',
                TranscodingUrl: '/videos/m-1/main.m3u8'
            },
            600_000_000,
            SERVER,
            'tok'
        );
        const bufferedSpec = buildMediaLoadSpec(
            'ps-1',
            MOVIE,
            hlsInfo,
            SERVER,
            {
                displaySupported: true,
                dvSupported: false,
                hdrSupported: true,
                surroundSupported: true
            },
            1.5
        );

        expect(bufferedSpec.activeTrackIds).toStrictEqual([]);
        expect(bufferedSpec.audioTracks).toStrictEqual([
            { language: 'eng', name: 'English', trackId: 1 }
        ]);
        expect(bufferedSpec.playbackRate).toBe(1.5);
        expect(bufferedSpec.customData.bitrate).toBeUndefined();
        expect('bitrate' in bufferedSpec.customData).toBe(false);
        expect(bufferedSpec.customData.outputCapabilities).toStrictEqual({
            displaySupported: true,
            dvSupported: false,
            hdrSupported: true,
            surroundSupported: true
        });

        const withBitrateSpec = buildMediaLoadSpec(
            'ps-br',
            MOVIE,
            buildStreamInfo(
                MOVIE,
                {
                    Bitrate: 18_500_000,
                    Id: 'ms-br',
                    Protocol: 'Http',
                    SupportsDirectPlay: true
                },
                0,
                SERVER,
                'tok'
            ),
            SERVER
        );

        expect(withBitrateSpec.customData.bitrate).toBe(18_500_000);

        for (const invalidBitrate of [
            0,
            -100,
            Number.NaN,
            Number.POSITIVE_INFINITY
        ]) {
            const invalidSpec = buildMediaLoadSpec(
                'ps-bad-br',
                MOVIE,
                buildStreamInfo(
                    MOVIE,
                    {
                        Bitrate: invalidBitrate,
                        Id: 'ms-bad-br',
                        Protocol: 'Http',
                        SupportsDirectPlay: true
                    },
                    0,
                    SERVER,
                    'tok'
                ),
                SERVER
            );

            expect('bitrate' in invalidSpec.customData).toBe(false);
        }

        expect(
            createPlaybackSession(
                bufferedSpec.customData,
                MOVIE,
                hlsInfo.mediaSource,
                false,
                false,
                1.5
            ).outputCapabilities
        ).toStrictEqual({
            displaySupported: true,
            dvSupported: false,
            hdrSupported: true,
            surroundSupported: true
        });
        expect(bufferedSpec.currentTime).toBe(60);
        expect(bufferedSpec.duration).toBe(3600);
        expect(bufferedSpec.streamType).toBe('BUFFERED');
        expect(bufferedSpec.customData.liveStreamId).toBe('live-7');

        const liveInfo = buildStreamInfo(
            { MediaType: 'Video', Name: 'News' },
            {
                IsInfiniteStream: true,
                SupportsTranscoding: true,
                TranscodingSubProtocol: 'http',
                TranscodingUrl: '/live/news.mp4'
            },
            300_000_000,
            SERVER,
            'tok'
        );
        const liveSpec = buildMediaLoadSpec(
            'ps-live',
            { MediaType: 'Video', Name: 'News' },
            liveInfo,
            SERVER
        );

        expect(liveSpec.streamType).toBe('LIVE');
        expect(liveSpec.duration).toBeUndefined();
        expect(liveSpec.currentTime).toBeUndefined();
        expect(liveSpec.customData.itemId).toBe('');
        expect(liveSpec.customData.mediaSourceId).toBe('');
        expect(liveSpec.customData.runtimeTicks).toBe(0);

        const itemFallbackRuntime = buildMediaLoadSpec(
            'ps-rt',
            MOVIE,
            buildStreamInfo(
                MOVIE,
                {
                    Id: 'ms-no-rt',
                    Protocol: 'Http',
                    SupportsDirectPlay: true
                },
                0,
                SERVER,
                'tok'
            ),
            SERVER
        );

        expect(itemFallbackRuntime.duration).toBe(6960);
        expect(itemFallbackRuntime.currentTime).toBeUndefined();
    });
});

describe('reporting, formatting, and viewModel modules', () => {
    test('computes server-seek ticks, reporting payloads, empty-string normalization, and throttle boundaries', () => {
        const empty = createEmptySession();

        expect(computePositionTicks(empty, -5)).toBe(0);
        expect(computePositionTicks(empty, Number.NaN)).toBe(0);
        expect(computePositionTicks(empty, Number.POSITIVE_INFINITY)).toBe(0);

        const emptyIdsSession = createPlaybackSession(
            {
                audioStreamIndex: null,
                canClientSeek: false,
                itemId: '',
                liveStreamId: null,
                mediaSourceId: '',
                playMethod: 'DirectPlay',
                playSessionId: '',
                runtimeTicks: 0,
                startPositionTicks: 0,
                subtitleStreamIndex: null
            },
            MOVIE,
            {},
            true,
            true
        );

        expect(emptyIdsSession.itemId).toBeNull();
        expect(emptyIdsSession.mediaSourceId).toBeNull();
        expect(emptyIdsSession.playSessionId).toBeNull();
        expect(emptyIdsSession.isChangingStream).toBe(true);
        expect(emptyIdsSession.hasFallenBackToTranscode).toBe(true);

        const nonSeekableParams = buildReportingParams(
            emptyIdsSession,
            10,
            false,
            { level: 0, muted: true },
            'RepeatNone'
        );

        expect(nonSeekableParams.CanSeek).toBe(false);
        expect(nonSeekableParams.PositionTicks).toBe(100_000_000);
        expect(nonSeekableParams.VolumeLevel).toBe(0);

        const senderWithoutNext = buildSenderReportingData(
            emptyIdsSession,
            nonSeekableParams
        );

        expect('NextMediaType' in senderWithoutNext).toBe(false);

        const clientSeekSession = createPlaybackSession(
            {
                audioStreamIndex: 1,
                canClientSeek: true,
                itemId: 'm-1',
                liveStreamId: null,
                mediaSourceId: 'ms-1',
                playMethod: 'DirectPlay',
                playSessionId: 'ps-dp',
                runtimeTicks: 0,
                startPositionTicks: 600_000_000,
                subtitleStreamIndex: null
            },
            MOVIE,
            {}
        );

        expect(computePositionTicks(clientSeekSession, 65)).toBe(650_000_000);
        expect(
            buildReportingParams(
                clientSeekSession,
                65,
                false,
                { level: 1, muted: false },
                'RepeatNone'
            ).CanSeek
        ).toBe(true);

        const session = createPlaybackSession(
            {
                audioStreamIndex: 1,
                canClientSeek: false,
                itemId: 'm-1',
                liveStreamId: null,
                mediaSourceId: 'ms-1',
                playMethod: 'Transcode',
                playSessionId: 'ps-1',
                runtimeTicks: 36_000_000_000,
                startPositionTicks: 600_000_000,
                subtitleStreamIndex: 2
            },
            MOVIE,
            {
                Bitrate: 15_000_000,
                Container: 'mkv',
                MediaStreams: [
                    { Codec: 'hevc', Height: 2160, Type: 'Video', Width: 3840 },
                    { Codec: 'aac', Index: 1, Type: 'Audio' },
                    { DisplayTitle: 'English', Index: 2, Type: 'Subtitle' }
                ],
                TranscodingContainer: 'mp4'
            }
        );

        expect(computePositionTicks(session, 10)).toBe(700_000_000);

        const params = buildReportingParams(
            session,
            10,
            true,
            { level: 0.75, muted: false },
            'RepeatAll'
        );

        expect(params.PositionTicks).toBe(700_000_000);
        expect(params.VolumeLevel).toBe(75);
        expect(params.IsPaused).toBe(true);
        expect(params.CanSeek).toBe(true);
        expect('PlaybackRate' in params).toBe(false);

        const fastSession = patchPlaybackSession(session, {
            playbackRate: 1.5
        });
        const fastParams = buildReportingParams(
            fastSession,
            10,
            false,
            { level: 1, muted: false },
            'RepeatNone'
        );

        expect(fastParams.PlaybackRate).toBe(1.5);

        const sender = buildSenderReportingData(session, params, 'Video');

        expect(sender.NextMediaType).toBe('Video');
        expect(sender.PlayState.RepeatMode).toBe('RepeatAll');

        const t0 = createProgressThrottleState();
        const d0 = evaluateProgressThrottle(t0, 999);

        expect(d0.reportToSender).toBe(false);
        expect(d0.reportToServer).toBe(false);

        const d1 = evaluateProgressThrottle(t0, 5_000);

        expect(d1.reportToSender).toBe(true);
        expect(d1.reportToServer).toBe(true);

        const d2 = evaluateProgressThrottle(d1.nextState, 5_500);

        expect(d2.reportToSender).toBe(false);
        expect(d2.reportToServer).toBe(false);

        const d3 = evaluateProgressThrottle(d2.nextState, 6_000);

        expect(d3.reportToSender).toBe(true);
        expect(d3.reportToServer).toBe(false);

        const d4 = evaluateProgressThrottle(d3.nextState, 10_000);

        expect(d4.reportToSender).toBe(true);
        expect(d4.reportToServer).toBe(true);

        const stats = buildPlaybackStats(session);

        expect(stats).toStrictEqual({
            audioCodec: 'AAC',
            bitrateMbps: '15.0 Mbps',
            container: 'MKV → MP4',
            droppedFrames: 'N/A',
            hdrRange: 'SDR',
            liveBitrateMbps: 'N/A',
            playMethod: 'Transcode',
            playSessionId: 'ps-1',
            resolution: '3840×2160',
            stalls: 'N/A',
            subtitle: 'English',
            tvOutput: 'N/A',
            videoCodec: 'HEVC'
        });

        const telemetry: PlaybackTelemetry = {
            decodedFrames: 2400,
            droppedFrames: 3,
            estimatedBandwidthBps: 42_500_000,
            height: 1080,
            stallsDetected: 1,
            streamBandwidthBps: 18_000_000,
            width: 1920
        };

        expect(buildPlaybackStats(session, telemetry)).toStrictEqual({
            audioCodec: 'AAC',
            bitrateMbps: '15.0 Mbps',
            container: 'MKV → MP4',
            droppedFrames: '3 / 2400',
            hdrRange: 'SDR',
            liveBitrateMbps: '42.5 Mbps',
            playMethod: 'Transcode',
            playSessionId: 'ps-1',
            resolution: '3840×2160 → 1920×1080',
            stalls: '1',
            subtitle: 'English',
            tvOutput: '1920×1080',
            videoCodec: 'HEVC'
        });

        const streamBandwidthFallbackTelemetry: PlaybackTelemetry = {
            decodedFrames: 0,
            droppedFrames: 0,
            estimatedBandwidthBps: null,
            height: null,
            stallsDetected: 0,
            streamBandwidthBps: 12_300_000,
            width: null
        };

        expect(
            buildPlaybackStats(session, streamBandwidthFallbackTelemetry)
        ).toMatchObject({
            droppedFrames: '0',
            liveBitrateMbps: '12.3 Mbps',
            resolution: '3840×2160',
            stalls: '0'
        });
        expect(buildPlaybackStats(empty)).toBeNull();
    });

    test('covers all artwork fallbacks, display formatting, playback stats fallbacks, and viewModel modes', () => {
        expect(resolvePrimaryImageUrl(MOVIE, SERVER)).toBe(
            'https://jellyfin.example/Items/m-1/Images/Primary/0?tag=pri-1&maxWidth=600&quality=85'
        );
        expect(
            resolvePrimaryImageUrl(
                { AlbumId: 'al-1', AlbumPrimaryImageTag: 'ap-1' },
                SERVER
            )
        ).toBe(
            'https://jellyfin.example/Items/al-1/Images/Primary/0?tag=ap-1&maxWidth=600&quality=85'
        );
        expect(
            resolvePrimaryImageUrl(
                { SeriesId: 's-1', SeriesPrimaryImageTag: 'sp-1' },
                SERVER
            )
        ).toBe(
            'https://jellyfin.example/Items/s-1/Images/Primary/0?tag=sp-1&maxWidth=600&quality=85'
        );
        expect(resolvePrimaryImageUrl({}, SERVER)).toBeNull();

        expect(resolveBackdropImageUrl(MOVIE, SERVER)).toBe(
            'https://jellyfin.example/Items/m-1/Images/Backdrop/0?tag=bd-1&maxWidth=1920&quality=85'
        );
        expect(
            resolveBackdropImageUrl(
                {
                    ParentBackdropImageTags: ['pbd-1'],
                    ParentBackdropItemId: 'parent-1'
                },
                SERVER
            )
        ).toBe(
            'https://jellyfin.example/Items/parent-1/Images/Backdrop/0?tag=pbd-1&maxWidth=1920&quality=85'
        );
        expect(resolveBackdropImageUrl({}, SERVER)).toBeNull();
        expect(resolveBackdropImageUrl(null, SERVER)).toBeNull();

        expect(resolveLogoImageUrl(MOVIE, SERVER)).toBe(
            'https://jellyfin.example/Items/m-1/Images/Logo/0?tag=logo-1&maxWidth=800&quality=85'
        );
        expect(
            resolveLogoImageUrl(
                { ParentLogoImageTag: 'pl-1', ParentLogoItemId: 'parent-1' },
                SERVER
            )
        ).toBe(
            'https://jellyfin.example/Items/parent-1/Images/Logo/0?tag=pl-1&maxWidth=800&quality=85'
        );
        expect(resolveLogoImageUrl({}, SERVER)).toBeNull();

        expect(resolveThumbnailImageUrl(null, SERVER)).toBeNull();
        expect(resolveThumbnailImageUrl({}, SERVER)).toBeNull();
        expect(resolveThumbnailImageUrl(MOVIE, SERVER)).toBe(
            'https://jellyfin.example/Items/m-1/Images/Backdrop/0?tag=bd-1&maxWidth=320&quality=80'
        );
        expect(
            resolveThumbnailImageUrl(
                {
                    ParentBackdropImageTags: ['pbd-1'],
                    ParentBackdropItemId: 'parent-1'
                },
                SERVER
            )
        ).toBe(
            'https://jellyfin.example/Items/parent-1/Images/Backdrop/0?tag=pbd-1&maxWidth=320&quality=80'
        );
        expect(
            resolveThumbnailImageUrl(
                { Id: 'ep-1', ImageTags: { Primary: 'ep-pri' } },
                SERVER
            )
        ).toBe(
            'https://jellyfin.example/Items/ep-1/Images/Primary/0?tag=ep-pri&maxWidth=320&quality=80'
        );
        expect(
            resolveThumbnailImageUrl(
                { AlbumId: 'al-1', AlbumPrimaryImageTag: 'ap-1' },
                SERVER
            )
        ).toBe(
            'https://jellyfin.example/Items/al-1/Images/Primary/0?tag=ap-1&maxWidth=320&quality=80'
        );
        expect(
            resolveThumbnailImageUrl(
                { SeriesId: 's-1', SeriesPrimaryImageTag: 'sp-1' },
                SERVER
            )
        ).toBe(
            'https://jellyfin.example/Items/s-1/Images/Primary/0?tag=sp-1&maxWidth=320&quality=80'
        );

        expect(resolveCurrentChapterName(null, 0)).toBeNull();
        expect(resolveCurrentChapterName({ Chapters: [] }, 0)).toBeNull();

        const chapterItem: JellyfinItem = {
            Chapters: [
                { Name: 'Act Two', StartPositionTicks: 600_000_000 },
                { Name: '  Opening  ', StartPositionTicks: 100_000_000 },
                { Name: '   ', StartPositionTicks: 1_200_000_000 },
                { StartPositionTicks: 1_500_000_000 },
                { Name: 'Negative', StartPositionTicks: -10 },
                { Name: 'MissingStart' }
            ]
        };

        expect(resolveCurrentChapterName(chapterItem, Number.NaN)).toBeNull();
        expect(resolveCurrentChapterName(chapterItem, 50_000_000)).toBeNull();
        expect(resolveCurrentChapterName(chapterItem, 100_000_000)).toBe(
            'Opening'
        );
        expect(resolveCurrentChapterName(chapterItem, 599_000_000)).toBe(
            'Opening'
        );
        expect(resolveCurrentChapterName(chapterItem, 800_000_000)).toBe(
            'Act Two'
        );
        expect(
            resolveCurrentChapterName(chapterItem, 1_300_000_000)
        ).toBeNull();
        expect(
            resolveCurrentChapterName(chapterItem, 1_600_000_000)
        ).toBeNull();

        expect(formatDisplayName(MOVIE)).toBe('Arrival');
        expect(formatDisplayName({})).toBe('');
        expect(
            formatDisplayName({
                IndexNumber: 2,
                IndexNumberEnd: 3,
                Name: 'Two-Parter',
                ParentIndexNumber: 1,
                Type: 'Episode'
            })
        ).toBe('S1:E2-3: Two-Parter');
        expect(
            formatDisplayName({
                IndexNumber: 1,
                Name: 'Special',
                ParentIndexNumber: 0,
                Type: 'Episode'
            })
        ).toBe('S0:E1: Special');
        expect(
            formatDisplayName({
                Name: 'Unnumbered Ep',
                Type: 'Episode'
            })
        ).toBe('Unnumbered Ep');

        expect(formatRunningTime(-100)).toBe('0s');
        expect(formatRunningTime(450_000_000)).toBe('45s');
        expect(formatRunningTime(18_000_000_000)).toBe('30m');
        expect(formatRunningTime(36_000_000_000)).toBe('1h');
        expect(formatRunningTime(69_600_000_000)).toBe('1h 56m');

        expect(formatMiscInfo(MOVIE)).toBe('2016  •  PG-13  •  1h 56m');
        expect(
            formatMiscInfo({
                ProductionYear: 2020,
                Status: 'Continuing',
                Type: 'Series'
            })
        ).toBe('2020 - Present');
        expect(
            formatMiscInfo({
                EndDate: '2023-05-01T00:00:00Z',
                ProductionYear: 2020,
                Type: 'Series'
            })
        ).toBe('2020 - 2023');
        expect(
            formatMiscInfo({
                EndDate: '2020-12-01T00:00:00Z',
                ProductionYear: 2020,
                Type: 'Series'
            })
        ).toBe('2020');
        expect(
            formatMiscInfo({
                EndDate: 'not-a-date',
                ProductionYear: 2020,
                Type: 'Series'
            })
        ).toBe('2020');
        expect(
            formatMiscInfo({
                ProductionYear: 2019,
                Type: 'Series'
            })
        ).toBe('2019');
        expect(
            formatMiscInfo({
                OfficialRating: 'TV-MA',
                RunTimeTicks: 36_000_000_000,
                Type: 'Series'
            })
        ).toBe('TV-MA');
        expect(formatMiscInfo({})).toBe('');

        expect(resolvePlayedIndicator({ UserData: { Played: true } })).toEqual({
            kind: 'played'
        });
        expect(
            resolvePlayedIndicator({ UserData: { UnplayedItemCount: 7 } })
        ).toEqual({ count: 7, kind: 'count' });
        expect(
            resolvePlayedIndicator({
                UserData: { Played: false, UnplayedItemCount: 0 }
            })
        ).toEqual({ kind: 'hidden' });
        expect(resolvePlayedIndicator({})).toEqual({ kind: 'hidden' });

        expect(resolveProgressBarState(MOVIE)).toEqual({
            percentage: 43,
            visible: true
        });
        expect(
            resolveProgressBarState({ UserData: { PlayedPercentage: 0 } })
        ).toEqual({ percentage: 0, visible: false });
        expect(
            resolveProgressBarState({ UserData: { PlayedPercentage: 100 } })
        ).toEqual({ percentage: 0, visible: false });
        expect(
            resolveProgressBarState({
                UserData: { PlayedPercentage: Number.NaN }
            })
        ).toEqual({ percentage: 0, visible: false });
        expect(resolveProgressBarState({})).toEqual({
            percentage: 0,
            visible: false
        });

        expect(resolveCriticVerdict(85)).toBe('fresh');
        expect(resolveCriticVerdict(60)).toBe('fresh');
        expect(resolveCriticVerdict(59)).toBe('rotten');
        expect(resolveCriticVerdict(null)).toBeNull();
        expect(resolveCriticVerdict(undefined)).toBeNull();

        const fallbackStatsSession = patchPlaybackSession(
            createEmptySession(),
            {
                audioStreamIndex: null,
                itemId: 'm-fallback',
                mediaSource: {
                    Container: 'webm',
                    MediaStreams: [
                        { Type: 'Video', Width: 1920 },
                        { Codec: 'opus', Index: 1, Type: 'Audio' },
                        { Index: 2, Language: 'eng', Type: 'Subtitle' },
                        { Index: 3, Type: 'Subtitle' }
                    ]
                },
                playMethod: null,
                playSessionId: null,
                subtitleStreamIndex: 2
            }
        );

        expect(buildPlaybackStats(fallbackStatsSession)).toStrictEqual({
            audioCodec: 'Opus',
            bitrateMbps: 'N/A',
            container: 'WEBM',
            droppedFrames: 'N/A',
            hdrRange: 'SDR',
            liveBitrateMbps: 'N/A',
            playMethod: 'Unknown',
            playSessionId: 'N/A',
            resolution: 'N/A',
            stalls: 'N/A',
            subtitle: 'eng',
            tvOutput: 'N/A',
            videoCodec: 'N/A'
        });

        expect(
            buildPlaybackStats(
                patchPlaybackSession(fallbackStatsSession, {
                    subtitleStreamIndex: 3
                })
            )?.subtitle
        ).toBe('On');

        expect(
            buildPlaybackStats(
                patchPlaybackSession(fallbackStatsSession, {
                    mediaSource: {},
                    subtitleStreamIndex: -1
                })
            )
        ).toStrictEqual({
            audioCodec: 'N/A',
            bitrateMbps: 'N/A',
            container: 'N/A',
            droppedFrames: 'N/A',
            hdrRange: 'N/A',
            liveBitrateMbps: 'N/A',
            playMethod: 'Unknown',
            playSessionId: 'N/A',
            resolution: 'N/A',
            stalls: 'N/A',
            subtitle: 'Off',
            tvOutput: 'N/A',
            videoCodec: 'N/A'
        });

        const initial = createInitialState();

        expect(deriveViewModel(initial).mode).toBe('waiting');
        expect(deriveViewModel(initial).locale).toBe('en');
        expect(deriveViewModel({ ...initial, locale: 'de' }).locale).toBe('de');
        expect(deriveViewModel({ ...initial, locale: 'fr' }).locale).toBe('fr');
        expect(
            deriveViewModel({ ...initial, overlayIntent: 'details' }).mode
        ).toBe('waiting');

        const loadingFromPending = deriveViewModel({
            ...initial,
            pendingItem: MOVIE,
            phase: 'resolving'
        });

        expect(loadingFromPending.mode).toBe('loading');
        expect(loadingFromPending.loading?.title).toBe('Arrival');

        const loadingFromSession = deriveViewModel({
            ...initial,
            phase: 'resolving',
            session: patchPlaybackSession(createEmptySession(), {
                item: MOVIE,
                itemId: 'm-1'
            })
        });

        expect(loadingFromSession.loading?.title).toBe('Arrival');

        const loadingEmpty = deriveViewModel({
            ...initial,
            phase: 'resolving'
        });

        expect(loadingEmpty.loading).toStrictEqual({
            aspect: 'portrait',
            backdropUrl: null,
            badges: [],
            isCinemaIntro: false,
            isLiveTv: false,
            logoUrl: null,
            mediaNoun: 'VIDEO',
            posterUrl: null,
            recoveryReason: null,
            statusLabel: 'Loading video…',
            subtitle: '',
            tagline: '',
            title: 'Loading video…',
            transcodeReasonLabel: null
        });

        const detailsFull = deriveViewModel({
            ...initial,
            details: {
                backdropUrl: 'https://jf/bd.jpg',
                item: MOVIE,
                logoUrl: 'https://jf/logo.png',
                posterUrl: 'https://jf/poster.jpg'
            },
            overlayIntent: 'details',
            phase: 'idle'
        });

        expect(detailsFull.mode).toBe('details');
        expect(detailsFull.details).toMatchObject({
            communityRating: '8.4',
            criticRating: '92',
            criticVerdict: 'fresh',
            genres: 'Sci-Fi / Drama',
            overview: 'A linguist works with the military.'
        });

        const detailsMinimal = deriveViewModel({
            ...initial,
            details: {
                backdropUrl: null,
                item: {},
                logoUrl: null,
                posterUrl: null
            },
            overlayIntent: 'details',
            phase: 'idle'
        });

        expect(detailsMinimal.details).toMatchObject({
            communityRating: null,
            criticRating: null,
            criticVerdict: null,
            genres: '',
            overview: ''
        });

        const nextEpisode: JellyfinItem = {
            Id: 'ep-next',
            Name: 'Up Next',
            SeriesName: 'Dark',
            Type: 'Episode'
        };
        const playingVm = deriveViewModel({
            ...initial,
            auth: {
                accessToken: 'tok',
                clientVersion: '3.0.0',
                deviceId: 'dev',
                deviceName: 'TV',
                serverAddress: SERVER
            },
            overlayIntent: 'details',
            phase: 'playing',
            queue: createQueue([MOVIE, nextEpisode], 0),
            session: patchPlaybackSession(createEmptySession(), {
                item: MOVIE,
                itemId: 'm-1',
                mediaSource: { Container: 'mp4' },
                playMethod: 'DirectPlay',
                playSessionId: 'ps-vm'
            }),
            statsVisible: true
        });

        expect(playingVm.mode).toBe('playback');
        expect(playingVm.stats?.playMethod).toBe('DirectPlay');
        expect(playingVm.details).toBeNull();

        // Prototype-chain lookup safety for codec and transcode reason labels
        const protoStats = buildPlaybackStats(
            patchPlaybackSession(createEmptySession(), {
                item: MOVIE,
                itemId: 'm-proto',
                mediaSource: {
                    Container: 'mkv',
                    MediaStreams: [
                        { Codec: 'toString', Type: 'Video' },
                        { Channels: 2, Codec: 'constructor', Type: 'Audio' }
                    ],
                    TranscodingUrl:
                        '/videos/m-proto/master.m3u8?TranscodeReasons=toString,valueOf'
                },
                playMethod: 'Transcode'
            })
        );

        expect(protoStats?.videoCodec).toBe('TOSTRING (Copy)');
        expect(protoStats?.audioCodec).toBe('CONSTRUCTOR 2.0');
        expect(protoStats?.playMethod).toBe('Transcode (toString, valueOf)');

        // Non-null telemetry with null droppedFrames returns 'N/A'
        const nullDroppedStats = buildPlaybackStats(
            patchPlaybackSession(createEmptySession(), {
                item: MOVIE,
                itemId: 'm-1',
                mediaSource: { Container: 'mp4' },
                playMethod: 'DirectPlay'
            }),
            {
                decodedFrames: null,
                droppedFrames: null,
                estimatedBandwidthBps: null,
                height: null,
                stallsDetected: null,
                streamBandwidthBps: null,
                width: null
            }
        );

        expect(nullDroppedStats?.droppedFrames).toBe('N/A');

        for (const phase of ['loading', 'buffering'] as const) {
            expect(deriveViewModel({ ...initial, phase }).mode).toBe('loading');
            expect(
                deriveViewModel({
                    ...initial,
                    hasRenderedFirstFrame: true,
                    phase
                }).mode
            ).toBe('playback');
        }

        expect(deriveViewModel({ ...initial, phase: 'paused' }).mode).toBe(
            'playback'
        );

        // Photo mode works cleanly when auth is null (omits accessToken without throwing)
        const unauthPhotoVm = deriveViewModel({
            ...initial,
            auth: null,
            phase: 'playing',
            session: patchPlaybackSession(createEmptySession(), {
                item: { Id: 'p-noauth', Name: 'Sunset', Type: 'Photo' },
                itemId: 'p-noauth'
            })
        });

        expect(unauthPhotoVm.mode).toBe('photo');
        expect(unauthPhotoVm.photo?.imageUrl).toBe('');
    });

    test('formats media badges, HDR labels, clock times, durations, music view model, and all v4 viewModel overlays', () => {
        expect(formatClockTime(Number.NaN, true)).toBe('');
        expect(
            formatClockTime(new Date(2026, 0, 1, 0, 5).getTime(), true)
        ).toBe('00:05');
        expect(
            formatClockTime(new Date(2026, 0, 1, 0, 5).getTime(), false)
        ).toBe('12:05 AM');
        expect(
            formatClockTime(new Date(2026, 0, 1, 9, 30).getTime(), false)
        ).toBe('9:30 AM');
        expect(
            formatClockTime(new Date(2026, 0, 1, 12, 0).getTime(), false)
        ).toBe('12:00 PM');
        expect(
            formatClockTime(new Date(2026, 0, 1, 13, 7).getTime(), false)
        ).toBe('1:07 PM');

        const sampleClockMs = new Date(2026, 0, 1, 23, 59).getTime();

        expect(formatClockTime(sampleClockMs, true)).toBe('23:59');
        expect(formatClockTime(sampleClockMs, true, 'de-DE')).toBe(
            formatLocaleClock(sampleClockMs, true, 'de-DE')
        );
        expect(formatClockTime(sampleClockMs, false, 'en-US')).toBe(
            formatLocaleClock(sampleClockMs, false, 'en-US')
        );

        expect(formatDurationMmSs(-5)).toBe('00:00');
        expect(formatDurationMmSs(Number.NaN)).toBe('00:00');
        expect(formatDurationMmSs(222)).toBe('03:42');
        expect(formatDurationMmSs(3912)).toBe('1:05:12');

        expect(buildMediaBadges(createEmptySession())).toStrictEqual([]);

        const dovi4kSession = patchPlaybackSession(createEmptySession(), {
            audioStreamIndex: 1,
            item: MOVIE,
            itemId: 'm-4k',
            mediaSource: {
                MediaStreams: [
                    {
                        Codec: 'hevc',
                        Height: 2160,
                        Type: 'Video',
                        VideoRangeType: 'DOVIWithHDR10',
                        Width: 3840
                    },
                    {
                        Channels: 6,
                        Codec: 'eac3',
                        Index: 1,
                        Type: 'Audio'
                    }
                ]
            },
            playMethod: 'DirectStream'
        });

        expect(buildMediaBadges(dovi4kSession)).toStrictEqual([
            '4K',
            'Dolby Vision',
            'HEVC',
            '5.1 E-AC-3',
            'Direct Stream'
        ]);
        expect(buildPlaybackStats(dovi4kSession)?.hdrRange).toBe(
            'Dolby Vision'
        );

        const hdr10Plus1440Session = patchPlaybackSession(
            createEmptySession(),
            {
                item: MOVIE,
                itemId: 'm-1440',
                mediaSource: {
                    MediaStreams: [
                        {
                            Codec: 'av1',
                            Height: 1440,
                            Type: 'Video',
                            VideoRangeType: 'HDR10Plus',
                            Width: 2560
                        },
                        {
                            Channels: 8,
                            Codec: 'truehd',
                            Index: 1,
                            Type: 'Audio'
                        }
                    ]
                },
                playMethod: 'DirectPlay'
            }
        );

        expect(buildMediaBadges(hdr10Plus1440Session)).toStrictEqual([
            '1440p',
            'HDR10+',
            'AV1',
            '7.1 TrueHD',
            'Direct Play'
        ]);

        const sdr1080Session = patchPlaybackSession(createEmptySession(), {
            item: MOVIE,
            itemId: 'm-1080',
            mediaSource: {
                MediaStreams: [
                    {
                        Codec: 'h264',
                        Height: 1080,
                        Type: 'Video',
                        VideoRangeType: 'SDR',
                        Width: 1920
                    },
                    {
                        Channels: 2,
                        Codec: 'aac',
                        Index: 1,
                        Type: 'Audio'
                    }
                ]
            },
            playMethod: 'DirectPlay'
        });

        expect(buildMediaBadges(sdr1080Session)).toStrictEqual([
            '1080p',
            'H.264',
            '2.0 AAC',
            'Direct Play'
        ]);

        const hlg720Session = patchPlaybackSession(createEmptySession(), {
            item: MOVIE,
            itemId: 'm-720',
            mediaSource: {
                MediaStreams: [
                    {
                        Codec: 'vp9',
                        Height: 720,
                        Type: 'Video',
                        VideoRangeType: 'HLG',
                        Width: 1280
                    },
                    {
                        Channels: 1,
                        Codec: 'opus',
                        Index: 1,
                        Type: 'Audio'
                    }
                ]
            },
            playMethod: 'Transcode'
        });

        expect(buildMediaBadges(hlg720Session)).toStrictEqual([
            '720p',
            'HLG',
            'VP9',
            '1.0 Opus',
            'Transcode'
        ]);

        const hdr10SdCustomSession = patchPlaybackSession(
            createEmptySession(),
            {
                item: MOVIE,
                itemId: 'm-sd',
                mediaSource: {
                    MediaStreams: [
                        {
                            Codec: 'mpeg4',
                            Height: 480,
                            Type: 'Video',
                            VideoRangeType: 'HDR10',
                            Width: 720
                        },
                        {
                            Channels: 4,
                            Codec: 'vorbis',
                            Index: 1,
                            Type: 'Audio'
                        }
                    ]
                },
                playMethod: null
            }
        );

        expect(buildMediaBadges(hdr10SdCustomSession)).toStrictEqual([
            'SD',
            'HDR10',
            'MPEG4',
            '4ch VORBIS'
        ]);

        const videoRangeFallbackSession = patchPlaybackSession(
            createEmptySession(),
            {
                item: MOVIE,
                itemId: 'm-range',
                mediaSource: {
                    MediaStreams: [
                        {
                            Codec: '',
                            Type: 'Video',
                            VideoRange: 'HDR'
                        },
                        {
                            Channels: 0,
                            Codec: '',
                            Index: 1,
                            Type: 'Audio'
                        }
                    ]
                }
            }
        );

        expect(buildMediaBadges(videoRangeFallbackSession)).toStrictEqual([
            'HDR10'
        ]);
        expect(
            buildMediaBadges(
                patchPlaybackSession(createEmptySession(), {
                    itemId: 'm-empty-streams',
                    mediaSource: {}
                })
            )
        ).toStrictEqual([]);

        expect(
            buildMusicViewModel(createEmptySession(), 0, [], SERVER)
        ).toBeNull();

        const flacTrack: JellyfinItem = {
            Album: 'Random Access Memories',
            AlbumArtist: 'Daft Punk',
            AlbumId: 'alb-ram',
            AlbumPrimaryImageTag: 'tag-ram',
            Artists: ['Daft Punk', 'Pharrell Williams'],
            Id: 'trk-1',
            MediaType: 'Audio',
            Name: 'Get Lucky',
            RunTimeTicks: 3_690_000_000,
            Type: 'Audio'
        };
        const musicSession = patchPlaybackSession(createEmptySession(), {
            audioStreamIndex: 0,
            canClientSeek: true,
            item: flacTrack,
            itemId: 'trk-1',
            mediaSource: {
                Container: 'flac',
                MediaStreams: [
                    {
                        BitDepth: 24,
                        Codec: 'flac',
                        Index: 0,
                        SampleRate: 96_000,
                        Type: 'Audio'
                    }
                ]
            },
            runtimeTicks: 3_690_000_000
        });
        const trackLyrics = normalizeLyrics([
            { Start: 100_000_000, Text: 'Like the legend of the phoenix' },
            { Start: 200_000_000, Text: 'All ends with beginnings' }
        ]);
        const musicVm = buildMusicViewModel(
            musicSession,
            15,
            trackLyrics,
            SERVER
        );

        expect(musicVm).toStrictEqual({
            album: 'Random Access Memories',
            artist: 'Daft Punk, Pharrell Williams',
            artworkUrl:
                'https://jellyfin.example/Items/alb-ram/Images/Primary/0?tag=tag-ram&maxWidth=600&quality=85',
            audioBadge: 'FLAC · 24-bit / 96 kHz',
            durationLabel: '06:09',
            isBuffering: false,
            isDimmed: false,
            isPaused: false,
            lyrics: {
                active: 'Like the legend of the phoenix',
                next: 'All ends with beginnings',
                previous: '',
                synced: true
            },
            positionLabel: '00:15',
            progressPercent: 4,
            repeatMode: 'RepeatNone',
            title: 'Get Lucky',
            trackCounter: null,
            upcomingTracks: [],
            year: ''
        });

        const unsyncedLyrics = normalizeLyrics([
            { Text: 'Verse 1' },
            { Text: 'Verse 2' },
            { Text: 'Chorus' },
            { Text: 'Outro' }
        ]);
        const scrolledMusicVm = buildMusicViewModel(
            musicSession,
            200,
            unsyncedLyrics,
            SERVER
        );

        expect(scrolledMusicVm?.lyrics).toStrictEqual({
            active: 'Chorus',
            next: 'Outro',
            previous: 'Verse 2',
            synced: false
        });

        const defaultAudioStreamMusicSession = patchPlaybackSession(
            createEmptySession(),
            {
                audioStreamIndex: null,
                item: flacTrack,
                itemId: 'trk-default-audio',
                mediaSource: {
                    MediaStreams: [
                        {
                            BitDepth: 16,
                            Codec: 'flac',
                            Index: 0,
                            SampleRate: 44_100,
                            Type: 'Audio'
                        }
                    ]
                },
                runtimeTicks: 3_690_000_000
            }
        );

        expect(
            buildMusicViewModel(defaultAudioStreamMusicSession, 30, [], SERVER)
                ?.audioBadge
        ).toBe('FLAC · 16-bit / 44.1 kHz');

        const minimalMusicSession = patchPlaybackSession(createEmptySession(), {
            item: {
                AlbumArtist: 'Solo Artist',
                Id: 'trk-min',
                ImageTags: { Primary: 'p-min' },
                MediaType: 'Audio',
                Type: 'Audio'
            },
            itemId: 'trk-min',
            mediaSource: { Container: 'mp3' },
            runtimeTicks: 0
        });

        expect(
            buildMusicViewModel(minimalMusicSession, 10, [], SERVER)
        ).toStrictEqual({
            album: '',
            artist: 'Solo Artist',
            artworkUrl:
                'https://jellyfin.example/Items/trk-min/Images/Primary/0?tag=p-min&maxWidth=600&quality=85',
            audioBadge: 'MP3',
            durationLabel: '00:00',
            isBuffering: false,
            isDimmed: false,
            isPaused: false,
            lyrics: null,
            positionLabel: '00:10',
            progressPercent: 0,
            repeatMode: 'RepeatNone',
            title: '',
            trackCounter: null,
            upcomingTracks: [],
            year: ''
        });

        const noMetaMusicSession = patchPlaybackSession(createEmptySession(), {
            item: { MediaType: 'Audio', RunTimeTicks: 1_000_000_000 },
            itemId: 'trk-nometa',
            runtimeTicks: 0
        });

        expect(
            buildMusicViewModel(noMetaMusicSession, 50, [], SERVER)
        ).toMatchObject({
            album: '',
            artist: '',
            artworkUrl: null,
            audioBadge: '',
            durationLabel: '01:40',
            positionLabel: '00:50',
            progressPercent: 50,
            title: ''
        });

        const initial = createInitialState();
        const auth = {
            accessToken: 'tok',
            clientVersion: '4.0.0',
            deviceId: 'dev',
            deviceName: 'TV',
            serverAddress: SERVER
        };

        const musicStateVm = deriveViewModel(
            {
                ...initial,
                ambientClock: '8:15 PM',
                auth,
                currentMediaTimeSec: 15,
                errorBanner: 'Notice',
                lyrics: trackLyrics,
                mediaBadgesVisibleUntilMs: 5_000,
                phase: 'playing',
                session: musicSession
            },
            2_000
        );

        expect(musicStateVm.mode).toBe('music');
        expect(musicStateVm.ambientClock).toBe('8:15 PM');
        expect(musicStateVm.errorBanner).toBe('Notice');
        expect(musicStateVm.music?.title).toBe('Get Lucky');
        expect(musicStateVm.mediaBadges).toStrictEqual([]);

        const nextEpisodeWithPoster: JellyfinItem = {
            Id: 'ep-2',
            ImageTags: { Primary: 'ep2-poster' },
            IndexNumber: 2,
            MediaType: 'Video',
            Name: 'Lies',
            ParentIndexNumber: 1,
            SeriesName: 'Dark',
            Type: 'Episode'
        };
        const trickplaySample = {
            height: 180,
            offsetX: 320,
            offsetY: 0,
            tileIndex: 0,
            timestampSec: 45,
            url: 'https://jellyfin.example/Videos/m-4k/Trickplay/320/0.jpg',
            width: 320
        };
        const trickplayBlobUrl = 'blob:https://jellyfin.example/tile-0';
        const richVideoState = {
            ...initial,
            auth,
            mediaBadgesVisibleUntilMs: 10_000,
            phase: 'playing' as const,
            queue: createQueue([MOVIE, nextEpisodeWithPoster], 0),
            segmentToast: { expiresAtMs: 8_000, label: 'Skipped Intro' },
            session: patchPlaybackSession(dovi4kSession, {
                item: {
                    ...MOVIE,
                    Chapters: [
                        { Name: 'Prologue', StartPositionTicks: 0 },
                        { Name: 'The Arrival', StartPositionTicks: 300_000_000 }
                    ]
                }
            }),
            trickplayBlobUrl,
            trickplayPreview: trickplaySample,
            trickplayVisibleUntilMs: 9_000,
            upNextCountdownSec: 12
        };

        expect(
            deriveViewModel(
                { ...richVideoState, trickplayBlobUrl: null },
                7_500
            ).trickplay
        ).toBeNull();
        expect(
            deriveViewModel(
                { ...richVideoState, trickplayBlobUrl: null },
                7_500
            ).trickplayChapterName
        ).toBeNull();

        const activeOverlaysVm = deriveViewModel(richVideoState, 7_500);

        expect(activeOverlaysVm.mediaBadges).toStrictEqual([
            '4K',
            'Dolby Vision',
            'HEVC',
            '5.1 E-AC-3',
            'Direct Stream'
        ]);
        expect(activeOverlaysVm.segmentToast).toBe('Skipped Intro');
        expect(activeOverlaysVm.trickplay).toStrictEqual({
            ...trickplaySample,
            url: trickplayBlobUrl
        });
        expect(activeOverlaysVm.trickplayChapterName).toBe('The Arrival');
        expect(Object.isFrozen(activeOverlaysVm.trickplay)).toBe(true);
        expect(activeOverlaysVm.upNext).toStrictEqual({
            artworkUrl:
                'https://jellyfin.example/Items/ep-2/Images/Primary/0?tag=ep2-poster&maxWidth=320&quality=80',
            countdownSec: 12,
            subtitle: 'Dark',
            title: 'S1:E2: Lies'
        });

        const expiredOverlaysVm = deriveViewModel(richVideoState, 12_000);

        expect(expiredOverlaysVm.mediaBadges).toStrictEqual([]);
        expect(expiredOverlaysVm.segmentToast).toBeNull();
        expect(expiredOverlaysVm.trickplay).toBeNull();
        expect(expiredOverlaysVm.trickplayChapterName).toBeNull();

        const pausedAfterExpiryVm = deriveViewModel(
            { ...richVideoState, phase: 'paused' },
            12_000
        );

        expect(pausedAfterExpiryVm.mediaBadges).toHaveLength(5);

        const badgesDisabledVm = deriveViewModel(
            {
                ...richVideoState,
                preferences: {
                    ...initial.preferences,
                    showCodecBadges: false,
                    showUpNext: false
                }
            },
            7_500
        );

        expect(badgesDisabledVm.mediaBadges).toStrictEqual([]);
        expect(badgesDisabledVm.upNext).toBeNull();

        const upNextEndOfQueueVm = deriveViewModel({
            ...richVideoState,
            queue: createQueue([MOVIE], 0)
        });

        expect(upNextEndOfQueueVm.upNext).toBeNull();

        const upNextMovieBackdropVm = deriveViewModel({
            ...richVideoState,
            queue: createQueue([nextEpisodeWithPoster, MOVIE], 0)
        });

        expect(upNextMovieBackdropVm.upNext).toStrictEqual({
            artworkUrl:
                'https://jellyfin.example/Items/m-1/Images/Backdrop/0?tag=bd-1&maxWidth=320&quality=80',
            countdownSec: 12,
            subtitle: '2016  •  PG-13  •  1h 56m',
            title: 'Arrival'
        });
    });

    test('covers v4.3 formatting helpers (poster aspect, logo/poster URLs, timestamps, remaining, loading keys, upcoming tracks, audiobook, photo, live TV, pause HUD)', () => {
        expect(resolvePosterAspect(null)).toBe('portrait');
        expect(resolvePosterAspect(MOVIE)).toBe('portrait');
        expect(resolvePosterAspect({ Type: 'Episode' })).toBe('wide');
        expect(resolvePosterAspect({ Type: 'TvChannel' })).toBe('wide');
        expect(resolvePosterAspect({ Type: 'LiveTvChannel' })).toBe('wide');
        expect(resolvePosterAspect({ Type: 'MusicVideo' })).toBe('wide');
        expect(resolvePosterAspect({ Type: 'Video' })).toBe('wide');
        expect(resolvePosterAspect({ Type: 'AudioBook' })).toBe('square');
        expect(resolvePosterAspect({ MediaType: 'Book' })).toBe('square');
        expect(resolvePosterAspect({ Type: 'Audio' })).toBe('square');
        expect(resolvePosterAspect({ Type: 'MusicAlbum' })).toBe('square');
        expect(resolvePosterAspect({ Type: 'MusicArtist' })).toBe('square');
        expect(resolvePosterAspect({ Type: 'Playlist' })).toBe('square');
        expect(resolvePosterAspect({ MediaType: 'Audio' })).toBe('square');

        expect(resolveItemLogoUrl(null, SERVER)).toBeNull();
        expect(resolveItemLogoUrl(MOVIE, SERVER)).toContain(
            '/Logo/0?tag=logo-1'
        );
        expect(
            resolveItemLogoUrl(
                { ParentLogoImageTag: 'pl-2', ParentLogoItemId: 'series-2' },
                SERVER
            )
        ).toContain('/Items/series-2/Images/Logo/0?tag=pl-2');

        expect(resolveItemPosterUrl(null, SERVER)).toBeNull();
        expect(resolveItemPosterUrl({}, SERVER)).toBeNull();
        expect(resolveItemPosterUrl(MOVIE, SERVER)).toContain(
            '/Items/m-1/Images/Primary/0?tag=pri-1&maxWidth=600&quality=85'
        );
        expect(
            resolveItemPosterUrl(
                { Id: 'ep-th', ImageTags: { Thumb: 'th-1' } },
                SERVER
            )
        ).toBe(
            'https://jellyfin.example/Items/ep-th/Images/Thumb/0?tag=th-1&maxWidth=600&quality=85'
        );
        expect(
            resolveItemPosterUrl(
                { AlbumId: 'al-2', AlbumPrimaryImageTag: 'ap-2' },
                SERVER
            )
        ).toContain('/Items/al-2/Images/Primary/0?tag=ap-2&maxWidth=600');
        expect(
            resolveItemPosterUrl(
                { SeriesId: 'sr-2', SeriesPrimaryImageTag: 'sp-2' },
                SERVER
            )
        ).toContain('/Items/sr-2/Images/Primary/0?tag=sp-2&maxWidth=600');

        expect(formatTimestampLabel(-10)).toBe('0:00');
        expect(formatTimestampLabel(Number.NaN)).toBe('0:00');
        expect(formatTimestampLabel(252)).toBe('4:12');
        expect(formatTimestampLabel(3852)).toBe('1:04:12');

        expect(formatRemainingDuration(Number.NaN)).toBe('< 1m');
        expect(formatRemainingDuration(0)).toBe('< 1m');
        expect(formatRemainingDuration(45)).toBe('< 1m');
        expect(formatRemainingDuration(2520)).toBe('42m');
        expect(formatRemainingDuration(3600)).toBe('1h');
        expect(formatRemainingDuration(26_580)).toBe('7h 23m');
        expect(formatRemainingDuration(7200, 2)).toBe('1h');
        expect(formatRemainingDuration(7200, 0)).toBe('2h');

        expect(resolveLoadingStatusKey(MOVIE, true)).toBe('loadingIntro');
        expect(resolveLoadingStatusKey(null)).toBe('loadingVideo');
        expect(resolveLoadingStatusKey({ Type: 'Photo' })).toBe('loadingPhoto');
        expect(resolveLoadingStatusKey({ Type: 'AudioBook' })).toBe(
            'loadingAudiobook'
        );
        expect(resolveLoadingStatusKey({ Type: 'TvChannel' })).toBe(
            'loadingChannel'
        );
        expect(resolveLoadingStatusKey(MOVIE)).toBe('loadingMovie');
        expect(resolveLoadingStatusKey({ Type: 'Episode' })).toBe(
            'loadingEpisode'
        );
        expect(resolveLoadingStatusKey({ Type: 'Audio' })).toBe('loadingAudio');
        expect(resolveLoadingStatusKey({ MediaType: 'Audio' })).toBe(
            'loadingAudio'
        );
        expect(resolveLoadingStatusKey({ Type: 'Video' })).toBe('loadingVideo');

        const trkA: JellyfinItem = {
            AlbumId: 'al-a',
            AlbumPrimaryImageTag: 'ap-a',
            Artists: ['Artist A'],
            Id: 't-a',
            Name: 'Track A',
            RunTimeTicks: 1_800_000_000
        };
        const trkB: JellyfinItem = {
            AlbumArtist: 'Artist B',
            Id: 't-b',
            Name: 'Track B',
            RunTimeTicks: 2_400_000_000
        };
        const trkC: JellyfinItem = {
            Id: 't-c'
        };

        expect(
            buildUpcomingTracks(createEmptyQueue(), 'RepeatNone', SERVER)
        ).toStrictEqual([]);
        expect(
            buildUpcomingTracks(createQueue([trkA], 0), 'RepeatAll', SERVER)
        ).toStrictEqual([]);
        expect(
            buildUpcomingTracks(
                { currentIndex: -1, items: [trkA, trkB] },
                'RepeatNone',
                SERVER
            )
        ).toStrictEqual([]);
        expect(
            buildUpcomingTracks(
                { currentIndex: 5, items: [trkA, trkB] },
                'RepeatAll',
                SERVER
            )
        ).toStrictEqual([]);
        expect(
            buildUpcomingTracks(
                createQueue([trkA, trkB], 0),
                'RepeatNone',
                SERVER,
                0
            )
        ).toStrictEqual([]);

        const trackQueueAtTail = createQueue([trkA, trkB, trkC], 2);

        expect(
            buildUpcomingTracks(trackQueueAtTail, 'RepeatNone', SERVER)
        ).toStrictEqual([]);
        expect(
            buildUpcomingTracks(trackQueueAtTail, 'RepeatAll', SERVER)
        ).toStrictEqual([
            {
                artist: 'Artist A',
                artworkUrl:
                    'https://jellyfin.example/Items/al-a/Images/Primary/0?tag=ap-a&maxWidth=600&quality=85',
                durationLabel: '03:00',
                title: 'Track A'
            },
            {
                artist: 'Artist B',
                artworkUrl: null,
                durationLabel: '04:00',
                title: 'Track B'
            }
        ]);

        const trackQueueAtHead = createQueue([trkA, trkB, trkC], 0);

        expect(
            buildUpcomingTracks(trackQueueAtHead, 'RepeatNone', SERVER, 2)
        ).toStrictEqual([
            {
                artist: 'Artist B',
                artworkUrl: null,
                durationLabel: '04:00',
                title: 'Track B'
            },
            {
                artist: '',
                artworkUrl: null,
                durationLabel: '',
                title: ''
            }
        ]);

        expect(
            buildAudiobookViewModel(createEmptySession(), 0, SERVER)
        ).toBeNull();

        const bookItem: JellyfinItem = {
            Album: 'Dune',
            Artists: ['Frank Herbert'],
            Chapters: [
                { Name: 'Chapter 2', StartPositionTicks: 3_600_000_000 },
                { Name: 'Chapter 1', StartPositionTicks: 600_000_000 }
            ],
            Id: 'book-1',
            ImageTags: { Primary: 'bk-1' },
            MediaType: 'Audio',
            Name: 'Dune Unabridged',
            RunTimeTicks: 36_000_000_000,
            Type: 'AudioBook'
        };
        const bookSession = patchPlaybackSession(createEmptySession(), {
            canClientSeek: true,
            item: bookItem,
            itemId: 'book-1',
            playbackRate: 1.5,
            runtimeTicks: 36_000_000_000
        });

        expect(
            buildAudiobookViewModel(bookSession, 210, SERVER, {
                isBuffering: true,
                isDimmed: true,
                isPaused: true,
                locale: 'en',
                playbackRate: 1.5
            })
        ).toStrictEqual({
            author: 'Frank Herbert',
            chapterName: 'Chapter 1',
            chapterProgressPercent: 50,
            coverUrl:
                'https://jellyfin.example/Items/book-1/Images/Primary/0?tag=bk-1&maxWidth=600&quality=85',
            durationLabel: '1:00:00',
            isBuffering: true,
            isDimmed: true,
            isPaused: true,
            positionLabel: '3:30',
            progressPercent: 6,
            remainingLabel: '38m remaining',
            speedLabel: '1.5x',
            title: 'Dune Unabridged'
        });

        expect(
            buildAudiobookViewModel(bookSession, 10, SERVER)
                ?.chapterProgressPercent
        ).toBeNull();

        const minimalBookSession = patchPlaybackSession(createEmptySession(), {
            item: {
                Album: 'Fallback Book',
                AlbumArtist: 'Narrator',
                Chapters: [{ Name: 'Only', StartPositionTicks: 0 }],
                Type: 'AudioBook'
            },
            runtimeTicks: 0
        });
        const minimalBookVm = buildAudiobookViewModel(
            minimalBookSession,
            0,
            SERVER
        );

        expect(minimalBookVm).toMatchObject({
            author: 'Narrator',
            chapterProgressPercent: null,
            remainingLabel: '',
            speedLabel: '1x',
            title: 'Fallback Book'
        });

        const emptyBookSession = patchPlaybackSession(createEmptySession(), {
            item: {
                RunTimeTicks: 600_000_000,
                Type: 'AudioBook'
            },
            runtimeTicks: 0
        });

        expect(
            buildAudiobookViewModel(emptyBookSession, 0, SERVER, {
                playbackRate: 0
            })
        ).toMatchObject({
            author: '',
            chapterProgressPercent: null,
            speedLabel: '1x',
            title: ''
        });

        expect(
            buildPhotoViewModel(null, SERVER, {
                captionVisible: false,
                isPaused: false,
                kenBurns: true,
                queue: createEmptyQueue(),
                repeatMode: 'RepeatNone'
            })
        ).toBeNull();

        const photo1: JellyfinItem = {
            Album: 'Alps Trip',
            Id: 'ph-1',
            ImageTags: { Primary: 'phtag-1' },
            MediaType: 'Photo',
            Name: 'Summit View',
            PremiereDate: '2025-08-14T10:00:00Z',
            Type: 'Photo'
        };
        const photo2: JellyfinItem = {
            Id: 'ph-2',
            MediaType: 'Photo',
            ProductionYear: 2024,
            Type: 'Photo'
        };
        const photo3: JellyfinItem = {
            Id: 'ph-3',
            PremiereDate: 'not-a-date',
            Type: 'Photo'
        };
        const photoQueue = createQueue([photo1, photo2, photo3], 0);

        expect(
            buildPhotoViewModel(photo1, SERVER, {
                accessToken: 'tok',
                captionVisible: true,
                isPaused: false,
                kenBurns: true,
                queue: photoQueue,
                repeatMode: 'RepeatNone'
            })
        ).toStrictEqual({
            album: 'Alps Trip',
            captionVisible: true,
            dateTaken: 'Aug 14, 2025',
            imageUrl:
                'https://jellyfin.example/Items/ph-1/Images/Primary/0?tag=phtag-1&maxWidth=1920&quality=85',
            indexLabel: '1 / 3',
            isPaused: false,
            kenBurns: true,
            nextImageUrl:
                'https://jellyfin.example/Items/ph-2/Download?ApiKey=tok',
            title: 'Summit View'
        });

        const photoNoToken = buildPhotoViewModel(photo2, SERVER, {
            captionVisible: false,
            isPaused: true,
            kenBurns: false,
            queue: createQueue([photo2, photo3], 0),
            repeatMode: 'RepeatNone'
        });

        expect(photoNoToken).toStrictEqual({
            album: '',
            captionVisible: false,
            dateTaken: '2024',
            imageUrl: '',
            indexLabel: '1 / 2',
            isPaused: true,
            kenBurns: false,
            nextImageUrl: null,
            title: ''
        });

        const photoNoIdEmptyQueue = buildPhotoViewModel(
            { PremiereDate: 'invalid', Type: 'Photo' },
            SERVER,
            {
                captionVisible: false,
                isPaused: false,
                kenBurns: false,
                queue: createEmptyQueue(),
                repeatMode: 'RepeatOne'
            }
        );

        expect(photoNoIdEmptyQueue).toMatchObject({
            dateTaken: '',
            imageUrl: '',
            indexLabel: '',
            nextImageUrl: null
        });

        expect(buildLiveTvViewModel(null, SERVER, 0)).toBeNull();

        const progStartMs = Date.UTC(2026, 0, 1, 18, 0, 0);
        const progMidMs = Date.UTC(2026, 0, 1, 18, 30, 0);
        const progEndMs = Date.UTC(2026, 0, 1, 19, 0, 0);
        const liveChannel: JellyfinItem = {
            ChannelName: 'ABC 7 HD',
            ChannelNumber: ' 7.1 ',
            CurrentProgram: {
                EndDate: new Date(progEndMs).toISOString(),
                Name: 'Evening News',
                PremiereDate: new Date(progStartMs).toISOString()
            },
            Id: 'ch-7',
            ImageTags: { Logo: 'ch-logo' },
            Name: 'Fallback Channel',
            Type: 'TvChannel'
        };
        const liveTvVm = buildLiveTvViewModel(
            liveChannel,
            SERVER,
            progMidMs,
            true,
            'en'
        );

        expect(liveTvVm).toMatchObject({
            channelLogoUrl:
                'https://jellyfin.example/Items/ch-7/Images/Logo/0?tag=ch-logo&maxWidth=800&quality=85',
            channelName: 'ABC 7 HD',
            channelNumber: '7.1',
            isLive: true,
            programProgressPercent: 50,
            programTitle: 'Evening News'
        });
        expect(liveTvVm?.programTimeRange).toContain('–');

        const liveMinimal = buildLiveTvViewModel(
            {
                ChannelNumber: '   ',
                Id: 'ch-min',
                ImageTags: { Primary: 'ch-pri' },
                Type: 'TvChannel'
            },
            SERVER,
            progMidMs
        );

        expect(liveMinimal).toStrictEqual({
            channelLogoUrl:
                'https://jellyfin.example/Items/ch-min/Images/Primary/0?tag=ch-pri&maxWidth=600&quality=85',
            channelName: '',
            channelNumber: null,
            isLive: true,
            programProgressPercent: null,
            programTimeRange: '',
            programTitle: ''
        });

        expect(
            buildPauseHudViewModel(createEmptySession(), 0, SERVER, {
                isDimmed: false,
                isSyncPlay: false,
                playbackRate: 1
            })
        ).toBeNull();

        const pauseMovieSession = patchPlaybackSession(createEmptySession(), {
            canClientSeek: true,
            item: {
                ...MOVIE,
                Chapters: [{ Name: 'Opening', StartPositionTicks: 0 }]
            },
            runtimeTicks: 69_600_000_000
        });

        expect(
            buildPauseHudViewModel(pauseMovieSession, 1740, SERVER, {
                cinemaIntroFeatureTitle: 'Arrival',
                isDimmed: true,
                isSyncPlay: true,
                locale: 'en',
                playbackRate: 1.25
            })
        ).toStrictEqual({
            chapterName: 'Opening',
            chapters: [],
            cinemaIntroLabel: 'Cinema Intro · Up next: Arrival',
            durationLabel: '1:56:00',
            endsAtLabel: '',
            isDimmed: true,
            isLive: false,
            isSyncPlay: true,
            logoUrl:
                'https://jellyfin.example/Items/m-1/Images/Logo/0?tag=logo-1&maxWidth=800&quality=85',
            playbackRateLabel: '1.25x',
            positionLabel: '29:00',
            progressPercent: 25,
            remainingLabel: '-1:09:36',
            sleepTimerLabel: null,
            style: 'rich',
            subtitle: '2016  •  PG-13  •  1h 56m',
            subtitleOffsetLabel: null,
            title: 'Arrival',
            transcodeReasonLabel: null
        });

        const pauseEpisodeSession = patchPlaybackSession(createEmptySession(), {
            item: {
                IndexNumber: 4,
                Name: 'Lies',
                ParentIndexNumber: 1,
                SeriesName: 'Dark',
                Type: 'Episode'
            },
            runtimeTicks: 0
        });

        expect(
            buildPauseHudViewModel(pauseEpisodeSession, 0, SERVER, {
                isDimmed: false,
                isSyncPlay: false,
                playbackRate: 1
            })
        ).toMatchObject({
            cinemaIntroLabel: null,
            isLive: false,
            playbackRateLabel: null,
            progressPercent: 0,
            subtitle: 'Dark',
            title: 'S1:E4: Lies'
        });

        const pauseLiveSession = patchPlaybackSession(createEmptySession(), {
            item: liveChannel,
            mediaSource: { IsInfiniteStream: true }
        });

        expect(
            buildPauseHudViewModel(pauseLiveSession, 30, SERVER, {
                isDimmed: false,
                isSyncPlay: false,
                playbackRate: 1
            })
        ).toMatchObject({
            durationLabel: '',
            isLive: true,
            positionLabel: '',
            progressPercent: 0
        });

        const fullMusicVm = buildMusicViewModel(
            patchPlaybackSession(createEmptySession(), {
                item: { ...trkA, ProductionYear: 2021 },
                runtimeTicks: 1_800_000_000
            }),
            30,
            [],
            SERVER,
            {
                isBuffering: true,
                isDimmed: true,
                isPaused: true,
                locale: 'en',
                queue: createQueue([trkA, trkB], 0),
                repeatMode: 'RepeatAll'
            }
        );

        expect(fullMusicVm).toMatchObject({
            isBuffering: true,
            isDimmed: true,
            isPaused: true,
            repeatMode: 'RepeatAll',
            trackCounter: 'Track 1 of 2',
            year: '2021'
        });
        expect(fullMusicVm?.upcomingTracks).toHaveLength(1);
    });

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
            errorBanner: 'Offline',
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
        expect(errorVm.errorBanner).toBe('Offline');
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
});
