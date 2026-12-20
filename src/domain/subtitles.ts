import { buildServerUrl } from '../jellyfin/client';
import type { MediaStream } from '../jellyfin/types';

export type ClientSubtitleFormat = 'ass' | 'pgs';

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

export interface ClientSubtitleSpec {
    readonly format: ClientSubtitleFormat;
    readonly url: string;
}

export type SubtitleSwitchAction =
    | Readonly<{
          format: ClientSubtitleFormat;
          kind: 'apply-client';
          trackIndex: number;
          url: string;
      }>
    | Readonly<{ kind: 'apply-vtt'; trackIndex: number }>
    | Readonly<{ kind: 'disable' }>
    | Readonly<{ kind: 'noop' }>
    | Readonly<{ kind: 'reload-stream'; targetIndex: number }>;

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
 * Classify a Jellyfin subtitle codec for client-side canvas rendering (PGS bitmap or ASS/SSA vector).
 * @param codec - Optional Jellyfin MediaStream.Codec value.
 * @returns 'pgs' for pgssub, 'ass' for ass/ssa, or null for native/other formats.
 */
export function classifyClientSubtitleFormat(
    codec?: string | null
): ClientSubtitleFormat | null {
    const normalized = codec?.trim().toLowerCase();

    if (
        normalized === 'pgssub' ||
        normalized === 'pgs' ||
        normalized === 'hdmv_pgs_subtitle'
    ) {
        return 'pgs';
    }

    if (normalized === 'ass' || normalized === 'ssa') {
        return 'ass';
    }

    return null;
}

/**
 * Resolve the absolute delivery URL for an external subtitle stream.
 * @param stream - Candidate external subtitle MediaStream.
 * @param serverAddress - Active Jellyfin server base URL.
 * @returns Absolute URL string or null when unavailable.
 */
export function resolveExternalSubtitleUrl(
    stream: MediaStream,
    serverAddress: string
): string | null {
    if (!stream.DeliveryUrl) {
        return null;
    }

    const url = stream.IsExternalUrl
        ? stream.DeliveryUrl
        : buildServerUrl(serverAddress, stream.DeliveryUrl);

    return url || null;
}

/**
 * Resolve a client-rendered subtitle specification when a stream is an external PGS or ASS/SSA track.
 * @param stream - Candidate subtitle MediaStream, if any.
 * @param serverAddress - Active Jellyfin server base URL.
 * @returns Frozen ClientSubtitleSpec or null when not client-rendered.
 */
export function resolveClientSubtitleSpec(
    stream: MediaStream | undefined,
    serverAddress: string
): ClientSubtitleSpec | null {
    if (stream?.DeliveryMethod !== 'External') {
        return null;
    }

    const format = classifyClientSubtitleFormat(stream.Codec);

    if (!format) {
        return null;
    }

    const url = resolveExternalSubtitleUrl(stream, serverAddress);

    if (!url) {
        return null;
    }

    return Object.freeze({
        format,
        url
    });
}

/**
 * Determine whether switching subtitles can happen in-place (VTT or client PGS/ASS) or requires a stream reload.
 * @param currentStream - Active subtitle stream, if any.
 * @param targetIndex - Requested subtitle index, or -1/null to disable.
 * @param targetStream - Target subtitle stream metadata, if found.
 * @param serverAddress - Active Jellyfin server base URL for resolving external subtitle URLs.
 * @returns Frozen SubtitleSwitchAction.
 */
export function resolveSubtitleSwitchAction(
    currentStream: MediaStream | undefined,
    targetIndex: number | null,
    targetStream: MediaStream | undefined,
    serverAddress = ''
): SubtitleSwitchAction {
    const currentIsEncoded = currentStream?.DeliveryMethod === 'Encode';

    if (targetIndex == null || targetIndex === -1) {
        if (currentIsEncoded) {
            return Object.freeze({
                kind: 'reload-stream',
                targetIndex: -1
            });
        }

        return Object.freeze({ kind: 'disable' });
    }

    if (!targetStream) {
        return Object.freeze({ kind: 'noop' });
    }

    if (targetStream.DeliveryMethod === 'Hls' && !currentIsEncoded) {
        return Object.freeze({
            kind: 'apply-vtt',
            trackIndex: targetIndex
        });
    }

    if (targetStream.DeliveryMethod === 'External' && !currentIsEncoded) {
        const clientFormat = classifyClientSubtitleFormat(targetStream.Codec);

        if (clientFormat) {
            const url = resolveExternalSubtitleUrl(targetStream, serverAddress);

            if (url) {
                return Object.freeze({
                    format: clientFormat,
                    kind: 'apply-client',
                    trackIndex: targetIndex,
                    url
                });
            }

            return Object.freeze({
                kind: 'reload-stream',
                targetIndex
            });
        }

        return Object.freeze({
            kind: 'apply-vtt',
            trackIndex: targetIndex
        });
    }

    return Object.freeze({
        kind: 'reload-stream',
        targetIndex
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
