// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
    createInputController,
    type InputController,
    type InputControllerHandlers
} from '../inputController';

interface MockHandlers {
    readonly handlers: InputControllerHandlers;
    readonly onAdjustSubtitleOffset: ReturnType<
        typeof vi.fn<(deltaMs: number) => void>
    >;
    readonly onCycleCaptions: ReturnType<typeof vi.fn<() => void>>;
    readonly onCycleSleepTimer: ReturnType<typeof vi.fn<() => void>>;
    readonly onNextChapter: ReturnType<typeof vi.fn<() => void>>;
    readonly onNextTrack: ReturnType<typeof vi.fn<() => void>>;
    readonly onPlayBrowseItem: ReturnType<
        typeof vi.fn<(itemId: string) => void>
    >;
    readonly onPlayPause: ReturnType<typeof vi.fn<() => void>>;
    readonly onPreviousChapter: ReturnType<typeof vi.fn<() => void>>;
    readonly onPrevTrack: ReturnType<typeof vi.fn<() => void>>;
    readonly onResetSubtitleOffset: ReturnType<typeof vi.fn<() => void>>;
    readonly onScrubToFraction: ReturnType<
        typeof vi.fn<(fraction: number) => void>
    >;
    readonly onSeekBySec: ReturnType<typeof vi.fn<(deltaSec: number) => void>>;
    readonly onStop: ReturnType<typeof vi.fn<() => void>>;
    readonly onToggleStats: ReturnType<typeof vi.fn<() => void>>;
}

/**
 * Create a full set of Vitest spy callbacks for InputControllerHandlers.
 * @returns MockHandlers bundle with individual spies and frozen handlers object.
 */
function createMockHandlers(): MockHandlers {
    const onAdjustSubtitleOffset = vi.fn<(deltaMs: number) => void>();
    const onCycleCaptions = vi.fn<() => void>();
    const onCycleSleepTimer = vi.fn<() => void>();
    const onNextChapter = vi.fn<() => void>();
    const onNextTrack = vi.fn<() => void>();
    const onPlayBrowseItem = vi.fn<(itemId: string) => void>();
    const onPlayPause = vi.fn<() => void>();
    const onPreviousChapter = vi.fn<() => void>();
    const onPrevTrack = vi.fn<() => void>();
    const onResetSubtitleOffset = vi.fn<() => void>();
    const onScrubToFraction = vi.fn<(fraction: number) => void>();
    const onSeekBySec = vi.fn<(deltaSec: number) => void>();
    const onStop = vi.fn<() => void>();
    const onToggleStats = vi.fn<() => void>();

    return {
        handlers: {
            onAdjustSubtitleOffset,
            onCycleCaptions,
            onCycleSleepTimer,
            onNextChapter,
            onNextTrack,
            onPlayBrowseItem,
            onPlayPause,
            onPreviousChapter,
            onPrevTrack,
            onResetSubtitleOffset,
            onScrubToFraction,
            onSeekBySec,
            onStop,
            onToggleStats
        },
        onAdjustSubtitleOffset,
        onCycleCaptions,
        onCycleSleepTimer,
        onNextChapter,
        onNextTrack,
        onPlayBrowseItem,
        onPlayPause,
        onPreviousChapter,
        onPrevTrack,
        onResetSubtitleOffset,
        onScrubToFraction,
        onSeekBySec,
        onStop,
        onToggleStats
    };
}

const TEST_DOM_HTML = `<!doctype html><html><body>
        <video id="video-player"></video>
        <div id="pause-progress-track">
            <div id="pause-progress-fill"></div>
        </div>
        <div id="touch-controls">
            <button id="touch-prev" type="button"><span class="icon">Prev</span></button>
            <button id="touch-prev-chapter" type="button"><span class="icon">Prev Ch</span></button>
            <button id="touch-back" type="button">Back</button>
            <button id="touch-play-pause" type="button"><span class="icon">Play</span></button>
            <button id="touch-fwd" type="button">Fwd</button>
            <button id="touch-next-chapter" type="button"><span class="icon">Next Ch</span></button>
            <button id="touch-next" type="button">Next</button>
            <button id="touch-captions" type="button">CC</button>
            <button id="touch-sleep" type="button">Sleep</button>
        </div>
        <div id="browse-shelf" tabindex="-1">
            <button id="shelf-non-card" type="button">More</button>
            <button id="card-hidden-class" class="d-none" data-browse-item-id="hidden-1" type="button">Hidden 1</button>
            <button id="card-hidden-attr" hidden data-browse-item-id="hidden-2" type="button">Hidden 2</button>
            <button id="card-1" data-browse-item-id="item-1" type="button"><span class="card-title">Item 1</span></button>
            <button id="card-2" data-browse-item-id="item-2" type="button">Item 2</button>
            <button id="card-3" data-browse-item-id=" item-3 " type="button">Item 3</button>
            <button id="card-blank" data-browse-item-id="   " type="button">Blank</button>
            <button id="card-empty" data-browse-item-id="" type="button">Empty</button>
        </div>
        <div id="unrelated">Unrelated</div>
    </body></html>`;

/**
 * Mount the pure `<video>`, touch controls, pause scrub bar, and browse shelf fixture DOM.
 */
function mountTestDom(): void {
    const parsed = new DOMParser().parseFromString(TEST_DOM_HTML, 'text/html');
    const nodes = Array.from(parsed.body.childNodes, (node) =>
        document.importNode(node, true)
    );

    document.body.className = 'playback';
    document.body.replaceChildren(...nodes);
}

/**
 * Dispatch a cancelable KeyboardEvent on document and return the event.
 * @param init - KeyboardEventInit descriptor.
 * @returns Dispatched KeyboardEvent.
 */
function pressKey(init: KeyboardEventInit): KeyboardEvent {
    const event = new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        ...init
    });

    document.dispatchEvent(event);

    return event;
}

describe('createInputController', () => {
    let controller: InputController | null = null;

    beforeEach(() => {
        mountTestDom();
    });

    afterEach(() => {
        controller?.dispose();
        controller = null;
        document.body.replaceChildren();
        document.body.className = '';
        vi.restoreAllMocks();
    });

    test('handles playback, track, overlay, and stop remote keys and prevents default scrolling', () => {
        const spies = createMockHandlers();

        controller = createInputController(document, spies.handlers);

        expect(pressKey({ key: 'Enter' }).defaultPrevented).toBe(true);
        expect(pressKey({ key: ' ' }).defaultPrevented).toBe(true);
        expect(pressKey({ key: 'MediaPlayPause' }).defaultPrevented).toBe(true);
        expect(pressKey({ code: 'Space', key: '' }).defaultPrevented).toBe(
            true
        );
        expect(spies.onPlayPause).toHaveBeenCalledTimes(4);

        expect(pressKey({ key: 'ArrowLeft' }).defaultPrevented).toBe(true);
        expect(pressKey({ key: 'ArrowRight' }).defaultPrevented).toBe(true);
        expect(spies.onSeekBySec).toHaveBeenNthCalledWith(1, -30);
        expect(spies.onSeekBySec).toHaveBeenNthCalledWith(2, 30);

        expect(pressKey({ key: 'MediaTrackNext' }).defaultPrevented).toBe(true);
        expect(spies.onNextTrack).toHaveBeenCalledTimes(1);

        expect(pressKey({ key: 'MediaTrackPrevious' }).defaultPrevented).toBe(
            true
        );
        expect(spies.onPrevTrack).toHaveBeenCalledTimes(1);

        expect(pressKey({ code: 'KeyI', key: 'i' }).defaultPrevented).toBe(
            true
        );
        expect(pressKey({ code: 'KeyI', key: '' }).defaultPrevented).toBe(true);
        expect(pressKey({ key: 'Info' }).defaultPrevented).toBe(true);
        expect(pressKey({ key: 'KeyI' }).defaultPrevented).toBe(true);
        expect(spies.onToggleStats).toHaveBeenCalledTimes(4);

        expect(pressKey({ code: 'KeyC', key: 'c' }).defaultPrevented).toBe(
            true
        );
        expect(pressKey({ code: 'KeyC', key: '' }).defaultPrevented).toBe(true);
        expect(pressKey({ key: 'KeyC' }).defaultPrevented).toBe(true);
        expect(spies.onCycleCaptions).toHaveBeenCalledTimes(3);

        expect(pressKey({ code: 'KeyZ', key: 'z' }).defaultPrevented).toBe(
            true
        );
        expect(pressKey({ code: 'KeyZ', key: '' }).defaultPrevented).toBe(true);
        expect(pressKey({ key: 'KeyZ' }).defaultPrevented).toBe(true);
        expect(spies.onCycleSleepTimer).toHaveBeenCalledTimes(3);

        expect(pressKey({ key: 'Escape' }).defaultPrevented).toBe(true);
        expect(pressKey({ key: 'Backspace' }).defaultPrevented).toBe(true);
        expect(spies.onStop).toHaveBeenCalledTimes(2);

        // Unhandled keys and modified shortcuts do not trigger handlers or preventDefault
        expect(pressKey({ key: 'Tab' }).defaultPrevented).toBe(false);
        expect(pressKey({ key: 'toString' }).defaultPrevented).toBe(false);
        expect(
            pressKey({ code: 'KeyC', ctrlKey: true, key: 'c' }).defaultPrevented
        ).toBe(false);
        expect(
            pressKey({ altKey: true, key: 'ArrowLeft' }).defaultPrevented
        ).toBe(false);
        expect(pressKey({ key: 'Enter', metaKey: true }).defaultPrevented).toBe(
            false
        );

        expect(spies.onCycleCaptions).toHaveBeenCalledTimes(3);
        expect(spies.onSeekBySec).toHaveBeenCalledTimes(2);
        expect(spies.onPlayPause).toHaveBeenCalledTimes(4);
    });

    test('navigates, selects, and blurs browse shelf cards with D-pad Arrow and Enter/Space/MediaPlayPause keys', () => {
        const spies = createMockHandlers();

        controller = createInputController(document, spies.handlers);

        const shelf = document.getElementById('browse-shelf');
        const card1 = document.getElementById('card-1');
        const card2 = document.getElementById('card-2');
        const card3 = document.getElementById('card-3');
        const cardBlank = document.getElementById('card-blank');
        const cardEmpty = document.getElementById('card-empty');
        const nonCard = document.getElementById('shelf-non-card');

        expect(shelf).not.toBeNull();
        expect(card1).not.toBeNull();
        expect(card2).not.toBeNull();
        expect(card3).not.toBeNull();
        expect(cardBlank).not.toBeNull();
        expect(cardEmpty).not.toBeNull();
        expect(nonCard).not.toBeNull();

        // ArrowUp focuses the first visible card (skipping d-none and hidden cards)
        expect(pressKey({ key: 'ArrowUp' }).defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(card1);

        // ArrowLeft at index 0 stays clamped on card1 and does not seek
        expect(pressKey({ key: 'ArrowLeft' }).defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(card1);
        expect(spies.onSeekBySec).not.toHaveBeenCalled();

        // ArrowRight steps across visible cards
        expect(pressKey({ key: 'ArrowRight' }).defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(card2);

        expect(pressKey({ key: 'ArrowRight' }).defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(card3);

        // Enter / Space / MediaPlayPause on focused card invoke onPlayBrowseItem with trimmed ID
        expect(pressKey({ key: 'Enter' }).defaultPrevented).toBe(true);
        expect(pressKey({ key: ' ' }).defaultPrevented).toBe(true);
        expect(pressKey({ key: 'MediaPlayPause' }).defaultPrevented).toBe(true);
        expect(spies.onPlayBrowseItem).toHaveBeenNthCalledWith(1, 'item-3');
        expect(spies.onPlayBrowseItem).toHaveBeenNthCalledWith(2, 'item-3');
        expect(spies.onPlayBrowseItem).toHaveBeenNthCalledWith(3, 'item-3');
        expect(spies.onPlayPause).not.toHaveBeenCalled();

        // ArrowRight steps to blank/empty cards and clamps at the last card
        pressKey({ key: 'ArrowRight' });
        expect(document.activeElement).toBe(cardBlank);

        // Blank/empty card ID falls back to onPlayPause
        pressKey({ key: 'Enter' });
        expect(spies.onPlayPause).toHaveBeenCalledTimes(1);

        pressKey({ key: 'ArrowRight' });
        expect(document.activeElement).toBe(cardEmpty);
        pressKey({ key: 'Enter' });
        expect(spies.onPlayPause).toHaveBeenCalledTimes(2);

        // Clamps at last card
        pressKey({ key: 'ArrowRight' });
        expect(document.activeElement).toBe(cardEmpty);

        // ArrowLeft walks back to previous card
        pressKey({ key: 'ArrowLeft' });
        expect(document.activeElement).toBe(cardBlank);

        // Focused non-card element inside #browse-shelf: Enter falls back to play/pause, ArrowRight jumps to first visible card
        nonCard?.focus();
        pressKey({ key: 'Enter' });
        expect(spies.onPlayPause).toHaveBeenCalledTimes(3);

        nonCard?.focus();
        pressKey({ key: 'ArrowRight' });
        expect(document.activeElement).toBe(card1);

        // ArrowDown blurs focus inside #browse-shelf
        expect(pressKey({ key: 'ArrowDown' }).defaultPrevented).toBe(true);
        expect(shelf?.contains(document.activeElement)).toBe(false);

        // ArrowDown when focus is outside #browse-shelf is a safe no-op
        expect(pressKey({ key: 'ArrowDown' }).defaultPrevented).toBe(true);
        expect(spies.onSeekBySec).not.toHaveBeenCalled();
    });

    test('handles hidden, empty, missing browse shelf and non-HTMLElement activeElement safely', () => {
        const spies = createMockHandlers();

        controller = createInputController(document, spies.handlers);

        const shelf = document.getElementById('browse-shelf');

        // Hidden shelf via d-none ignores ArrowUp
        shelf?.classList.add('d-none');
        pressKey({ key: 'ArrowUp' });
        expect(shelf?.contains(document.activeElement)).toBe(false);

        // Visible shelf with zero visible cards degrades safely on ArrowUp and ArrowLeft
        shelf?.classList.remove('d-none');

        if (shelf !== null) {
            shelf.replaceChildren();
            shelf.focus();
        }

        pressKey({ key: 'ArrowUp' });
        pressKey({ key: 'ArrowLeft' });
        expect(spies.onSeekBySec).not.toHaveBeenCalled();

        // Non-HTMLElement activeElement (e.g. null) treats focus as outside shelf
        const activeSpy = vi
            .spyOn(document, 'activeElement', 'get')
            .mockReturnValue(null);

        pressKey({ key: 'ArrowLeft' });
        expect(spies.onSeekBySec).toHaveBeenCalledWith(-30);
        activeSpy.mockRestore();

        // Missing #browse-shelf degrades safely on ArrowUp, ArrowDown, ArrowLeft
        shelf?.remove();
        pressKey({ key: 'ArrowUp' });
        pressKey({ key: 'ArrowDown' });
        pressKey({ key: 'ArrowRight' });
        expect(spies.onSeekBySec).toHaveBeenLastCalledWith(30);
    });

    test('delegates touch controls, browse card clicks, and playback-only video taps', () => {
        const spies = createMockHandlers();

        controller = createInputController(document, spies.handlers);

        const video = document.getElementById('video-player');
        const touchPlayIcon = document.querySelector('#touch-play-pause .icon');
        const touchPrevIcon = document.querySelector('#touch-prev .icon');
        const cardTitle = document.querySelector('#card-1 .card-title');

        // Video tap toggles play/pause only when body has 'playback'
        video?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(spies.onPlayPause).toHaveBeenCalledTimes(1);

        document.body.className = 'waiting';
        video?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(spies.onPlayPause).toHaveBeenCalledTimes(1);

        document.body.className = 'playback';

        // All 7 touch buttons (including nested child spans)
        touchPlayIcon?.dispatchEvent(
            new MouseEvent('click', { bubbles: true })
        );
        touchPrevIcon?.dispatchEvent(
            new MouseEvent('click', { bubbles: true })
        );
        document
            .getElementById('touch-back')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document
            .getElementById('touch-fwd')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document
            .getElementById('touch-next')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document
            .getElementById('touch-captions')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document
            .getElementById('touch-sleep')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));

        expect(spies.onPlayPause).toHaveBeenCalledTimes(2);
        expect(spies.onPrevTrack).toHaveBeenCalledTimes(1);
        expect(spies.onSeekBySec).toHaveBeenNthCalledWith(1, -30);
        expect(spies.onSeekBySec).toHaveBeenNthCalledWith(2, 30);
        expect(spies.onNextTrack).toHaveBeenCalledTimes(1);
        expect(spies.onCycleCaptions).toHaveBeenCalledTimes(1);
        expect(spies.onCycleSleepTimer).toHaveBeenCalledTimes(1);

        // Browse item clicks (nested child and whitespace-trimmed ID)
        cardTitle?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document
            .getElementById('card-3')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(spies.onPlayBrowseItem).toHaveBeenNthCalledWith(1, 'item-1');
        expect(spies.onPlayBrowseItem).toHaveBeenNthCalledWith(2, 'item-3');

        // Blank/empty browse card clicks, unrelated elements, and non-Element targets are ignored
        document
            .getElementById('card-blank')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document
            .getElementById('card-empty')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document
            .getElementById('unrelated')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document.dispatchEvent(new MouseEvent('click', { bubbles: true }));

        expect(spies.onPlayBrowseItem).toHaveBeenCalledTimes(2);
        expect(spies.onPlayPause).toHaveBeenCalledTimes(2);
    });

    test('dispose() removes all listeners cleanly and is idempotent', () => {
        const spies = createMockHandlers();
        const removeSpy = vi.spyOn(document, 'removeEventListener');

        controller = createInputController(document, spies.handlers);

        controller.dispose();
        controller.dispose();

        expect(removeSpy).toHaveBeenCalledTimes(2);

        const keyEvent = pressKey({ key: 'Enter' });

        expect(keyEvent.defaultPrevented).toBe(false);
        document
            .getElementById('touch-play-pause')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document
            .getElementById('card-1')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document
            .getElementById('video-player')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));

        expect(spies.onPlayPause).not.toHaveBeenCalled();
        expect(spies.onPlayBrowseItem).not.toHaveBeenCalled();
    });

    test('handles chapter skip keys, subtitle sync hotkeys, touch chapter buttons, and pause progress scrubbing', () => {
        const spies = createMockHandlers();

        controller = createInputController(document, spies.handlers);

        // Chapter skip via PageUp/PageDown and Shift+ArrowRight/ArrowLeft
        expect(pressKey({ key: 'PageUp' }).defaultPrevented).toBe(true);
        expect(
            pressKey({ key: 'ArrowRight', shiftKey: true }).defaultPrevented
        ).toBe(true);
        expect(spies.onNextChapter).toHaveBeenCalledTimes(2);

        expect(pressKey({ key: 'PageDown' }).defaultPrevented).toBe(true);
        expect(
            pressKey({ key: 'ArrowLeft', shiftKey: true }).defaultPrevented
        ).toBe(true);
        expect(spies.onPreviousChapter).toHaveBeenCalledTimes(2);
        expect(spies.onSeekBySec).not.toHaveBeenCalled();

        // Subtitle sync hotkeys: [, ], \
        expect(pressKey({ key: '[' }).defaultPrevented).toBe(true);
        expect(pressKey({ key: ']' }).defaultPrevented).toBe(true);
        expect(pressKey({ key: '\\' }).defaultPrevented).toBe(true);
        expect(spies.onAdjustSubtitleOffset).toHaveBeenNthCalledWith(1, -500);
        expect(spies.onAdjustSubtitleOffset).toHaveBeenNthCalledWith(2, 500);
        expect(spies.onResetSubtitleOffset).toHaveBeenCalledTimes(1);

        // Touch chapter buttons (including nested icon spans)
        document
            .querySelector('#touch-prev-chapter .icon')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document
            .querySelector('#touch-next-chapter .icon')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(spies.onPreviousChapter).toHaveBeenCalledTimes(3);
        expect(spies.onNextChapter).toHaveBeenCalledTimes(3);

        // Pause progress track scrubbing computes clamped fraction [0, 1]
        const track = document.getElementById('pause-progress-track');
        const fill = document.getElementById('pause-progress-fill');

        expect(track).not.toBeNull();
        expect(fill).not.toBeNull();

        if (track !== null && fill !== null) {
            const rectSpy = vi
                .spyOn(track, 'getBoundingClientRect')
                .mockReturnValue(new DOMRect(100, 0, 200, 12));

            track.dispatchEvent(
                new MouseEvent('click', { bubbles: true, clientX: 150 })
            );
            fill.dispatchEvent(
                new MouseEvent('click', { bubbles: true, clientX: 200 })
            );
            track.dispatchEvent(
                new MouseEvent('click', { bubbles: true, clientX: 40 })
            );
            track.dispatchEvent(
                new MouseEvent('click', { bubbles: true, clientX: 500 })
            );

            expect(spies.onScrubToFraction).toHaveBeenNthCalledWith(1, 0.25);
            expect(spies.onScrubToFraction).toHaveBeenNthCalledWith(2, 0.5);
            expect(spies.onScrubToFraction).toHaveBeenNthCalledWith(3, 0);
            expect(spies.onScrubToFraction).toHaveBeenNthCalledWith(4, 1);

            // Zero-width track click is safely ignored
            rectSpy.mockReturnValue(new DOMRect(0, 0, 0, 0));
            track.dispatchEvent(
                new MouseEvent('click', { bubbles: true, clientX: 100 })
            );
            expect(spies.onScrubToFraction).toHaveBeenCalledTimes(4);

            // Dimmed body and hidden scrub track clicks are ignored
            rectSpy.mockReturnValue(new DOMRect(100, 0, 200, 12));
            document.body.classList.add('is-dimmed');
            track.dispatchEvent(
                new MouseEvent('click', { bubbles: true, clientX: 150 })
            );
            fill.dispatchEvent(
                new MouseEvent('click', { bubbles: true, clientX: 200 })
            );
            expect(spies.onScrubToFraction).toHaveBeenCalledTimes(4);

            document.body.classList.remove('is-dimmed');
            track.classList.add('d-none');
            track.dispatchEvent(
                new MouseEvent('click', { bubbles: true, clientX: 150 })
            );
            expect(spies.onScrubToFraction).toHaveBeenCalledTimes(4);

            track.classList.remove('d-none');
            track.hidden = true;
            track.dispatchEvent(
                new MouseEvent('click', { bubbles: true, clientX: 150 })
            );
            expect(spies.onScrubToFraction).toHaveBeenCalledTimes(4);

            track.hidden = false;
            track.dispatchEvent(
                new MouseEvent('click', { bubbles: true, clientX: 250 })
            );
            expect(spies.onScrubToFraction).toHaveBeenCalledTimes(5);
            expect(spies.onScrubToFraction).toHaveBeenLastCalledWith(0.75);
        }
    });

    test('safely handles omitted optional chapter, subtitle sync, and scrub handlers', () => {
        const spies = createMockHandlers();
        const minimalHandlers: InputControllerHandlers = {
            onCycleCaptions: spies.onCycleCaptions,
            onCycleSleepTimer: spies.onCycleSleepTimer,
            onNextTrack: spies.onNextTrack,
            onPlayBrowseItem: spies.onPlayBrowseItem,
            onPlayPause: spies.onPlayPause,
            onPrevTrack: spies.onPrevTrack,
            onSeekBySec: spies.onSeekBySec,
            onStop: spies.onStop,
            onToggleStats: spies.onToggleStats
        };

        controller = createInputController(document, minimalHandlers);

        expect(pressKey({ key: 'PageUp' }).defaultPrevented).toBe(true);
        expect(pressKey({ key: 'PageDown' }).defaultPrevented).toBe(true);
        expect(
            pressKey({ key: 'ArrowRight', shiftKey: true }).defaultPrevented
        ).toBe(true);
        expect(
            pressKey({ key: 'ArrowLeft', shiftKey: true }).defaultPrevented
        ).toBe(true);
        expect(pressKey({ key: '[' }).defaultPrevented).toBe(true);
        expect(pressKey({ key: ']' }).defaultPrevented).toBe(true);
        expect(pressKey({ key: '\\' }).defaultPrevented).toBe(true);

        document
            .getElementById('touch-prev-chapter')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document
            .getElementById('touch-next-chapter')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));

        const track = document.getElementById('pause-progress-track');

        if (track !== null) {
            vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(
                new DOMRect(0, 0, 400, 10)
            );
            track.dispatchEvent(
                new MouseEvent('click', { bubbles: true, clientX: 200 })
            );
        }

        expect(spies.onSeekBySec).not.toHaveBeenCalled();
        expect(spies.onPlayPause).not.toHaveBeenCalled();
    });
});
