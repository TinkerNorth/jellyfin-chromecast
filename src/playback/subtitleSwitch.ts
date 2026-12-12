import type { MediaStream } from '@jellyfin/sdk/lib/generated-client';

export type SubtitleSwitchAction =
    | { readonly kind: 'activate-text-track'; readonly trackIndex: number }
    | { readonly kind: 'disable-text-track' }
    | { readonly kind: 'noop' }
    | {
          readonly kind: 'reload-stream';
          readonly subtitleStreamIndex: number;
      };

const HEX_RGB_PATTERN = /^#[0-9a-f]{6}$/i;
const HEX_RGBA_PATTERN = /^#[0-9a-f]{8}$/i;

/**
 * Resolve the immutable action required to switch from the current subtitle stream to a target index.
 * @param currentStream - Currently active subtitle stream, if any.
 * @param targetIndex - Requested subtitle stream index, or -1/null to disable.
 * @param targetStream - Resolved target subtitle stream when enabling subtitles.
 * @returns Frozen SubtitleSwitchAction describing how to apply the change.
 */
export function resolveSubtitleSwitchAction(
    currentStream: MediaStream | undefined,
    targetIndex: number | null,
    targetStream: MediaStream | undefined
): SubtitleSwitchAction {
    const isCurrentlyEncoded = currentStream?.DeliveryMethod === 'Encode';

    if (targetIndex === null || targetIndex === -1) {
        if (isCurrentlyEncoded) {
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

    if (targetStream.DeliveryMethod === 'External' && !isCurrentlyEncoded) {
        return Object.freeze({
            kind: 'activate-text-track',
            trackIndex: targetStream.Index ?? targetIndex
        });
    }

    return Object.freeze({
        kind: 'reload-stream',
        subtitleStreamIndex: targetStream.Index ?? targetIndex
    });
}

/**
 * Normalize a subtitle foreground color to CAF RGBA hex when given a 6-digit hex color.
 * @param color - Color value from sender subtitle appearance settings.
 * @returns Normalized CAF color string, or undefined if not a valid hex color.
 */
export function formatSubtitleColor(color: string): string | undefined {
    const trimmed = color.trim();

    if (HEX_RGBA_PATTERN.test(trimmed)) {
        return trimmed.toUpperCase();
    }

    if (HEX_RGB_PATTERN.test(trimmed)) {
        return `${trimmed.toUpperCase()}FF`;
    }

    return undefined;
}
