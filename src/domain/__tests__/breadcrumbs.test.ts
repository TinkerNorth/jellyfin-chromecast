import { afterEach, describe, expect, test, vi } from 'vitest';
import {
    appendBreadcrumb,
    BREADCRUMBS_STORAGE_KEY,
    type DiagnosticBreadcrumb,
    formatBreadcrumbTrail,
    MAX_BREADCRUMBS,
    readPersistedBreadcrumbs,
    readSessionBreadcrumbs,
    writePersistedBreadcrumbs,
    writeSessionBreadcrumbs
} from '../breadcrumbs';

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('breadcrumbs module', () => {
    test('appends sanitized frozen breadcrumbs immutably and caps to MAX_BREADCRUMBS', () => {
        expect(MAX_BREADCRUMBS).toBe(20);
        expect(BREADCRUMBS_STORAGE_KEY).toBe('tinkernorth:breadcrumbs:v1');

        const initial: readonly DiagnosticBreadcrumb[] = Object.freeze([]);
        const longDetail = `  ${'a'.repeat(150)}  `;
        const longKind = `  ${'k'.repeat(60)}  `;

        const first = appendBreadcrumb(initial, {
            detail: longDetail,
            kind: longKind,
            timestampMs: 1_700_000_000_123.9
        });

        expect(initial).toStrictEqual([]);
        expect(Object.isFrozen(first)).toBe(true);
        expect(Object.isFrozen(first[0])).toBe(true);
        expect(first).toStrictEqual([
            {
                detail: 'a'.repeat(80),
                kind: 'k'.repeat(40),
                timestampMs: 1_700_000_000_123
            }
        ]);

        const scrubbed = appendBreadcrumb([], {
            detail: '  GET https://jf.local:8096/Items/1?ApiKey=secret123  Token=tok_abc\t\nX-Emby-Token="quoted secret"  api_key=k9  retry   ok  ',
            kind: 'net',
            timestampMs: 9_000
        });

        expect(scrubbed).toStrictEqual([
            {
                detail: 'GET retry ok',
                kind: 'net',
                timestampMs: 9_000
            }
        ]);

        const httpAndSingleQuote = appendBreadcrumb([], {
            detail: "http://10.0.0.2/a.m3u8 ApiKey='s3cr3t'&mode=hls",
            kind: 'hls',
            timestampMs: 9_001
        });

        expect(httpAndSingleQuote[0]?.detail).toBe('&mode=hls');

        const wsAndExtendedSecrets = appendBreadcrumb([], {
            detail: 'ws://10.0.0.2:8096/socket wss://jf.local/socket?api_key=1 password=hunter2 pw="p w" client_secret=\'s1\' authorization=Bearer eyJ123.456 Bearer tok_xyz ok',
            kind: 'ws',
            timestampMs: 9_002
        });

        expect(wsAndExtendedSecrets[0]?.detail).toBe('ok');

        const quotedAuthAndHeader = appendBreadcrumb([], {
            detail: 'auth authorization="Bearer secret-jwt" Bearer raw-token done',
            kind: 'auth',
            timestampMs: 9_003
        });

        expect(quotedAuthAndHeader[0]?.detail).toBe('auth done');

        const fallbackEntry = appendBreadcrumb(first, {
            detail: '   ',
            kind: '   ',
            timestampMs: -50
        });

        expect(fallbackEntry[1]).toStrictEqual({
            detail: '',
            kind: 'event',
            timestampMs: 0
        });

        const nanEntry = appendBreadcrumb([], {
            detail: 'bad time',
            kind: 'net',
            timestampMs: Number.NaN
        });

        expect(nanEntry[0]?.timestampMs).toBe(0);

        let trail: readonly DiagnosticBreadcrumb[] = [];

        for (let i = 1; i <= MAX_BREADCRUMBS + 5; i += 1) {
            trail = appendBreadcrumb(trail, {
                detail: `step ${i}`,
                kind: 'state',
                timestampMs: i * 1_000
            });
        }

        expect(trail).toHaveLength(MAX_BREADCRUMBS);
        expect(trail[0]?.detail).toBe('step 6');
        expect(trail[MAX_BREADCRUMBS - 1]?.detail).toBe('step 25');
    });

    test('formats recent breadcrumb lines chronologically with HH:MM:SS timestamps and safe fallbacks', () => {
        expect(formatBreadcrumbTrail([])).toStrictEqual([]);

        const t1 = new Date(2026, 0, 1, 8, 5, 3).getTime();
        const t2 = new Date(2026, 0, 1, 14, 22, 9).getTime();
        const trail: readonly DiagnosticBreadcrumb[] = [
            { detail: 'older', kind: 'boot', timestampMs: t1 },
            { detail: '', kind: 'ready', timestampMs: t2 },
            { detail: 'bad clock', kind: 'err', timestampMs: 1e20 }
        ];

        expect(formatBreadcrumbTrail(trail, 0)).toStrictEqual([]);
        expect(formatBreadcrumbTrail(trail, -3)).toStrictEqual([]);
        expect(formatBreadcrumbTrail(trail, Number.NaN)).toStrictEqual([]);

        const all = formatBreadcrumbTrail(trail);

        expect(Object.isFrozen(all)).toBe(true);
        expect(all).toStrictEqual([
            '08:05:03 boot: older',
            '14:22:09 ready',
            '--:--:-- err: bad clock'
        ]);

        expect(formatBreadcrumbTrail(trail, 2)).toStrictEqual([
            '14:22:09 ready',
            '--:--:-- err: bad clock'
        ]);
    });

    test('reads and validates persisted breadcrumbs from storage safely', () => {
        expect(readSessionBreadcrumbs(null)).toStrictEqual([]);
        expect(readSessionBreadcrumbs()).toStrictEqual([]);

        const throwingStorage: Pick<Storage, 'getItem'> = {
            getItem: (): string | null => {
                throw new Error('SecurityError');
            }
        };

        expect(readSessionBreadcrumbs(throwingStorage)).toStrictEqual([]);

        const emptyStorage: Pick<Storage, 'getItem'> = {
            getItem: (): string | null => null
        };

        expect(readSessionBreadcrumbs(emptyStorage)).toStrictEqual([]);

        const badJsonStorage: Pick<Storage, 'getItem'> = {
            getItem: (): string | null => '{broken-json'
        };

        expect(readSessionBreadcrumbs(badJsonStorage)).toStrictEqual([]);

        const nonArrayStorage: Pick<Storage, 'getItem'> = {
            getItem: (): string | null => JSON.stringify({ kind: 'boot' })
        };

        expect(readSessionBreadcrumbs(nonArrayStorage)).toStrictEqual([]);

        const mixedPayload = [
            null,
            'string-entry',
            ['nested'],
            { kind: 'missing-detail', timestampMs: 10 },
            { detail: 'missing-kind', timestampMs: 10 },
            { detail: 'missing-ts', kind: 'boot' },
            { detail: 123, kind: 'bad-detail', timestampMs: 10 },
            { detail: 'bad-kind', kind: 456, timestampMs: 10 },
            { detail: 'bad-ts', kind: 'boot', timestampMs: '10' },
            { detail: 'neg-ts', kind: 'boot', timestampMs: -1 },
            { detail: 'blank-kind', kind: '   ', timestampMs: 10 },
            {
                detail: `  ${'x'.repeat(130)}  `,
                kind: `  ${'y'.repeat(50)}  `,
                timestampMs: 5_000.8
            }
        ];

        const mixedStorage: Pick<Storage, 'getItem'> = {
            getItem: (): string | null => JSON.stringify(mixedPayload)
        };

        const validated = readSessionBreadcrumbs(mixedStorage);

        expect(Object.isFrozen(validated)).toBe(true);
        expect(validated).toStrictEqual([
            {
                detail: 'x'.repeat(80),
                kind: 'y'.repeat(40),
                timestampMs: 5_000
            }
        ]);

        const overflowEntries = Array.from(
            { length: MAX_BREADCRUMBS + 4 },
            (_, idx) => ({
                detail: `d-${idx}`,
                kind: 'ev',
                timestampMs: idx
            })
        );
        const overflowStorage: Pick<Storage, 'getItem'> = {
            getItem: (): string | null => JSON.stringify(overflowEntries)
        };
        const capped = readSessionBreadcrumbs(overflowStorage);

        expect(capped).toHaveLength(MAX_BREADCRUMBS);
        expect(capped[0]?.detail).toBe('d-4');
        expect(capped[MAX_BREADCRUMBS - 1]?.detail).toBe('d-23');
    });

    test('writes breadcrumbs safely to explicit and global sessionStorage while ignoring errors', () => {
        const store = new Map<string, string>();
        const mockStorage: Pick<Storage, 'getItem' | 'setItem'> = {
            getItem: (key: string): string | null => store.get(key) ?? null,
            setItem: (key: string, value: string): void => {
                store.set(key, value);
            }
        };

        const manyEntries: DiagnosticBreadcrumb[] = Array.from(
            { length: MAX_BREADCRUMBS + 3 },
            (_, idx) => ({
                detail: `entry-${idx}`,
                kind: 'play',
                timestampMs: 1_000 + idx
            })
        );

        writeSessionBreadcrumbs(manyEntries, null);
        writeSessionBreadcrumbs(manyEntries);
        expect(store.size).toBe(0);

        writeSessionBreadcrumbs(manyEntries, mockStorage);
        expect(store.has(BREADCRUMBS_STORAGE_KEY)).toBe(true);

        const roundTripped = readSessionBreadcrumbs(mockStorage);

        expect(roundTripped).toHaveLength(MAX_BREADCRUMBS);
        expect(roundTripped[0]?.detail).toBe('entry-3');

        vi.stubGlobal('sessionStorage', mockStorage);
        store.clear();
        writeSessionBreadcrumbs([
            { detail: 'via global', kind: 'auth', timestampMs: 42 }
        ]);
        expect(readSessionBreadcrumbs()).toStrictEqual([
            { detail: 'via global', kind: 'auth', timestampMs: 42 }
        ]);

        const failingStorage: Pick<Storage, 'setItem'> = {
            setItem: (): void => {
                throw new Error('QuotaExceededError');
            }
        };

        expect(() => {
            writeSessionBreadcrumbs(
                [{ detail: 'ignored', kind: 'err', timestampMs: 1 }],
                failingStorage
            );
        }).not.toThrow();
    });

    test('persists and reads crash-surviving breadcrumbs via localStorage with automatic sessionStorage fallback', () => {
        const localMap = new Map<string, string>();
        const sessionMap = new Map<string, string>();
        const localMock: Pick<Storage, 'getItem' | 'setItem'> = {
            getItem: (key: string): string | null => localMap.get(key) ?? null,
            setItem: (key: string, value: string): void => {
                localMap.set(key, value);
            }
        };
        const sessionMock: Pick<Storage, 'getItem' | 'setItem'> = {
            getItem: (key: string): string | null =>
                sessionMap.get(key) ?? null,
            setItem: (key: string, value: string): void => {
                sessionMap.set(key, value);
            }
        };
        const throwingMock: Pick<Storage, 'getItem' | 'setItem'> = {
            getItem: (): string | null => {
                throw new Error('SecurityError');
            },
            setItem: (): void => {
                throw new Error('QuotaExceededError');
            }
        };

        // Explicit null skips all storage access
        vi.stubGlobal('localStorage', localMock);
        vi.stubGlobal('sessionStorage', sessionMock);
        writePersistedBreadcrumbs(
            [{ detail: 'skip', kind: 'boot', timestampMs: 1 }],
            null
        );
        expect(localMap.size).toBe(0);
        expect(sessionMap.size).toBe(0);
        expect(readPersistedBreadcrumbs(null)).toStrictEqual([]);

        // Explicit storage overrides globals and sanitizes secrets on write
        const explicitMap = new Map<string, string>();
        const explicitMock: Pick<Storage, 'getItem' | 'setItem'> = {
            getItem: (key: string): string | null =>
                explicitMap.get(key) ?? null,
            setItem: (key: string, value: string): void => {
                explicitMap.set(key, value);
            }
        };

        writePersistedBreadcrumbs(
            [
                {
                    detail: 'load https://jf.local/x?ApiKey=abc Token=xyz done',
                    kind: 'play',
                    timestampMs: 100
                }
            ],
            explicitMock
        );
        expect(localMap.size).toBe(0);
        expect(readPersistedBreadcrumbs(explicitMock)).toStrictEqual([
            { detail: 'load done', kind: 'play', timestampMs: 100 }
        ]);

        // Default prefers localStorage when available
        writePersistedBreadcrumbs([
            { detail: 'oom-safe', kind: 'boot', timestampMs: 200 }
        ]);
        expect(localMap.has(BREADCRUMBS_STORAGE_KEY)).toBe(true);
        expect(sessionMap.size).toBe(0);
        expect(readPersistedBreadcrumbs()).toStrictEqual([
            { detail: 'oom-safe', kind: 'boot', timestampMs: 200 }
        ]);

        // When localStorage is empty, readPersistedBreadcrumbs falls back to sessionStorage
        localMap.clear();
        sessionMap.set(
            BREADCRUMBS_STORAGE_KEY,
            JSON.stringify([
                { detail: 'from-session', kind: 'ws', timestampMs: 300 }
            ])
        );
        expect(readPersistedBreadcrumbs()).toStrictEqual([
            { detail: 'from-session', kind: 'ws', timestampMs: 300 }
        ]);

        // When localStorage throws, both read and write fall back to sessionStorage cleanly
        vi.stubGlobal('localStorage', throwingMock);
        sessionMap.clear();
        writePersistedBreadcrumbs([
            { detail: 'fallback-write', kind: 'err', timestampMs: 400 }
        ]);
        expect(sessionMap.has(BREADCRUMBS_STORAGE_KEY)).toBe(true);
        expect(readPersistedBreadcrumbs()).toStrictEqual([
            { detail: 'fallback-write', kind: 'err', timestampMs: 400 }
        ]);

        // When localStorage is undefined, falls back to sessionStorage; when both unavailable/throwing, degrades safely
        vi.stubGlobal('localStorage', undefined);
        sessionMap.clear();
        writePersistedBreadcrumbs([
            { detail: 'undef-local', kind: 'net', timestampMs: 500 }
        ]);
        expect(readPersistedBreadcrumbs()).toStrictEqual([
            { detail: 'undef-local', kind: 'net', timestampMs: 500 }
        ]);

        vi.stubGlobal('sessionStorage', throwingMock);
        expect(() => {
            writePersistedBreadcrumbs([
                { detail: 'both-fail', kind: 'err', timestampMs: 600 }
            ]);
        }).not.toThrow();
        expect(readPersistedBreadcrumbs()).toStrictEqual([]);
    });
});
