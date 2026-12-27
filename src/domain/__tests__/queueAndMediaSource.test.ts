import { describe, expect, test } from 'vitest';
import type { JellyfinItem, MediaSourceInfo } from '../jellyfinTypes';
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
import { createPlaybackSession } from '../reporting';
import {
    classifyClientSubtitleFormat,
    resolveClientSubtitleSpec,
    resolveExternalSubtitleUrl,
    resolveSubtitleFontScale,
    resolveSubtitleSwitchAction,
    resolveTextTrackStyle
} from '../subtitles';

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
            SupportsTranscoding: true,
            TranscodingUrl: '/videos/m-1/main.m3u8'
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

    test('skips empty transcode routes even when preferred, preserving direct and openable sources', () => {
        const missing: MediaSourceInfo = {
            Id: 'missing',
            Protocol: 'File',
            SupportsDirectPlay: true,
            SupportsTranscoding: true
        };
        const usable = {
            ...missing,
            Id: 'usable',
            TranscodingUrl: '/stream.mp4'
        };

        for (const source of [
            missing,
            { ...missing, TranscodingUrl: null },
            { ...missing, TranscodingUrl: '' },
            { ...missing, TranscodingUrl: ' \t ' }
        ]) {
            expect(selectOptimalMediaSource([source])).toBeNull();
            expect(
                selectOptimalMediaSource([source, usable], 'missing')?.Id
            ).toBe('usable');
            expect(selectOptimalMediaSource([source, usable])?.Id).toBe(
                'usable'
            );
        }

        expect(
            selectOptimalMediaSource([{ ...missing, RequiresOpening: true }])
                ?.Id
        ).toBe('missing');
        expect(
            selectOptimalMediaSource([
                { ...missing, SupportsDirectStream: true }
            ])?.Id
        ).toBe('missing');
        expect(
            selectOptimalMediaSource([{ ...missing, Protocol: 'Http' }])?.Id
        ).toBe('missing');
    });

    test('uses SegmentContainer for HLS only when the explicit container is missing or blank', () => {
        const hls = {
            TranscodingSubProtocol: 'hls',
            TranscodingUrl: '/main.m3u8?segmentCONTAINER=%20Mp4%20'
        };

        expect(resolveHlsSegmentFormat(hls)).toBe('FMP4');
        expect(
            resolveHlsSegmentFormat({ ...hls, TranscodingContainer: '  ' })
        ).toBe('FMP4');
        expect(
            resolveHlsSegmentFormat({ ...hls, TranscodingContainer: 'ts' })
        ).toBe('TS');
        expect(
            resolveHlsSegmentFormat({
                ...hls,
                TranscodingContainer: ' MP4 ',
                TranscodingUrl: '/main.m3u8?SegmentContainer=ts'
            })
        ).toBe('FMP4');
        expect(
            resolveHlsSegmentFormat({
                ...hls,
                TranscodingContainer: null,
                TranscodingUrl: '/main.m3u8?SegmentContainer=unknown'
            })
        ).toBe('TS');
        expect(
            resolveHlsSegmentFormat({ ...hls, TranscodingSubProtocol: 'http' })
        ).toBeNull();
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
