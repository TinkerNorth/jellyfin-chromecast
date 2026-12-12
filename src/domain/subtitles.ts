import type { MediaStream } from '../jellyfin/types';

export type SubtitleEdgeType =
    'DEPRESSED' | 'DROP_SHADOW' | 'NONE' | 'OUTLINE' | 'RAISED';

export interface SubtitleAppearance {
    readonly dropShadow?: string | null;
    readonly fontSize?: string | null;
    readonly textBackground?: string | null;
    readonly textColor?: string | null;
    readonly verticalPosition?: number | null;
}

export interface TextTrackStyleSpec {
    readonly backgroundColor: string;
    readonly edgeColor: string;
    readonly edgeType: SubtitleEdgeType;
    readonly fontFamily: string;
    readonly fontScale: number;
    readonly foregroundColor: string;
    readonly windowColor: string;
    readonly windowType: 'NONE';
}

export type SubtitleSwitchAction =
    | Readonly<{ kind: 'activate-text-track'; trackIndex: number }>
    | Readonly<{ kind: 'disable-text-track' }>
    | Readonly<{ kind: 'noop' }>
    | Readonly<{ kind: 'reload-stream'; subtitleStreamIndex: number }>;

const FONT_SCALE_BY_SIZE: Readonly<Record<string, number>> = Object.freeze({
    extralarge: 1.4,
    large: 1.2,
    small: 0.9,
    smaller: 0.75
});

const EDGE_TYPE_BY_SHADOW: Readonly<Record<string, SubtitleEdgeType>> =
    Object.freeze({
        depressed: 'DEPRESSED',
        dropshadow: 'DROP_SHADOW',
        none: 'NONE',
        raised: 'RAISED',
        uniform: 'OUTLINE'
    });

/**
 * Determine whether switching subtitles can happen in-place or requires a stream reload.
 * @param currentStream - Active subtitle stream, if any.
 * @param targetIndex - Requested subtitle index, or -1/null to disable.
 * @param targetStream - Target subtitle stream metadata, if found.
 * @returns Frozen SubtitleSwitchAction.
 */
export function resolveSubtitleSwitchAction(
    currentStream: MediaStream | undefined,
    targetIndex: number | null,
    targetStream: MediaStream | undefined
): SubtitleSwitchAction {
    const currentIsEncoded = currentStream?.DeliveryMethod === 'Encode';

    if (targetIndex == null || targetIndex === -1) {
        if (currentIsEncoded) {
            return Object.freeze({
                kind: 'reload-stream',
                subtitleStreamIndex: -1
            });
        }

        return Object.freeze({ kind: 'disable-text-track' });
    }

    if (!targetStream) {
        return Object.freeze({ kind: 'noop' });
    }

    if (targetStream.DeliveryMethod === 'External' && !currentIsEncoded) {
        return Object.freeze({
            kind: 'activate-text-track',
            trackIndex: targetIndex
        });
    }

    return Object.freeze({
        kind: 'reload-stream',
        subtitleStreamIndex: targetIndex
    });
}

/**
 * Map a Jellyfin subtitle fontSize keyword to a CAF TextTrackStyle fontScale multiplier.
 * @param fontSize - Jellyfin fontSize setting.
 * @returns Numeric scale multiplier (defaults to 1).
 */
export function resolveSubtitleFontScale(
    fontSize: string | null | undefined
): number {
    if (!fontSize) {
        return 1;
    }

    return FONT_SCALE_BY_SIZE[fontSize.toLowerCase()] ?? 1;
}

/**
 * Derive a pure TextTrackStyle specification from sender subtitle appearance preferences.
 * @param appearance - Optional Jellyfin subtitle appearance object.
 * @returns Frozen TextTrackStyleSpec.
 */
export function resolveTextTrackStyle(
    appearance?: SubtitleAppearance | null
): TextTrackStyleSpec {
    const dropShadow = appearance?.dropShadow?.toLowerCase() ?? 'dropshadow';
    const edgeType = EDGE_TYPE_BY_SHADOW[dropShadow] ?? 'DROP_SHADOW';
    const backgroundHex = appearance?.textBackground ?? '#00000000';
    const foregroundHex = appearance?.textColor ?? '#FFFFFFFF';

    return Object.freeze({
        backgroundColor:
            backgroundHex.length === 7 ? `${backgroundHex}FF` : backgroundHex,
        edgeColor: '#000000FF',
        edgeType,
        fontFamily: 'sans-serif',
        fontScale: resolveSubtitleFontScale(appearance?.fontSize),
        foregroundColor:
            foregroundHex.length === 7 ? `${foregroundHex}FF` : foregroundHex,
        windowColor: '#00000000',
        windowType: 'NONE'
    });
}
