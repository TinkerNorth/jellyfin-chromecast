import type { ItemsQuery, MediaAttachment } from '../domain/jellyfinTypes';
import { buildServerUrl } from '../domain/serverUrl';
import { resolveResourceUrl } from './transport';

const DEFAULT_REQUIRED_FIELDS = [
    'MediaSources',
    'Chapters',
    'Trickplay'
] as const;
const FONT_CODECS = new Set(['otf', 'ttc', 'ttf', 'woff', 'woff2']);
const FONT_EXTENSION_RE = /\.(?:otf|ttc|ttf|woff2?)$/i;
const FONT_MIME_RE = /font|truetype|opentype/i;

type ItemsQueryArrayKey =
    | 'artistIds'
    | 'filters'
    | 'genres'
    | 'ids'
    | 'imageTypes'
    | 'includeItemTypes'
    | 'mediaTypes'
    | 'sortBy';

const ITEMS_QUERY_ARRAY_FIELDS: readonly (readonly [
    string,
    ItemsQueryArrayKey
])[] = Object.freeze([
    ['ArtistIds', 'artistIds'],
    ['Filters', 'filters'],
    ['Genres', 'genres'],
    ['Ids', 'ids'],
    ['ImageTypes', 'imageTypes'],
    ['IncludeItemTypes', 'includeItemTypes'],
    ['MediaTypes', 'mediaTypes'],
    ['SortBy', 'sortBy']
]);

/**
 * Determine whether a Jellyfin MediaAttachment represents an embedded subtitle font.
 * @param attachment - Jellyfin MediaAttachment metadata.
 * @returns True when MimeType, Codec, or FileName indicates a supported font file.
 */
export function isFontAttachment(attachment: MediaAttachment): boolean {
    const mime = attachment.MimeType?.trim();

    if (mime !== undefined && mime.length > 0 && FONT_MIME_RE.test(mime)) {
        return true;
    }

    const codec = attachment.Codec?.trim().toLowerCase();

    if (codec !== undefined && codec.length > 0 && FONT_CODECS.has(codec)) {
        return true;
    }

    const fileName = attachment.FileName?.trim();

    return (
        fileName !== undefined &&
        fileName.length > 0 &&
        FONT_EXTENSION_RE.test(fileName)
    );
}

/**
 * Resolve the download URL for a Jellyfin MediaAttachment.
 * @param serverAddress - Jellyfin server base URL.
 * @param itemId - Jellyfin item identifier.
 * @param mediaSourceId - Jellyfin media source identifier.
 * @param attachment - Jellyfin MediaAttachment metadata.
 * @returns Resolved attachment URL, or empty string when insufficient metadata is provided.
 */
export function resolveAttachmentUrl(
    serverAddress: string,
    itemId: string,
    mediaSourceId: string,
    attachment: MediaAttachment
): string {
    const deliveryUrl = attachment.DeliveryUrl?.trim();

    if (deliveryUrl !== undefined && deliveryUrl.length > 0) {
        return resolveResourceUrl(serverAddress, deliveryUrl);
    }

    if (
        itemId.length > 0 &&
        mediaSourceId.length > 0 &&
        attachment.Index !== undefined
    ) {
        return buildServerUrl(
            serverAddress,
            `Videos/${encodeURIComponent(itemId)}/${encodeURIComponent(mediaSourceId)}/Attachments/${attachment.Index}`
        );
    }

    return '';
}

/**
 * Serialize an ItemsQuery into URLSearchParams for Jellyfin's /Items endpoint.
 * @param query - Strongly typed items query.
 * @returns Populated URLSearchParams instance.
 */
export function buildItemsQueryParams(query: ItemsQuery): URLSearchParams {
    const params = new URLSearchParams();
    const fields = query.fields ?? DEFAULT_REQUIRED_FIELDS;
    const excludeLocationTypes = query.excludeLocationTypes ?? ['Virtual'];

    params.set('ExcludeLocationTypes', excludeLocationTypes.join(','));
    params.set('Fields', fields.join(','));
    params.set('Limit', String(query.limit ?? 100));

    for (const [paramName, fieldKey] of ITEMS_QUERY_ARRAY_FIELDS) {
        const values = query[fieldKey];

        if (values !== undefined && values.length > 0) {
            params.set(paramName, values.join(','));
        }
    }

    if (
        query.maxOfficialRating !== undefined &&
        query.maxOfficialRating.length > 0
    ) {
        params.set('MaxOfficialRating', query.maxOfficialRating);
    }

    if (query.parentId !== undefined && query.parentId.length > 0) {
        params.set('ParentId', query.parentId);
    }

    if (query.recursive !== undefined) {
        params.set('Recursive', String(query.recursive));
    }

    return params;
}
