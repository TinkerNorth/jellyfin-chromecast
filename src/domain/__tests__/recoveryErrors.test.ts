import { describe, expect, test } from 'vitest';
import {
    buildStructuredRecoveryError,
    formatResolutionFailureBanner
} from '../recoveryErrors';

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

        expect(
            buildStructuredRecoveryError({
                errorCode: 'FailedToFetch',
                isConnectionError: true,
                locale: 'de',
                serverAddress: 'http://localhost:8096'
            }).guidance
        ).toBe(
            'Chromecast kann localhost nicht erreichen. Verbinde dich über die LAN-IP oder Domain deines Servers.'
        );
        expect(
            buildStructuredRecoveryError({
                errorCode: 'FailedToFetch',
                isConnectionError: true,
                locale: 'es',
                serverAddress: 'http://jellyfin.local:8096'
            }).guidance
        ).toBe(
            'Chromecast no puede resolver nombres de host locales. Prueba la IP local o un dominio público de tu servidor.'
        );
        expect(
            buildStructuredRecoveryError({
                errorCode: 'TLS_ERROR',
                isConnectionError: true,
                locale: 'fr',
                serverAddress: 'https://jellyfin.example.com'
            }).guidance
        ).toBe(
            'Échec de la connexion sécurisée. Vérifiez que votre serveur utilise un certificat HTTPS publiquement reconnu.'
        );
        expect(
            buildStructuredRecoveryError({
                errorCode: 'Timeout',
                isTimeout: true,
                locale: 'de'
            }).guidance
        ).toBe(
            'Prüfe, ob dein Jellyfin-Server online und im selben Netzwerk ist.'
        );
    });
});
