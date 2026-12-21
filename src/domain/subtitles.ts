import type { MediaStream } from './jellyfinTypes';
import { buildServerUrl } from './serverUrl';

export type ClientSubtitleFormat = 'ass' | 'pgs' | 'vtt';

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

export type VttRenderStyle = Readonly<{
    backgroundColor: string;
    edgeColor: string;
    edgeType: SubtitleEdgeType;
    fontFamily: string;
    fontScale: number;
    foregroundColor: string;
    verticalOffsetPct: number;
}>;

export type SubtitleStyleOverridePrefs = Readonly<{
    subtitleBgOpacity: number;
    subtitleEdgeStyle: string;
    subtitleFontSize: string;
    subtitleHdrDimming: boolean;
    subtitleOverrideMode: 'follow' | 'override';
    subtitleTextColor: string;
    subtitleVerticalOffset: number;
}>;

export interface ClientSubtitleSpec {
    readonly format: ClientSubtitleFormat;
    readonly url: string;
}

export type ClientSubtitleSpecOptions = Readonly<{
    allowAss?: boolean;
    allowPgs?: boolean;
    allowVtt?: boolean;
}>;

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

const HDR_SUBTITLE_DIM_FACTOR = 0.72;
const HEX_COLOR_PATTERN =
    /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})?$/;
const EMPTY_APPEARANCE: SubtitleAppearance = Object.freeze({});

const CLIENT_SUBTITLE_FORMAT_BY_CODEC: ReadonlyMap<
    string,
    ClientSubtitleFormat
> = new Map<string, ClientSubtitleFormat>([
    ['ass', 'ass'],
    ['hdmv_pgs_subtitle', 'pgs'],
    ['mov_text', 'vtt'],
    ['pgs', 'pgs'],
    ['pgssub', 'pgs'],
    ['srt', 'vtt'],
    ['ssa', 'ass'],
    ['sub', 'vtt'],
    ['subrip', 'vtt'],
    ['text', 'vtt'],
    ['vtt', 'vtt'],
    ['webvtt', 'vtt']
]);

const FONT_SCALE_BY_SIZE: ReadonlyMap<string, number> = new Map<string, number>(
    [
        ['extralarge', 1.4],
        ['large', 1.2],
        ['small', 0.9],
        ['smaller', 0.75]
    ]
);

const EDGE_TYPE_BY_SHADOW: ReadonlyMap<string, SubtitleEdgeType> = new Map<
    string,
    SubtitleEdgeType
>([
    ['depressed', 'DEPRESSED'],
    ['dropshadow', 'DROP_SHADOW'],
    ['none', 'NONE'],
    ['raised', 'RAISED'],
    ['uniform', 'OUTLINE']
]);

/**
 * Append opaque alpha ('FF') to 6-digit `#RRGGBB` hex colors while preserving `#RRGGBBAA` and non-hex color strings.
 * @param color - Candidate CSS or hex color string.
 * @returns Normalized CAF `#RRGGBBAA` hex color or original non-hex color string.
 */
function normalizeTrackHexColor(color: string): string {
    return color.startsWith('#') && color.length === 7 ? `${color}FF` : color;
}

/**
 * Classify a Jellyfin subtitle codec for client-side canvas rendering (PGS bitmap, ASS/SSA vector, or WebVTT/SRT text).
 * @param codec - Optional Jellyfin MediaStream.Codec value.
 * @returns 'pgs' for pgssub, 'ass' for ass/ssa, 'vtt' for WebVTT/SRT/text formats, or null for unsupported codecs.
 */
export function classifyClientSubtitleFormat(
    codec?: string | null
): ClientSubtitleFormat | null {
    const normalized = codec?.trim().toLowerCase() ?? '';

    if (normalized.length === 0) {
        return null;
    }

    return CLIENT_SUBTITLE_FORMAT_BY_CODEC.get(normalized) ?? null;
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
    const deliveryUrl = stream.DeliveryUrl;

    if (
        deliveryUrl === null ||
        deliveryUrl === undefined ||
        deliveryUrl.length === 0
    ) {
        return null;
    }

    const url =
        stream.IsExternalUrl === true
            ? deliveryUrl
            : buildServerUrl(serverAddress, deliveryUrl);

    return url.length > 0 ? url : null;
}

/**
 * Resolve a client-rendered subtitle specification when a stream is an external PGS, ASS/SSA, or WebVTT/SRT track.
 * Respects optional allowAss, allowPgs, and allowVtt gates so disabled formats cleanly fall back to server rendering.
 * @param stream - Candidate subtitle MediaStream, if any.
 * @param serverAddress - Active Jellyfin server base URL.
 * @param options - Optional feature toggles for ASS, PGS, and VTT client rendering (all default to true).
 * @returns Frozen ClientSubtitleSpec or null when not client-rendered.
 */
export function resolveClientSubtitleSpec(
    stream: MediaStream | undefined,
    serverAddress: string,
    options?: ClientSubtitleSpecOptions
): ClientSubtitleSpec | null {
    if (stream?.DeliveryMethod !== 'External') {
        return null;
    }

    const format = classifyClientSubtitleFormat(stream.Codec);

    if (format === null) {
        return null;
    }

    if (format === 'ass' && options?.allowAss === false) {
        return null;
    }

    if (format === 'pgs' && options?.allowPgs === false) {
        return null;
    }

    if (format === 'vtt' && options?.allowVtt === false) {
        return null;
    }

    const url = resolveExternalSubtitleUrl(stream, serverAddress);

    if (url === null) {
        return null;
    }

    return Object.freeze({
        format,
        url
    });
}

/**
 * Determine whether switching subtitles can happen in-place (VTT or client PGS/ASS/VTT) or requires a stream reload.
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

    if (targetIndex === null || targetIndex === -1) {
        if (currentIsEncoded) {
            return Object.freeze({
                kind: 'reload-stream',
                targetIndex: -1
            });
        }

        return Object.freeze({ kind: 'disable' });
    }

    if (targetStream === undefined) {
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

        if (clientFormat !== null) {
            const url = resolveExternalSubtitleUrl(targetStream, serverAddress);

            if (url !== null) {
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
    if (fontSize === null || fontSize === undefined || fontSize.length === 0) {
        return 1;
    }

    return FONT_SCALE_BY_SIZE.get(fontSize.toLowerCase()) ?? 1;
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
    const edgeType = EDGE_TYPE_BY_SHADOW.get(dropShadow) ?? 'DROP_SHADOW';
    const backgroundHex = appearance?.textBackground ?? '#00000000';
    const foregroundHex = appearance?.textColor ?? '#FFFFFFFF';

    return Object.freeze({
        backgroundColor: normalizeTrackHexColor(backgroundHex),
        edgeColor: '#000000FF',
        edgeType,
        fontFamily: 'sans-serif',
        fontScale: resolveSubtitleFontScale(appearance?.fontSize),
        foregroundColor: normalizeTrackHexColor(foregroundHex),
        windowColor: '#00000000',
        windowType: 'NONE'
    });
}

/**
 * Scale a hex RGB channel down by the HDR subtitle dimming factor and format as uppercase 2-digit hex.
 * @param hexByte - Two-character hexadecimal color channel.
 * @returns Dimmed uppercase 2-character hexadecimal string.
 */
function dimHexChannel(hexByte: string): string {
    return Math.round(parseInt(hexByte, 16) * HDR_SUBTITLE_DIM_FACTOR)
        .toString(16)
        .padStart(2, '0')
        .toUpperCase();
}

/**
 * Dim subtitle foreground hex colors during HDR playback to prevent searing peak-nit white text.
 * Preserves alpha channel on #RRGGBBAA inputs and passes non-hex color strings through safely.
 * @param hexColor - Subtitle color string (#RRGGBB, #RRGGBBAA, or arbitrary CSS color).
 * @param isHdr - Whether the active video stream is HDR (HDR10 / HLG / Dolby Vision).
 * @param dimmingEnabled - Whether HDR subtitle dimming is enabled in receiver preferences.
 * @returns Dimmed hex color when isHdr && dimmingEnabled, otherwise hexColor unchanged.
 */
export function applyHdrSubtitleDimming(
    hexColor: string,
    isHdr: boolean,
    dimmingEnabled: boolean
): string {
    if (!isHdr || !dimmingEnabled) {
        return hexColor;
    }

    const match = HEX_COLOR_PATTERN.exec(hexColor.trim());

    if (match === null) {
        return hexColor;
    }

    const red = dimHexChannel(String(match[1]));
    const green = dimHexChannel(String(match[2]));
    const blue = dimHexChannel(String(match[3]));
    const alpha = match[4] !== undefined ? match[4].toUpperCase() : '';

    return `#${red}${green}${blue}${alpha}`;
}

/**
 * Resolve effective subtitle appearance by either following sender styling or applying local TV override preferences.
 * @param sender - Optional subtitle appearance sent by the Jellyfin sender client.
 * @param prefs - Local receiver subtitle style override preferences.
 * @returns Effective SubtitleAppearance object.
 */
export function resolveEffectiveSubtitleAppearance(
    sender: SubtitleAppearance | null | undefined,
    prefs: SubtitleStyleOverridePrefs
): SubtitleAppearance {
    if (prefs.subtitleOverrideMode === 'follow') {
        return sender ?? EMPTY_APPEARANCE;
    }

    const clampedOpacity = Number.isFinite(prefs.subtitleBgOpacity)
        ? Math.max(0, Math.min(100, prefs.subtitleBgOpacity))
        : 0;
    const alphaHex = Math.round((clampedOpacity / 100) * 255)
        .toString(16)
        .padStart(2, '0')
        .toUpperCase();

    return Object.freeze({
        dropShadow: prefs.subtitleEdgeStyle,
        fontSize: prefs.subtitleFontSize,
        textBackground: `#000000${alphaHex}`,
        textColor: prefs.subtitleTextColor,
        verticalPosition: sender?.verticalPosition ?? null
    });
}

/**
 * Derive a canvas VTT render style from effective subtitle appearance, optional HDR dimming, and vertical offset.
 * @param appearance - Optional effective subtitle appearance object.
 * @param options - Optional HDR dimming flags and vertical offset percentage (clamped to [-10, 10]).
 * @returns Frozen VttRenderStyle for CanvasSubtitleRenderer.
 */
export function resolveVttRenderStyle(
    appearance?: SubtitleAppearance | null,
    options?: Readonly<{
        hdrDimming?: boolean;
        isHdr?: boolean;
        verticalOffsetPct?: number;
    }>
): VttRenderStyle {
    const base = resolveTextTrackStyle(appearance);
    const isHdr = options?.isHdr ?? false;
    const hdrDimming = options?.hdrDimming ?? false;
    const rawOffset = options?.verticalOffsetPct ?? 0;
    const verticalOffsetPct = Number.isFinite(rawOffset)
        ? Math.max(-10, Math.min(10, rawOffset))
        : 0;

    return Object.freeze({
        backgroundColor: base.backgroundColor,
        edgeColor: base.edgeColor,
        edgeType: base.edgeType,
        fontFamily: base.fontFamily,
        fontScale: base.fontScale,
        foregroundColor: applyHdrSubtitleDimming(
            base.foregroundColor,
            isHdr,
            hdrDimming
        ),
        verticalOffsetPct
    });
}
