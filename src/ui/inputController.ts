export interface InputControllerHandlers {
    readonly onCycleCaptions: () => void;
    readonly onCycleSleepTimer: () => void;
    readonly onNextTrack: () => void;
    readonly onPlayBrowseItem: (itemId: string) => void;
    readonly onPlayPause: () => void;
    readonly onPrevTrack: () => void;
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
    | 'nextTrack'
    | 'playOrSelect'
    | 'prevTrack'
    | 'stop'
    | 'toggleStats';

interface FocusedShelfContext {
    readonly activeEl: HTMLElement;
    readonly shelf: HTMLElement;
}

const BROWSE_CARD_SELECTOR = '[data-browse-item-id]';
const SEEK_STEP_SEC = 30;
const TOUCH_BUTTON_SELECTOR =
    '#touch-play-pause, #touch-prev, #touch-back, #touch-fwd, #touch-next, #touch-captions, #touch-sleep';

const KEY_ACTIONS: ReadonlyMap<string, KeyAction> = new Map<string, KeyAction>([
    [' ', 'playOrSelect'],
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
    return !element.classList.contains('d-none') && !element.hidden;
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

    if (!shelf || !(activeEl instanceof HTMLElement)) {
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
    const rawId = card ? card.getAttribute('data-browse-item-id') : null;
    const trimmed = rawId ? rawId.trim() : '';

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
    const currentIndex = currentCard ? cards.indexOf(currentCard) : -1;
    const nextIndex =
        currentIndex < 0
            ? 0
            : Math.max(0, Math.min(cards.length - 1, currentIndex + delta));
    const nextCard = cards[nextIndex];

    if (nextCard) {
        nextCard.focus();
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
        if (event.altKey || event.ctrlKey || event.metaKey) {
            return;
        }

        const action =
            KEY_ACTIONS.get(event.key) ?? KEY_ACTIONS.get(event.code);

        if (!action) {
            return;
        }

        event.preventDefault();

        switch (action) {
            case 'arrowDown': {
                const focused = getFocusedShelfContext(doc);

                if (focused) {
                    focused.activeEl.blur();
                }

                break;
            }
            case 'arrowLeft': {
                const focused = getFocusedShelfContext(doc);

                if (focused) {
                    moveShelfFocus(focused, -1);
                } else {
                    handlers.onSeekBySec(-SEEK_STEP_SEC);
                }

                break;
            }
            case 'arrowRight': {
                const focused = getFocusedShelfContext(doc);

                if (focused) {
                    moveShelfFocus(focused, 1);
                } else {
                    handlers.onSeekBySec(SEEK_STEP_SEC);
                }

                break;
            }
            case 'arrowUp': {
                const shelf = doc.getElementById('browse-shelf');

                if (shelf && isElementVisible(shelf)) {
                    const [firstCard] = getVisibleBrowseCards(shelf);

                    if (firstCard) {
                        firstCard.focus();
                    }
                }

                break;
            }
            case 'cycleCaptions':
                handlers.onCycleCaptions();
                break;
            case 'cycleSleepTimer':
                handlers.onCycleSleepTimer();
                break;
            case 'nextTrack':
                handlers.onNextTrack();
                break;
            case 'playOrSelect': {
                const focused = getFocusedShelfContext(doc);
                const itemId = focused
                    ? readBrowseItemId(focused.activeEl)
                    : null;

                if (itemId) {
                    handlers.onPlayBrowseItem(itemId);
                } else {
                    handlers.onPlayPause();
                }

                break;
            }
            case 'prevTrack':
                handlers.onPrevTrack();
                break;
            case 'stop':
                handlers.onStop();
                break;
            case 'toggleStats':
                handlers.onToggleStats();
                break;
        }
    };

    const onClick = (event: MouseEvent): void => {
        const target = event.target;

        if (!(target instanceof Element)) {
            return;
        }

        const browseItemId = readBrowseItemId(target);

        if (browseItemId) {
            handlers.onPlayBrowseItem(browseItemId);

            return;
        }

        const touchButton = target.closest(TOUCH_BUTTON_SELECTOR);
        const touchAction = touchButton
            ? TOUCH_CONTROL_ACTIONS.get(touchButton.id)
            : undefined;

        if (touchAction) {
            touchAction(handlers);

            return;
        }

        if (
            target.closest('#video-player') &&
            doc.body.classList.contains('playback')
        ) {
            handlers.onPlayPause();
        }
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
