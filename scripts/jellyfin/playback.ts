import assert from 'node:assert/strict';
import {
    probeDeviceCapabilities,
    type CanDisplayTypeFn
} from '../../src/cast/capabilityProbe';
import { buildDeviceProfile } from '../../src/domain/deviceProfile';
import { isRecord } from '../../src/domain/guards';
import {
    buildStreamInfo,
    selectOptimalMediaSource
} from '../../src/domain/mediaSource';
import {
    EMPTY_CAPABILITY_OVERRIDES,
    type CapabilityOverrides
} from '../../src/domain/recovery';
import { parseTranscodingQuery } from '../../src/domain/transcodingQuery';
import { decodePlaybackInfoResponse } from '../../src/jellyfin/decoders';
import { readObject, singleRecord, type Execute, type Library } from './server';

const BITRATE = 40_000_000;

export interface Scenario {
    readonly codec: 'h264' | 'hevc';
    readonly fps: 30 | 60;
    readonly height: number;
    readonly maxWidth: number;
    readonly name: string;
    readonly overrides: Partial<CapabilityOverrides>;
    readonly uhdFps: 30 | 60;
    readonly width: number;
}

/**
 * Model either an Ultra or a display that only accepts 60 fps up to Full HD.
 * @param uhdFps - Maximum frame rate above 1920 by 1080.
 * @returns Cast capability probe predicate.
 */
function createProbe(uhdFps: number): CanDisplayTypeFn {
    return (mime, codec = '', width = 0, height = 0, fps = 0) => {
        if (mime === 'audio/mp4') {
            return codec === 'ec-3' || codec === 'ac-3';
        }

        const maxFps = width > 1920 || height > 1080 ? uhdFps : 60;

        if (
            mime !== 'video/mp4' ||
            width > 3840 ||
            height > 2160 ||
            fps > maxFps
        ) {
            return false;
        }

        // CastOS 90 accepts UHD dimensions even for H.264 Level 4.2.
        const avcLevel = /^avc1\.[0-9a-f]{4}([0-9a-f]{2})$/i.exec(codec)?.[1];
        const hevcLevel = /^hev1\.\d+\.\d+\.L(\d+)\.B0$/i.exec(codec)?.[1];

        return (
            codec === '' ||
            (avcLevel !== undefined && Number.parseInt(avcLevel, 16) <= 42) ||
            (hevcLevel !== undefined && Number.parseInt(hevcLevel, 10) <= 153)
        );
    };
}

/**
 * Exercise the actual probe, capability overrides, device profile, server
 * negotiation and receiver stream selection for the generated movie.
 * @param library - Disposable server and indexed fixture.
 * @param scenario - Expected codec and resolution constraints.
 * @returns Selected master playlist URL.
 */
function negotiate(library: Library, scenario: Scenario): URL {
    const capabilities = probeDeviceCapabilities(createProbe(scenario.uhdFps), {
        displaySupported: true,
        dvSupported: false,
        hdrSupported: true
    });
    const bytes = library.request(
        new URL(`/Items/${library.itemId}/PlaybackInfo`, library.origin),
        {
            DeviceProfile: buildDeviceProfile(capabilities, BITRATE, {
                ...EMPTY_CAPABILITY_OVERRIDES,
                ...scenario.overrides
            }),
            MaxStreamingBitrate: BITRATE,
            StartTimeTicks: 0
        }
    );
    const response = decodePlaybackInfoResponse(readObject(bytes));
    const source = selectOptimalMediaSource(response.MediaSources ?? []);

    assert(source !== null, 'No playable source');

    const stream = buildStreamInfo(
        { Id: library.itemId, Type: 'Movie' },
        source,
        0,
        library.origin,
        ''
    );
    const query = parseTranscodingQuery(stream.url);

    assert.equal(stream.hlsSegmentFormat, 'FMP4');
    assert.equal(query.segmentContainer, 'mp4');
    assert.deepEqual(query.videoCodecs, [scenario.codec]);
    assert.equal(query.maxWidth, scenario.maxWidth);
    assert.equal(query.maxHeight, scenario.height);
    assert.equal(query.params.get('maxframerate'), String(scenario.fps));

    return new URL(stream.url);
}

/**
 * Resolve a generated playlist reference without echoing any URL credentials.
 * @param uri - Relative URI from the playlist.
 * @param parent - Parent playlist URL.
 * @returns Resolved URI.
 */
function resolveUri(uri: string | undefined, parent: URL): URL {
    assert(uri !== undefined && uri.length > 0, 'Missing HLS reference');

    return new URL(uri, parent);
}

/**
 * Verify the advertised HLS variant and decode its first media segment
 * together with its initialization segment, independently of the manifest.
 * @param library - Disposable server and indexed fixture.
 * @param execute - Command runner in the disposable server.
 * @param scenario - Expected codec and resolution constraints.
 */
export function verifyPlayback(
    library: Library,
    execute: Execute,
    scenario: Scenario
): void {
    const masterUrl = negotiate(library, scenario);
    const master = library.request(masterUrl).toString().trim().split(/\r?\n/);
    const variant = master.findIndex((line) =>
        line.startsWith('#EXT-X-STREAM-INF:')
    );
    const info = master[variant] ?? '';

    assert.equal(master[0], '#EXTM3U');
    assert(variant > 0, 'Missing HLS variant');
    assert.match(
        info,
        scenario.codec === 'hevc' ? /CODECS="(?:hev1|hvc1)\./ : /CODECS="avc1\./
    );
    assert.match(
        info,
        new RegExp(`RESOLUTION=${scenario.width}x${scenario.height}(?:,|$)`)
    );
    assert.match(
        info,
        new RegExp(`FRAME-RATE=${scenario.fps}(?:[.]0+)?(?:,|$)`)
    );

    const playlistUrl = resolveUri(master[variant + 1], masterUrl);
    const playlist = library
        .request(playlistUrl)
        .toString()
        .trim()
        .split(/\r?\n/);
    const init = playlist.find((line) => line.startsWith('#EXT-X-MAP:'));
    const initUrl = resolveUri(
        /URI="([^"]+)"/.exec(init ?? '')?.[1],
        playlistUrl
    );
    const segmentUrl = resolveUri(
        playlist.find((line) => !line.startsWith('#')),
        playlistUrl
    );
    const fragment = Buffer.concat([
        library.request(initUrl),
        library.request(segmentUrl)
    ]);
    const decoded = readObject(
        execute(
            [
                '/usr/lib/jellyfin-ffmpeg/ffprobe',
                '-v',
                'error',
                '-select_streams',
                'v:0',
                '-count_frames',
                '-show_entries',
                'stream=codec_name,width,height,nb_read_frames,r_frame_rate:frame=best_effort_timestamp_time',
                '-of',
                'json',
                'pipe:0'
            ],
            fragment
        )
    );
    const video = singleRecord(decoded['streams']);

    assert.equal(video['codec_name'], scenario.codec);
    assert.equal(video['width'], scenario.width);
    assert.equal(video['height'], scenario.height);
    assert.equal(video['r_frame_rate'], `${scenario.fps}/1`);

    const frames = decoded['frames'];

    assert(
        Array.isArray(frames) && frames.length > 1,
        'Missing decoded frames'
    );
    assert.equal(Number(video['nb_read_frames']), frames.length);

    const timestamps = frames.map((frame: unknown) => {
        assert(isRecord(frame));

        return Number(frame['best_effort_timestamp_time']);
    });
    const start = timestamps[0];

    assert(start !== undefined);

    for (const [index, timestamp] of timestamps.entries()) {
        // Matroska timestamps round to milliseconds before the HLS remux.
        const drift = Math.abs(timestamp - start - index / scenario.fps);

        assert(drift < 0.002, `Unexpected cadence at frame ${index}`);
    }
}
