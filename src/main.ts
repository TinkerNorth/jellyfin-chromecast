import { version as clientVersion } from '../package.json';
import { createReceiver } from './app/receiver';
import { createCafRuntime } from './cast/cafRuntime';
import './css/receiver.css';
import { createDomRenderer } from './ui/renderer';

const castRuntime = createCafRuntime();
const { displaySupported } = castRuntime.getRawDeviceCapabilities();
const renderer = createDomRenderer(document, displaySupported);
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
