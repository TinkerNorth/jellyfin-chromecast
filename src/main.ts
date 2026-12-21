import { version as clientVersion } from '../package.json';
import { bootstrapReceiver } from './app/receiverBoot';
import { createCafRuntime } from './cast/cafRuntime';
import { createInputController } from './ui/inputController';
import { createDomRenderer } from './ui/renderer';

bootstrapReceiver({
    clientVersion,
    createCastRuntime: createCafRuntime,
    createInput: createInputController,
    createRenderer: createDomRenderer,
    doc: document,
    isCafAvailable: (): boolean =>
        typeof cast !== 'undefined' && typeof cast.framework !== 'undefined',
    loadStyles: (): Promise<unknown> => import('./css/receiver.css'),
    win: window
});
