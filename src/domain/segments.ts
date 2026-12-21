import { type SupportedLocale, t } from './i18n';
import type { MediaSegmentDto, MediaSegmentType } from './jellyfinTypes';
import { ticksToSeconds } from './mediaSource';

export interface SegmentPreferences {
    readonly autoSkipIntro: boolean;
    readonly autoSkipOutro?: boolean;
    readonly autoSkipRecap: boolean;
}

export interface MediaSegment {
    readonly endSec: number;
    readonly id: string;
    readonly startSec: number;
    readonly type: MediaSegmentType;
}

export interface SegmentEvaluation {
    readonly autoSkipSegment: MediaSegment | null;
    readonly inOutro: boolean;
    readonly outroRemainingSec: number | null;
    readonly skippableSegment: MediaSegment | null;
}

const SKIPPABLE_TYPES = new Set<MediaSegmentType>([
    'Commercial',
    'Intro',
    'Outro',
    'Preview',
    'Recap'
]);

/**
 * Normalize raw Jellyfin MediaSegmentDto entries into sorted frozen second-based segments.
 * @param items - Raw MediaSegmentDto array from /MediaSegments/{itemId}.
 * @returns Sorted frozen MediaSegment list.
 */
export function normalizeMediaSegments(
    items: readonly MediaSegmentDto[] | null | undefined
): readonly MediaSegment[] {
    if (items === null || items === undefined || items.length === 0) {
        return Object.freeze([]);
    }

    const normalized: MediaSegment[] = [];

    for (const entry of items) {
        const startSec = ticksToSeconds(entry.StartTicks);
        const endSec = ticksToSeconds(entry.EndTicks);

        if (endSec <= startSec || entry.Id.length === 0) {
            continue;
        }

        normalized.push(
            Object.freeze({
                endSec,
                id: entry.Id,
                startSec,
                type: entry.Type
            })
        );
    }

    normalized.sort((a, b) => a.startSec - b.startSec);

    return Object.freeze(normalized);
}

/**
 * Check whether a MediaSegment should auto-skip under the current user preferences.
 * @param segment - Candidate MediaSegment.
 * @param prefs - Active segment auto-skip preferences.
 * @returns True when automatic skipping is enabled for this segment type.
 */
function shouldAutoSkip(
    segment: MediaSegment,
    prefs: SegmentPreferences
): boolean {
    if (segment.type === 'Intro') {
        return prefs.autoSkipIntro;
    }

    if (segment.type === 'Outro') {
        return prefs.autoSkipOutro === true;
    }

    if (segment.type === 'Recap') {
        return prefs.autoSkipRecap;
    }

    return false;
}

/**
 * Format a localized TV toast label for a skipped media segment.
 * @param type - Skipped MediaSegmentType.
 * @param locale - Active receiver locale (defaults to 'en').
 * @returns Concise localized toast string.
 */
export function formatSegmentSkipLabel(
    type: MediaSegmentType,
    locale: SupportedLocale = 'en'
): string {
    switch (type) {
        case 'Intro':
            return t('skippedIntro', locale);
        case 'Recap':
            return t('skippedRecap', locale);
        case 'Commercial':
            return t('skippedCommercial', locale);
        case 'Preview':
            return t('skippedPreview', locale);
        case 'Outro':
            return t('skipOutro', locale);
        case 'Unknown':
            return t('skippedSegment', locale);
    }
}

/**
 * Evaluate active MediaSegments at the current playback time for auto-skip and Up-Next outro triggers.
 * @param segments - Normalized MediaSegment list.
 * @param skippedIds - Segment IDs already auto-skipped during this playback session.
 * @param timeSec - Current playback position in seconds.
 * @param durationSec - Total item duration in seconds, or 0 if unknown.
 * @param prefs - Active segment auto-skip preferences.
 * @returns Frozen SegmentEvaluation.
 */
export function evaluateMediaSegments(
    segments: readonly MediaSegment[],
    skippedIds: readonly string[],
    timeSec: number,
    durationSec: number,
    prefs: SegmentPreferences
): SegmentEvaluation {
    let autoSkipSegment: MediaSegment | null = null;
    let skippableSegment: MediaSegment | null = null;
    let inOutro = false;
    let outroRemainingSec: number | null = null;

    for (const segment of segments) {
        if (timeSec < segment.startSec || timeSec >= segment.endSec - 0.5) {
            continue;
        }

        if (segment.type === 'Outro') {
            inOutro = true;
            outroRemainingSec = Math.max(
                0,
                Math.ceil(
                    (durationSec > 0 ? durationSec : segment.endSec) - timeSec
                )
            );
        }

        if (SKIPPABLE_TYPES.has(segment.type)) {
            skippableSegment ??= segment;

            if (
                autoSkipSegment === null &&
                shouldAutoSkip(segment, prefs) &&
                !skippedIds.includes(segment.id)
            ) {
                autoSkipSegment = segment;
            }
        }
    }

    return Object.freeze({
        autoSkipSegment,
        inOutro,
        outroRemainingSec,
        skippableSegment
    });
}
