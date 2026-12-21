import type { CastRuntimePort } from '../cast/types';
import type {
    InputController,
    InputControllerHandlers
} from '../ui/inputController';
import type { DomRenderer } from '../ui/renderer';
import { createReceiverInputHandlers } from './inputBindings';
import {
    createReceiver,
    type ReceiverController,
    type ReceiverDependencies
} from './receiver';

export const CAF_UNAVAILABLE_MESSAGE =
    'Unable to initialize Google Cast. Please reload.';
export const STYLES_LOAD_ERROR_MESSAGE =
    'Unable to load receiver styles. Please reload.';

export type BootableReceiver = Pick<
    ReceiverController,
    'dispatch' | 'dispose' | 'getState' | 'shutdown' | 'start'
>;

export interface ReceiverBootDependencies {
    readonly clientVersion: string;
    readonly createCastRuntime: () => CastRuntimePort;
    readonly createInput: (
        doc: Document,
        handlers: InputControllerHandlers
    ) => InputController;
    readonly createReceiverController?: (
        deps: ReceiverDependencies
    ) => BootableReceiver;
    readonly createRenderer: (
        doc: Document,
        displaySupported: boolean
    ) => DomRenderer;
    readonly doc: Document;
    readonly isCafAvailable: () => boolean;
    readonly loadStyles: () => Promise<unknown>;
    readonly win: Pick<Window, 'addEventListener'>;
}

/**
 * Display a Stage 1 boot status error message without throwing when #boot-status is absent.
 * @param doc - Active DOM document.
 * @param message - User-facing status text for #boot-status.
 */
function renderBootStatusMessage(doc: Document, message: string): void {
    const bootStatus = doc.getElementById('boot-status');

    if (bootStatus !== null) {
        bootStatus.textContent = message;
    }
}

/**
 * Boot orchestrator managing CAF SDK readiness wait, deferred CSS loading,
 * receiver controller wiring, input bindings, and idempotent unload shutdown.
 */
export class ReceiverBootstrapper {
    private booted = false;
    private readonly deps: ReceiverBootDependencies;
    private loadListenerRegistered = false;

    /**
     * Construct a ReceiverBootstrapper with injected platform adapters.
     * @param deps - Runtime factories, DOM handles, CAF readiness check, and style loader.
     */
    public constructor(deps: ReceiverBootDependencies) {
        this.deps = deps;
    }

    /**
     * Load deferred receiver styles, verify CAF SDK availability, and initialize the receiver controller once.
     * @returns Promise resolving to true when the receiver booted, or false when deferred/aborted/already booted.
     */
    public readonly boot = async (): Promise<boolean> => {
        if (this.booted) {
            return false;
        }

        if (!this.deps.isCafAvailable()) {
            if (this.deps.doc.readyState !== 'complete') {
                if (!this.loadListenerRegistered) {
                    this.loadListenerRegistered = true;
                    this.deps.win.addEventListener(
                        'load',
                        () => {
                            void this.boot();
                        },
                        { once: true }
                    );
                }

                return false;
            }

            renderBootStatusMessage(this.deps.doc, CAF_UNAVAILABLE_MESSAGE);

            return false;
        }

        this.booted = true;

        try {
            await this.deps.loadStyles();
        } catch {
            renderBootStatusMessage(this.deps.doc, STYLES_LOAD_ERROR_MESSAGE);

            return false;
        }

        const castRuntime = this.deps.createCastRuntime();
        const renderer = this.deps.createRenderer(this.deps.doc, true);
        const receiverFactory =
            this.deps.createReceiverController ?? createReceiver;
        const receiver = receiverFactory({
            castRuntime,
            clientVersion: this.deps.clientVersion,
            renderer
        });
        const inputController = this.deps.createInput(
            this.deps.doc,
            createReceiverInputHandlers({
                dispatch: receiver.dispatch,
                getCurrentTimeSec: castRuntime.getCurrentTimeSec,
                getState: receiver.getState
            })
        );

        let shuttingDown = false;
        const handleShutdown = (): void => {
            if (shuttingDown) {
                return;
            }

            shuttingDown = true;
            inputController.dispose();
            receiver.shutdown();
        };

        this.deps.win.addEventListener('pagehide', handleShutdown, {
            once: true
        });
        this.deps.win.addEventListener('beforeunload', handleShutdown, {
            once: true
        });

        receiver.start();

        return true;
    };

    /**
     * Trigger boot immediately if the DOM is ready, or defer until DOMContentLoaded.
     */
    public readonly mount = (): void => {
        if (this.deps.doc.readyState !== 'loading') {
            void this.boot();

            return;
        }

        this.deps.win.addEventListener(
            'DOMContentLoaded',
            () => {
                void this.boot();
            },
            { once: true }
        );
    };
}

/**
 * Create a ReceiverBootstrapper without immediately mounting it.
 * @param deps - Injected boot dependencies.
 * @returns ReceiverBootstrapper instance.
 */
export function createReceiverBoot(
    deps: ReceiverBootDependencies
): ReceiverBootstrapper {
    return new ReceiverBootstrapper(deps);
}

/**
 * Create and immediately mount a ReceiverBootstrapper for the composition root.
 * @param deps - Injected boot dependencies.
 * @returns Mounted ReceiverBootstrapper instance.
 */
export function bootstrapReceiver(
    deps: ReceiverBootDependencies
): ReceiverBootstrapper {
    const bootstrapper = new ReceiverBootstrapper(deps);

    bootstrapper.mount();

    return bootstrapper;
}
