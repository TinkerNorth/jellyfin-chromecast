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

window.addEventListener(
    'beforeunload',
    () => {
        receiver.dispose();
    },
    { once: true }
);

receiver.start();
