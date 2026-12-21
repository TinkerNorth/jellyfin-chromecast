import {
    isRecord,
    readBoolean,
    readFiniteNumber,
    readNonEmptyString
} from '../../domain/guards';
import type { JellyfinItem } from '../../jellyfin/types';
import type { WebSocketLike } from '../../jellyfin/websocket';
import { FakeCastRuntime, mountReceiverDom } from '../../test/fakeCastRuntime';
import { FakeWebSocket } from '../../test/fakeWebSocket';

export interface CapturedCodecCondition {
    readonly Property?: string;
    readonly Value?: string;
}

export interface CapturedCodecProfile {
    readonly Codec?: string;
    readonly Conditions?: readonly CapturedCodecCondition[];
    readonly Type?: string;
}

export interface CapturedDirectPlayProfile {
    readonly AudioCodec?: string;
    readonly Container?: string;
    readonly Type?: string;
    readonly VideoCodec?: string;
}

export interface CapturedSubtitleProfile {
    readonly Format?: string;
    readonly Method?: string;
}

export interface CapturedTranscodingProfile {
    readonly AudioCodec?: string;
    readonly Container?: string;
    readonly Protocol?: string;
    readonly Type?: string;
    readonly VideoCodec?: string;
}

export interface CapturedDeviceProfile {
    readonly CodecProfiles: readonly CapturedCodecProfile[];
    readonly DirectPlayProfiles: readonly CapturedDirectPlayProfile[];
    readonly MaxStreamingBitrate?: number;
    readonly SubtitleProfiles: readonly CapturedSubtitleProfile[];
    readonly TranscodingProfiles: readonly CapturedTranscodingProfile[];
}

export interface CapturedPlaybackInfoRequest {
    readonly AudioStreamIndex?: number;
    readonly DeviceProfile?: CapturedDeviceProfile;
    readonly EnableDirectPlay?: boolean;
    readonly EnableDirectStream?: boolean;
    readonly LiveStreamId?: string;
    readonly MaxStreamingBitrate?: number;
    readonly MediaSourceId?: string;
    readonly StartTimeTicks?: number;
    readonly SubtitleStreamIndex?: number;
}

export interface CapturedCapabilitiesPayload {
    readonly DeviceProfile?: CapturedDeviceProfile;
    readonly PlayableMediaTypes?: readonly string[];
    readonly SupportedCommands?: readonly string[];
}

export interface RecordedFetchCall {
    readonly headers: Record<string, string>;
    readonly keepalive?: boolean | undefined;
    readonly method: string;
    readonly signal?: AbortSignal | null | undefined;
    readonly url: string;
}

export interface ReceiverTestHarness {
    readonly createWebSocket: (url: string) => WebSocketLike;
    readonly now: number;
    readonly recordedCalls: RecordedFetchCall[];
    readonly runtime: FakeCastRuntime;
    readonly sockets: FakeWebSocket[];
}

export const MOVIE_A: JellyfinItem = {
    BackdropImageTags: ['bd-a'],
    Id: 'movie-a',
    ImageTags: { Primary: 'pri-a' },
    MediaType: 'Video',
    Name: 'Movie A',
    RunTimeTicks: 36_000_000_000,
    Type: 'Movie'
};

export const MOVIE_B: JellyfinItem = {
    BackdropImageTags: ['bd-b'],
    Id: 'movie-b',
    ImageTags: { Primary: 'pri-b' },
    MediaType: 'Video',
    Name: 'Movie B',
    RunTimeTicks: 42_000_000_000,
    Type: 'Movie'
};

/**
 * Reset DOM/storage and create a fresh FakeCastRuntime, WebSocket tracker, and recorded-call harness.
 * @returns Initialized ReceiverTestHarness.
 */
export function createReceiverTestHarness(): ReceiverTestHarness {
    localStorage.clear();
    sessionStorage.clear();
    mountReceiverDom(document);

    const runtime = new FakeCastRuntime();

    runtime.autoEmitOnLoad = true;

    const recordedCalls: RecordedFetchCall[] = [];
    const sockets: FakeWebSocket[] = [];
    const createWebSocket = (url: string): WebSocketLike => {
        const socket = new FakeWebSocket(url);

        socket.readyState = 1;
        sockets.push(socket);

        return socket;
    };

    return {
        createWebSocket,
        now: 10_000,
        recordedCalls,
        runtime,
        sockets
    };
}

/**
 * Return the final item of a readonly array safely under ES2021 target.
 * @param items - Input array.
 * @returns Last item or undefined when empty.
 */
export function lastItem<T>(items: readonly T[]): T | undefined {
    return items[items.length - 1];
}

/**
 * Copy string header entries from a RequestInit headers object without type assertions.
 * @param init - Optional fetch RequestInit.
 * @returns Plain header map.
 */
export function readRequestHeaders(init?: RequestInit): Record<string, string> {
    const out: Record<string, string> = {};

    if (!isRecord(init?.headers)) {
        return out;
    }

    for (const [key, value] of Object.entries(init.headers)) {
        if (typeof value === 'string') {
            out[key] = value;
        }
    }

    return out;
}

/**
 * Parse a JSON RequestInit body into a plain string-keyed record without type assertions.
 * @param body - RequestInit body value.
 * @returns Plain record decoded from JSON, or empty record when absent.
 */
export function parseJsonRecord(
    body: BodyInit | null | undefined
): Record<string, unknown> {
    const raw = typeof body === 'string' ? body : '{}';
    const parsed: unknown = JSON.parse(raw);

    if (!isRecord(parsed)) {
        return {};
    }

    const out: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(parsed)) {
        out[key] = value;
    }

    return out;
}

/**
 * Extract an array of string items from an unknown JSON property.
 * @param value - Unknown candidate array.
 * @returns Array of string entries, or undefined when not an array.
 */
function parseStringList(value: unknown): readonly string[] | undefined {
    if (!Array.isArray(value)) {
        return undefined;
    }

    return value.filter((entry): entry is string => typeof entry === 'string');
}

/**
 * Decode an untrusted DeviceProfile JSON node into a typed test snapshot without type assertions.
 * @param value - Unknown candidate DeviceProfile object.
 * @returns CapturedDeviceProfile or undefined when missing.
 */
function parseCapturedDeviceProfile(
    value: unknown
): CapturedDeviceProfile | undefined {
    if (!isRecord(value)) {
        return undefined;
    }

    const rawCodecs = Array.isArray(value['CodecProfiles'])
        ? value['CodecProfiles']
        : [];
    const codecProfiles: CapturedCodecProfile[] = [];

    for (const entry of rawCodecs) {
        if (!isRecord(entry)) {
            continue;
        }

        const rawConditions = Array.isArray(entry['Conditions'])
            ? entry['Conditions']
            : [];
        const conditions: CapturedCodecCondition[] = [];

        for (const cond of rawConditions) {
            if (!isRecord(cond)) {
                continue;
            }

            const prop = readNonEmptyString(cond['Property']);
            const val = readNonEmptyString(cond['Value']);

            conditions.push({
                ...(prop !== undefined ? { Property: prop } : {}),
                ...(val !== undefined ? { Value: val } : {})
            });
        }

        const codec = readNonEmptyString(entry['Codec']);
        const type = readNonEmptyString(entry['Type']);

        codecProfiles.push({
            ...(codec !== undefined ? { Codec: codec } : {}),
            Conditions: conditions,
            ...(type !== undefined ? { Type: type } : {})
        });
    }

    const rawDirect = Array.isArray(value['DirectPlayProfiles'])
        ? value['DirectPlayProfiles']
        : [];
    const directPlayProfiles: CapturedDirectPlayProfile[] = [];

    for (const entry of rawDirect) {
        if (!isRecord(entry)) {
            continue;
        }

        const audioCodec = readNonEmptyString(entry['AudioCodec']);
        const container = readNonEmptyString(entry['Container']);
        const type = readNonEmptyString(entry['Type']);
        const videoCodec = readNonEmptyString(entry['VideoCodec']);

        directPlayProfiles.push({
            ...(audioCodec !== undefined ? { AudioCodec: audioCodec } : {}),
            ...(container !== undefined ? { Container: container } : {}),
            ...(type !== undefined ? { Type: type } : {}),
            ...(videoCodec !== undefined ? { VideoCodec: videoCodec } : {})
        });
    }

    const rawSubs = Array.isArray(value['SubtitleProfiles'])
        ? value['SubtitleProfiles']
        : [];
    const subtitleProfiles: CapturedSubtitleProfile[] = [];

    for (const entry of rawSubs) {
        if (!isRecord(entry)) {
            continue;
        }

        const format = readNonEmptyString(entry['Format']);
        const method = readNonEmptyString(entry['Method']);

        subtitleProfiles.push({
            ...(format !== undefined ? { Format: format } : {}),
            ...(method !== undefined ? { Method: method } : {})
        });
    }

    const rawTrans = Array.isArray(value['TranscodingProfiles'])
        ? value['TranscodingProfiles']
        : [];
    const transcodingProfiles: CapturedTranscodingProfile[] = [];

    for (const entry of rawTrans) {
        if (!isRecord(entry)) {
            continue;
        }

        const audioCodec = readNonEmptyString(entry['AudioCodec']);
        const container = readNonEmptyString(entry['Container']);
        const protocol = readNonEmptyString(entry['Protocol']);
        const type = readNonEmptyString(entry['Type']);
        const videoCodec = readNonEmptyString(entry['VideoCodec']);

        transcodingProfiles.push({
            ...(audioCodec !== undefined ? { AudioCodec: audioCodec } : {}),
            ...(container !== undefined ? { Container: container } : {}),
            ...(protocol !== undefined ? { Protocol: protocol } : {}),
            ...(type !== undefined ? { Type: type } : {}),
            ...(videoCodec !== undefined ? { VideoCodec: videoCodec } : {})
        });
    }

    const maxStreamingBitrate = readFiniteNumber(value['MaxStreamingBitrate']);

    return {
        CodecProfiles: codecProfiles,
        DirectPlayProfiles: directPlayProfiles,
        ...(maxStreamingBitrate !== undefined
            ? { MaxStreamingBitrate: maxStreamingBitrate }
            : {}),
        SubtitleProfiles: subtitleProfiles,
        TranscodingProfiles: transcodingProfiles
    };
}

/**
 * Decode a captured PlaybackInfo POST body without type assertions.
 * @param body - RequestInit body.
 * @returns CapturedPlaybackInfoRequest snapshot.
 */
export function parseCapturedPlaybackInfoRequest(
    body: BodyInit | null | undefined
): CapturedPlaybackInfoRequest {
    const raw = parseJsonRecord(body);
    const audioStreamIndex = readFiniteNumber(raw['AudioStreamIndex']);
    const deviceProfile = parseCapturedDeviceProfile(raw['DeviceProfile']);
    const enableDirectPlay = readBoolean(raw['EnableDirectPlay']);
    const enableDirectStream = readBoolean(raw['EnableDirectStream']);
    const liveStreamId = readNonEmptyString(raw['LiveStreamId']);
    const maxStreamingBitrate = readFiniteNumber(raw['MaxStreamingBitrate']);
    const mediaSourceId = readNonEmptyString(raw['MediaSourceId']);
    const startTimeTicks = readFiniteNumber(raw['StartTimeTicks']);
    const subtitleStreamIndex = readFiniteNumber(raw['SubtitleStreamIndex']);

    return {
        ...(audioStreamIndex !== undefined
            ? { AudioStreamIndex: audioStreamIndex }
            : {}),
        ...(deviceProfile !== undefined
            ? { DeviceProfile: deviceProfile }
            : {}),
        ...(enableDirectPlay !== undefined
            ? { EnableDirectPlay: enableDirectPlay }
            : {}),
        ...(enableDirectStream !== undefined
            ? { EnableDirectStream: enableDirectStream }
            : {}),
        ...(liveStreamId !== undefined ? { LiveStreamId: liveStreamId } : {}),
        ...(maxStreamingBitrate !== undefined
            ? { MaxStreamingBitrate: maxStreamingBitrate }
            : {}),
        ...(mediaSourceId !== undefined
            ? { MediaSourceId: mediaSourceId }
            : {}),
        ...(startTimeTicks !== undefined
            ? { StartTimeTicks: startTimeTicks }
            : {}),
        ...(subtitleStreamIndex !== undefined
            ? { SubtitleStreamIndex: subtitleStreamIndex }
            : {})
    };
}

/**
 * Decode a captured Sessions/Capabilities/Full POST body without type assertions.
 * @param body - RequestInit body.
 * @returns CapturedCapabilitiesPayload snapshot.
 */
export function parseCapturedCapabilitiesPayload(
    body: BodyInit | null | undefined
): CapturedCapabilitiesPayload {
    const raw = parseJsonRecord(body);
    const deviceProfile = parseCapturedDeviceProfile(raw['DeviceProfile']);
    const playableMediaTypes = parseStringList(raw['PlayableMediaTypes']);
    const supportedCommands = parseStringList(raw['SupportedCommands']);

    return {
        ...(deviceProfile !== undefined
            ? { DeviceProfile: deviceProfile }
            : {}),
        ...(playableMediaTypes !== undefined
            ? { PlayableMediaTypes: playableMediaTypes }
            : {}),
        ...(supportedCommands !== undefined
            ? { SupportedCommands: supportedCommands }
            : {})
    };
}

/**
 * Drain queued microtasks and macrotasks.
 * @returns Promise resolving once async handlers settle.
 */
export async function flushAsync(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Create a JSON Fetch Response.
 * @param body - Serializable payload.
 * @returns Fetch Response.
 */
export function jsonOk(body: unknown): Response {
    return new Response(JSON.stringify(body), {
        headers: { 'Content-Type': 'application/json' },
        status: 200
    });
}
