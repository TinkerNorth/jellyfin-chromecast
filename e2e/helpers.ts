import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';

export interface CspViolationEntry {
    readonly blockedURI: string;
    readonly effectiveDirective: string;
    readonly violatedDirective: string;
}

export interface BrowserDiagnosticsHandle {
    readonly consoleErrors: readonly string[];
    readonly getCspViolations: () => Promise<readonly CspViolationEntry[]>;
    readonly pageErrors: readonly string[];
}

export interface DocumentSecurityMeta {
    readonly csp: string;
    readonly referrer: string;
}

export interface ParsedStatsCard {
    readonly hasGrid: boolean;
    readonly hasHeader: boolean;
    readonly methodBadge: string;
    readonly rows: Readonly<Record<string, string>>;
    readonly title: string;
    readonly visible: boolean;
}

export interface SubtitleCanvasPixelMetrics {
    readonly bboxHeight: number;
    readonly darkBoxPixelCount: number;
    readonly maxB: number;
    readonly maxG: number;
    readonly maxR: number;
    readonly opaquePixelCount: number;
    readonly yellowPixelCount: number;
}

export interface VideoCodecResolutionBounds {
    readonly height: number;
    readonly maxLevel: number | null;
    readonly width: number;
}

declare global {
    interface Window {
        __cspViolations?: CspViolationEntry[];
        __xss?: boolean;
    }
}

/**
 * Narrow an unknown value to a plain object record.
 * @param value - Candidate value to test.
 * @returns True when value is a non-null, non-array object.
 */
export function isRecord(
    value: unknown
): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export const APP_VERSION: string = ((): string => {
    const parsed: unknown = JSON.parse(
        readFileSync(resolvePath(process.cwd(), 'package.json'), 'utf8')
    );

    if (isRecord(parsed) && typeof parsed['version'] === 'string') {
        return parsed['version'];
    }

    return '0.0.0';
})();

export const DIST_DIR = resolvePath(process.cwd(), 'dist');

export const CAF_BROWSER_STUB: string = ((): string => {
    const source = readFileSync(
        resolvePath(process.cwd(), 'e2e', 'cafBrowserStub.ts'),
        'utf8'
    );
    const transpiled = transpileModule(source, {
        compilerOptions: {
            module: ModuleKind.ESNext,
            removeComments: true,
            target: ScriptTarget.ES2021
        }
    });
    const body = transpiled.outputText.replace(
        /^\s*export\s*\{\s*\};\s*$/gm,
        ''
    );

    return `(() => {\n'use strict';\n${body}\n})();\n`;
})();

/**
 * Extract an array of plain records from a named property on a parent record.
 * @param parent - Parent record to inspect.
 * @param key - Property key expected to hold an array.
 * @returns Filtered list of plain record entries.
 */
export function readRecordArray(
    parent: Readonly<Record<string, unknown>>,
    key: string
): readonly Readonly<Record<string, unknown>>[] {
    const raw = parent[key];

    if (!Array.isArray(raw)) {
        return [];
    }

    return raw.filter((entry): entry is Readonly<Record<string, unknown>> =>
        isRecord(entry)
    );
}

/**
 * Attach real-Chromium listeners capturing CSP violations, uncaught page errors, and console errors.
 * @param page - Playwright Page instance before initial navigation.
 * @returns Handle providing recorded errors and an async CSP violation reader.
 */
export async function attachBrowserDiagnostics(
    page: Page
): Promise<BrowserDiagnosticsHandle> {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    await page.addInitScript(() => {
        const violations: CspViolationEntry[] = [];

        window.__cspViolations = violations;
        document.addEventListener(
            'securitypolicyviolation',
            (event) => {
                violations.push({
                    blockedURI: event.blockedURI,
                    effectiveDirective: event.effectiveDirective,
                    violatedDirective: event.violatedDirective
                });
            },
            true
        );
    });

    page.on('pageerror', (error) => {
        pageErrors.push(error.message);
    });
    page.on('console', (message) => {
        if (message.type() === 'error') {
            consoleErrors.push(message.text());
        }
    });

    return {
        consoleErrors,
        getCspViolations: (): Promise<readonly CspViolationEntry[]> =>
            page.evaluate(() => window.__cspViolations ?? []),
        pageErrors
    };
}

/**
 * Assert that a happy-path page recorded zero CSP violations, zero uncaught page errors, and zero console errors.
 * @param diagnostics - Active BrowserDiagnosticsHandle for the Playwright page.
 */
export async function expectZeroBrowserErrors(
    diagnostics: BrowserDiagnosticsHandle
): Promise<void> {
    expect(await diagnostics.getCspViolations()).toStrictEqual([]);
    expect(diagnostics.pageErrors).toStrictEqual([]);
    expect(diagnostics.consoleErrors).toStrictEqual([]);
}

/**
 * Read the served referrer policy and Content-Security-Policy meta tag contents from the live document.
 * @param page - Playwright Page instance after navigation.
 * @returns Served CSP and referrer meta attribute values.
 */
export function readDocumentSecurityMeta(
    page: Page
): Promise<DocumentSecurityMeta> {
    return page.evaluate(() => ({
        csp:
            document
                .querySelector('meta[http-equiv="Content-Security-Policy"]')
                ?.getAttribute('content') ?? '',
        referrer:
            document
                .querySelector('meta[name="referrer"]')
                ?.getAttribute('content') ?? ''
    }));
}

/**
 * Assert that a target element is rendered visibly with expected computed opacity and visibility.
 * Uses Playwright auto-retrying poll so short CSS entrance animations settle deterministically.
 * @param page - Playwright Page instance.
 * @param selector - CSS selector of the element to inspect.
 * @param expectedOpacity - Expected computed opacity string (defaults to '1').
 */
export async function expectComputedVisible(
    page: Page,
    selector: string,
    expectedOpacity = '1'
): Promise<void> {
    await expect
        .poll(async () =>
            page.evaluate((sel: string) => {
                const el = document.querySelector(sel);

                if (el === null) {
                    return null;
                }

                const style = getComputedStyle(el);

                return {
                    isDisplayed: style.display !== 'none',
                    opacity: style.opacity,
                    visibility: style.visibility
                };
            }, selector)
        )
        .toStrictEqual({
            isDisplayed: true,
            opacity: expectedOpacity,
            visibility: 'visible'
        });
}

/**
 * Wait deterministically for a specified number of browser animation frames to complete.
 * Useful as a paint/microtask completion boundary for negative assertions without arbitrary wall-clock sleeps.
 * @param page - Playwright Page instance.
 * @param frames - Number of consecutive requestAnimationFrame cycles to await (defaults to 2).
 */
export async function waitForAnimationFrames(
    page: Page,
    frames = 2
): Promise<void> {
    await page.evaluate(
        (count: number) =>
            new Promise<void>((resolve) => {
                let remaining = Math.max(1, Math.trunc(count));
                const tick = (): void => {
                    remaining -= 1;

                    if (remaining <= 0) {
                        resolve();

                        return;
                    }

                    requestAnimationFrame(tick);
                };

                requestAnimationFrame(tick);
            }),
        frames
    );
}

/**
 * Wait deterministically for all finite CSS animations/transitions on the page to settle, followed by two paint frames.
 * Infinite keyframe loaders are excluded so this helper never hangs.
 * @param page - Playwright Page instance.
 */
export async function waitForFiniteAnimations(page: Page): Promise<void> {
    await page.evaluate(async () => {
        const finiteAnims = document.getAnimations().filter((anim) => {
            const iterations = anim.effect?.getComputedTiming().iterations;

            return (
                anim.playState === 'running' &&
                typeof iterations === 'number' &&
                Number.isFinite(iterations)
            );
        });

        await Promise.allSettled(finiteAnims.map((anim) => anim.finished));
    });
    await waitForAnimationFrames(page, 2);
}

/**
 * Capture a visual verification screenshot when E2E_SHOTS_DIR is configured; no-op in standard CI runs.
 * @param page - Playwright Page instance.
 * @param name - Base filename without extension.
 * @param fullPage - Whether to capture full scrollable document height.
 */
export async function maybeCaptureShot(
    page: Page,
    name: string,
    fullPage = false
): Promise<void> {
    const shotsDir = process.env['E2E_SHOTS_DIR']?.trim();

    if (shotsDir === undefined || shotsDir.length === 0) {
        return;
    }

    mkdirSync(shotsDir, { recursive: true });
    await page.screenshot({
        fullPage,
        path: join(shotsDir, `${name}.png`)
    });
}

/**
 * Inspect rendered RGBA pixel metrics on #subtitle-canvas in real Chromium.
 * @param page - Playwright Page instance.
 * @returns Aggregated opaque pixel counts, peak RGB channels, yellow/backdrop counts, and bounding height.
 */
export function inspectSubtitleCanvasPixels(
    page: Page
): Promise<SubtitleCanvasPixelMetrics> {
    return page.evaluate(() => {
        const canvas = document.getElementById('subtitle-canvas');

        if (!(canvas instanceof HTMLCanvasElement)) {
            return {
                bboxHeight: 0,
                darkBoxPixelCount: 0,
                maxB: 0,
                maxG: 0,
                maxR: 0,
                opaquePixelCount: 0,
                yellowPixelCount: 0
            };
        }

        const ctx = canvas.getContext('2d');

        if (ctx === null) {
            return {
                bboxHeight: 0,
                darkBoxPixelCount: 0,
                maxB: 0,
                maxG: 0,
                maxR: 0,
                opaquePixelCount: 0,
                yellowPixelCount: 0
            };
        }

        const { data, height, width } = ctx.getImageData(
            0,
            0,
            canvas.width,
            canvas.height
        );
        let darkBoxPixelCount = 0;
        let maxB = 0;
        let maxG = 0;
        let maxR = 0;
        let maxY = -1;
        let minY = height;
        let opaquePixelCount = 0;
        let yellowPixelCount = 0;

        for (let y = 0; y < height; y += 1) {
            for (let x = 0; x < width; x += 1) {
                const idx = (y * width + x) * 4;
                const r = data[idx] ?? 0;
                const g = data[idx + 1] ?? 0;
                const b = data[idx + 2] ?? 0;
                const a = data[idx + 3] ?? 0;

                if (a > 0) {
                    if (y < minY) {
                        minY = y;
                    }

                    if (y > maxY) {
                        maxY = y;
                    }
                }

                if (a === 255) {
                    opaquePixelCount += 1;

                    if (r > maxR) {
                        maxR = r;
                    }

                    if (g > maxG) {
                        maxG = g;
                    }

                    if (b > maxB) {
                        maxB = b;
                    }

                    if (r >= 165 && g >= 140 && r - b >= 50) {
                        yellowPixelCount += 1;
                    }
                } else if (
                    r <= 10 &&
                    g <= 10 &&
                    b <= 10 &&
                    a >= 160 &&
                    a <= 220
                ) {
                    darkBoxPixelCount += 1;
                }
            }
        }

        return {
            bboxHeight: maxY >= minY ? maxY - minY + 1 : 0,
            darkBoxPixelCount,
            maxB,
            maxG,
            maxR,
            opaquePixelCount,
            yellowPixelCount
        };
    });
}

/**
 * Audit steady-state video playback against strict Chromecast Ultra 512 MB RAM & GPU budgets.
 * Verifies zero running animations, zero blur/backdrop-filter, zero <cast-media-player> elements,
 * and display: none across every inactive screen and overlay.
 * @param page - Playwright Page instance in steady-state body.playback.
 */
export async function expectSteadyStatePlaybackGpuAudit(
    page: Page
): Promise<void> {
    const audit = await page.evaluate(() => {
        const inactiveSelectors = [
            '#boot-stage',
            '#waiting-container',
            '#waiting-container-backdrop',
            '#waiting-backdrop-alt',
            '#loading-overlay',
            '#music-overlay',
            '#audiobook-overlay',
            '#photo-stage',
            '#syncplay-lobby',
            '#error-screen',
            '.detailContent',
            '#details-backdrop-a',
            '#details-backdrop-b',
            '#pause-hud',
            '#browse-shelf',
            '#music-visualizer',
            '#touch-controls',
            '#livetv-bar',
            '#rebuffer-scrim',
            '#waiting-date',
            ...(document.body.classList.contains('has-client-subtitle')
                ? []
                : ['#subtitle-canvas'])
        ];
        const nonHiddenInactive: Record<string, string> = {};

        for (const selector of inactiveSelectors) {
            const el = document.querySelector(selector);

            if (el === null) {
                nonHiddenInactive[selector] = 'MISSING';
                continue;
            }

            const display = getComputedStyle(el).display;

            if (display !== 'none') {
                nonHiddenInactive[selector] = display;
            }
        }

        let backdropBlurCount = 0;
        let blurCount = 0;
        let fixedHidden = 0;

        for (const el of document.querySelectorAll('*')) {
            if (el.getClientRects().length === 0) {
                continue;
            }

            const cs = getComputedStyle(el);

            if (cs.filter.includes('blur')) {
                blurCount += 1;
            }

            if (cs.backdropFilter.includes('blur')) {
                backdropBlurCount += 1;
            }

            if (cs.position === 'fixed' && cs.visibility === 'hidden') {
                fixedHidden += 1;
            }
        }

        return {
            backdropBlurCount,
            blurCount,
            bodyHasPlayback: document.body.classList.contains('playback'),
            castMediaPlayerCount:
                document.querySelectorAll('cast-media-player').length,
            fixedHidden,
            nonHiddenInactive,
            runningAnims: document
                .getAnimations()
                .filter((anim) => anim.playState === 'running').length
        };
    });

    expect(audit.bodyHasPlayback).toBe(true);
    expect(audit.castMediaPlayerCount).toBe(0);
    expect(audit.runningAnims).toBe(0);
    expect(audit.blurCount).toBe(0);
    expect(audit.backdropBlurCount).toBe(0);
    expect(audit.fixedHidden).toBe(0);
    expect(audit.nonHiddenInactive).toStrictEqual({});
}

/**
 * Assert that neither localStorage nor sessionStorage contains any auth tokens or secrets.
 * @param page - Playwright Page instance.
 */
export async function expectZeroStoredAuthTokens(page: Page): Promise<void> {
    const entries = await page.evaluate(() => {
        const collect = (storage: Storage): Record<string, string> => {
            const out: Record<string, string> = {};

            for (let i = 0; i < storage.length; i += 1) {
                const key = storage.key(i);

                if (key !== null) {
                    out[key] = storage.getItem(key) ?? '';
                }
            }

            return out;
        };

        return {
            local: collect(window.localStorage),
            session: collect(window.sessionStorage)
        };
    });
    const combined = JSON.stringify(entries);

    expect(combined).not.toContain('settings-tok');
    expect(combined).not.toContain('e2e-token');
    expect(combined).not.toContain('token-qc-e2e');
    expect(combined).not.toContain('s3cr3t');

    for (const key of [
        ...Object.keys(entries.local),
        ...Object.keys(entries.session)
    ]) {
        expect(key).not.toMatch(/token|auth|session|password/i);
    }
}

/**
 * Parse the structured Nord Telemetry Nerd Card DOM from #stats-overlay.
 * @param page - Playwright Page instance.
 * @returns Parsed header, method badge, and label/value telemetry rows.
 */
export function readStatsCard(page: Page): Promise<ParsedStatsCard> {
    return page.evaluate(() => {
        const container = document.getElementById('stats-overlay');
        const header = container?.querySelector('.statsHeader') ?? null;
        const titleEl = container?.querySelector('.statsTitle') ?? null;
        const badgeEl = container?.querySelector('.statsMethodBadge') ?? null;
        const grid = container?.querySelector('.statsGrid') ?? null;
        const labels = Array.from(
            container?.querySelectorAll('.statsLabel') ?? []
        );
        const values = Array.from(
            container?.querySelectorAll('.statsValue') ?? []
        );
        const rows: Record<string, string> = {};

        for (let i = 0; i < Math.min(labels.length, values.length); i += 1) {
            const label = labels[i]?.textContent.trim() ?? '';
            const value = values[i]?.textContent.trim() ?? '';

            if (label.length > 0) {
                rows[label] = value;
            }
        }

        return {
            hasGrid: grid !== null,
            hasHeader: header !== null,
            methodBadge: badgeEl?.textContent.trim() ?? '',
            rows,
            title: titleEl?.textContent.trim() ?? '',
            visible:
                container !== null && !container.classList.contains('d-none')
        };
    });
}

/**
 * Extract Width, Height, and VideoLevel LessThanEqual bounds from DeviceProfile Video CodecProfiles for a codec.
 * @param codecProfiles - DeviceProfile CodecProfiles array.
 * @param codec - Video codec identifier (e.g. 'h264', 'hevc').
 * @returns List of constrained resolution bounds advertised for the codec.
 */
export function extractVideoResolutionBounds(
    codecProfiles: readonly Readonly<Record<string, unknown>>[],
    codec: string
): readonly VideoCodecResolutionBounds[] {
    const bounds: VideoCodecResolutionBounds[] = [];

    for (const profile of codecProfiles) {
        if (profile['Type'] !== 'Video' || profile['Codec'] !== codec) {
            continue;
        }

        const conditions = readRecordArray(profile, 'Conditions');
        let height: number | null = null;
        let maxLevel: number | null = null;
        let width: number | null = null;

        for (const cond of conditions) {
            if (cond['Condition'] !== 'LessThanEqual') {
                continue;
            }

            const value = Number(cond['Value']);

            if (!Number.isFinite(value)) {
                continue;
            }

            if (cond['Property'] === 'Width') {
                width = value;
            } else if (cond['Property'] === 'Height') {
                height = value;
            } else if (cond['Property'] === 'VideoLevel') {
                maxLevel = value;
            }
        }

        if (width !== null && height !== null) {
            bounds.push({ height, maxLevel, width });
        }
    }

    return bounds;
}
