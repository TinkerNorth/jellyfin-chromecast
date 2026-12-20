import { describe, expect, test } from 'vitest';
import { classifyServerAddress } from '../networkDiagnostics';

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
