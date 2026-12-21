export interface TimedCue {
    readonly endSec: number;
    readonly startSec: number;
}

export interface TimedCueIndex<TCue extends TimedCue> {
    cachedActive: readonly TCue[];
    cachedFromSec: number;
    cachedUntilSec: number;
    readonly prefixMaxEnd: Float64Array;
    readonly sortedCues: readonly TCue[];
}

/**
 * Build a start-time-sorted acceleration index with prefix-max-end pruning and validity-window caching.
 * @param cues - Input cue array in any order.
 * @param emptyResult - Shared frozen empty array sentinel for cache misses with zero active cues.
 * @returns Mutable TimedCueIndex record for O(log N + k) queries.
 */
export function createTimedCueIndex<TCue extends TimedCue>(
    cues: readonly TCue[],
    emptyResult: readonly TCue[]
): TimedCueIndex<TCue> {
    const sortedCues = [...cues].sort(
        (left, right) => left.startSec - right.startSec
    );
    const prefixMaxEnd = new Float64Array(sortedCues.length);
    let maxEnd = Number.NEGATIVE_INFINITY;

    for (const [index, cue] of sortedCues.entries()) {
        if (cue.endSec > maxEnd) {
            maxEnd = cue.endSec;
        }

        prefixMaxEnd[index] = maxEnd;
    }

    return {
        cachedActive: emptyResult,
        cachedFromSec: Number.POSITIVE_INFINITY,
        cachedUntilSec: Number.NEGATIVE_INFINITY,
        prefixMaxEnd,
        sortedCues: Object.freeze(sortedCues)
    };
}

/**
 * Binary-search the largest index whose cue starts at or before timeSec.
 * @param sortedCues - Cues sorted by startSec ascending.
 * @param timeSec - Current playback position in seconds.
 * @returns Upper-bound index, or -1 when all cues start after timeSec.
 */
function findStartUpperBound(
    sortedCues: readonly TimedCue[],
    timeSec: number
): number {
    let low = 0;
    let high = sortedCues.length - 1;
    let upperBound = -1;

    while (low <= high) {
        const mid = (low + high) >>> 1;
        const entry = sortedCues[mid];

        if (entry !== undefined && entry.startSec <= timeSec) {
            upperBound = mid;
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }

    return upperBound;
}

/**
 * Query all cues active at timeSec ([startSec, endSec)) using binary search, prefix-max-end pruning, and validity-window memoization.
 * @param index - Prebuilt TimedCueIndex for the document.
 * @param timeSec - Current playback position in seconds.
 * @param emptyResult - Shared frozen empty array sentinel returned when no cue is active.
 * @param sortActive - Optional post-filter comparator callback to order active cues (e.g. ASS layer sorting).
 * @returns Frozen array of active cues.
 */
export function queryTimedCueIndex<TCue extends TimedCue>(
    index: TimedCueIndex<TCue>,
    timeSec: number,
    emptyResult: readonly TCue[],
    sortActive?: (active: TCue[]) => void
): readonly TCue[] {
    if (timeSec >= index.cachedFromSec && timeSec < index.cachedUntilSec) {
        return index.cachedActive;
    }

    const { prefixMaxEnd, sortedCues } = index;
    const upperBound = findStartUpperBound(sortedCues, timeSec);
    const nextCue = sortedCues[upperBound + 1];
    let validUntilSec =
        nextCue !== undefined ? nextCue.startSec : Number.POSITIVE_INFINITY;

    if (upperBound < 0) {
        index.cachedActive = emptyResult;
        index.cachedFromSec = timeSec;
        index.cachedUntilSec = validUntilSec;

        return emptyResult;
    }

    const active: TCue[] = [];

    for (let cursor = upperBound; cursor >= 0; cursor -= 1) {
        if (Number(prefixMaxEnd[cursor]) <= timeSec) {
            break;
        }

        const candidate = sortedCues[cursor];

        if (candidate !== undefined && candidate.endSec > timeSec) {
            active.push(candidate);

            if (candidate.endSec < validUntilSec) {
                validUntilSec = candidate.endSec;
            }
        }
    }

    let result: readonly TCue[];

    if (active.length === 0) {
        result = emptyResult;
    } else {
        active.reverse();

        if (sortActive !== undefined) {
            sortActive(active);
        }

        result = Object.freeze(active);
    }

    index.cachedActive = result;
    index.cachedFromSec = timeSec;
    index.cachedUntilSec = validUntilSec;

    return result;
}
