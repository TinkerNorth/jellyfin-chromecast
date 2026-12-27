import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { isRecord, readNonEmptyString } from '../../src/domain/guards';

export type Execute = (
    args: readonly string[],
    input?: string | Buffer
) => Buffer;
export type Request = (url: URL, body?: object) => Buffer;

export interface Library {
    readonly itemId: string;
    readonly origin: string;
    readonly request: Request;
}

const CLIENT =
    'MediaBrowser Client="Cast Contract", Device="Ultra", DeviceId="cast-contract", Version="1.0"';
const MEDIA = '/media';
const ORIGIN = 'http://127.0.0.1:8096';

/**
 * Run HTTP requests inside the isolated server. Keep ephemeral credentials off
 * process command lines, refuse redirects and never follow foreign HLS URIs.
 * @param execute - Command runner in the disposable server.
 * @param token - Temporary startup user's token.
 * @returns Local HTTP client.
 */
function createRequest(execute: Execute, token?: string): Request {
    const auth = token === undefined ? CLIENT : `${CLIENT}, Token="${token}"`;

    return (url, body): Buffer => {
        assert(
            url.origin === ORIGIN && url.username === '' && url.password === '',
            'Non-local URL'
        );

        const config = [
            `url = ${JSON.stringify(url.href)}`,
            `header = ${JSON.stringify(`Authorization: ${auth}`)}`,
            'header = "Content-Type: application/json"',
            ...(body === undefined
                ? []
                : [`data = ${JSON.stringify(JSON.stringify(body))}`])
        ];

        return execute(
            ['curl', '-q', '-fsS', '--max-time', '60', '--config', '-'],
            config.join('\n')
        );
    };
}

/**
 * Read an object from an API response.
 * @param data - Response bytes.
 * @returns Validated record.
 */
export function readObject(data: Buffer): Readonly<Record<string, unknown>> {
    const result: unknown = JSON.parse(data.toString());

    assert(isRecord(result), 'Expected a JSON object');

    return result;
}

/**
 * Require exactly one JSON object in an array.
 * @param value - API or probe array.
 * @returns The single record.
 */
export function singleRecord(
    value: unknown
): Readonly<Record<string, unknown>> {
    assert(
        Array.isArray(value) && value.length === 1 && isRecord(value[0]),
        'Expected one entry'
    );

    return value[0];
}

/**
 * Wait for a fresh server to finish database migrations.
 * @param request - Unauthenticated request function.
 */
async function waitForStartup(request: Request): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
        let status: Readonly<Record<string, unknown>>;

        try {
            status = readObject(
                request(new URL('/System/Info/Public', ORIGIN))
            );
        } catch {
            await delay(500);
            continue;
        }

        if (status['Version'] !== undefined) {
            assert.equal(status['Version'], '12.4.0');
            assert.equal(status['StartupWizardCompleted'], false);

            return;
        }

        await delay(500);
    }

    throw new Error('Jellyfin did not finish starting');
}

/**
 * Generate a short software-encoded UHD Matroska clip so the receiver must
 * negotiate HLS even when the server can copy both tracks.
 * @param execute - Command runner in the disposable server.
 */
function generateMovie(execute: Execute): void {
    execute([
        '/usr/lib/jellyfin-ffmpeg/ffmpeg',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=3840x2160:rate=60:duration=0.6',
        '-f',
        'lavfi',
        '-i',
        'anullsrc=r=48000:cl=stereo:d=0.6',
        '-c:v',
        'libx265',
        '-preset',
        'ultrafast',
        '-crf',
        '35',
        '-x265-params',
        'pools=2:frame-threads=1:keyint=60:min-keyint=60:scenecut=0:log-level=error',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        `${MEDIA}/Contract (2025).mkv`
    ]);
}

/**
 * Wait for the synthetic film to be indexed with a probed video stream.
 * @param request - Authenticated server request.
 * @returns Library identifier of the generated UHD film.
 */
async function waitForMovie(request: Request): Promise<string> {
    const url = new URL(
        '/Items?Recursive=true&IncludeItemTypes=Movie&Fields=MediaStreams',
        ORIGIN
    );

    for (let attempt = 0; attempt < 100; attempt += 1) {
        const items = readObject(request(url))['Items'];

        if (Array.isArray(items) && items.length > 0) {
            const movie = singleRecord(items);
            const streams = movie['MediaStreams'];
            const id = readNonEmptyString(movie['Id']);

            if (
                id !== undefined &&
                Array.isArray(streams) &&
                streams.length > 0
            ) {
                const video = singleRecord(
                    streams.filter(
                        (entry: unknown) =>
                            isRecord(entry) && entry['Type'] === 'Video'
                    )
                );

                assert.equal(video['Codec'], 'hevc');
                assert.equal(video['AverageFrameRate'], 60);
                assert.equal(video['Width'], 3840);
                assert.equal(video['Height'], 2160);

                return id;
            }
        }

        // Completing the startup wizard may have started an empty scan before
        // the library existed. Jellyfin coalesces overlapping scan requests.
        if (attempt === 10) {
            request(new URL('/Library/Refresh', ORIGIN), {});
        }

        await delay(500);
    }

    throw new Error('Jellyfin did not index the UHD fixture');
}

/**
 * Complete the public startup wizard in a fresh isolated server and scan only
 * the generated fixture.
 * @param execute - Command runner in the disposable server.
 * @returns Authenticated client and film identifier.
 */
export async function createLibrary(execute: Execute): Promise<Library> {
    const startup = createRequest(execute);
    const username = 'contract';
    const password = randomUUID();

    generateMovie(execute);
    await waitForStartup(startup);
    startup(new URL('/Startup/Configuration', ORIGIN), {
        MetadataCountryCode: 'US',
        PreferredMetadataLanguage: 'en',
        ServerName: 'Cast contract',
        UICulture: 'en-US'
    });
    startup(new URL('/Startup/User', ORIGIN));
    startup(new URL('/Startup/User', ORIGIN), {
        Name: username,
        Password: password
    });
    startup(new URL('/Startup/RemoteAccess', ORIGIN), {
        EnableRemoteAccess: false
    });
    startup(new URL('/Startup/Complete', ORIGIN), {});

    const login = readObject(
        startup(new URL('/Users/AuthenticateByName', ORIGIN), {
            Pw: password,
            Username: username
        })
    );
    const token = readNonEmptyString(login['AccessToken']);

    assert(token !== undefined, 'Missing temporary login token');

    const request = createRequest(execute, token);

    request(
        new URL(
            '/Library/VirtualFolders?name=Contract&collectionType=movies&refreshLibrary=true',
            ORIGIN
        ),
        {
            LibraryOptions: {
                EnableRealtimeMonitor: false,
                PathInfos: [{ Path: MEDIA }]
            }
        }
    );

    return { itemId: await waitForMovie(request), origin: ORIGIN, request };
}
