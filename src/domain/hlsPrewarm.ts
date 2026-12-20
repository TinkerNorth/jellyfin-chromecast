import type { PlayMethod } from '../jellyfin/types';

export const MIN_HLS_PREWARM_START_SEC = 12;

export interface HlsPrewarmLoadSpec {
    readonly contentId: string;
    readonly currentTime?: number;
    readonly customData: Readonly<{
        readonly playMethod: PlayMethod;
    }>;
    readonly hlsSegmentFormat: 'FMP4' | 'TS' | null;
    readonly streamType: 'BUFFERED' | 'LIVE';
}

interface HlsPlaylistSegment {
    readonly duration: number;
    readonly startSec: number;
    readonly uri: string;
}

/**
 * Check whether a parsed URL protocol is HTTP or HTTPS.
 * @param protocol - Parsed URL protocol string including trailing colon.
 * @returns True only for 'http:' or 'https:'.
 */
function isHttpProtocol(protocol: string): boolean {
    return protocol === 'http:' || protocol === 'https:';
}

/**
 * Resolve a relative or absolute HLS URI against its playlist URL while enforcing same-origin HTTP(S).
 * @param candidateUri - Relative or absolute URI extracted from an HLS playlist.
 * @param baseUrl - Base master or media playlist URL.
 * @returns Resolved same-origin HTTP(S) URL string, or null when invalid or cross-origin.
 */
function resolveSameOriginHlsUrl(
    candidateUri: string,
    baseUrl: string
): string | null {
    let base: URL;
    let parsed: URL;

    try {
        base = new URL(baseUrl);
        parsed = new URL(candidateUri, base);
    } catch {
        return null;
    }

    if (
        !isHttpProtocol(base.protocol) ||
        !isHttpProtocol(parsed.protocol) ||
        parsed.username.length > 0 ||
        parsed.password.length > 0 ||
        parsed.origin !== base.origin
    ) {
        return null;
    }

    return parsed.href;
}

/**
 * Determine whether a MediaLoadSpec qualifies for fMP4 HLS resume pre-warming.
 * Below MIN_HLS_PREWARM_START_SEC, segment 0 falls within Jellyfin's transcoding gap threshold
 * and does not trigger an FFmpeg restart.
 * @param loadSpec - Media load specification (structurally compatible with MediaLoadSpec).
 * @returns True only for buffered fMP4 HLS transcodes resuming at >= MIN_HLS_PREWARM_START_SEC with a non-empty URL.
 */
export function shouldPrewarmHlsResume(loadSpec: HlsPrewarmLoadSpec): boolean {
    return (
        loadSpec.customData.playMethod === 'Transcode' &&
        loadSpec.hlsSegmentFormat === 'FMP4' &&
        loadSpec.streamType === 'BUFFERED' &&
        loadSpec.currentTime !== undefined &&
        Number.isFinite(loadSpec.currentTime) &&
        loadSpec.currentTime >= MIN_HLS_PREWARM_START_SEC &&
        loadSpec.contentId.trim().length > 0
    );
}

/**
 * Extract and resolve the first #EXT-X-STREAM-INF variant playlist URL from an HLS master playlist.
 * Enforces same-origin HTTP(S) resolution without embedded credentials and returns null for direct media playlists.
 * @param masterPlaylist - Raw HLS master playlist text.
 * @param masterUrl - Absolute URL of the master playlist.
 * @returns Resolved same-origin HTTP(S) variant playlist URL, or null when absent, invalid, credentialed, or cross-origin.
 */
export function extractHlsVariantUrl(
    masterPlaylist: string,
    masterUrl: string
): string | null {
    const lines = masterPlaylist.split(/\r?\n/);
    let expectVariantUri = false;

    for (const rawLine of lines) {
        const line = rawLine.trim();

        if (!line) {
            continue;
        }

        if (line.startsWith('#')) {
            if (line.startsWith('#EXT-X-STREAM-INF:')) {
                expectVariantUri = true;
            }

            continue;
        }

        if (!expectVariantUri) {
            continue;
        }

        return resolveSameOriginHlsUrl(line, masterUrl);
    }

    return null;
}

/**
 * Select the pre-warm target segment URL (one segment before the resume segment) from an fMP4 HLS media playlist.
 * Requires an #EXT-X-MAP init segment header and a target index > 0 so only fMP4 resume starts that would
 * otherwise trigger Jellyfin's segment-0 FFmpeg double-transcode are pre-warmed.
 * @param mediaPlaylist - Raw HLS media playlist text.
 * @param playlistUrl - Absolute URL of the media playlist.
 * @param startPositionSec - Requested resume position in seconds.
 * @returns Resolved same-origin HTTP(S) segment URL, or null when ineligible, missing init map, or invalid.
 */
export function selectHlsResumePrewarmSegment(
    mediaPlaylist: string,
    playlistUrl: string,
    startPositionSec: number
): string | null {
    if (
        !Number.isFinite(startPositionSec) ||
        startPositionSec < MIN_HLS_PREWARM_START_SEC
    ) {
        return null;
    }

    const lines = mediaPlaylist.split(/\r?\n/);
    const segments: HlsPlaylistSegment[] = [];
    let elapsedSec = 0;
    let hasInitMap = false;
    let pendingDuration: number | null = null;

    for (const rawLine of lines) {
        const line = rawLine.trim();

        if (!line) {
            continue;
        }

        if (line.startsWith('#')) {
            if (line.startsWith('#EXT-X-MAP:')) {
                hasInitMap = true;
            } else if (line.startsWith('#EXTINF:')) {
                const parsed = Number.parseFloat(line.slice('#EXTINF:'.length));

                pendingDuration =
                    Number.isFinite(parsed) && parsed > 0 ? parsed : null;
            }

            continue;
        }

        if (pendingDuration !== null) {
            segments.push({
                duration: pendingDuration,
                startSec: elapsedSec,
                uri: line
            });
            elapsedSec += pendingDuration;
            pendingDuration = null;
        }
    }

    if (!hasInitMap || segments.length === 0) {
        return null;
    }

    let exactIndex = segments.length - 1;

    for (const [index, segment] of segments.entries()) {
        if (startPositionSec < segment.startSec + segment.duration) {
            exactIndex = index;
            break;
        }
    }

    const targetIndex = Math.max(0, exactIndex - 1);
    const targetSegment = targetIndex > 0 ? segments[targetIndex] : undefined;

    if (!targetSegment) {
        return null;
    }

    return resolveSameOriginHlsUrl(targetSegment.uri, playlistUrl);
}
