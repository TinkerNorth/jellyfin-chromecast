export interface InputControllerHandlers {
    readonly onAdjustSubtitleOffset?: (deltaMs: number) => void;
    readonly onCycleCaptions: () => void;
    readonly onCycleSleepTimer: () => void;
    readonly onNextChapter?: () => void;
    readonly onNextTrack: () => void;
    readonly onPlayBrowseItem: (itemId: string) => void;
    readonly onPlayPause: () => void;
    readonly onPreviousChapter?: () => void;
    readonly onPrevTrack: () => void;
    readonly onResetSubtitleOffset?: () => void;
    readonly onScrubToFraction?: (fraction: number) => void;
    readonly onSeekBySec: (deltaSec: number) => void;
    readonly onStop: () => void;
    readonly onToggleStats: () => void;
}

export type InputController = Readonly<{ dispose: () => void }>;

type KeyAction =
    | 'arrowDown'
    | 'arrowLeft'
    | 'arrowRight'
    | 'arrowUp'
    | 'cycleCaptions'
    | 'cycleSleepTimer'
    | 'nextChapter'
    | 'nextTrack'
    | 'playOrSelect'
    | 'prevChapter'
    | 'prevTrack'
    | 'resetSubtitleOffset'
    | 'stop'
    | 'subtitleOffsetBack'
    | 'subtitleOffsetForward'
    | 'toggleStats';

interface FocusedShelfContext {
    readonly activeEl: HTMLElement;
    readonly shelf: HTMLElement;
}

interface KeyActionContext {
    readonly doc: Document;
    readonly event: KeyboardEvent;
    readonly handlers: InputControllerHandlers;
}

type KeyActionHandler = (ctx: KeyActionContext) => void;

const BROWSE_CARD_SELECTOR = '[data-browse-item-id]';
const SEEK_STEP_SEC = 30;
const SUBTITLE_OFFSET_STEP_MS = 500;
const TOUCH_BUTTON_SELECTOR =
    '#touch-play-pause, #touch-prev, #touch-prev-chapter, #touch-back, #touch-fwd, #touch-next-chapter, #touch-next, #touch-captions, #touch-sleep';

const KEY_ACTIONS: ReadonlyMap<string, KeyAction> = new Map<string, KeyAction>([
    [' ', 'playOrSelect'],
    ['[', 'subtitleOffsetBack'],
    ['\\', 'resetSubtitleOffset'],
    [']', 'subtitleOffsetForward'],
    ['ArrowDown', 'arrowDown'],
    ['ArrowLeft', 'arrowLeft'],
    ['ArrowRight', 'arrowRight'],
    ['ArrowUp', 'arrowUp'],
    ['Backspace', 'stop'],
    ['c', 'cycleCaptions'],
    ['C', 'cycleCaptions'],
    ['Enter', 'playOrSelect'],
    ['Escape', 'stop'],
    ['i', 'toggleStats'],
    ['I', 'toggleStats'],
    ['Info', 'toggleStats'],
    ['KeyC', 'cycleCaptions'],
    ['KeyI', 'toggleStats'],
    ['KeyZ', 'cycleSleepTimer'],
    ['MediaPlayPause', 'playOrSelect'],
    ['MediaTrackNext', 'nextTrack'],
    ['MediaTrackPrevious', 'prevTrack'],
    ['PageDown', 'prevChapter'],
    ['PageUp', 'nextChapter'],
    ['Space', 'playOrSelect'],
    ['z', 'cycleSleepTimer'],
    ['Z', 'cycleSleepTimer']
]);

const TOUCH_CONTROL_ACTIONS: ReadonlyMap<
    string,
    (handlers: InputControllerHandlers) => void
> = new Map<string, (handlers: InputControllerHandlers) => void>([
    [
        'touch-back',
        (handlers): void => {
            handlers.onSeekBySec(-SEEK_STEP_SEC);
        }
    ],
    [
        'touch-captions',
        (handlers): void => {
            handlers.onCycleCaptions();
        }
    ],
    [
        'touch-fwd',
        (handlers): void => {
            handlers.onSeekBySec(SEEK_STEP_SEC);
        }
    ],
    [
        'touch-next',
        (handlers): void => {
            handlers.onNextTrack();
        }
    ],
    [
        'touch-next-chapter',
        (handlers): void => {
            handlers.onNextChapter?.();
        }
    ],
    [
        'touch-play-pause',
        (handlers): void => {
            handlers.onPlayPause();
        }
    ],
    [
        'touch-prev',
        (handlers): void => {
            handlers.onPrevTrack();
        }
    ],
    [
        'touch-prev-chapter',
        (handlers): void => {
            handlers.onPreviousChapter?.();
        }
    ],
    [
        'touch-sleep',
        (handlers): void => {
            handlers.onCycleSleepTimer();
        }
    ]
]);

/**
 * Determine whether an HTMLElement is visible (not hidden via `d-none` or `[hidden]`).
 * @param element - Target HTMLElement.
 * @returns True when the element is visible.
 */
function isElementVisible(element: HTMLElement): boolean {
    return !element.classList.contains('d-none') && element.hidden === false;
}

/**
 * Collect all visible browse shelf cards inside `#browse-shelf`.
 * @param shelf - Browse shelf container element.
 * @returns Ordered array of visible card elements.
 */
function getVisibleBrowseCards(shelf: HTMLElement): HTMLElement[] {
    const nodes = shelf.querySelectorAll<HTMLElement>(BROWSE_CARD_SELECTOR);
    const cards: HTMLElement[] = [];

    for (const node of nodes) {
        if (isElementVisible(node)) {
            cards.push(node);
        }
    }

    return cards;
}

/**
 * Resolve the browse shelf and focused element when focus is inside `#browse-shelf`.
 * @param doc - Target Document.
 * @returns FocusedShelfContext or null when focus is outside `#browse-shelf`.
 */
function getFocusedShelfContext(doc: Document): FocusedShelfContext | null {
    const shelf = doc.getElementById('browse-shelf');
    const activeEl = doc.activeElement;

    if (shelf === null || !(activeEl instanceof HTMLElement)) {
        return null;
    }

    return shelf.contains(activeEl) ? { activeEl, shelf } : null;
}

/**
 * Read a trimmed non-empty browse item ID from an element or its closest card ancestor.
 * @param element - Starting DOM element.
 * @returns Trimmed browse item ID or null when absent or blank.
 */
function readBrowseItemId(element: Element): string | null {
    const card = element.closest(BROWSE_CARD_SELECTOR);
    const rawId =
        card !== null ? card.getAttribute('data-browse-item-id') : null;
    const trimmed = rawId !== null ? rawId.trim() : '';

    return trimmed.length > 0 ? trimmed : null;
}

/**
 * Shift D-pad focus across visible browse shelf cards by a relative delta.
 * @param context - Active browse shelf focus context.
 * @param delta - Relative card offset (-1 for left, +1 for right).
 */
function moveShelfFocus(context: FocusedShelfContext, delta: -1 | 1): void {
    const cards = getVisibleBrowseCards(context.shelf);
    const currentCard =
        context.activeEl.closest<HTMLElement>(BROWSE_CARD_SELECTOR);
    const currentIndex = currentCard !== null ? cards.indexOf(currentCard) : -1;
    const nextIndex =
        currentIndex < 0
            ? 0
            : Math.max(0, Math.min(cards.length - 1, currentIndex + delta));
    const nextCard = cards[nextIndex];

    if (nextCard !== undefined) {
        nextCard.focus();
    }
}

/**
 * Blur focus from `#browse-shelf` when pressing D-pad down.
 * @param ctx - Key action context.
 */
function handleArrowDown(ctx: KeyActionContext): void {
    const focused = getFocusedShelfContext(ctx.doc);

    if (focused !== null) {
        focused.activeEl.blur();
    }
}

/**
 * Handle ArrowLeft: chapter skip with Shift, shelf focus move when focused, otherwise rewind seek.
 * @param ctx - Key action context.
 */
function handleArrowLeft(ctx: KeyActionContext): void {
    if (ctx.event.shiftKey) {
        ctx.handlers.onPreviousChapter?.();

        return;
    }

    const focused = getFocusedShelfContext(ctx.doc);

    if (focused !== null) {
        moveShelfFocus(focused, -1);

        return;
    }

    ctx.handlers.onSeekBySec(-SEEK_STEP_SEC);
}

/**
 * Handle ArrowRight: chapter skip with Shift, shelf focus move when focused, otherwise forward seek.
 * @param ctx - Key action context.
 */
function handleArrowRight(ctx: KeyActionContext): void {
    if (ctx.event.shiftKey) {
        ctx.handlers.onNextChapter?.();

        return;
    }

    const focused = getFocusedShelfContext(ctx.doc);

    if (focused !== null) {
        moveShelfFocus(focused, 1);

        return;
    }

    ctx.handlers.onSeekBySec(SEEK_STEP_SEC);
}

/**
 * Focus the first visible browse shelf card when pressing D-pad up.
 * @param ctx - Key action context.
 */
function handleArrowUp(ctx: KeyActionContext): void {
    const shelf = ctx.doc.getElementById('browse-shelf');

    if (shelf === null || !isElementVisible(shelf)) {
        return;
    }

    const [firstCard] = getVisibleBrowseCards(shelf);

    if (firstCard !== undefined) {
        firstCard.focus();
    }
}

/**
 * Select the focused browse card item when focus is on a valid shelf card, else toggle play/pause.
 * @param ctx - Key action context.
 */
function handlePlayOrSelect(ctx: KeyActionContext): void {
    const focused = getFocusedShelfContext(ctx.doc);
    const itemId = focused !== null ? readBrowseItemId(focused.activeEl) : null;

    if (itemId !== null) {
        ctx.handlers.onPlayBrowseItem(itemId);

        return;
    }

    ctx.handlers.onPlayPause();
}

const KEY_ACTION_HANDLERS: Readonly<Record<KeyAction, KeyActionHandler>> =
    Object.freeze({
        arrowDown: handleArrowDown,
        arrowLeft: handleArrowLeft,
        arrowRight: handleArrowRight,
        arrowUp: handleArrowUp,
        cycleCaptions: (ctx): void => {
            ctx.handlers.onCycleCaptions();
        },
        cycleSleepTimer: (ctx): void => {
            ctx.handlers.onCycleSleepTimer();
        },
        nextChapter: (ctx): void => {
            ctx.handlers.onNextChapter?.();
        },
        nextTrack: (ctx): void => {
            ctx.handlers.onNextTrack();
        },
        playOrSelect: handlePlayOrSelect,
        prevChapter: (ctx): void => {
            ctx.handlers.onPreviousChapter?.();
        },
        prevTrack: (ctx): void => {
            ctx.handlers.onPrevTrack();
        },
        resetSubtitleOffset: (ctx): void => {
            ctx.handlers.onResetSubtitleOffset?.();
        },
        stop: (ctx): void => {
            ctx.handlers.onStop();
        },
        subtitleOffsetBack: (ctx): void => {
            ctx.handlers.onAdjustSubtitleOffset?.(-SUBTITLE_OFFSET_STEP_MS);
        },
        subtitleOffsetForward: (ctx): void => {
            ctx.handlers.onAdjustSubtitleOffset?.(SUBTITLE_OFFSET_STEP_MS);
        },
        toggleStats: (ctx): void => {
            ctx.handlers.onToggleStats();
        }
    });

/**
 * Dispatch a delegated keydown event through the remote key action map.
 * @param doc - Target Document.
 * @param event - Incoming KeyboardEvent.
 * @param handlers - Action callbacks.
 */
function handleDocumentKeyDown(
    doc: Document,
    event: KeyboardEvent,
    handlers: InputControllerHandlers
): void {
    if (event.altKey || event.ctrlKey || event.metaKey) {
        return;
    }

    const action = KEY_ACTIONS.get(event.key) ?? KEY_ACTIONS.get(event.code);

    if (action === undefined) {
        return;
    }

    event.preventDefault();
    KEY_ACTION_HANDLERS[action]({ doc, event, handlers });
}

/**
 * Handle click/tap scrubbing along `#pause-progress-track` when visible and not dimmed.
 * @param doc - Target Document.
 * @param scrubTrack - Matched `#pause-progress-track` element.
 * @param clientX - Horizontal pointer coordinate.
 * @param handlers - Action callbacks.
 */
function handleScrubTrackClick(
    doc: Document,
    scrubTrack: HTMLElement,
    clientX: number,
    handlers: InputControllerHandlers
): void {
    if (
        doc.body.classList.contains('is-dimmed') ||
        !isElementVisible(scrubTrack)
    ) {
        return;
    }

    const rect = scrubTrack.getBoundingClientRect();

    if (rect.width <= 0) {
        return;
    }

    const fraction = Math.max(
        0,
        Math.min(1, (clientX - rect.left) / rect.width)
    );

    handlers.onScrubToFraction?.(fraction);
}

/**
 * Dispatch delegated pointer/touch clicks across browse cards, touch buttons, scrub track, and video stage.
 * @param doc - Target Document.
 * @param event - Incoming MouseEvent.
 * @param handlers - Action callbacks.
 */
function handleDocumentClick(
    doc: Document,
    event: MouseEvent,
    handlers: InputControllerHandlers
): void {
    const target = event.target;

    if (!(target instanceof Element)) {
        return;
    }

    const browseItemId = readBrowseItemId(target);

    if (browseItemId !== null) {
        handlers.onPlayBrowseItem(browseItemId);

        return;
    }

    const touchButton = target.closest(TOUCH_BUTTON_SELECTOR);
    const touchAction =
        touchButton !== null
            ? TOUCH_CONTROL_ACTIONS.get(touchButton.id)
            : undefined;

    if (touchAction !== undefined) {
        touchAction(handlers);

        return;
    }

    const scrubTrack = target.closest<HTMLElement>('#pause-progress-track');

    if (scrubTrack !== null) {
        handleScrubTrackClick(doc, scrubTrack, event.clientX, handlers);

        return;
    }

    if (
        target.closest('#video-player') !== null &&
        doc.body.classList.contains('playback')
    ) {
        handlers.onPlayPause();
    }
}

/**
 * Attach D-pad / keyboard remote and touch click delegation handlers to a receiver Document.
 * @param doc - Receiver DOM Document.
 * @param handlers - Action callbacks invoked for remote and touch inputs.
 * @returns Disposable InputController handle.
 */
export function createInputController(
    doc: Document,
    handlers: InputControllerHandlers
): InputController {
    let disposed = false;

    const onKeyDown = (event: KeyboardEvent): void => {
        handleDocumentKeyDown(doc, event, handlers);
    };

    const onClick = (event: MouseEvent): void => {
        handleDocumentClick(doc, event, handlers);
    };

    doc.addEventListener('keydown', onKeyDown);
    doc.addEventListener('click', onClick);

    return Object.freeze({
        dispose: (): void => {
            if (disposed) {
                return;
            }

            disposed = true;
            doc.removeEventListener('keydown', onKeyDown);
            doc.removeEventListener('click', onClick);
        }
    });
}
