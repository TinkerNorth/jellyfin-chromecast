import { describe, expect, test } from 'vitest';
import {
    buildConsoleInstallSnippet,
    buildStructuredRecoveryError,
    classifyServerAddress,
    evaluateCastReachability,
    formatResolutionFailureBanner,
    isMixedContentBlocked
} from '../networkDiagnostics';

describe('classifyServerAddress', () => {
    test('returns frozen invalid diagnostics for blank, malformed, dot-only, or non-HTTP URLs', () => {
        const invalidInputs = [
            '',
            '   ',
            'not-a-url',
            'ftp://jellyfin.example.com:21',
            'ws://jellyfin.example.com:8096',
            'javascript:alert(1)',
            'http://.',
            'https://...'
        ];

        for (const input of invalidInputs) {
            const diag = classifyServerAddress(input);

            expect(diag).toStrictEqual({
                hostname: '',
                isHttp: false,
                isHttps: false,
                isLocalOnlyHostname: false,
                isLoopback: false,
                isPrivateIp: false,
                isValid: false,
                protocol: null
            });
            expect(Object.isFrozen(diag)).toBe(true);
        }
    });

    test('classifies localhost, subdomain localhost, IPv6 ::1, 0.0.0.0, and 127.x.x.x as loopback', () => {
        const loopbackCases = [
            { expectedHost: 'localhost', url: 'http://localhost:8096' },
            { expectedHost: 'localhost', url: 'https://LOCALHOST.:8920/jf' },
            {
                expectedHost: 'media.localhost',
                url: 'http://media.localhost:8096'
            },
            { expectedHost: '::1', url: 'http://[::1]:8096' },
            { expectedHost: '::', url: 'http://[::]:8096' },
            {
                expectedHost: '::ffff:7f00:1',
                url: 'http://[::ffff:127.0.0.1]:8096'
            },
            { expectedHost: '0.0.0.0', url: 'http://0.0.0.0:8096' },
            { expectedHost: '127.0.0.1', url: 'http://127.0.0.1:8096' },
            { expectedHost: '127.10.20.30', url: 'https://127.10.20.30' }
        ];

        for (const entry of loopbackCases) {
            const diag = classifyServerAddress(entry.url);

            expect(diag.isValid).toBe(true);
            expect(diag.hostname).toBe(entry.expectedHost);
            expect(diag.isLoopback).toBe(true);
            expect(diag.isPrivateIp).toBe(false);
            expect(diag.isLocalOnlyHostname).toBe(false);
            expect(Object.isFrozen(diag)).toBe(true);
        }
    });

    test('classifies RFC1918 IPv4, link-local IPv4, IPv6 ULA, and IPv6 link-local as private IPs', () => {
        const privateCases = [
            { expectedHost: '10.0.0.1', url: 'http://10.0.0.1:8096' },
            { expectedHost: '10.255.255.254', url: 'https://10.255.255.254' },
            { expectedHost: '172.16.0.1', url: 'http://172.16.0.1:8096' },
            { expectedHost: '172.24.10.5', url: 'http://172.24.10.5:8096' },
            {
                expectedHost: '172.31.255.254',
                url: 'https://172.31.255.254:8920'
            },
            { expectedHost: '192.168.1.50', url: 'http://192.168.1.50:8096' },
            { expectedHost: '169.254.10.20', url: 'http://169.254.10.20:8096' },
            { expectedHost: 'fc00::1', url: 'https://[FC00::1]:8920' },
            {
                expectedHost: 'fd12:3456::1',
                url: 'http://[fd12:3456::1]:8096'
            },
            { expectedHost: 'fe80::1', url: 'http://[fe80::1]:8096' },
            { expectedHost: 'fe90::2', url: 'http://[fe90::2]:8096' },
            { expectedHost: 'fea0::3', url: 'http://[fea0::3]:8096' },
            { expectedHost: 'febf::4', url: 'http://[febf::4]:8096' }
        ];

        for (const entry of privateCases) {
            const diag = classifyServerAddress(entry.url);

            expect(diag.isValid).toBe(true);
            expect(diag.hostname).toBe(entry.expectedHost);
            expect(diag.isPrivateIp).toBe(true);
            expect(diag.isLoopback).toBe(false);
            expect(diag.isLocalOnlyHostname).toBe(false);
        }
    });

    test('does not misclassify public IPv4 or IPv6 literals as private or local-only', () => {
        const publicIps = [
            'http://8.8.8.8:8096',
            'http://172.15.0.1:8096',
            'http://172.32.0.1:8096',
            'http://192.167.1.1:8096',
            'https://[2001:4860:4860::8888]:8920',
            'http://[fec0::1]:8096'
        ];

        for (const url of publicIps) {
            const diag = classifyServerAddress(url);

            expect(diag.isValid).toBe(true);
            expect(diag.isLoopback).toBe(false);
            expect(diag.isPrivateIp).toBe(false);
            expect(diag.isLocalOnlyHostname).toBe(false);
        }
    });

    test('classifies dotless hostnames and local-only DNS suffixes accurately', () => {
        const localOnlyCases = [
            { expectedHost: 'jellyfin', url: 'http://jellyfin:8096' },
            { expectedHost: 'nas', url: 'https://NAS.:8920' },
            { expectedHost: 'jellyfin.local', url: 'http://Jellyfin.LOCAL.' },
            { expectedHost: 'nas.lan', url: 'http://nas.lan:8096' },
            { expectedHost: 'server.home', url: 'https://server.home' },
            { expectedHost: 'media.internal', url: 'http://media.internal' },
            {
                expectedHost: 'box.localdomain',
                url: 'http://box.localdomain:8096'
            },
            { expectedHost: 'tv.home.arpa', url: 'https://tv.home.arpa:8920' }
        ];

        for (const entry of localOnlyCases) {
            const diag = classifyServerAddress(entry.url);

            expect(diag.isValid).toBe(true);
            expect(diag.hostname).toBe(entry.expectedHost);
            expect(diag.isLocalOnlyHostname).toBe(true);
            expect(diag.isLoopback).toBe(false);
            expect(diag.isPrivateIp).toBe(false);
        }
    });

    test('normalizes public domain URLs and distinguishes http vs https protocols', () => {
        const httpsDiag = classifyServerAddress(
            '  https://Jellyfin.Example.COM.../jf  '
        );

        expect(httpsDiag).toStrictEqual({
            hostname: 'jellyfin.example.com',
            isHttp: false,
            isHttps: true,
            isLocalOnlyHostname: false,
            isLoopback: false,
            isPrivateIp: false,
            isValid: true,
            protocol: 'https:'
        });

        const httpDiag = classifyServerAddress('http://example.local.com:8096');

        expect(httpDiag).toStrictEqual({
            hostname: 'example.local.com',
            isHttp: true,
            isHttps: false,
            isLocalOnlyHostname: false,
            isLoopback: false,
            isPrivateIp: false,
            isValid: true,
            protocol: 'http:'
        });
    });
});

describe('formatResolutionFailureBanner', () => {
    test('formats HTTP status errors deterministically with auth and 5xx distinctions', () => {
        expect(
            formatResolutionFailureBanner({
                errorCode: 'ERR',
                httpStatus: 401,
                isConnectionError: false
            })
        ).toBe(
            'Jellyfin rejected authentication (HTTP 401). Reconnect in your Jellyfin app.'
        );
        expect(
            formatResolutionFailureBanner({
                errorCode: 'ERR',
                httpStatus: 403,
                isConnectionError: true,
                isTimeout: true
            })
        ).toBe(
            'Jellyfin rejected authentication (HTTP 403). Reconnect in your Jellyfin app.'
        );
        expect(
            formatResolutionFailureBanner({
                errorCode: 'ERR',
                httpStatus: 500,
                isConnectionError: false
            })
        ).toBe('Jellyfin server error (HTTP 500). Check your server logs.');
        expect(
            formatResolutionFailureBanner({
                errorCode: 'ERR',
                httpStatus: 503,
                isConnectionError: false
            })
        ).toBe('Jellyfin server error (HTTP 503). Check your server logs.');
        expect(
            formatResolutionFailureBanner({
                errorCode: 'ERR',
                httpStatus: 404,
                isConnectionError: false
            })
        ).toBe('Jellyfin request failed (HTTP 404).');
    });

    test('formats timeout errors with loopback detection and generic fallback', () => {
        expect(
            formatResolutionFailureBanner({
                errorCode: 'TIMEOUT',
                isConnectionError: false,
                isTimeout: true,
                serverAddress: 'http://localhost:8096'
            })
        ).toBe(
            'Cannot reach localhost from Chromecast. Connect using your server LAN IP or domain.'
        );
        expect(
            formatResolutionFailureBanner({
                errorCode: 'TIMEOUT',
                isConnectionError: true,
                isTimeout: true,
                serverAddress: 'https://jellyfin.example.com'
            })
        ).toBe(
            'Timed out connecting to Jellyfin. Verify the server is reachable from your Chromecast.'
        );
        expect(
            formatResolutionFailureBanner({
                errorCode: 'TIMEOUT',
                isConnectionError: false,
                isTimeout: true
            })
        ).toBe(
            'Timed out connecting to Jellyfin. Verify the server is reachable from your Chromecast.'
        );
    });

    test('formats connection errors across loopback, local-only, HTTPS, HTTP, and invalid URLs', () => {
        expect(
            formatResolutionFailureBanner({
                errorCode: 'NET',
                isConnectionError: true,
                serverAddress: 'http://127.0.0.1:8096'
            })
        ).toBe(
            'Cannot reach localhost from Chromecast. Connect using your server LAN IP or domain.'
        );
        expect(
            formatResolutionFailureBanner({
                errorCode: 'NET',
                isConnectionError: true,
                serverAddress: 'http://jellyfin.local:8096'
            })
        ).toBe(
            'Cannot resolve local hostname from Chromecast (uses Google DNS 8.8.8.8). Use a LAN IP or public domain.'
        );
        expect(
            formatResolutionFailureBanner({
                errorCode: 'NET',
                isConnectionError: true,
                serverAddress: 'https://jellyfin.example.com'
            })
        ).toBe(
            'HTTPS connection to Jellyfin failed. Verify a publicly trusted certificate (not self-signed) and CORS.'
        );
        expect(
            formatResolutionFailureBanner({
                errorCode: 'NET',
                isConnectionError: true,
                serverAddress: 'http://192.168.1.50:8096'
            })
        ).toBe(
            'HTTP connection to Jellyfin failed. Verify LAN reachability, CORS, or enable trusted HTTPS.'
        );
        expect(
            formatResolutionFailureBanner({
                errorCode: 'NET',
                isConnectionError: true,
                serverAddress: 'not-a-valid-url'
            })
        ).toBe(
            'Unable to connect to Jellyfin server. Verify the server URL and network access.'
        );
        expect(
            formatResolutionFailureBanner({
                errorCode: 'NET',
                isConnectionError: true
            })
        ).toBe(
            'Unable to connect to Jellyfin server. Verify the server URL and network access.'
        );
    });

    test('falls back to errorCode banner when failure is neither HTTP, timeout, nor connection error', () => {
        expect(
            formatResolutionFailureBanner({
                errorCode: 'NO_PLAYABLE_SOURCE',
                isConnectionError: false
            })
        ).toBe('Playback failed (NO_PLAYABLE_SOURCE)');
    });
});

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

describe('buildStructuredRecoveryError', () => {
    test('builds auth recovery cards for HTTP 401 and 403 with steps and localized copy', () => {
        const auth401 = buildStructuredRecoveryError({
            autoReturnAtMs: 90_000,
            errorCode: 'Unauthorized',
            httpStatus: 401,
            itemTitle: 'Arrival'
        });

        expect(Object.isFrozen(auth401)).toBe(true);
        expect(Object.isFrozen(auth401.steps)).toBe(true);
        expect(auth401).toStrictEqual({
            autoReturnAtMs: 90_000,
            guidance: 'Disconnect and tap Cast again to sign back in',
            headline: 'Your Jellyfin sign-in expired',
            itemTitle: 'Arrival',
            kind: 'auth',
            steps: [
                'Open your Jellyfin app on your phone or computer',
                'Disconnect and tap Cast again to sign back in'
            ],
            techCode: 'HTTP 401 · Unauthorized'
        });

        const auth403De = buildStructuredRecoveryError({
            errorCode: '   ',
            httpStatus: 403,
            locale: 'de'
        });

        expect(auth403De.kind).toBe('auth');
        expect(auth403De.headline).toBe(
            'Dieses Konto kann diesen Titel nicht abspielen'
        );
        expect(auth403De.techCode).toBe('HTTP 403');
        expect(auth403De.steps).toHaveLength(2);
    });

    test('builds not_found recovery cards for HTTP 404, NoCompatibleStream, and NO_PLAYABLE_SOURCE with queue skip context', () => {
        const notFound404 = buildStructuredRecoveryError({
            errorCode: 'ItemNotFound',
            httpStatus: 404,
            itemTitle: 'Deleted Movie',
            nextItemTitle: 'Next Episode',
            skipNextAtMs: 15_000
        });

        expect(notFound404).toStrictEqual({
            guidance:
                'It may have been moved, renamed, or removed from your Jellyfin library.',
            headline: "This title isn't available right now",
            itemTitle: 'Deleted Movie',
            kind: 'not_found',
            nextItemTitle: 'Next Episode',
            skipNextAtMs: 15_000,
            techCode: 'HTTP 404 · ItemNotFound'
        });

        const notFoundBlankCode = buildStructuredRecoveryError({
            errorCode: '',
            httpStatus: 404
        });

        expect(notFoundBlankCode.techCode).toBe('HTTP 404');

        const noCompat = buildStructuredRecoveryError({
            errorCode: 'NoCompatibleStream',
            locale: 'fr'
        });

        expect(noCompat.kind).toBe('not_found');
        expect(noCompat.guidance).toContain('flux compatible');
        expect(noCompat.techCode).toBe('NoCompatibleStream');

        const noPlayable = buildStructuredRecoveryError({
            errorCode: 'NO_PLAYABLE_SOURCE'
        });

        expect(noPlayable.kind).toBe('not_found');
        expect(noPlayable.techCode).toBe('NO_PLAYABLE_SOURCE');
    });

    test('builds fatal recovery cards for HTTP 5xx, other HTTP 4xx, stalls, and generic media errors', () => {
        const http502 = buildStructuredRecoveryError({
            errorCode: 'BadGateway',
            httpStatus: 502
        });

        expect(http502.kind).toBe('fatal');
        expect(http502.headline).toBe('Your Jellyfin server ran into an error');
        expect(http502.techCode).toBe('HTTP 502 · BadGateway');

        const http418 = buildStructuredRecoveryError({
            errorCode: '',
            httpStatus: 418
        });

        expect(http418.kind).toBe('fatal');
        expect(http418.headline).toBe('Something went wrong during playback');
        expect(http418.techCode).toBe('HTTP 418');

        const stallFlag = buildStructuredRecoveryError({
            errorCode: '',
            isStall: true
        });

        expect(stallFlag.kind).toBe('fatal');
        expect(stallFlag.headline).toBe(
            "Playback stalled and couldn't recover"
        );
        expect(stallFlag.techCode).toBe('PlaybackStalled');

        const stallCode = buildStructuredRecoveryError({
            errorCode: 'PlaybackStalled',
            locale: 'es'
        });

        expect(stallCode.kind).toBe('fatal');
        expect(stallCode.headline).toBe(
            'La reproducción se detuvo y no pudo recuperarse'
        );
        expect(stallCode.techCode).toBe('PlaybackStalled');

        const genericNamed = buildStructuredRecoveryError({
            errorCode: '905'
        });

        expect(genericNamed.kind).toBe('fatal');
        expect(genericNamed.headline).toBe(
            'Something went wrong during playback'
        );
        expect(genericNamed.techCode).toBe('905');

        const genericDefault = buildStructuredRecoveryError({
            errorCode: '  '
        });

        expect(genericDefault.techCode).toBe('MediaError');
    });

    test('builds network recovery cards across loopback, local-only, HTTPS, HTTP, timeout, and exhausted retries', () => {
        const loopback = buildStructuredRecoveryError({
            errorCode: 'FailedToFetch',
            isConnectionError: true,
            maxRetries: 4,
            nextRetryAtMs: 8_000,
            retryAttempt: 1,
            serverAddress: 'http://localhost:8096'
        });

        expect(loopback).toStrictEqual({
            guidance:
                "Chromecast can't reach localhost. Connect using your server's LAN IP or domain.",
            headline: 'Having trouble reaching Jellyfin',
            kind: 'network',
            maxRetries: 4,
            nextRetryAtMs: 8_000,
            retryAttempt: 1,
            techCode: 'localhost · FailedToFetch'
        });

        const localOnly = buildStructuredRecoveryError({
            errorCode: '',
            isConnectionError: true,
            serverAddress: 'http://jellyfin.local:8096'
        });

        expect(localOnly.kind).toBe('network');
        expect(localOnly.guidance).toContain('local hostnames');
        expect(localOnly.techCode).toBe('jellyfin.local · ConnectionError');

        const httpsErr = buildStructuredRecoveryError({
            errorCode: 'TLS_ERROR',
            isConnectionError: true,
            serverAddress: 'https://jellyfin.example.com'
        });

        expect(httpsErr.guidance).toContain('trusted HTTPS certificate');
        expect(httpsErr.techCode).toBe('jellyfin.example.com · TLS_ERROR');

        const timeoutGeneric = buildStructuredRecoveryError({
            errorCode: '',
            isTimeout: true
        });

        expect(timeoutGeneric.kind).toBe('network');
        expect(timeoutGeneric.guidance).toContain('same network');
        expect(timeoutGeneric.techCode).toBe('Timeout');

        const exhausted = buildStructuredRecoveryError({
            errorCode: 'NetworkError',
            isConnectionError: true,
            maxRetries: 4,
            retryAttempt: 4,
            serverAddress: 'http://192.168.1.50:8096'
        });

        expect(exhausted.kind).toBe('network');
        expect(exhausted.guidance).toBe(
            'Still unable to reach Jellyfin. Try casting again once your server is back online.'
        );
        expect(exhausted.techCode).toBe('192.168.1.50 · NetworkError');
    });
});
