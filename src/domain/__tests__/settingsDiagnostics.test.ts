import { describe, expect, test } from 'vitest';
import {
    buildConsoleInstallSnippet,
    evaluateCastReachability,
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
