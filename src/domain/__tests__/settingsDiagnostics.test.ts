import { describe, expect, test } from 'vitest';
import { DEFAULT_RECEIVER_PREFERENCES } from '../preferences';
import {
    buildConsoleInstallSnippet,
    evaluateCastReachability,
    evaluatePreferenceDiagnostics,
    formatRemoteSessionSummary,
    isMixedContentBlocked
} from '../settingsDiagnostics';

describe('isMixedContentBlocked', () => {
    test('returns true only when pageProtocol is HTTPS (case-insensitive) and serverAddress is HTTP', () => {
        expect(
            isMixedContentBlocked('https:', 'http://192.168.1.50:8096')
        ).toBe(true);
        expect(
            isMixedContentBlocked('HTTPS:', 'http://jellyfin.example.com')
        ).toBe(true);
        expect(isMixedContentBlocked('http:', 'http://192.168.1.50:8096')).toBe(
            false
        );
        expect(
            isMixedContentBlocked('https:', 'https://jellyfin.example.com')
        ).toBe(false);
        expect(isMixedContentBlocked('https:', 'invalid-url')).toBe(false);
        expect(
            isMixedContentBlocked('https:', 'ftp://jellyfin.example.com')
        ).toBe(false);
    });
});

describe('buildConsoleInstallSnippet', () => {
    test('builds exact README Method 2 snippet and safely Unicode-escapes non-allowlisted characters', () => {
        const snippet = buildConsoleInstallSnippet('B6A716E6', 'TinkerNorth');

        expect(snippet).toBe(
            [
                'ApiClient.getServerConfiguration().then((cfg) => {',
                '    const others = (cfg.CastReceiverApplications || []).filter(',
                "        (app) => String(app?.Id ?? '').toUpperCase() !== 'B6A716E6'",
                '    );',
                '    cfg.CastReceiverApplications = [',
                "        { Id: 'B6A716E6', Name: 'TinkerNorth' },",
                '        ...others',
                '    ];',
                '    return ApiClient.updateServerConfiguration(cfg);',
                '});'
            ].join('\n')
        );

        const escaped = buildConsoleInstallSnippet(
            'b6a716e6',
            "Custom 'TV' </script> \u2028"
        );

        expect(escaped).toContain(
            "(app) => String(app?.Id ?? '').toUpperCase() !== 'B6A716E6'"
        );
        expect(escaped).toContain(
            "{ Id: 'b6a716e6', Name: 'Custom \\u0027TV\\u0027 \\u003c\\u002fscript\\u003e \\u2028' },"
        );
        expect(escaped).not.toContain('</script>');
    });
});

describe('evaluateCastReachability', () => {
    test('returns a single frozen error item for invalid URLs', () => {
        const items = evaluateCastReachability({
            fetchError: 'Ignored for invalid URL',
            pageProtocol: 'https:',
            serverAddress: 'not-a-url'
        });

        expect(items).toHaveLength(1);
        expect(items[0]?.level).toBe('error');
        expect(items[0]?.text).toContain('http://');
        expect(Object.isFrozen(items)).toBe(true);
        expect(Object.isFrozen(items[0])).toBe(true);
    });

    test('reports loopback and mixed-content errors for http://localhost on an HTTPS page', () => {
        const items = evaluateCastReachability({
            pageProtocol: 'https:',
            serverAddress: 'http://localhost:8096'
        });

        expect(items).toHaveLength(2);
        expect(items[0]?.level).toBe('error');
        expect(items[0]?.text).toContain('localhost');
        expect(items[1]?.level).toBe('error');
        expect(items[1]?.text).toContain('mixed-content');
    });

    test('reports local-only hostname and plain HTTP warnings on an HTTP page', () => {
        const items = evaluateCastReachability({
            pageProtocol: 'http:',
            serverAddress: 'http://jellyfin.local:8096'
        });

        expect(items).toHaveLength(2);
        expect(items[0]?.level).toBe('warn');
        expect(items[0]?.text).toContain('8.8.8.8');
        expect(items[1]?.level).toBe('warn');
        expect(items[1]?.text).toContain('unencrypted');
    });

    test('reports HTTPS ok, private IP info, publicInfo ok with fallbacks, and fetchError', () => {
        const withInfo = evaluateCastReachability({
            fetchError: '   ',
            pageProtocol: 'https:',
            publicInfo: {
                ServerName: 'Living Room Jellyfin',
                Version: '10.10.7'
            },
            serverAddress: 'https://192.168.1.50:8920'
        });

        expect(withInfo).toHaveLength(3);
        expect(withInfo[0]?.level).toBe('ok');
        expect(withInfo[0]?.text).toContain('HTTPS');
        expect(withInfo[1]?.level).toBe('info');
        expect(withInfo[1]?.text).toContain('private IP');
        expect(withInfo[2]?.level).toBe('ok');
        expect(withInfo[2]?.text).toContain('Living Room Jellyfin 10.10.7');
        expect(withInfo[2]?.text).toContain('CORS');
        expect(Object.isFrozen(withInfo)).toBe(true);
        expect(Object.isFrozen(withInfo[2])).toBe(true);

        const blankPublicInfo = evaluateCastReachability({
            pageProtocol: 'https:',
            publicInfo: {
                ServerName: '   ',
                Version: '   '
            },
            serverAddress: 'https://jellyfin.example.com'
        });

        expect(blankPublicInfo).toHaveLength(2);
        expect(blankPublicInfo[1]?.text).toContain('(Jellyfin)');

        const emptyPublicInfo = evaluateCastReachability({
            fetchError: 'NetworkError: Failed to fetch',
            pageProtocol: 'https:',
            publicInfo: {},
            serverAddress: 'https://jellyfin.example.com'
        });

        expect(emptyPublicInfo).toHaveLength(3);
        expect(emptyPublicInfo[1]?.text).toContain('(Jellyfin)');
        expect(emptyPublicInfo[2]).toStrictEqual({
            level: 'error',
            text: 'NetworkError: Failed to fetch'
        });

        const nullProbeInfo = evaluateCastReachability({
            fetchError: null,
            pageProtocol: 'https:',
            publicInfo: null,
            serverAddress: 'https://jellyfin.example.com'
        });

        expect(nullProbeInfo).toHaveLength(1);
        expect(nullProbeInfo[0]?.level).toBe('ok');
    });
});

describe('evaluatePreferenceDiagnostics', () => {
    test('returns an empty frozen array for conflict-free default preferences', () => {
        const items = evaluatePreferenceDiagnostics(
            DEFAULT_RECEIVER_PREFERENCES
        );

        expect(items).toStrictEqual([]);
        expect(Object.isFrozen(items)).toBe(true);
    });

    test('flags surround/stereo conflicts, redundant Dolby Vision, disabled client subtitles, and uncapped fast buffer', () => {
        const items = evaluatePreferenceDiagnostics({
            ...DEFAULT_RECEIVER_PREFERENCES,
            bufferProfile: 'fast',
            disableDolbyVision: true,
            enableAssSubtitles: false,
            enableClientSubtitles: false,
            enableHdr: false,
            enablePgsSubtitles: true,
            enableSurroundSound: true,
            forceStereoDownmix: true,
            maxBitrateCap: null
        });

        expect(items).toHaveLength(4);
        expect(items[0]).toStrictEqual({
            level: 'warn',
            text: 'Force Stereo Downmix overrides Surround Sound passthrough — audio will be limited to 2.0 stereo.'
        });
        expect(items[1]).toStrictEqual({
            level: 'info',
            text: 'HDR playback is disabled, so Dolby Vision is already disabled.'
        });
        expect(items[2]).toStrictEqual({
            level: 'info',
            text: 'Client-side canvas subtitles are disabled; ASS/SSA and PGS tracks will fall back to server burn-in.'
        });
        expect(items[3]).toStrictEqual({
            level: 'info',
            text: 'Fast Startup buffer with no bitrate cap may stall on high-bitrate 4K streams over Wi-Fi.'
        });
        expect(Object.isFrozen(items)).toBe(true);
        expect(Object.isFrozen(items[0])).toBe(true);

        const assOnly = evaluatePreferenceDiagnostics({
            ...DEFAULT_RECEIVER_PREFERENCES,
            enableAssSubtitles: true,
            enableClientSubtitles: false,
            enablePgsSubtitles: false
        });

        expect(assOnly).toHaveLength(1);

        const noSubFormats = evaluatePreferenceDiagnostics({
            ...DEFAULT_RECEIVER_PREFERENCES,
            bufferProfile: 'fast',
            enableAssSubtitles: false,
            enableClientSubtitles: false,
            enablePgsSubtitles: false,
            maxBitrateCap: 20_000_000
        });

        expect(noSubFormats).toHaveLength(0);
    });
});

describe('formatRemoteSessionSummary', () => {
    test('formats TV name, version, episode title, movie title, paused state, and fallback defaults', () => {
        const playingEpisode = formatRemoteSessionSummary({
            ApplicationVersion: '4.4.0',
            DeviceName: 'Living Room TV',
            NowPlayingItem: {
                Name: 'Pilot',
                SeriesName: 'Severance'
            },
            PlayState: { IsPaused: false }
        });

        expect(playingEpisode).toStrictEqual({
            detail: 'Living Room TV · v4.4.0 · Playing: Severance — Pilot',
            deviceName: 'Living Room TV',
            hasDeviceName: true,
            label: 'Living Room TV (v4.4.0)'
        });
        expect(Object.isFrozen(playingEpisode)).toBe(true);

        const pausedMovie = formatRemoteSessionSummary({
            ApplicationVersion: '  ',
            DeviceName: 'Bedroom Cast',
            NowPlayingItem: {
                Name: 'Blade Runner 2049'
            },
            PlayState: { IsPaused: true }
        });

        expect(pausedMovie).toStrictEqual({
            detail: 'Bedroom Cast · Paused: Blade Runner 2049',
            deviceName: 'Bedroom Cast',
            hasDeviceName: true,
            label: 'Bedroom Cast'
        });

        const idleFallback = formatRemoteSessionSummary({});

        expect(idleFallback).toStrictEqual({
            detail: 'Chromecast · Idle / Ready',
            deviceName: 'Chromecast',
            hasDeviceName: false,
            label: 'Chromecast'
        });

        const blankTitle = formatRemoteSessionSummary({
            ApplicationVersion: '4.4.0',
            DeviceName: '   ',
            NowPlayingItem: {
                Name: '   ',
                SeriesName: 'Ignored Without Title'
            }
        });

        expect(blankTitle).toStrictEqual({
            detail: 'Chromecast · v4.4.0 · Idle / Ready',
            deviceName: 'Chromecast',
            hasDeviceName: false,
            label: 'Chromecast (v4.4.0)'
        });
    });

    test('appends play method and transcode reasons only when playing with a non-empty playMethod', () => {
        const directPlay = formatRemoteSessionSummary({
            ApplicationVersion: '4.5.0',
            DeviceName: 'Living Room TV',
            NowPlayingItem: {
                Name: 'Pilot',
                SeriesName: 'Severance'
            },
            playMethod: 'DirectPlay',
            PlayState: { IsPaused: false }
        });

        expect(directPlay.detail).toBe(
            'Living Room TV · v4.5.0 · Playing: Severance — Pilot [DirectPlay]'
        );

        const directStreamEmptyReasons = formatRemoteSessionSummary({
            ApplicationVersion: '4.5.0',
            DeviceName: 'Living Room TV',
            NowPlayingItem: {
                Name: 'Pilot',
                SeriesName: 'Severance'
            },
            playMethod: 'DirectStream',
            PlayState: { IsPaused: false },
            transcodeReasons: []
        });

        expect(directStreamEmptyReasons.detail).toBe(
            'Living Room TV · v4.5.0 · Playing: Severance — Pilot [DirectStream]'
        );

        const transcodeSingleReason = formatRemoteSessionSummary({
            ApplicationVersion: '4.5.0',
            DeviceName: 'Living Room TV',
            NowPlayingItem: {
                Name: 'Pilot',
                SeriesName: 'Severance'
            },
            playMethod: 'Transcode',
            PlayState: { IsPaused: false },
            transcodeReasons: ['VideoRangeTypeNotSupported']
        });

        expect(transcodeSingleReason.detail).toBe(
            'Living Room TV · v4.5.0 · Playing: Severance — Pilot [Transcode: VideoRangeTypeNotSupported]'
        );

        const pausedMultiReasons = formatRemoteSessionSummary({
            DeviceName: 'Bedroom Cast',
            NowPlayingItem: {
                Name: 'Blade Runner 2049'
            },
            playMethod: ' Transcode ',
            PlayState: { IsPaused: true },
            transcodeReasons: [
                'VideoCodecNotSupported',
                '   ',
                ' AudioCodecNotSupported '
            ]
        });

        expect(pausedMultiReasons.detail).toBe(
            'Bedroom Cast · Paused: Blade Runner 2049 [Transcode: VideoCodecNotSupported, AudioCodecNotSupported]'
        );

        const nullPlayMethod = formatRemoteSessionSummary({
            ApplicationVersion: '4.5.0',
            DeviceName: 'Living Room TV',
            NowPlayingItem: {
                Name: 'Pilot',
                SeriesName: 'Severance'
            },
            playMethod: null,
            PlayState: { IsPaused: false },
            transcodeReasons: ['VideoRangeTypeNotSupported']
        });

        expect(nullPlayMethod.detail).toBe(
            'Living Room TV · v4.5.0 · Playing: Severance — Pilot'
        );

        const blankPlayMethod = formatRemoteSessionSummary({
            ApplicationVersion: '4.5.0',
            DeviceName: 'Living Room TV',
            NowPlayingItem: {
                Name: 'Pilot',
                SeriesName: 'Severance'
            },
            playMethod: '   ',
            PlayState: { IsPaused: false }
        });

        expect(blankPlayMethod.detail).toBe(
            'Living Room TV · v4.5.0 · Playing: Severance — Pilot'
        );

        const idleWithPlayMethod = formatRemoteSessionSummary({
            ApplicationVersion: '4.5.0',
            DeviceName: 'Living Room TV',
            playMethod: 'DirectPlay',
            transcodeReasons: ['VideoRangeTypeNotSupported']
        });

        expect(idleWithPlayMethod.detail).toBe(
            'Living Room TV · v4.5.0 · Idle / Ready'
        );
    });

    test('localizes reachability, preference diagnostics, and remote session summaries across de, es, and fr', () => {
        const invalidDe = evaluateCastReachability({
            locale: 'de',
            pageProtocol: 'https:',
            serverAddress: 'invalid'
        });

        expect(invalidDe[0]?.text).toBe(
            'Gib eine gültige Jellyfin-Server-URL mit http:// oder https:// ein.'
        );

        const loopbackMixedEs = evaluateCastReachability({
            locale: 'es',
            pageProtocol: 'https:',
            serverAddress: 'http://localhost:8096'
        });

        expect(loopbackMixedEs[0]?.text).toContain('localhost');
        expect(loopbackMixedEs[1]?.text).toContain('contenido mixto');

        const localHttpFr = evaluateCastReachability({
            locale: 'fr',
            pageProtocol: 'http:',
            serverAddress: 'http://jellyfin.local:8096'
        });

        expect(localHttpFr[0]?.text).toContain('8.8.8.8');
        expect(localHttpFr[1]?.text).toContain('chiffré');

        const httpsPrivateDe = evaluateCastReachability({
            locale: 'de',
            pageProtocol: 'https:',
            publicInfo: { ServerName: 'Heimkino', Version: '10.10.7' },
            serverAddress: 'https://192.168.1.50:8920'
        });

        expect(httpsPrivateDe[0]?.text).toContain('HTTPS-Transport');
        expect(httpsPrivateDe[1]?.text).toContain('Private LAN-IP');
        expect(httpsPrivateDe[2]?.text).toContain('Heimkino 10.10.7');

        const prefDiagFr = evaluatePreferenceDiagnostics(
            {
                ...DEFAULT_RECEIVER_PREFERENCES,
                bufferProfile: 'fast',
                disableDolbyVision: true,
                enableAssSubtitles: true,
                enableClientSubtitles: false,
                enableHdr: false,
                enableSurroundSound: true,
                forceStereoDownmix: true,
                maxBitrateCap: null
            },
            'fr'
        );

        expect(prefDiagFr).toHaveLength(4);
        expect(prefDiagFr[0]?.text).toContain('stéréo 2.0');
        expect(prefDiagFr[1]?.text).toContain('Dolby Vision');
        expect(prefDiagFr[2]?.text).toContain('incrustation serveur');
        expect(prefDiagFr[3]?.text).toContain('Wi-Fi');

        expect(formatRemoteSessionSummary({}, 'de').detail).toBe(
            'Chromecast · Bereit / Inaktiv'
        );
        expect(
            formatRemoteSessionSummary(
                {
                    DeviceName: 'Salón',
                    NowPlayingItem: { Name: 'Dune' },
                    PlayState: { IsPaused: false }
                },
                'es'
            ).detail
        ).toBe('Salón · Reproduciendo: Dune');
        expect(
            formatRemoteSessionSummary(
                {
                    DeviceName: 'Salon',
                    NowPlayingItem: { Name: 'Dune' },
                    PlayState: { IsPaused: true }
                },
                'fr'
            ).detail
        ).toBe('Salon · En pause : Dune');
    });
});
