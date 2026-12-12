import { describe, expect, test } from 'vitest';
import { GenerationGate } from '../generationGate';
import {
    computePositionTicks,
    createEmptyPlaybackSession,
    createPlaybackSession,
    withPlaybackSession
} from '../playbackSession';

describe('PlaybackSession immutability and tick math', () => {
    test('createEmptyPlaybackSession returns a frozen baseline session', () => {
        const session = createEmptyPlaybackSession();

        expect(Object.isFrozen(session)).toBe(true);
        expect(session.itemId).toBe('');
        expect(session.playSessionId).toBe('');
        expect(session.isChangingStream).toBe(false);
    });

    test('withPlaybackSession returns a new frozen object without mutating the original', () => {
        const initial = createEmptyPlaybackSession();
        const updated = withPlaybackSession(initial, {
            isChangingStream: true,
            itemId: 'item-42',
            subtitleStreamIndex: 3
        });

        expect(Object.isFrozen(updated)).toBe(true);
        expect(updated).not.toBe(initial);
        expect(initial.itemId).toBe('');
        expect(initial.isChangingStream).toBe(false);
        expect(updated.itemId).toBe('item-42');
        expect(updated.isChangingStream).toBe(true);
        expect(updated.subtitleStreamIndex).toBe(3);
    });

    test('computePositionTicks rounds fractional seconds to integer ticks for client-seekable streams', () => {
        const session = createPlaybackSession(
            {
                audioStreamIndex: 1,
                canClientSeek: true,
                canSeek: true,
                itemId: 'movie-1',
                liveStreamId: null,
                mediaSourceId: 'src-1',
                playMethod: 'DirectStream',
                playSessionId: 'sess-1',
                runtimeTicks: 1000000000,
                startPositionTicks: 300000000,
                subtitleStreamIndex: null
            },
            { Id: 'movie-1', MediaType: 'Video' },
            { Id: 'src-1' }
        );

        expect(computePositionTicks(session, 12.34567891)).toBe(123456789);
        expect(
            Number.isInteger(computePositionTicks(session, 12.34567891))
        ).toBe(true);
    });

    test('computePositionTicks adds startPositionTicks offset for server-seeked streams', () => {
        const session = createPlaybackSession(
            {
                audioStreamIndex: 1,
                canClientSeek: false,
                canSeek: true,
                itemId: 'movie-1',
                liveStreamId: null,
                mediaSourceId: 'src-1',
                playMethod: 'Transcode',
                playSessionId: 'sess-1',
                runtimeTicks: 1000000000,
                startPositionTicks: 600000000,
                subtitleStreamIndex: null
            },
            { Id: 'movie-1', MediaType: 'Video' },
            { Id: 'src-1' }
        );

        expect(computePositionTicks(session, 15.5)).toBe(755000000);
    });

    test('computePositionTicks guards against non-finite and negative media times', () => {
        const session = createEmptyPlaybackSession();

        expect(computePositionTicks(session, Number.NaN)).toBe(0);
        expect(computePositionTicks(session, -10)).toBe(0);
        expect(computePositionTicks(session, Number.POSITIVE_INFINITY)).toBe(0);
    });
});

describe('GenerationGate single-flight cancellation', () => {
    test('begin supersedes and aborts the previous generation', () => {
        const gate = new GenerationGate();
        const first = gate.begin();

        expect(gate.isCurrent(first.generation)).toBe(true);
        expect(first.signal.aborted).toBe(false);

        const second = gate.begin();

        expect(first.signal.aborted).toBe(true);
        expect(gate.isCurrent(first.generation)).toBe(false);
        expect(gate.isCurrent(second.generation)).toBe(true);
        expect(second.signal.aborted).toBe(false);
    });

    test('cancel aborts the active generation without starting another', () => {
        const gate = new GenerationGate();
        const token = gate.begin();

        gate.cancel();

        expect(token.signal.aborted).toBe(true);
        expect(gate.isCurrent(token.generation)).toBe(false);
    });
});
