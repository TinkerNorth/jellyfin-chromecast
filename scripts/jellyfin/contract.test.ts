import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { beforeAll, test } from 'vitest';
import { verifyPlayback, type Scenario } from './playback';
import { createLibrary, type Execute, type Library } from './server';

const container = process.env['JELLYFIN_CONTRACT_CONTAINER'];

assert(
    container !== undefined && /^[0-9a-f]{64}$/.test(container),
    'Run sh scripts/jellyfin-contract.sh'
);

const execute: Execute = (args, input) => {
    const result = spawnSync('docker', ['exec', '-i', container, ...args], {
        input,
        maxBuffer: 32 * 1024 * 1024,
        timeout: 90_000
    });

    assert.equal(
        result.status,
        0,
        `${args[0] ?? 'Container command'} failed: ${result.stderr.toString()}`
    );

    return result.stdout;
};

const scenarios: readonly Scenario[] = [
    {
        codec: 'hevc',
        fps: 60,
        height: 2160,
        maxWidth: 3840,
        name: 'Auto preserves 4K HEVC',
        overrides: {},
        uhdFps: 60,
        width: 3840
    },
    {
        codec: 'hevc',
        fps: 60,
        height: 1080,
        maxWidth: 1920,
        name: 'explicit 1080p cap scales HEVC',
        overrides: { maxResolutionCap: '1080p' },
        uhdFps: 60,
        width: 1920
    },
    {
        codec: 'h264',
        fps: 60,
        height: 1080,
        maxWidth: 1998,
        name: 'H.264 fallback stays within Level 4.2',
        overrides: { disableHevc: true },
        uhdFps: 60,
        width: 1920
    },
    {
        codec: 'hevc',
        fps: 30,
        height: 2160,
        maxWidth: 3840,
        name: '4K30 and 1080p60 receiver limits UHD playback to 30 fps',
        overrides: {},
        uhdFps: 30,
        width: 3840
    },
    {
        codec: 'hevc',
        fps: 60,
        height: 1080,
        maxWidth: 1920,
        name: '4K30 and 1080p60 receiver keeps 60 fps at the explicit 1080p cap',
        overrides: { maxResolutionCap: '1080p' },
        uhdFps: 30,
        width: 1920
    }
];

let library: Library;

beforeAll(async () => {
    library = await createLibrary(execute);
});

test.each(scenarios)('Jellyfin 12.4.0 — $name', (scenario) => {
    verifyPlayback(library, execute, scenario);
});
