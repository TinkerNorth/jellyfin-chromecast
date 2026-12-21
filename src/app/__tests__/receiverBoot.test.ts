// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { BREADCRUMBS_STORAGE_KEY } from '../../domain/breadcrumbs';
import { createInitialState } from '../../domain/state';
import { FakeCastRuntime, mountReceiverDom } from '../../test/fakeCastRuntime';
import type {
    InputController,
    InputControllerHandlers
} from '../../ui/inputController';
import { createDomRenderer } from '../../ui/renderer';
import {
    loadPersistedBreadcrumbs,
    resolveBreadcrumbStorage,
    savePersistedBreadcrumbs
} from '../breadcrumbStorage';
import {
    bootstrapReceiver,
    CAF_UNAVAILABLE_MESSAGE,
    createReceiverBoot,
    STYLES_LOAD_ERROR_MESSAGE
} from '../receiverBoot';

/**
 * Flush queued microtasks without relying on timers.
 * @returns Promise resolving after microtask turns.
 */
async function flushMicrotasks(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
}

/**
 * Minimal in-memory Storage double for breadcrumb storage tests.
 */
class MemoryStorage {
    private readonly entries = new Map<string, string>();

    /**
     * Read a stored key.
     * @param key - Storage key.
     * @returns Stored string or null.
     */
    public getItem(key: string): string | null {
        return this.entries.get(key) ?? null;
    }

    /**
     * Persist a key-value pair.
     * @param key - Storage key.
     * @param value - Value to store.
     */
    public setItem(key: string, value: string): void {
        this.entries.set(key, value);
    }
}

describe('breadcrumbStorage', () => {
    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    test('resolves browser storage by default, honors explicit overrides, and round-trips breadcrumbs', () => {
        const browserPair = resolveBreadcrumbStorage();

        expect(browserPair.primary).toBe(window.localStorage);
        expect(browserPair.fallback).toBe(window.sessionStorage);

        savePersistedBreadcrumbs(
            [{ detail: 'ready', kind: 'boot', timestampMs: 1_000 }],
            browserPair
        );
        expect(localStorage.getItem(BREADCRUMBS_STORAGE_KEY)).toContain(
            '"kind":"boot"'
        );
        expect(loadPersistedBreadcrumbs(browserPair)).toStrictEqual([
            { detail: 'ready', kind: 'boot', timestampMs: 1_000 }
        ]);

        const customPrimary = new MemoryStorage();
        const customFallback = new MemoryStorage();
        const customPair = resolveBreadcrumbStorage({
            fallback: customFallback,
            primary: customPrimary
        });

        expect(customPair.primary).toBe(customPrimary);
        expect(customPair.fallback).toBe(customFallback);

        const nullPair = resolveBreadcrumbStorage({
            fallback: null,
            primary: null
        });

        expect(nullPair).toStrictEqual({ fallback: null, primary: null });
    });

    test('handles restricted Storage getters that throw and environments without window', () => {
        const localDescriptor = Object.getOwnPropertyDescriptor(
            window,
            'localStorage'
        );
        const sessionDescriptor = Object.getOwnPropertyDescriptor(
            window,
            'sessionStorage'
        );

        try {
            Object.defineProperty(window, 'localStorage', {
                configurable: true,
                get: (): Storage => {
                    throw new Error('SecurityError');
                }
            });
            Object.defineProperty(window, 'sessionStorage', {
                configurable: true,
                get: (): Storage => {
                    throw new Error('SecurityError');
                }
            });

            expect(resolveBreadcrumbStorage()).toStrictEqual({
                fallback: null,
                primary: null
            });
        } finally {
            if (localDescriptor !== undefined) {
                Object.defineProperty(window, 'localStorage', localDescriptor);
            }

            if (sessionDescriptor !== undefined) {
                Object.defineProperty(
                    window,
                    'sessionStorage',
                    sessionDescriptor
                );
            }
        }

        vi.stubGlobal('window', undefined);
        expect(resolveBreadcrumbStorage()).toStrictEqual({
            fallback: null,
            primary: null
        });
    });
});

describe('receiverBoot', () => {
    beforeEach(() => {
        mountReceiverDom(document);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        document.body.replaceChildren();
    });

    test('waits for window load when CAF is unavailable before document complete, avoids duplicate load listeners, and renders CAF error once complete', async () => {
        const winListeners = new Map<string, (() => void)[]>();
        const win: Pick<Window, 'addEventListener'> = {
            addEventListener: vi.fn(
                (
                    type: string,
                    listener: EventListenerOrEventListenerObject
                ) => {
                    const list = winListeners.get(type) ?? [];

                    if (typeof listener === 'function') {
                        list.push(() => {
                            listener(new Event(type));
                        });
                    }

                    winListeners.set(type, list);
                }
            )
        };
        let readyState: DocumentReadyState = 'interactive';

        Object.defineProperty(document, 'readyState', {
            configurable: true,
            get: (): DocumentReadyState => readyState
        });

        const loadStyles = vi.fn(() => Promise.resolve());
        const bootController = createReceiverBoot({
            clientVersion: '5.0.0',
            createCastRuntime: () => new FakeCastRuntime(),
            createInput: () => ({ dispose: vi.fn() }),
            createRenderer: (doc, displaySupported) =>
                createDomRenderer(doc, displaySupported),
            doc: document,
            isCafAvailable: () => false,
            loadStyles,
            win
        });

        expect(await bootController.boot()).toBe(false);
        expect(await bootController.boot()).toBe(false);
        expect(winListeners.get('load')).toHaveLength(1);
        expect(loadStyles).not.toHaveBeenCalled();

        // Simulate window load completing while CAF SDK is still unavailable
        readyState = 'complete';
        winListeners.get('load')?.[0]?.();
        await flushMicrotasks();

        expect(document.getElementById('boot-status')?.textContent).toBe(
            CAF_UNAVAILABLE_MESSAGE
        );

        // Safely handles missing #boot-status element without throwing
        document.getElementById('boot-status')?.remove();
        expect(await bootController.boot()).toBe(false);
    });

    test('renders style load error message when deferred CSS import fails and prevents re-booting', async () => {
        Object.defineProperty(document, 'readyState', {
            configurable: true,
            get: (): DocumentReadyState => 'complete'
        });

        const createCastRuntime = vi.fn(() => new FakeCastRuntime());
        const bootController = createReceiverBoot({
            clientVersion: '5.0.0',
            createCastRuntime,
            createInput: () => ({ dispose: vi.fn() }),
            createRenderer: (doc, displaySupported) =>
                createDomRenderer(doc, displaySupported),
            doc: document,
            isCafAvailable: () => true,
            loadStyles: () => Promise.reject(new Error('css network fail')),
            win: window
        });

        expect(await bootController.boot()).toBe(false);
        expect(document.getElementById('boot-status')?.textContent).toBe(
            STYLES_LOAD_ERROR_MESSAGE
        );
        expect(createCastRuntime).not.toHaveBeenCalled();

        // Subsequent boot() calls are idempotent no-ops once booted flag is set
        expect(await bootController.boot()).toBe(false);
    });

    test('mounts immediately when readyState !== loading, wires receiver + input bindings, and handles idempotent pagehide/beforeunload shutdown', async () => {
        const winListeners = new Map<string, (() => void)[]>();
        const win: Pick<Window, 'addEventListener'> = {
            addEventListener: vi.fn(
                (
                    type: string,
                    listener: EventListenerOrEventListenerObject
                ) => {
                    const list = winListeners.get(type) ?? [];

                    if (typeof listener === 'function') {
                        list.push(() => {
                            listener(new Event(type));
                        });
                    }

                    winListeners.set(type, list);
                }
            )
        };

        Object.defineProperty(document, 'readyState', {
            configurable: true,
            get: (): DocumentReadyState => 'complete'
        });

        const runtime = new FakeCastRuntime();
        let capturedHandlers: InputControllerHandlers | undefined;
        const inputDispose = vi.fn();

        bootstrapReceiver({
            clientVersion: '5.0.0',
            createCastRuntime: () => runtime,
            createInput: (_doc, handlers): InputController => {
                capturedHandlers = handlers;

                return { dispose: inputDispose };
            },
            createRenderer: (doc, displaySupported) =>
                createDomRenderer(doc, displaySupported),
            doc: document,
            isCafAvailable: () => true,
            loadStyles: () => Promise.resolve(),
            win
        });

        await flushMicrotasks();

        expect(runtime.started).toBe(true);
        expect(capturedHandlers).toBeDefined();

        // Trigger wired input callback
        capturedHandlers?.onToggleStats();

        // Trigger both pagehide and beforeunload -> shutdown runs once
        winListeners.get('pagehide')?.[0]?.();
        winListeners.get('beforeunload')?.[0]?.();
        expect(inputDispose).toHaveBeenCalledTimes(1);
    });

    test('defers boot until DOMContentLoaded when document.readyState is loading and supports injected createReceiverController', async () => {
        const winListeners = new Map<string, (() => void)[]>();
        const win: Pick<Window, 'addEventListener'> = {
            addEventListener: vi.fn(
                (
                    type: string,
                    listener: EventListenerOrEventListenerObject
                ) => {
                    const list = winListeners.get(type) ?? [];

                    if (typeof listener === 'function') {
                        list.push(() => {
                            listener(new Event(type));
                        });
                    }

                    winListeners.set(type, list);
                }
            )
        };

        Object.defineProperty(document, 'readyState', {
            configurable: true,
            get: (): DocumentReadyState => 'loading'
        });

        const startSpy = vi.fn();
        const shutdownSpy = vi.fn();
        const dispatchSpy = vi.fn();
        const inputDispose = vi.fn();

        bootstrapReceiver({
            clientVersion: '5.0.0',
            createCastRuntime: () => new FakeCastRuntime(),
            createInput: () => ({ dispose: inputDispose }),
            createReceiverController: () =>
                Object.freeze({
                    dispatch: dispatchSpy,
                    dispose: vi.fn(),
                    getState: () => createInitialState(),
                    shutdown: shutdownSpy,
                    start: startSpy
                }),
            createRenderer: (doc, displaySupported) =>
                createDomRenderer(doc, displaySupported),
            doc: document,
            isCafAvailable: () => true,
            loadStyles: () => Promise.resolve(),
            win
        });

        expect(startSpy).not.toHaveBeenCalled();
        expect(winListeners.get('DOMContentLoaded')).toHaveLength(1);

        winListeners.get('DOMContentLoaded')?.[0]?.();
        await flushMicrotasks();

        expect(startSpy).toHaveBeenCalledTimes(1);
        winListeners.get('beforeunload')?.[0]?.();
        winListeners.get('pagehide')?.[0]?.();
        expect(inputDispose).toHaveBeenCalledTimes(1);
        expect(shutdownSpy).toHaveBeenCalledTimes(1);
    });
});
