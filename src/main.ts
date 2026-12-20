import { version as clientVersion } from '../package.json';
import { createReceiver } from './app/receiver';
import { createCafRuntime } from './cast/cafRuntime';
import { createDomRenderer } from './ui/renderer';

const CAF_UNAVAILABLE_MESSAGE =
    'Unable to initialize Google Cast. Please reload.';
const STYLES_LOAD_ERROR_MESSAGE =
    'Unable to load receiver styles. Please reload.';

let booted = false;
let loadListenerRegistered = false;

/**
 * Determine whether the Google Cast Receiver Framework SDK global is available.
 * @returns True when cast.framework is defined.
 */
function isCafSdkAvailable(): boolean {
    return typeof cast !== 'undefined' && typeof cast.framework !== 'undefined';
}

/**
 * Display a Stage 1 boot status error message without throwing.
 * @param message - User-facing status text for #boot-status.
 */
function renderBootStatusMessage(message: string): void {
    const bootStatus = document.getElementById('boot-status');

    if (bootStatus) {
        bootStatus.textContent = message;
    }
}

/**
 * Load deferred receiver styles, verify CAF SDK availability, and initialize the receiver controller once.
 * @returns Promise resolving after boot completes or defers.
 */
async function bootReceiver(): Promise<void> {
    if (booted) {
        return;
    }

    if (!isCafSdkAvailable()) {
        if (document.readyState !== 'complete') {
            if (!loadListenerRegistered) {
                loadListenerRegistered = true;
                window.addEventListener(
                    'load',
                    () => {
                        void bootReceiver();
                    },
                    { once: true }
                );
            }

            return;
        }

        renderBootStatusMessage(CAF_UNAVAILABLE_MESSAGE);

        return;
    }

    booted = true;

    try {
        await import('./css/receiver.css');
    } catch {
        renderBootStatusMessage(STYLES_LOAD_ERROR_MESSAGE);

        return;
    }

    const castRuntime = createCafRuntime();
    const renderer = createDomRenderer(document, true);
    const receiver = createReceiver({
        castRuntime,
        clientVersion,
        renderer
    });

    let shuttingDown = false;

    /**
     * Flush active transcode sessions and dispose receiver resources once on page unload.
     */
    function handleShutdown(): void {
        if (shuttingDown) {
            return;
        }

        shuttingDown = true;
        receiver.shutdown();
    }

    window.addEventListener('pagehide', handleShutdown, { once: true });
    window.addEventListener('beforeunload', handleShutdown, { once: true });

    receiver.start();
}

if (document.readyState !== 'loading') {
    void bootReceiver();
} else {
    window.addEventListener(
        'DOMContentLoaded',
        () => {
            void bootReceiver();
        },
        { once: true }
    );
}
