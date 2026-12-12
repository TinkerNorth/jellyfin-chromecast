// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
    installCastTestHarness,
    mountReceiverDom,
    type CastTestHarness
} from '../test/castTestHarness';
import {
    startReceiver,
    type ReceiverRuntime
} from '../components/maincontroller';

describe('receiver bootstrap lifecycle', () => {
    let harness: CastTestHarness;
    let runtime: ReceiverRuntime | undefined;

    beforeEach(() => {
        harness = installCastTestHarness();
        mountReceiverDom();
        runtime = undefined;
    });

    afterEach(() => {
        runtime?.dispose();
    });

    test('importing maincontroller does not start the Cast receiver context', () => {
        expect(harness.context.isStarted()).toBe(false);
        expect(harness.playerManager.listenerCount()).toBe(0);
    });

    test('startReceiver boots CAF with Shaka HLS, controls, and listeners', () => {
        runtime = startReceiver(
            harness.context as unknown as framework.CastReceiverContext
        );

        expect(harness.context.isStarted()).toBe(true);
        expect(harness.context.startedOptions?.useShakaForHls).toBe(true);
        expect(
            harness.context.startedOptions?.playbackConfig?.autoResumeDuration
        ).toBe(5);
        expect(harness.controls.cleared).toBe(true);
        expect(harness.controls.assignments).toStrictEqual([
            {
                button: 'SEEK_BACKWARD_15',
                slot: 'SLOT_PRIMARY_1'
            },
            {
                button: 'SEEK_FORWARD_15',
                slot: 'SLOT_PRIMARY_2'
            }
        ]);
        expect(
            harness.context.customListenerCount('urn:x-cast:com.connectsdk')
        ).toBe(1);
    });

    test('hides document body on READY when device has no display support', () => {
        harness.context.setDeviceCapabilities({
            display_supported: false,
            is_hdr_supported: false
        });

        runtime = startReceiver(
            harness.context as unknown as framework.CastReceiverContext
        );

        expect(document.body.style.display).toBe('');

        harness.context.emitSystemEvent('ready');

        expect(document.body.style.display).toBe('none');
    });

    test('dispose cleanly unregisters all player, custom, and system listeners', () => {
        runtime = startReceiver(
            harness.context as unknown as framework.CastReceiverContext
        );

        expect(harness.playerManager.listenerCount()).toBeGreaterThan(0);
        expect(harness.context.systemListenerCount()).toBeGreaterThan(0);

        runtime.dispose();
        runtime = undefined;

        expect(harness.playerManager.listenerCount()).toBe(0);
        expect(
            harness.context.customListenerCount('urn:x-cast:com.connectsdk')
        ).toBe(0);
        expect(harness.context.systemListenerCount()).toBe(0);
    });
});
