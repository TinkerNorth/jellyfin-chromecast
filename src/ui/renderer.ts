import type { CastDeviceUiCapabilities } from '../cast/types';
import type {
    CriticVerdict,
    PauseChapterMarker,
    PlaybackStatsSummary,
    PosterAspect,
    QueuePreviewItem
} from '../domain/formatting';
import { t, type SupportedLocale } from '../domain/i18n';
import type {
    RecoveryErrorKind,
    RecoveryErrorState
} from '../domain/recoveryErrors';
import type {
    BrowseShelfItem,
    OsdToastAccent,
    RebufferCapsuleViewModel,
    ReceiverViewModel
} from '../domain/state';

export interface DomRenderer {
    readonly dispose: (preserveShutdownCurtain?: boolean) => void;
    readonly getSubtitleCanvas: () => HTMLCanvasElement;
    readonly preloadImage: (
        url: string | null,
        signal?: AbortSignal
    ) => Promise<string | null>;
    readonly render: (viewModel: ReceiverViewModel) => void;
    readonly setDeviceUiCapabilities?: (caps: CastDeviceUiCapabilities) => void;
    readonly setDisplaySupported: (supported: boolean) => void;
}

type DecodableImage = Readonly<{
    decode?: () => Promise<void>;
}>;

type StatusChipAccent = 'amber' | 'frost' | 'green' | 'red' | 'violet';

interface StatusChipSpec {
    readonly accent: StatusChipAccent;
    readonly text: string;
}

interface DualLayerFaderOptions<T extends HTMLElement> {
    readonly activeClass: string;
    readonly applyValue: (layer: T, value: string) => void;
    readonly clearDelayMs: number;
    readonly clearValue: (layer: T) => void;
    readonly layers: readonly [T, T];
}

interface DualLayerFader<T extends HTMLElement> {
    readonly clear: () => void;
    readonly dispose: (preserveDom: boolean) => void;
    readonly getActiveLayer: () => T | null;
    readonly setValue: (value: string) => void;
}

interface ManagedLogoImage {
    readonly reset: () => void;
    readonly setSource: (url: string | null, alt: string) => boolean;
}

interface ManagedPosterImage {
    readonly reset: () => void;
    readonly setSource: (url: string | null, alt: string) => void;
}

interface RenderCache {
    readonly booleans: Map<string, boolean>;
    readonly lists: Map<string, readonly string[]>;
    readonly numbers: Map<string, number>;
    readonly strings: Map<string, string>;
}

interface RendererElements {
    readonly audiobookAuthor: HTMLElement;
    readonly audiobookBackdrop: HTMLElement;
    readonly audiobookBufferingLabel: HTMLElement;
    readonly audiobookBufferingRow: HTMLElement;
    readonly audiobookChapterCard: HTMLElement;
    readonly audiobookChapterName: HTMLElement;
    readonly audiobookChapterProgress: HTMLElement;
    readonly audiobookContent: HTMLElement;
    readonly audiobookCover: HTMLElement;
    readonly audiobookDuration: HTMLElement;
    readonly audiobookPauseBadge: HTMLElement;
    readonly audiobookPill: HTMLElement;
    readonly audiobookPosition: HTMLElement;
    readonly audiobookProgress: HTMLProgressElement;
    readonly audiobookRemaining: HTMLElement;
    readonly audiobookSleepPill: HTMLElement;
    readonly audiobookSpeedPill: HTMLElement;
    readonly audiobookTitle: HTMLElement;
    readonly bootStatus: HTMLElement;
    readonly browseShelf: HTMLElement;
    readonly browseShelfHeading: HTMLElement;
    readonly browseShelfItems: HTMLElement;
    readonly criticRating: HTMLElement;
    readonly criticRatingValue: HTMLElement;
    readonly detailContent: HTMLElement;
    readonly detailImage: HTMLElement;
    readonly detailLogo: HTMLElement;
    readonly detailsBackdropA: HTMLElement;
    readonly detailsBackdropB: HTMLElement;
    readonly detailsSkeleton: HTMLElement;
    readonly detailsSkeletonLabel: HTMLElement;
    readonly detailTagline: HTMLElement;
    readonly displayName: HTMLElement;
    readonly errorBreadcrumbs: HTMLElement;
    readonly errorCard: HTMLElement;
    readonly errorCountdown: HTMLElement;
    readonly errorGuidance: HTMLElement;
    readonly errorHeadline: HTMLElement;
    readonly errorItemChip: HTMLElement;
    readonly errorLoaderRow: HTMLElement;
    readonly errorScreen: HTMLElement;
    readonly errorSteps: HTMLElement;
    readonly errorTechFooter: HTMLElement;
    readonly errorToast: HTMLElement;
    readonly genres: HTMLElement;
    readonly liveTvBar: HTMLElement;
    readonly liveTvChannelName: HTMLElement;
    readonly liveTvChannelNumber: HTMLElement;
    readonly liveTvLiveDot: HTMLElement;
    readonly liveTvLivePill: HTMLElement;
    readonly liveTvLogo: HTMLImageElement;
    readonly liveTvLogoWrap: HTMLElement;
    readonly liveTvProgramTitle: HTMLElement;
    readonly liveTvProgressFill: HTMLElement;
    readonly liveTvProgressRow: HTMLElement;
    readonly liveTvTimeRange: HTMLElement;
    readonly loadingBackdrop: HTMLElement;
    readonly loadingBadges: HTMLElement;
    readonly loadingClearLogo: HTMLImageElement;
    readonly loadingMediaNoun: HTMLElement;
    readonly loadingOverlay: HTMLElement;
    readonly loadingPosterCard: HTMLElement;
    readonly loadingPosterImg: HTMLImageElement;
    readonly loadingRecoveryNote: HTMLElement;
    readonly loadingStatusLabel: HTMLElement;
    readonly loadingSubtitle: HTMLElement;
    readonly loadingTagline: HTMLElement;
    readonly loadingTitle: HTMLElement;
    readonly loadingTranscodeReason: HTMLElement;
    readonly mediaBadges: HTMLElement;
    readonly miscInfo: HTMLElement;
    readonly musicAlbum: HTMLElement;
    readonly musicArtist: HTMLElement;
    readonly musicBackdrop: HTMLElement;
    readonly musicBackdropAlt: HTMLElement;
    readonly musicBadge: HTMLElement;
    readonly musicBufferingLabel: HTMLElement;
    readonly musicBufferingRow: HTMLElement;
    readonly musicContent: HTMLElement;
    readonly musicCover: HTMLElement;
    readonly musicCoverAlt: HTMLElement;
    readonly musicDuration: HTMLElement;
    readonly musicLyricActive: HTMLElement;
    readonly musicLyricNext: HTMLElement;
    readonly musicLyricPrev: HTMLElement;
    readonly musicLyrics: HTMLElement;
    readonly musicPauseBadge: HTMLElement;
    readonly musicPausedPill: HTMLElement;
    readonly musicPosition: HTMLElement;
    readonly musicProgress: HTMLProgressElement;
    readonly musicQueueHeading: HTMLElement;
    readonly musicQueueList: HTMLElement;
    readonly musicQueuePanel: HTMLElement;
    readonly musicRepeatPill: HTMLElement;
    readonly musicSleepPill: HTMLElement;
    readonly musicTitle: HTMLElement;
    readonly musicTrackCounter: HTMLElement;
    readonly musicVisualizer: HTMLElement;
    readonly musicYear: HTMLElement;
    readonly osdToast: HTMLElement;
    readonly osdToastDetail: HTMLElement;
    readonly osdToastDot: HTMLElement;
    readonly osdToastLabel: HTMLElement;
    readonly osdToastSleepIcon: HTMLElement;
    readonly overview: HTMLElement;
    readonly pauseChapter: HTMLElement;
    readonly pauseChapters: HTMLElement;
    readonly pauseDimClock: HTMLElement;
    readonly pauseDimTitle: HTMLElement;
    readonly pauseDuration: HTMLElement;
    readonly pauseEndsAt: HTMLElement;
    readonly pauseHud: HTMLElement;
    readonly pauseLogo: HTMLImageElement;
    readonly pausePosition: HTMLElement;
    readonly pauseProgressFill: HTMLElement;
    readonly pauseProgressTrack: HTMLElement;
    readonly pauseRateBadge: HTMLElement;
    readonly pauseRemaining: HTMLElement;
    readonly pauseSleepBadge: HTMLElement;
    readonly pauseSubOffset: HTMLElement;
    readonly pauseSubtitle: HTMLElement;
    readonly pauseTimingRow: HTMLElement;
    readonly pauseTitle: HTMLElement;
    readonly pauseTranscodeReason: HTMLElement;
    readonly photoAlbum: HTMLElement;
    readonly photoBgA: HTMLElement;
    readonly photoBgB: HTMLElement;
    readonly photoCaptionBar: HTMLElement;
    readonly photoDate: HTMLElement;
    readonly photoFgA: HTMLImageElement;
    readonly photoFgB: HTMLImageElement;
    readonly photoIndex: HTMLElement;
    readonly photoStatePill: HTMLElement;
    readonly photoTitle: HTMLElement;
    readonly playedOk: HTMLElement;
    readonly playedValue: HTMLElement;
    readonly progressBar: HTMLProgressElement;
    readonly progressContainer: HTMLElement;
    readonly rebufferBadge: HTMLElement;
    readonly rebufferCapsule: HTMLElement;
    readonly rebufferLabel: HTMLElement;
    readonly rebufferScrim: HTMLElement;
    readonly rebufferSublabel: HTMLElement;
    readonly segmentToast: HTMLElement;
    readonly starRating: HTMLElement;
    readonly starRatingValue: HTMLElement;
    readonly statsBody: HTMLElement;
    readonly statsBreadcrumbs: HTMLElement;
    readonly statsOverlay: HTMLElement;
    readonly statusChip: HTMLElement;
    readonly statusChipText: HTMLElement;
    readonly subtitleCanvas: HTMLCanvasElement;
    readonly syncPlayBackdrop: HTMLElement;
    readonly syncPlayEyebrow: HTMLElement;
    readonly syncPlayGroupName: HTMLElement;
    readonly syncPlayItemPreview: HTMLElement;
    readonly syncPlayItemSubtitle: HTMLElement;
    readonly syncPlayItemTitle: HTMLElement;
    readonly syncPlayParticipants: HTMLElement;
    readonly syncPlayStatus: HTMLElement;
    readonly trickplayChapter: HTMLElement;
    readonly trickplayFooter: HTMLElement;
    readonly trickplayPreview: HTMLElement;
    readonly trickplayTime: HTMLElement;
    readonly upNextCountdown: HTMLElement;
    readonly upNextOverlay: HTMLElement;
    readonly upNextSubtitle: HTMLElement;
    readonly upNextThumb: HTMLElement;
    readonly upNextTitle: HTMLElement;
    readonly waitingBackdrop: HTMLElement;
    readonly waitingBackdropAlt: HTMLElement;
    readonly waitingClock: HTMLElement;
    readonly waitingDate: HTMLElement;
    readonly waitingDescription: HTMLElement;
    readonly waitingLabel: HTMLElement;
    readonly waitingReadyText: HTMLElement;
    readonly wsReconnectLabel: HTMLElement;
    readonly wsReconnectPill: HTMLElement;
}

interface RendererFaders {
    readonly detailsBackdrop: DualLayerFader<HTMLElement>;
    readonly musicBackdrop: DualLayerFader<HTMLElement>;
    readonly musicCover: DualLayerFader<HTMLElement>;
    readonly photoBg: DualLayerFader<HTMLElement>;
    readonly photoFg: DualLayerFader<HTMLImageElement>;
    readonly waitingBackdrop: DualLayerFader<HTMLElement>;
}

interface RendererImages {
    readonly liveTvLogo: ManagedLogoImage;
    readonly loadingClearLogo: ManagedLogoImage;
    readonly loadingPoster: ManagedPosterImage;
    readonly pauseLogo: ManagedLogoImage;
}

interface LoadingDissolveState {
    timer: ReturnType<typeof setTimeout> | null;
}

interface RendererContext {
    readonly cache: RenderCache;
    readonly doc: Document;
    readonly elements: RendererElements;
    readonly faders: RendererFaders;
    readonly images: RendererImages;
    readonly loadingDissolve: LoadingDissolveState;
}

const SAFE_BLOB_URL_RE = /^blob:(?:https?:\/\/|null\/|nodedata:[0-9a-f-]+$)/i;
const ACCENT_BADGE_RE = /\b(?:4K|HDR|HDR10|HLG|DV|Dolby|Atmos|FLAC)\b|HDR10\+/i;
const CUSTOM_ACCENT_HEX_RE = /^#[0-9A-Fa-f]{6}$/;
const LEADING_INT_RE = /^(\d+)/;

const CUSTOM_ACCENT_PROPS: readonly string[] = Object.freeze([
    '--tn-accent',
    '--tn-accent-glow',
    '--tn-border',
    '--tn-border-strong',
    '--tn-frost',
    '--tn-frost-deep',
    '--tn-frost-hi',
    '--tn-frost-mid',
    '--tn-progress-end',
    '--tn-progress-start'
]);

const WAITING_BACKDROP_CLEAR_DELAY_MS = 1300;
const DETAILS_BACKDROP_CLEAR_DELAY_MS = 550;
const LOADING_DISSOLVE_CLEAR_DELAY_MS = 170;
const MUSIC_BACKDROP_CLEAR_DELAY_MS = 650;
const MUSIC_COVER_CLEAR_DELAY_MS = 450;
const PHOTO_LAYER_CLEAR_DELAY_MS = 950;

const DROPPED_FRAMES_WARN = 1;
const DROPPED_FRAMES_DANGER = 30;
const STALLS_WARN = 1;
const STALLS_DANGER = 3;

const EMPTY_STRING_LIST: readonly string[] = Object.freeze([]);

const ASPECT_CLASSES: readonly string[] = Object.freeze([
    'aspect-portrait',
    'aspect-square',
    'aspect-wide'
]);

const BODY_MODE_CLASSES: readonly ReceiverViewModel['mode'][] = Object.freeze([
    'audiobook',
    'boot',
    'details',
    'error',
    'loading',
    'music',
    'photo',
    'playback',
    'syncplay_lobby',
    'waiting'
]);

const ERROR_ACCENT_CLASSES: readonly string[] = Object.freeze([
    'err-auth',
    'err-fatal',
    'err-network',
    'err-not-found'
]);

const ERROR_KIND_CLASS_MAP: Readonly<Record<RecoveryErrorKind, string>> =
    Object.freeze({
        auth: 'err-auth',
        fatal: 'err-fatal',
        network: 'err-network',
        not_found: 'err-not-found'
    });

const OSD_ACCENT_CLASSES: readonly string[] = Object.freeze([
    'osd-amber',
    'osd-frost',
    'osd-green',
    'osd-red',
    'osd-violet'
]);

const OSD_ACCENT_CLASS_MAP: Readonly<Record<OsdToastAccent, string>> =
    Object.freeze({
        amber: 'osd-amber',
        frost: 'osd-frost',
        green: 'osd-green',
        red: 'osd-red',
        violet: 'osd-violet'
    });

const REBUFFER_ACCENT_CLASSES: readonly string[] = Object.freeze([
    'capsule-amber',
    'capsule-frost',
    'capsule-violet'
]);

const REBUFFER_ACCENT_CLASS_MAP: Readonly<
    Record<RebufferCapsuleViewModel['accent'], string>
> = Object.freeze({
    amber: 'capsule-amber',
    frost: 'capsule-frost',
    violet: 'capsule-violet'
});

const STATUS_CHIP_CLASSES: readonly string[] = Object.freeze([
    'chip-amber',
    'chip-frost',
    'chip-green',
    'chip-red',
    'chip-violet'
]);

const STATUS_CHIP_CLASS_MAP: Readonly<Record<StatusChipAccent, string>> =
    Object.freeze({
        amber: 'chip-amber',
        frost: 'chip-frost',
        green: 'chip-green',
        red: 'chip-red',
        violet: 'chip-violet'
    });

const ASPECT_CLASS_MAP: Readonly<Record<PosterAspect, string>> = Object.freeze({
    portrait: 'aspect-portrait',
    square: 'aspect-square',
    wide: 'aspect-wide'
});

/**
 * Create an empty map-backed render cache for zero-thrash DOM diffing.
 * @returns Fresh RenderCache instance.
 */
function createRenderCache(): RenderCache {
    return {
        booleans: new Map<string, boolean>(),
        lists: new Map<string, readonly string[]>(),
        numbers: new Map<string, number>(),
        strings: new Map<string, string>()
    };
}

/**
 * Resolve a required HTMLElement by selector or throw a descriptive error.
 * @param doc - Target Document.
 * @param selector - CSS selector string.
 * @returns Matched HTMLElement.
 */
function requireElement(doc: Document, selector: string): HTMLElement {
    const element = doc.querySelector<HTMLElement>(selector);

    if (!element) {
        throw new ReferenceError(`Missing required DOM element: ${selector}`);
    }

    return element;
}

/**
 * Resolve a required HTMLElement matching a concrete DOM constructor or throw.
 * @param doc - Target Document.
 * @param selector - CSS selector string.
 * @param ctor - Expected HTMLElement subclass constructor.
 * @returns Matched element instance.
 */
function requireTypedElement<T extends HTMLElement>(
    doc: Document,
    selector: string,
    ctor: abstract new (...args: never[]) => T
): T {
    const element = doc.querySelector(selector);

    if (!(element instanceof ctor)) {
        throw new ReferenceError(`Missing required DOM element: ${selector}`);
    }

    return element;
}

/**
 * Validate and normalize an image URL restricted to http/https (and optionally safe blob: URLs).
 * @param url - Raw image URL or null.
 * @param allowBlob - When true, also permit browser blob: object URLs.
 * @returns Normalized safe URL href, or empty string when invalid or disallowed.
 */
export function sanitizeImageUrl(
    url: string | null,
    allowBlob = false
): string {
    const trimmed = url?.trim();

    if (!trimmed) {
        return '';
    }

    let parsed: URL;

    try {
        parsed = new URL(trimmed);
    } catch {
        return '';
    }

    const allowedProtocol =
        parsed.protocol === 'http:' ||
        parsed.protocol === 'https:' ||
        (allowBlob &&
            parsed.protocol === 'blob:' &&
            SAFE_BLOB_URL_RE.test(parsed.href));

    return allowedProtocol ? parsed.href : '';
}

/**
 * Format an image URL into a safe CSS url("...") value restricted to http/https (and optionally blob:).
 * @param url - Raw image URL or null.
 * @param allowBlob - When true, also permit browser blob: object URLs (used for authenticated Trickplay tiles).
 * @returns Escaped CSS url("...") value, or empty string when invalid or disallowed.
 */
export function formatSafeCssUrl(
    url: string | null,
    allowBlob = false
): string {
    const safeUrl = sanitizeImageUrl(url, allowBlob);

    if (!safeUrl) {
        return '';
    }

    const escaped = safeUrl.replaceAll('\\', '\\\\').replaceAll('"', '\\"');

    return `url("${escaped}")`;
}

/**
 * Clamp a numeric percentage value to the finite [0, 100] range.
 * @param value - Raw percentage number.
 * @returns Finite integer/float clamped to [0, 100].
 */
function clampPercent(value: number): number {
    return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
}

/**
 * Determine whether a media badge label represents a highlighted premium format (4K, HDR, Dolby, Atmos, FLAC).
 * @param badge - Media badge text.
 * @returns True when the badge should receive accent styling.
 */
function isAccentBadge(badge: string): boolean {
    return ACCENT_BADGE_RE.test(badge);
}

/**
 * Compare two readonly string lists for exact element-by-element equality.
 * @param previous - Previously rendered string list or undefined.
 * @param next - Incoming string list.
 * @returns True when both lists have the exact same length and items.
 */
function areStringListsEqual(
    previous: readonly string[] | undefined,
    next: readonly string[]
): boolean {
    if (previous?.length !== next.length) {
        return false;
    }

    for (let i = 0; i < previous.length; i += 1) {
        if (previous[i] !== next[i]) {
            return false;
        }
    }

    return true;
}

/**
 * Toggle the d-none utility class on an element.
 * @param element - Target HTMLElement.
 * @param visible - True to display, false to hide.
 */
function setElementVisible(element: HTMLElement, visible: boolean): void {
    element.classList.toggle('d-none', !visible);
}

/**
 * Activate exactly one mutually exclusive class from a known list on an element.
 * @param element - Target HTMLElement.
 * @param classes - Complete list of mutually exclusive class names.
 * @param activeClass - Single class name to enable.
 */
function setExclusiveClass(
    element: HTMLElement,
    classes: readonly string[],
    activeClass: string
): void {
    for (const cls of classes) {
        element.classList.toggle(cls, cls === activeClass);
    }
}

/**
 * Decode an already-loaded image off the main thread when supported by the browser engine.
 * @param img - Loaded image handle with optional decode() method.
 */
async function decodeLoadedImage(img: DecodableImage): Promise<void> {
    if (typeof img.decode !== 'function') {
        return;
    }

    try {
        await img.decode();
    } catch {
        return;
    }
}

/**
 * Preload a sanitized image URL with AbortSignal cancellation and off-thread decode() support.
 * @param doc - Target Document used to create the Image element.
 * @param url - Image URL or null.
 * @param signal - Optional AbortSignal.
 * @returns Promise resolving to sanitized URL on load or null on failure/abort/unsafe URL.
 */
function preloadImageWithAbort(
    doc: Document,
    url: string | null,
    signal?: AbortSignal
): Promise<string | null> {
    const safeUrl = sanitizeImageUrl(url);

    if (!safeUrl || signal?.aborted) {
        return Promise.resolve(null);
    }

    return new Promise((resolve) => {
        const img = doc.createElement('img');
        let settled = false;

        const cleanupListeners = (): void => {
            img.removeEventListener('load', onLoad);
            img.removeEventListener('error', onError);
            signal?.removeEventListener('abort', onAbort);
        };

        const finish = (result: string | null): void => {
            if (settled) {
                return;
            }

            settled = true;
            cleanupListeners();
            resolve(result);
        };

        const onAbort = (): void => {
            img.src = '';
            finish(null);
        };

        const onError = (): void => {
            finish(null);
        };

        const onLoad = (): void => {
            img.removeEventListener('load', onLoad);
            img.removeEventListener('error', onError);

            void (async (): Promise<void> => {
                await decodeLoadedImage(img);
                finish(safeUrl);
            })();
        };

        img.addEventListener('load', onLoad);
        img.addEventListener('error', onError);
        signal?.addEventListener('abort', onAbort, { once: true });
        img.src = safeUrl;
    });
}

/**
 * Create a dual-layer crossfade controller that preserves the outgoing layer during CSS transitions
 * (preventing dip-to-black flashes) and releases GPU texture memory only after the fade completes.
 * @param options - Layer pair, active class name, value mutators, and outgoing cleanup delay.
 * @returns Frozen DualLayerFader handle.
 */
function createDualLayerFader<T extends HTMLElement>(
    options: DualLayerFaderOptions<T>
): DualLayerFader<T> {
    const { activeClass, applyValue, clearDelayMs, clearValue, layers } =
        options;
    let activeIndex: 0 | 1 | undefined;
    let clearTimer: ReturnType<typeof setTimeout> | null = null;
    let currentValue = '';

    const cancelPendingClear = (): void => {
        if (clearTimer !== null) {
            clearTimeout(clearTimer);
            clearTimer = null;
        }
    };

    const clear = (): void => {
        cancelPendingClear();

        if (currentValue === '' && activeIndex === undefined) {
            return;
        }

        layers[0].classList.remove(activeClass);
        layers[1].classList.remove(activeClass);
        clearValue(layers[0]);
        clearValue(layers[1]);
        activeIndex = undefined;
        currentValue = '';
    };

    const dispose = (preserveDom: boolean): void => {
        cancelPendingClear();

        if (!preserveDom) {
            layers[0].classList.remove(activeClass);
            layers[1].classList.remove(activeClass);
            clearValue(layers[0]);
            clearValue(layers[1]);
        }

        activeIndex = undefined;
        currentValue = '';
    };

    const setValue = (nextValue: string): void => {
        if (!nextValue) {
            clear();

            return;
        }

        if (nextValue === currentValue && activeIndex !== undefined) {
            return;
        }

        cancelPendingClear();

        const previousIndex = activeIndex;
        const nextIndex: 0 | 1 = previousIndex === 0 ? 1 : 0;
        const incoming = layers[nextIndex];
        const outgoing = layers[nextIndex === 0 ? 1 : 0];

        applyValue(incoming, nextValue);
        incoming.classList.add(activeClass);
        outgoing.classList.remove(activeClass);

        if (previousIndex !== undefined) {
            clearTimer = setTimeout(() => {
                clearTimer = null;
                clearValue(outgoing);
            }, clearDelayMs);
        }

        activeIndex = nextIndex;
        currentValue = nextValue;
    };

    return Object.freeze({
        clear,
        dispose,
        getActiveLayer: (): T | null =>
            activeIndex !== undefined ? layers[activeIndex] : null,
        setValue
    });
}

/**
 * Create a CSS background-image DualLayerFader for a pair of container elements.
 * @param layers - Two sibling backdrop/artwork elements.
 * @param activeClass - CSS class marking the visible layer.
 * @param clearDelayMs - Delay in milliseconds before clearing outgoing backgroundImage.
 * @returns Frozen DualLayerFader handle.
 */
function createBackgroundFader(
    layers: readonly [HTMLElement, HTMLElement],
    activeClass: string,
    clearDelayMs: number
): DualLayerFader<HTMLElement> {
    return createDualLayerFader({
        activeClass,
        applyValue: (layer: HTMLElement, value: string): void => {
            layer.style.backgroundImage = value;
        },
        clearDelayMs,
        clearValue: (layer: HTMLElement): void => {
            layer.style.backgroundImage = '';
        },
        layers
    });
}

/**
 * Create an HTMLImageElement src DualLayerFader for crossfaded foreground imagery.
 * @param layers - Two sibling HTMLImageElement nodes.
 * @param activeClass - CSS class marking the visible image.
 * @param clearDelayMs - Delay in milliseconds before clearing outgoing src attribute.
 * @returns Frozen DualLayerFader handle.
 */
function createImageFader(
    layers: readonly [HTMLImageElement, HTMLImageElement],
    activeClass: string,
    clearDelayMs: number
): DualLayerFader<HTMLImageElement> {
    return createDualLayerFader({
        activeClass,
        applyValue: (layer: HTMLImageElement, value: string): void => {
            layer.src = value;
        },
        clearDelayMs,
        clearValue: (layer: HTMLImageElement): void => {
            layer.removeAttribute('src');
            layer.classList.remove('ken-burns');
        },
        layers
    });
}

/**
 * Cache-diff and update textContent on an element.
 * @param ctx - RendererContext.
 * @param key - Unique cache key.
 * @param element - Target HTMLElement.
 * @param value - Next text content.
 */
function setText(
    ctx: RendererContext,
    key: string,
    element: HTMLElement,
    value: string
): void {
    if (ctx.cache.strings.get(key) !== value) {
        element.textContent = value;
        ctx.cache.strings.set(key, value);
    }
}

/**
 * Cache-diff and toggle d-none visibility on an element.
 * @param ctx - RendererContext.
 * @param key - Unique cache key.
 * @param element - Target HTMLElement.
 * @param visible - True to display, false to hide.
 */
function setVisible(
    ctx: RendererContext,
    key: string,
    element: HTMLElement,
    visible: boolean
): void {
    if (ctx.cache.booleans.get(key) !== visible) {
        setElementVisible(element, visible);
        ctx.cache.booleans.set(key, visible);
    }
}

/**
 * Cache-diff and toggle an arbitrary CSS modifier class on an element.
 * @param ctx - RendererContext.
 * @param key - Unique cache key.
 * @param element - Target HTMLElement.
 * @param className - CSS class name to toggle.
 * @param active - True to add, false to remove.
 */
function setClassFlag(
    ctx: RendererContext,
    key: string,
    element: HTMLElement,
    className: string,
    active: boolean
): void {
    if (ctx.cache.booleans.get(key) !== active) {
        element.classList.toggle(className, active);
        ctx.cache.booleans.set(key, active);
    }
}

/**
 * Cache-diff and set a mutually exclusive CSS class on an element.
 * @param ctx - RendererContext.
 * @param key - Unique cache key.
 * @param element - Target HTMLElement.
 * @param classes - Complete set of mutually exclusive class names.
 * @param activeClass - Active class name to enable.
 */
function setExclusive(
    ctx: RendererContext,
    key: string,
    element: HTMLElement,
    classes: readonly string[],
    activeClass: string
): void {
    if (ctx.cache.strings.get(key) !== activeClass) {
        setExclusiveClass(element, classes, activeClass);
        ctx.cache.strings.set(key, activeClass);
    }
}

/**
 * Cache-diff and apply a sanitized CSS background-image url("...") on an element.
 * @param ctx - RendererContext.
 * @param key - Unique cache key.
 * @param element - Target HTMLElement.
 * @param url - Raw image URL or null.
 * @returns Sanitized CSS url("...") value (empty string when absent or rejected).
 */
function setBackground(
    ctx: RendererContext,
    key: string,
    element: HTMLElement,
    url: string | null
): string {
    const cssUrl = formatSafeCssUrl(url);

    if (ctx.cache.strings.get(key) !== cssUrl) {
        element.style.backgroundImage = cssUrl;
        ctx.cache.strings.set(key, cssUrl);
    }

    return cssUrl;
}

/**
 * Create a managed logo image controller that tracks URL changes, detaches error listeners cleanly,
 * and remembers failed URLs until the source changes or the controller resets.
 * @param img - Target HTMLImageElement.
 * @param onError - Callback invoked once when the active image URL fails to load.
 * @returns Frozen ManagedLogoImage handle.
 */
function createManagedLogoImage(
    img: HTMLImageElement,
    onError: () => void
): ManagedLogoImage {
    let cleanup: (() => void) | null = null;
    let currentAlt = '';
    let currentUrl = '';
    let failed = false;

    const detach = (): void => {
        if (cleanup !== null) {
            cleanup();
            cleanup = null;
        }
    };

    const reset = (): void => {
        detach();
        currentAlt = '';
        currentUrl = '';
        failed = false;
    };

    const setSource = (url: string | null, alt: string): boolean => {
        const safeUrl = sanitizeImageUrl(url);

        if (!safeUrl) {
            if (currentUrl !== '') {
                detach();
                img.removeAttribute('src');
                img.alt = '';
                currentAlt = '';
                currentUrl = '';
                failed = false;
            }

            return false;
        }

        if (safeUrl !== currentUrl) {
            detach();
            failed = false;
            currentUrl = safeUrl;
            currentAlt = alt;

            const handleError = (): void => {
                detach();
                failed = true;
                onError();
            };

            img.addEventListener('error', handleError);
            cleanup = (): void => {
                img.removeEventListener('error', handleError);
            };
            img.alt = alt;
            img.src = safeUrl;

            return true;
        }

        if (currentAlt !== alt) {
            img.alt = alt;
            currentAlt = alt;
        }

        return !failed;
    };

    return Object.freeze({
        reset,
        setSource
    });
}

/**
 * Create a managed Stage 4 poster image controller that holds the shimmer skeleton visible
 * until the poster finishes loading (or is already complete in cache) and preserves the skeleton
 * on load error so no broken image icon appears.
 * @param card - Parent #loading-poster-card element.
 * @param img - Child #loading-poster-img element.
 * @returns Frozen ManagedPosterImage handle.
 */
function createManagedPosterImage(
    card: HTMLElement,
    img: HTMLImageElement
): ManagedPosterImage {
    let cleanup: (() => void) | null = null;
    let currentAlt = '';
    let currentUrl = '';

    const detach = (): void => {
        if (cleanup !== null) {
            cleanup();
            cleanup = null;
        }
    };

    const hideToSkeleton = (): void => {
        card.classList.remove('has-poster');
        img.classList.remove('is-loaded');
    };

    const reveal = (): void => {
        detach();
        card.classList.add('has-poster');
        img.classList.add('is-loaded');
    };

    const reset = (): void => {
        detach();
        currentAlt = '';
        currentUrl = '';
    };

    const setSource = (url: string | null, alt: string): void => {
        const safeUrl = sanitizeImageUrl(url);

        if (!safeUrl) {
            if (currentUrl !== '') {
                detach();
                img.removeAttribute('src');
                img.alt = '';
                hideToSkeleton();
                currentAlt = '';
                currentUrl = '';
            }

            return;
        }

        if (safeUrl !== currentUrl) {
            detach();
            hideToSkeleton();
            currentUrl = safeUrl;
            currentAlt = alt;

            const handleLoad = (): void => {
                reveal();
            };

            const handleError = (): void => {
                detach();
                hideToSkeleton();
            };

            img.addEventListener('load', handleLoad);
            img.addEventListener('error', handleError);
            cleanup = (): void => {
                img.removeEventListener('load', handleLoad);
                img.removeEventListener('error', handleError);
            };
            img.alt = alt;
            img.src = safeUrl;

            if (img.complete && img.naturalWidth > 0) {
                reveal();
            }

            return;
        }

        if (currentAlt !== alt) {
            img.alt = alt;
            currentAlt = alt;
        }
    };

    return Object.freeze({
        reset,
        setSource
    });
}

/**
 * Cache-diff and set a clamped 0-100 progress value on an HTMLProgressElement.
 * @param ctx - RendererContext.
 * @param key - Unique cache key.
 * @param element - Target HTMLProgressElement.
 * @param percent - Raw progress percentage.
 */
function setProgressValue(
    ctx: RendererContext,
    key: string,
    element: HTMLProgressElement,
    percent: number
): void {
    const clamped = clampPercent(percent);

    if (ctx.cache.numbers.get(key) !== clamped) {
        element.value = clamped;
        ctx.cache.numbers.set(key, clamped);
    }
}

/**
 * Cache-diff and set a clamped 0%-100% inline CSS width on a progress fill element.
 * @param ctx - RendererContext.
 * @param key - Unique cache key.
 * @param element - Target HTMLElement.
 * @param percent - Raw progress percentage.
 */
function setWidthPercent(
    ctx: RendererContext,
    key: string,
    element: HTMLElement,
    percent: number
): void {
    const widthCss = `${clampPercent(percent)}%`;

    if (ctx.cache.strings.get(key) !== widthCss) {
        element.style.width = widthCss;
        ctx.cache.strings.set(key, widthCss);
    }
}

/**
 * Resolve the top-left status chip specification for the current view model.
 * @param viewModel - Active ReceiverViewModel.
 * @param isBrandedIdle - True when waiting mode is showing branded idle rather than ambient fanart.
 * @returns StatusChipSpec or null when no status chip should be shown.
 */
function resolveStatusChip(
    viewModel: ReceiverViewModel,
    isBrandedIdle: boolean
): StatusChipSpec | null {
    if (viewModel.mode === 'waiting' && !isBrandedIdle) {
        return {
            accent: viewModel.connectedSenderCount > 0 ? 'green' : 'frost',
            text: t('readyToCast', viewModel.locale)
        };
    }

    if (viewModel.mode !== 'playback') {
        return null;
    }

    if (viewModel.pauseHud?.isDimmed) {
        return null;
    }

    if (viewModel.cinemaIntroBanner) {
        return {
            accent: 'violet',
            text: viewModel.cinemaIntroBanner
        };
    }

    if (viewModel.isMuted) {
        return {
            accent: 'amber',
            text: t('mutedBadge', viewModel.locale)
        };
    }

    if (viewModel.pauseHud?.isSyncPlay) {
        return {
            accent: 'violet',
            text: t('syncPlayActive', viewModel.locale)
        };
    }

    if (viewModel.pauseHud !== null) {
        return {
            accent: 'frost',
            text: t('pausedBadge', viewModel.locale)
        };
    }

    if (viewModel.liveTv !== null) {
        return {
            accent: 'red',
            text: t('liveBadge', viewModel.locale)
        };
    }

    return null;
}

/**
 * Format the localized countdown text for a RecoveryErrorState card from pure viewModel countdown seconds.
 * @param error - Active RecoveryErrorState.
 * @param locale - Active SupportedLocale.
 * @param errorCountdownSec - Pre-derived remaining countdown seconds, or null when no countdown is active.
 * @returns Localized countdown message or empty string when no countdown applies.
 */
function formatErrorCountdown(
    error: RecoveryErrorState,
    locale: SupportedLocale,
    errorCountdownSec: number | null
): string {
    if (errorCountdownSec === null) {
        return '';
    }

    if (
        error.nextRetryAtMs !== undefined &&
        error.retryAttempt !== undefined &&
        error.maxRetries !== undefined
    ) {
        return t('retryingIn', locale, {
            attempt: error.retryAttempt,
            max: error.maxRetries,
            seconds: errorCountdownSec
        });
    }

    if (error.skipNextAtMs !== undefined) {
        return t('skippingNextIn', locale, { seconds: errorCountdownSec });
    }

    if (error.autoReturnAtMs !== undefined) {
        return t('returningToAmbient', locale, { seconds: errorCountdownSec });
    }

    return '';
}

/**
 * Resolve optional severity highlight class ('statsWarn' | 'statsDanger' | '') for a numeric telemetry metric.
 * @param rawValue - Formatted telemetry metric string (e.g. '0', '2 / 4800', 'N/A').
 * @param warnThreshold - Minimum leading integer to trigger amber warning styling.
 * @param dangerThreshold - Minimum leading integer to trigger red danger styling.
 * @returns CSS modifier class name or empty string.
 */
function resolveMetricSeverityClass(
    rawValue: string,
    warnThreshold: number,
    dangerThreshold: number
): string {
    const match = LEADING_INT_RE.exec(rawValue.trim());

    if (!match) {
        return '';
    }

    const count = Number(match[1]);

    if (count >= dangerThreshold) {
        return 'statsDanger';
    }

    if (count >= warnThreshold) {
        return 'statsWarn';
    }

    return '';
}

/**
 * Resolve the play-method pill class list for the Nord Telemetry Nerd Card header.
 * @param playMethod - Formatted play method string.
 * @returns Space-separated CSS class string for the method badge.
 */
function resolveStatsMethodBadgeClass(playMethod: string): string {
    const normalized = playMethod.trim().toLowerCase();

    if (normalized.startsWith('direct')) {
        return 'statsMethodBadge statsMethodDirect';
    }

    if (normalized.startsWith('transcode')) {
        return 'statsMethodBadge statsMethodTranscode';
    }

    return 'statsMethodBadge';
}

/**
 * Build a deterministic cache signature for a PlaybackStatsSummary snapshot.
 * @param stats - Active PlaybackStatsSummary.
 * @returns Joined cache key string.
 */
function serializeStatsSignature(stats: PlaybackStatsSummary): string {
    return [
        stats.playMethod,
        stats.videoCodec,
        stats.hdrRange,
        stats.resolution,
        stats.audioCodec,
        stats.container,
        stats.bitrateMbps,
        stats.liveBitrateMbps,
        stats.tvOutput,
        stats.droppedFrames,
        stats.stalls,
        stats.subtitle,
        stats.subtitleSync ?? ''
    ].join('\0');
}

/**
 * Build structured Nord Telemetry Nerd Card DOM nodes using safe createElement and textContent.
 * @param doc - Target Document.
 * @param container - Target #stats-overlay container.
 * @param stats - Active PlaybackStatsSummary.
 */
function buildStatsCardDom(
    doc: Document,
    container: HTMLElement,
    stats: PlaybackStatsSummary
): void {
    const header = doc.createElement('div');
    const title = doc.createElement('span');
    const methodBadge = doc.createElement('span');

    header.className = 'statsHeader';
    title.className = 'statsTitle';
    title.textContent = 'Playback Telemetry';
    methodBadge.className = resolveStatsMethodBadgeClass(stats.playMethod);
    methodBadge.textContent = stats.playMethod;
    header.append(title, methodBadge);

    const grid = doc.createElement('div');

    grid.className = 'statsGrid';

    const rows: (readonly [string, string, string])[] = [
        [
            'Video',
            `${stats.videoCodec} • ${stats.hdrRange} • ${stats.resolution}`,
            ''
        ],
        ['Audio', `${stats.audioCodec} • ${stats.container}`, ''],
        [
            'Bitrate',
            `${stats.bitrateMbps} (Live: ${stats.liveBitrateMbps})`,
            ''
        ],
        ['TV Output', stats.tvOutput, ''],
        [
            'Dropped',
            stats.droppedFrames,
            resolveMetricSeverityClass(
                stats.droppedFrames,
                DROPPED_FRAMES_WARN,
                DROPPED_FRAMES_DANGER
            )
        ],
        [
            'Stalls',
            stats.stalls,
            resolveMetricSeverityClass(stats.stalls, STALLS_WARN, STALLS_DANGER)
        ],
        ['Subtitle', stats.subtitle, '']
    ];

    if (stats.subtitleSync) {
        rows.push(['Subtitle Sync', stats.subtitleSync, '']);
    }

    for (const [labelText, valueText, severityClass] of rows) {
        const labelEl = doc.createElement('span');
        const valueEl = doc.createElement('span');

        labelEl.className = 'statsLabel';
        labelEl.textContent = labelText;
        valueEl.className = severityClass
            ? `statsValue ${severityClass}`
            : 'statsValue';
        valueEl.textContent = valueText;
        grid.append(labelEl, valueEl);
    }

    container.replaceChildren(header, grid);
}

/**
 * Render the music queue preview rows safely with createElement and textContent.
 * @param ctx - RendererContext.
 * @param tracks - Upcoming QueuePreviewItem entries.
 */
function renderMusicQueueRows(
    ctx: RendererContext,
    tracks: readonly QueuePreviewItem[]
): void {
    const signature = tracks.map(
        (track) =>
            `${track.title}\0${track.artist}\0${track.durationLabel}\0${formatSafeCssUrl(track.artworkUrl)}`
    );

    if (areStringListsEqual(ctx.cache.lists.get('musicQueue'), signature)) {
        return;
    }

    ctx.elements.musicQueueList.replaceChildren();

    for (const track of tracks) {
        const row = ctx.doc.createElement('div');
        const thumb = ctx.doc.createElement('div');
        const meta = ctx.doc.createElement('div');
        const titleEl = ctx.doc.createElement('div');
        const artistEl = ctx.doc.createElement('div');
        const durationEl = ctx.doc.createElement('span');
        const thumbCss = formatSafeCssUrl(track.artworkUrl);

        row.className = 'musicQueueRow';
        thumb.className = 'musicQueueThumb';

        if (thumbCss) {
            thumb.style.backgroundImage = thumbCss;
        }

        meta.className = 'musicQueueMeta';
        titleEl.className = 'musicQueueTitle';
        titleEl.textContent = track.title;
        artistEl.className = 'musicQueueArtist';
        artistEl.textContent = track.artist;
        durationEl.className = 'musicQueueDuration';
        durationEl.textContent = track.durationLabel;

        meta.append(titleEl, artistEl);
        row.append(thumb, meta, durationEl);
        ctx.elements.musicQueueList.append(row);
    }

    ctx.cache.lists.set('musicQueue', signature);
}

/**
 * Render deduplicated diagnostic breadcrumbs into a container using safe DOM nodes.
 * @param ctx - RendererContext.
 * @param cacheKey - Unique cache key prefix for list and visibility diffing.
 * @param container - Target breadcrumbs container element.
 * @param breadcrumbs - Formatted breadcrumb lines to display.
 * @param locale - Active SupportedLocale for section heading.
 */
function renderBreadcrumbsList(
    ctx: RendererContext,
    cacheKey: string,
    container: HTMLElement,
    breadcrumbs: readonly string[],
    locale: SupportedLocale
): void {
    const hasBreadcrumbs = breadcrumbs.length > 0;
    const signature = hasBreadcrumbs
        ? [locale, ...breadcrumbs]
        : EMPTY_STRING_LIST;

    if (!areStringListsEqual(ctx.cache.lists.get(cacheKey), signature)) {
        if (!hasBreadcrumbs) {
            container.replaceChildren();
        } else {
            const heading = ctx.doc.createElement('div');
            const list = ctx.doc.createElement('ul');

            heading.className = 'breadcrumbsHeading';
            heading.textContent = t('breadcrumbsTitle', locale);
            list.className = 'breadcrumbsList';

            for (const entry of breadcrumbs) {
                const li = ctx.doc.createElement('li');

                li.className = 'breadcrumbItem';
                li.textContent = entry;
                list.append(li);
            }

            container.replaceChildren(heading, list);
        }

        ctx.cache.lists.set(cacheKey, signature);
    }

    setVisible(ctx, `${cacheKey}Visible`, container, hasBreadcrumbs);
}

/**
 * Project the Continue Watching horizontal poster shelf in waiting mode using safe DOM nodes.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
function renderBrowseShelf(
    ctx: RendererContext,
    viewModel: ReceiverViewModel
): void {
    const items: readonly BrowseShelfItem[] =
        viewModel.mode === 'waiting' ? viewModel.browseShelf : [];
    const hasItems = items.length > 0;

    setClassFlag(
        ctx,
        'bodyHasBrowseShelf',
        ctx.doc.body,
        'has-browse-shelf',
        hasItems
    );
    setText(
        ctx,
        'browseShelfHeading',
        ctx.elements.browseShelfHeading,
        t('continueWatchingShelf', viewModel.locale)
    );

    const signature = hasItems
        ? items.map(
              (entry) =>
                  `${entry.id}\0${sanitizeImageUrl(entry.imageUrl)}\0${entry.progressPct ?? ''}\0${entry.title}\0${entry.subtitle}`
          )
        : EMPTY_STRING_LIST;

    if (!areStringListsEqual(ctx.cache.lists.get('browseShelf'), signature)) {
        ctx.elements.browseShelfItems.replaceChildren();

        for (const entry of items) {
            const card = ctx.doc.createElement('button');
            const media = ctx.doc.createElement('span');
            const meta = ctx.doc.createElement('span');
            const titleEl = ctx.doc.createElement('span');
            const safeImgUrl = sanitizeImageUrl(entry.imageUrl);

            card.type = 'button';
            card.className = 'browseCard';
            card.setAttribute('data-browse-item-id', entry.id);

            media.className = 'browseCardMedia';

            if (safeImgUrl) {
                const img = ctx.doc.createElement('img');

                img.className = 'browseCardPoster';
                img.alt = entry.title;
                img.src = safeImgUrl;
                media.append(img);
            }

            if (entry.progressPct !== null && entry.progressPct > 0) {
                const track = ctx.doc.createElement('span');
                const fill = ctx.doc.createElement('span');

                track.className = 'browseCardProgressTrack';
                fill.className = 'browseCardProgressFill';
                fill.style.width = `${clampPercent(entry.progressPct)}%`;
                track.append(fill);
                media.append(track);
            }

            meta.className = 'browseCardMeta';
            titleEl.className = 'browseCardTitle';
            titleEl.textContent = entry.title;
            meta.append(titleEl);

            if (entry.subtitle.length > 0) {
                const subtitleEl = ctx.doc.createElement('span');

                subtitleEl.className = 'browseCardSubtitle';
                subtitleEl.textContent = entry.subtitle;
                meta.append(subtitleEl);
            }

            card.append(media, meta);
            ctx.elements.browseShelfItems.append(card);
        }

        ctx.cache.lists.set('browseShelf', signature);
    }

    setVisible(ctx, 'browseShelfVisible', ctx.elements.browseShelf, hasItems);
}

/**
 * Render deduplicated chapter tick markers along the pause HUD progress track.
 * @param ctx - RendererContext.
 * @param chapters - Active PauseChapterMarker list (empty when none or Live TV).
 */
function renderPauseChapters(
    ctx: RendererContext,
    chapters: readonly PauseChapterMarker[]
): void {
    const hasChapters = chapters.length > 0;
    const signature = hasChapters
        ? chapters.map(
              (ch) =>
                  `${clampPercent(ch.positionPct)}\0${ch.isActive ? '1' : '0'}\0${ch.name}`
          )
        : EMPTY_STRING_LIST;

    if (!areStringListsEqual(ctx.cache.lists.get('pauseChapters'), signature)) {
        ctx.elements.pauseChapters.replaceChildren();

        for (const ch of chapters) {
            const tick = ctx.doc.createElement('span');

            tick.className = ch.isActive
                ? 'pauseChapterTick is-active'
                : 'pauseChapterTick';
            tick.style.left = `${clampPercent(ch.positionPct)}%`;

            if (ch.name.length > 0) {
                tick.title = ch.name;
            }

            ctx.elements.pauseChapters.append(tick);
        }

        ctx.cache.lists.set('pauseChapters', signature);
    }

    setVisible(
        ctx,
        'pauseChaptersVisible',
        ctx.elements.pauseChapters,
        hasChapters
    );
}

/**
 * Remove all inline custom accent CSS custom properties from document.body so the active data-theme preset applies.
 * @param body - Target document.body element.
 */
function clearCustomAccentProperties(body: HTMLElement): void {
    for (const prop of CUSTOM_ACCENT_PROPS) {
        body.style.removeProperty(prop);
    }
}

/**
 * Validate, deduplicate, and apply or clear custom accent CSS custom properties on document.body.
 * @param ctx - RendererContext.
 * @param rawHex - Candidate `#RRGGBB` hex string or empty string to restore theme default.
 */
function applyCustomAccentHex(ctx: RendererContext, rawHex: string): void {
    const trimmed = rawHex.trim();
    const normalized = CUSTOM_ACCENT_HEX_RE.test(trimmed)
        ? trimmed.toUpperCase()
        : '';
    const prev = ctx.cache.strings.get('customAccentHex');

    if (prev === normalized) {
        return;
    }

    if (normalized.length === 0) {
        if (prev !== undefined) {
            clearCustomAccentProperties(ctx.doc.body);
        }

        ctx.cache.strings.set('customAccentHex', '');

        return;
    }

    const r = Number.parseInt(normalized.slice(1, 3), 16);
    const g = Number.parseInt(normalized.slice(3, 5), 16);
    const b = Number.parseInt(normalized.slice(5, 7), 16);
    const midR = Math.round(r * 0.85);
    const midG = Math.round(g * 0.85);
    const midB = Math.round(b * 0.85);
    const deepR = Math.round(r * 0.72);
    const deepG = Math.round(g * 0.72);
    const deepB = Math.round(b * 0.72);
    const { style } = ctx.doc.body;

    style.setProperty('--tn-accent', normalized);
    style.setProperty('--tn-frost', normalized);
    style.setProperty('--tn-frost-hi', normalized);
    style.setProperty('--tn-frost-mid', `rgb(${midR} ${midG} ${midB})`);
    style.setProperty('--tn-frost-deep', `rgb(${deepR} ${deepG} ${deepB})`);
    style.setProperty('--tn-progress-start', `rgb(${deepR} ${deepG} ${deepB})`);
    style.setProperty('--tn-progress-end', normalized);
    style.setProperty('--tn-border', `rgb(${r} ${g} ${b} / 32%)`);
    style.setProperty('--tn-border-strong', `rgb(${r} ${g} ${b} / 58%)`);
    style.setProperty('--tn-accent-glow', `rgb(${r} ${g} ${b} / 45%)`);
    ctx.cache.strings.set('customAccentHex', normalized);
}

/**
 * Project body mode, loader style, theme, UI scale, and modifier classes without clobbering device capability classes.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 * @param isBrandedIdle - True when waiting mode displays the branded idle canvas.
 * @param hudBottomActive - True when any bottom playback HUD is active to lift subtitles.
 */
function renderBodyState(
    ctx: RendererContext,
    viewModel: ReceiverViewModel,
    isBrandedIdle: boolean,
    hudBottomActive: boolean
): void {
    setExclusive(
        ctx,
        'bodyMode',
        ctx.doc.body,
        BODY_MODE_CLASSES,
        viewModel.mode
    );

    if (ctx.cache.strings.get('loaderStyle') !== viewModel.loaderStyle) {
        ctx.doc.body.dataset['loader'] = viewModel.loaderStyle;
        ctx.cache.strings.set('loaderStyle', viewModel.loaderStyle);
    }

    if (ctx.cache.strings.get('tvTheme') !== viewModel.tvTheme) {
        ctx.doc.body.dataset['theme'] = viewModel.tvTheme;
        ctx.cache.strings.set('tvTheme', viewModel.tvTheme);
    }

    if (ctx.cache.strings.get('uiScale') !== viewModel.uiScale) {
        ctx.doc.body.dataset['scale'] = viewModel.uiScale;
        ctx.cache.strings.set('uiScale', viewModel.uiScale);
    }

    applyCustomAccentHex(ctx, viewModel.customAccentHex);

    setClassFlag(
        ctx,
        'bodyAmbientMinimal',
        ctx.doc.body,
        'is-ambient-minimal',
        viewModel.ambientMinimalMode
    );
    setClassFlag(
        ctx,
        'bodyBrandedIdle',
        ctx.doc.body,
        'is-branded-idle',
        isBrandedIdle
    );
    setClassFlag(
        ctx,
        'bodyPaused',
        ctx.doc.body,
        'is-paused',
        viewModel.mode === 'playback' && viewModel.pauseHud !== null
    );
    setClassFlag(
        ctx,
        'bodyDimmed',
        ctx.doc.body,
        'is-dimmed',
        viewModel.mode === 'playback' && Boolean(viewModel.pauseHud?.isDimmed)
    );
    setClassFlag(
        ctx,
        'bodyPhotoCaption',
        ctx.doc.body,
        'is-photo-caption',
        viewModel.mode === 'photo' && Boolean(viewModel.photo?.captionVisible)
    );
    setClassFlag(
        ctx,
        'bodyHudBottomActive',
        ctx.doc.body,
        'hud-bottom-active',
        hudBottomActive
    );
    setClassFlag(
        ctx,
        'bodyHasClientSubtitle',
        ctx.doc.body,
        'has-client-subtitle',
        viewModel.hasClientSubtitle
    );
    setClassFlag(
        ctx,
        'bodyShuttingDown',
        ctx.doc.body,
        'is-shutting-down',
        viewModel.isShuttingDown
    );
}

/**
 * Project Stage 1-3 boot status text and shared ambient clock / waiting ready label.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 * @param waitingBackdropCss - Sanitized CSS backdrop url for waiting mode.
 */
function renderBootAndWaiting(
    ctx: RendererContext,
    viewModel: ReceiverViewModel,
    waitingBackdropCss: string
): void {
    if (viewModel.boot) {
        setText(
            ctx,
            'bootStatus',
            ctx.elements.bootStatus,
            viewModel.boot.statusLabel
        );
    }

    setText(
        ctx,
        'waitingReadyText',
        ctx.elements.waitingReadyText,
        t('readyToCast', viewModel.locale)
    );
    setText(
        ctx,
        'waitingClock',
        ctx.elements.waitingClock,
        viewModel.ambientClock
    );

    const isClockMode =
        viewModel.mode === 'waiting' ||
        viewModel.mode === 'music' ||
        viewModel.mode === 'audiobook';
    const ambientDateText =
        isClockMode && viewModel.ambientClock.length > 0
            ? (viewModel.ambientDate ?? '')
            : '';

    setText(ctx, 'waitingDate', ctx.elements.waitingDate, ambientDateText);
    setVisible(
        ctx,
        'waitingDateVisible',
        ctx.elements.waitingDate,
        ambientDateText.length > 0
    );

    if (viewModel.mode === 'waiting') {
        ctx.faders.waitingBackdrop.setValue(waitingBackdropCss);
        setText(
            ctx,
            'waitingLabel',
            ctx.elements.waitingLabel,
            viewModel.waiting.label
        );
        setVisible(
            ctx,
            'waitingLabelVisible',
            ctx.elements.waitingLabel,
            viewModel.waiting.label.length > 0
        );
        setText(
            ctx,
            'waitingDescription',
            ctx.elements.waitingDescription,
            viewModel.waiting.title
        );
    } else {
        ctx.faders.waitingBackdrop.clear();
    }

    renderBrowseShelf(ctx, viewModel);
}

/**
 * Release Stage 4 backdrop, poster, and ClearLogo textures so no high-res images stay resident during playback.
 * @param ctx - RendererContext.
 */
function clearLoadingStageAssets(ctx: RendererContext): void {
    setBackground(
        ctx,
        'loadingBackdropCss',
        ctx.elements.loadingBackdrop,
        null
    );
    setClassFlag(
        ctx,
        'loadingBackdropPending',
        ctx.elements.loadingBackdrop,
        'is-pending',
        true
    );
    ctx.images.loadingPoster.setSource(null, '');
    ctx.images.loadingClearLogo.setSource(null, '');
    setVisible(
        ctx,
        'loadingClearLogoVisible',
        ctx.elements.loadingClearLogo,
        false
    );
    setText(
        ctx,
        'loadingTranscodeReason',
        ctx.elements.loadingTranscodeReason,
        ''
    );
    setVisible(
        ctx,
        'loadingTranscodeReasonVisible',
        ctx.elements.loadingTranscodeReason,
        false
    );
}

/**
 * Cancel any in-flight Stage 4 dissolve timer and clear the dissolving modifier class.
 * @param ctx - RendererContext.
 */
function cancelLoadingDissolve(ctx: RendererContext): void {
    if (ctx.loadingDissolve.timer !== null) {
        clearTimeout(ctx.loadingDissolve.timer);
        ctx.loadingDissolve.timer = null;
    }

    setClassFlag(
        ctx,
        'loadingDissolving',
        ctx.elements.loadingOverlay,
        'is-dissolving',
        false
    );
}

/**
 * Project the Stage 4 loading overlay (backdrop, aspect-adaptive poster card, badges, clearlogo, status).
 * Keeps textures intact during the 150ms loading -> playback dissolve, then unmounts and clears them.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 * @param prevMode - Body mode active prior to this render pass.
 */
function renderLoading(
    ctx: RendererContext,
    viewModel: ReceiverViewModel,
    prevMode: string | undefined
): void {
    const { loading } = viewModel;

    if (!loading) {
        if (prevMode === 'loading' && viewModel.mode === 'playback') {
            cancelLoadingDissolve(ctx);
            setClassFlag(
                ctx,
                'loadingDissolving',
                ctx.elements.loadingOverlay,
                'is-dissolving',
                true
            );
            ctx.loadingDissolve.timer = setTimeout(() => {
                ctx.loadingDissolve.timer = null;
                setClassFlag(
                    ctx,
                    'loadingDissolving',
                    ctx.elements.loadingOverlay,
                    'is-dissolving',
                    false
                );
                clearLoadingStageAssets(ctx);
            }, LOADING_DISSOLVE_CLEAR_DELAY_MS);

            return;
        }

        if (
            viewModel.mode === 'playback' &&
            ctx.loadingDissolve.timer !== null
        ) {
            return;
        }

        cancelLoadingDissolve(ctx);
        clearLoadingStageAssets(ctx);

        return;
    }

    cancelLoadingDissolve(ctx);

    const backdropCss = setBackground(
        ctx,
        'loadingBackdropCss',
        ctx.elements.loadingBackdrop,
        loading.backdropUrl
    );

    setClassFlag(
        ctx,
        'loadingBackdropPending',
        ctx.elements.loadingBackdrop,
        'is-pending',
        backdropCss.length === 0
    );
    setExclusive(
        ctx,
        'loadingAspect',
        ctx.elements.loadingPosterCard,
        ASPECT_CLASSES,
        ASPECT_CLASS_MAP[loading.aspect]
    );
    setText(
        ctx,
        'loadingMediaNoun',
        ctx.elements.loadingMediaNoun,
        loading.mediaNoun
    );
    ctx.images.loadingPoster.setSource(loading.posterUrl, loading.title);

    const pills: (readonly [string, string])[] = [];

    if (loading.isLiveTv) {
        pills.push([
            'loadingBadgePill is-live',
            t('liveBadge', viewModel.locale)
        ]);
    }

    if (loading.isCinemaIntro) {
        pills.push(['loadingBadgePill is-intro', loading.mediaNoun]);
    }

    for (const badge of loading.badges) {
        pills.push([
            isAccentBadge(badge)
                ? 'loadingBadgePill is-accent'
                : 'loadingBadgePill',
            badge
        ]);
    }

    const pillSignature = pills.map(([cls, text]) => `${cls}\0${text}`);

    if (
        !areStringListsEqual(
            ctx.cache.lists.get('loadingBadges'),
            pillSignature
        )
    ) {
        ctx.elements.loadingBadges.replaceChildren();

        for (const [cls, text] of pills) {
            const pill = ctx.doc.createElement('span');

            pill.className = cls;
            pill.textContent = text;
            ctx.elements.loadingBadges.append(pill);
        }

        ctx.cache.lists.set('loadingBadges', pillSignature);
    }

    setVisible(
        ctx,
        'loadingBadgesVisible',
        ctx.elements.loadingBadges,
        pills.length > 0
    );

    const hasLogo = ctx.images.loadingClearLogo.setSource(
        loading.logoUrl,
        loading.title
    );

    setVisible(
        ctx,
        'loadingClearLogoVisible',
        ctx.elements.loadingClearLogo,
        hasLogo
    );
    setText(ctx, 'loadingTitle', ctx.elements.loadingTitle, loading.title);
    setVisible(
        ctx,
        'loadingTitleVisible',
        ctx.elements.loadingTitle,
        !hasLogo || (loading.aspect === 'wide' && loading.title.length > 0)
    );
    setText(
        ctx,
        'loadingSubtitle',
        ctx.elements.loadingSubtitle,
        loading.subtitle
    );
    setText(
        ctx,
        'loadingTagline',
        ctx.elements.loadingTagline,
        loading.tagline
    );
    setVisible(
        ctx,
        'loadingTaglineVisible',
        ctx.elements.loadingTagline,
        loading.tagline.length > 0
    );
    setText(
        ctx,
        'loadingStatusLabel',
        ctx.elements.loadingStatusLabel,
        loading.statusLabel
    );

    const recoveryNote = loading.recoveryReason ?? '';

    setText(
        ctx,
        'loadingRecoveryNote',
        ctx.elements.loadingRecoveryNote,
        recoveryNote
    );
    setVisible(
        ctx,
        'loadingRecoveryNoteVisible',
        ctx.elements.loadingRecoveryNote,
        recoveryNote.length > 0
    );

    const transcodeReason = loading.transcodeReasonLabel ?? '';

    setText(
        ctx,
        'loadingTranscodeReason',
        ctx.elements.loadingTranscodeReason,
        transcodeReason
    );
    setVisible(
        ctx,
        'loadingTranscodeReasonVisible',
        ctx.elements.loadingTranscodeReason,
        transcodeReason.length > 0
    );
}

/**
 * Project the Details screen (dual-layer backdrop, skeleton/refresh states, poster card, ratings, metadata).
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
function renderDetails(
    ctx: RendererContext,
    viewModel: ReceiverViewModel
): void {
    const { details } = viewModel;
    const isSkeleton = viewModel.detailsLoading && details === null;
    const isRefreshing =
        details !== null &&
        (viewModel.detailsLoading || Boolean(details.isLoading));

    setClassFlag(
        ctx,
        'detailsSkeletonMode',
        ctx.elements.detailContent,
        'is-skeleton',
        isSkeleton
    );
    setClassFlag(
        ctx,
        'detailsRefreshingMode',
        ctx.elements.detailContent,
        'is-refreshing',
        isRefreshing
    );
    setVisible(
        ctx,
        'detailsSkeletonVisible',
        ctx.elements.detailsSkeleton,
        isSkeleton
    );
    setText(
        ctx,
        'detailsSkeletonLabel',
        ctx.elements.detailsSkeletonLabel,
        t('loadingDetails', viewModel.locale)
    );

    if (viewModel.mode === 'details' && details) {
        ctx.faders.detailsBackdrop.setValue(
            formatSafeCssUrl(details.backdropUrl)
        );
    } else {
        ctx.faders.detailsBackdrop.clear();
        setBackground(ctx, 'detailPosterCss', ctx.elements.detailImage, null);
        setBackground(ctx, 'detailLogoCss', ctx.elements.detailLogo, null);
        setVisible(ctx, 'detailLogoVisible', ctx.elements.detailLogo, false);
    }

    if (!details) {
        return;
    }

    setExclusive(
        ctx,
        'detailAspect',
        ctx.elements.detailImage,
        ASPECT_CLASSES,
        ASPECT_CLASS_MAP[details.aspect]
    );

    if (viewModel.mode === 'details') {
        setBackground(
            ctx,
            'detailPosterCss',
            ctx.elements.detailImage,
            details.posterUrl
        );

        const logoCss = setBackground(
            ctx,
            'detailLogoCss',
            ctx.elements.detailLogo,
            details.logoUrl
        );

        setVisible(
            ctx,
            'detailLogoVisible',
            ctx.elements.detailLogo,
            logoCss.length > 0
        );
    }

    setText(ctx, 'displayName', ctx.elements.displayName, details.title);
    setText(ctx, 'miscInfo', ctx.elements.miscInfo, details.miscInfo);
    setText(ctx, 'genres', ctx.elements.genres, details.genres);
    setText(ctx, 'detailTagline', ctx.elements.detailTagline, details.tagline);
    setVisible(
        ctx,
        'detailTaglineVisible',
        ctx.elements.detailTagline,
        details.tagline.length > 0
    );
    setText(ctx, 'overview', ctx.elements.overview, details.overview);

    const hasCommunityRating = Boolean(details.communityRating);

    if (details.communityRating) {
        setText(
            ctx,
            'starRating',
            ctx.elements.starRatingValue,
            details.communityRating
        );
    }

    setVisible(
        ctx,
        'starRatingVisible',
        ctx.elements.starRating,
        hasCommunityRating
    );
    setVisible(
        ctx,
        'starRatingValueVisible',
        ctx.elements.starRatingValue,
        hasCommunityRating
    );

    let criticVerdict: CriticVerdict = null;

    if (details.criticVerdict && details.criticRating) {
        criticVerdict = details.criticVerdict;
        setText(
            ctx,
            'criticRating',
            ctx.elements.criticRatingValue,
            details.criticRating
        );
    }

    const hasCriticRating = criticVerdict !== null;

    setClassFlag(
        ctx,
        'criticFresh',
        ctx.elements.criticRating,
        'fresh',
        criticVerdict === 'fresh'
    );
    setClassFlag(
        ctx,
        'criticRotten',
        ctx.elements.criticRating,
        'rotten',
        criticVerdict === 'rotten'
    );
    setVisible(
        ctx,
        'criticRatingVisible',
        ctx.elements.criticRating,
        hasCriticRating
    );
    setVisible(
        ctx,
        'criticRatingValueVisible',
        ctx.elements.criticRatingValue,
        hasCriticRating
    );

    switch (details.playedIndicator.kind) {
        case 'played':
            setVisible(ctx, 'playedOkVisible', ctx.elements.playedOk, true);
            setVisible(
                ctx,
                'playedValueVisible',
                ctx.elements.playedValue,
                false
            );
            break;
        case 'count':
            setText(
                ctx,
                'playedCountText',
                ctx.elements.playedValue,
                details.playedIndicator.count.toString()
            );
            setVisible(ctx, 'playedOkVisible', ctx.elements.playedOk, false);
            setVisible(
                ctx,
                'playedValueVisible',
                ctx.elements.playedValue,
                true
            );
            break;
        case 'hidden':
            setVisible(ctx, 'playedOkVisible', ctx.elements.playedOk, false);
            setVisible(
                ctx,
                'playedValueVisible',
                ctx.elements.playedValue,
                false
            );
            break;
    }

    setVisible(
        ctx,
        'progressVisible',
        ctx.elements.progressContainer,
        details.progressBar.visible
    );
    setProgressValue(
        ctx,
        'detailProgress',
        ctx.elements.progressBar,
        details.progressBar.percentage
    );
}

/**
 * Project the Music overlay (dual-layer crossfaded artwork, metadata pills, lyrics roll, queue preview).
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
function renderMusic(ctx: RendererContext, viewModel: ReceiverViewModel): void {
    const { music } = viewModel;

    if (!music) {
        ctx.faders.musicBackdrop.clear();
        ctx.faders.musicCover.clear();
        setVisible(
            ctx,
            'musicVisualizerVisible',
            ctx.elements.musicVisualizer,
            false
        );
        setClassFlag(
            ctx,
            'musicVisualizerHidden',
            ctx.elements.musicVisualizer,
            'is-hidden',
            true
        );
        setClassFlag(
            ctx,
            'musicVisualizerPaused',
            ctx.elements.musicVisualizer,
            'is-paused',
            false
        );
        setText(ctx, 'musicSleepPill', ctx.elements.musicSleepPill, '');
        setVisible(
            ctx,
            'musicSleepPillVisible',
            ctx.elements.musicSleepPill,
            false
        );

        return;
    }

    const artworkCss = formatSafeCssUrl(music.artworkUrl);

    ctx.faders.musicBackdrop.setValue(artworkCss);
    ctx.faders.musicCover.setValue(artworkCss);

    const hasLyrics = music.lyrics !== null;
    const showQueue = !hasLyrics && music.upcomingTracks.length > 0;
    const showVisualizer = viewModel.showMusicVisualizer;
    const sleepLabel = viewModel.sleepTimerLabel ?? '';

    setClassFlag(
        ctx,
        'musicPaused',
        ctx.elements.musicContent,
        'is-paused',
        music.isPaused
    );
    setClassFlag(
        ctx,
        'musicDimmed',
        ctx.elements.musicContent,
        'is-dimmed',
        music.isDimmed
    );
    setClassFlag(
        ctx,
        'musicCentered',
        ctx.elements.musicContent,
        'is-centered',
        !hasLyrics && !showQueue
    );
    setVisible(
        ctx,
        'musicPauseBadgeVisible',
        ctx.elements.musicPauseBadge,
        music.isPaused
    );
    setVisible(
        ctx,
        'musicVisualizerVisible',
        ctx.elements.musicVisualizer,
        showVisualizer
    );
    setClassFlag(
        ctx,
        'musicVisualizerHidden',
        ctx.elements.musicVisualizer,
        'is-hidden',
        !showVisualizer
    );
    setClassFlag(
        ctx,
        'musicVisualizerPaused',
        ctx.elements.musicVisualizer,
        'is-paused',
        music.isPaused
    );
    setText(ctx, 'musicSleepPill', ctx.elements.musicSleepPill, sleepLabel);
    setVisible(
        ctx,
        'musicSleepPillVisible',
        ctx.elements.musicSleepPill,
        sleepLabel.length > 0
    );

    const trackCounter = music.trackCounter ?? '';

    setText(
        ctx,
        'musicTrackCounter',
        ctx.elements.musicTrackCounter,
        trackCounter
    );
    setVisible(
        ctx,
        'musicTrackCounterVisible',
        ctx.elements.musicTrackCounter,
        trackCounter.length > 0
    );

    const repeatText =
        music.repeatMode === 'RepeatOne'
            ? t('repeatOne', viewModel.locale)
            : music.repeatMode === 'RepeatAll'
              ? t('repeatAll', viewModel.locale)
              : '';

    setText(ctx, 'musicRepeatPill', ctx.elements.musicRepeatPill, repeatText);
    setVisible(
        ctx,
        'musicRepeatPillVisible',
        ctx.elements.musicRepeatPill,
        repeatText.length > 0
    );
    setText(
        ctx,
        'musicPausedPill',
        ctx.elements.musicPausedPill,
        t('pausedBadge', viewModel.locale)
    );
    setVisible(
        ctx,
        'musicPausedPillVisible',
        ctx.elements.musicPausedPill,
        music.isPaused
    );
    setText(ctx, 'musicTitle', ctx.elements.musicTitle, music.title);
    setText(ctx, 'musicArtist', ctx.elements.musicArtist, music.artist);
    setText(ctx, 'musicAlbum', ctx.elements.musicAlbum, music.album);
    setText(ctx, 'musicYear', ctx.elements.musicYear, music.year);
    setVisible(
        ctx,
        'musicYearVisible',
        ctx.elements.musicYear,
        music.year.length > 0
    );
    setText(ctx, 'musicBadge', ctx.elements.musicBadge, music.audioBadge);
    setVisible(
        ctx,
        'musicBadgeVisible',
        ctx.elements.musicBadge,
        music.audioBadge.length > 0
    );
    setVisible(
        ctx,
        'musicBufferingVisible',
        ctx.elements.musicBufferingRow,
        music.isBuffering
    );
    setText(
        ctx,
        'musicBufferingLabel',
        ctx.elements.musicBufferingLabel,
        t('bufferingAudio', viewModel.locale)
    );
    setText(
        ctx,
        'musicPosition',
        ctx.elements.musicPosition,
        music.positionLabel
    );
    setProgressValue(
        ctx,
        'musicProgress',
        ctx.elements.musicProgress,
        music.progressPercent
    );
    setText(
        ctx,
        'musicDuration',
        ctx.elements.musicDuration,
        music.durationLabel
    );

    setVisible(ctx, 'musicLyricsVisible', ctx.elements.musicLyrics, hasLyrics);
    setClassFlag(
        ctx,
        'musicLyricsLarge',
        ctx.elements.musicLyrics,
        'is-large-lyrics',
        viewModel.lyricsFontSize === 'large'
    );
    setText(
        ctx,
        'musicLyricPrev',
        ctx.elements.musicLyricPrev,
        music.lyrics?.previous ?? ''
    );

    const activeLyric = music.lyrics?.active ?? '';

    if (ctx.cache.strings.get('musicLyricActive') !== activeLyric) {
        ctx.elements.musicLyricActive.textContent = activeLyric;
        ctx.elements.musicLyricActive.classList.remove('lyric-enter');

        if (activeLyric.length > 0) {
            ctx.elements.musicLyricActive.classList.toggle(
                'lyric-enter',
                ctx.elements.musicLyricActive.offsetWidth >= 0
            );
        }

        ctx.cache.strings.set('musicLyricActive', activeLyric);
    }

    setText(
        ctx,
        'musicLyricNext',
        ctx.elements.musicLyricNext,
        music.lyrics?.next ?? ''
    );

    setVisible(
        ctx,
        'musicQueuePanelVisible',
        ctx.elements.musicQueuePanel,
        showQueue
    );
    setText(
        ctx,
        'musicQueueHeading',
        ctx.elements.musicQueueHeading,
        t('upNextQueueLabel', viewModel.locale)
    );

    if (showQueue) {
        renderMusicQueueRows(ctx, music.upcomingTracks);
    }
}

/**
 * Project the Audiobook overlay (cover, pause/dim states, speed pill, chapter progress, remaining time).
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
function renderAudiobook(
    ctx: RendererContext,
    viewModel: ReceiverViewModel
): void {
    const { audiobook } = viewModel;

    if (!audiobook) {
        setBackground(
            ctx,
            'audiobookBackdropCss',
            ctx.elements.audiobookBackdrop,
            null
        );
        setBackground(
            ctx,
            'audiobookCoverCss',
            ctx.elements.audiobookCover,
            null
        );
        setText(ctx, 'audiobookSleepPill', ctx.elements.audiobookSleepPill, '');
        setVisible(
            ctx,
            'audiobookSleepPillVisible',
            ctx.elements.audiobookSleepPill,
            false
        );

        return;
    }

    setBackground(
        ctx,
        'audiobookBackdropCss',
        ctx.elements.audiobookBackdrop,
        audiobook.coverUrl
    );
    setBackground(
        ctx,
        'audiobookCoverCss',
        ctx.elements.audiobookCover,
        audiobook.coverUrl
    );
    setClassFlag(
        ctx,
        'audiobookPaused',
        ctx.elements.audiobookContent,
        'is-paused',
        audiobook.isPaused
    );
    setClassFlag(
        ctx,
        'audiobookDimmed',
        ctx.elements.audiobookContent,
        'is-dimmed',
        audiobook.isDimmed
    );
    setVisible(
        ctx,
        'audiobookPauseBadgeVisible',
        ctx.elements.audiobookPauseBadge,
        audiobook.isPaused
    );
    setText(
        ctx,
        'audiobookPill',
        ctx.elements.audiobookPill,
        t('audiobookLabel', viewModel.locale)
    );

    const showSpeedPill =
        audiobook.speedLabel.length > 0 && audiobook.speedLabel !== '1x';

    setText(
        ctx,
        'audiobookSpeedPill',
        ctx.elements.audiobookSpeedPill,
        audiobook.speedLabel
    );
    setVisible(
        ctx,
        'audiobookSpeedPillVisible',
        ctx.elements.audiobookSpeedPill,
        showSpeedPill
    );

    const sleepLabel = viewModel.sleepTimerLabel ?? '';

    setText(
        ctx,
        'audiobookSleepPill',
        ctx.elements.audiobookSleepPill,
        sleepLabel
    );
    setVisible(
        ctx,
        'audiobookSleepPillVisible',
        ctx.elements.audiobookSleepPill,
        sleepLabel.length > 0
    );
    setText(
        ctx,
        'audiobookTitle',
        ctx.elements.audiobookTitle,
        audiobook.title
    );
    setText(
        ctx,
        'audiobookAuthor',
        ctx.elements.audiobookAuthor,
        audiobook.author
    );

    const chapterName = audiobook.chapterName ?? '';

    setVisible(
        ctx,
        'audiobookChapterCardVisible',
        ctx.elements.audiobookChapterCard,
        chapterName.length > 0
    );
    setText(
        ctx,
        'audiobookChapterName',
        ctx.elements.audiobookChapterName,
        chapterName
    );
    setWidthPercent(
        ctx,
        'audiobookChapterProgress',
        ctx.elements.audiobookChapterProgress,
        audiobook.chapterProgressPercent ?? 0
    );
    setVisible(
        ctx,
        'audiobookBufferingVisible',
        ctx.elements.audiobookBufferingRow,
        audiobook.isBuffering
    );
    setText(
        ctx,
        'audiobookBufferingLabel',
        ctx.elements.audiobookBufferingLabel,
        t('bufferingAudio', viewModel.locale)
    );
    setText(
        ctx,
        'audiobookPosition',
        ctx.elements.audiobookPosition,
        audiobook.positionLabel
    );
    setProgressValue(
        ctx,
        'audiobookProgress',
        ctx.elements.audiobookProgress,
        audiobook.progressPercent
    );
    setText(
        ctx,
        'audiobookDuration',
        ctx.elements.audiobookDuration,
        audiobook.durationLabel
    );
    setText(
        ctx,
        'audiobookRemaining',
        ctx.elements.audiobookRemaining,
        audiobook.remainingLabel
    );
}

/**
 * Project the Photo Viewer & Slideshow (dual-layer blurred bg + foreground imgs, Ken Burns, caption bar).
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
function renderPhoto(ctx: RendererContext, viewModel: ReceiverViewModel): void {
    const { photo } = viewModel;

    if (!photo) {
        ctx.faders.photoBg.clear();
        ctx.faders.photoFg.clear();

        return;
    }

    const safeUrl = sanitizeImageUrl(photo.imageUrl);

    ctx.faders.photoBg.setValue(formatSafeCssUrl(safeUrl));
    ctx.faders.photoFg.setValue(safeUrl);

    const activeFg = ctx.faders.photoFg.getActiveLayer();

    if (activeFg !== null) {
        if (photo.kenBurns) {
            if (!activeFg.classList.contains('ken-burns')) {
                activeFg.classList.add('ken-burns');
            }
        } else if (activeFg.classList.contains('ken-burns')) {
            activeFg.classList.remove('ken-burns');
        }
    }

    setVisible(
        ctx,
        'photoCaptionVisible',
        ctx.elements.photoCaptionBar,
        photo.captionVisible
    );
    setText(ctx, 'photoTitle', ctx.elements.photoTitle, photo.title);
    setText(ctx, 'photoAlbum', ctx.elements.photoAlbum, photo.album);
    setText(ctx, 'photoDate', ctx.elements.photoDate, photo.dateTaken);
    setText(ctx, 'photoIndex', ctx.elements.photoIndex, photo.indexLabel);

    const statePillText = photo.isPaused
        ? t('pausedBadge', viewModel.locale)
        : '';

    setText(ctx, 'photoStatePill', ctx.elements.photoStatePill, statePillText);
    setVisible(
        ctx,
        'photoStatePillVisible',
        ctx.elements.photoStatePill,
        photo.isPaused
    );
}

/**
 * Project the SyncPlay Watch Party Lobby screen.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
function renderSyncPlayLobby(
    ctx: RendererContext,
    viewModel: ReceiverViewModel
): void {
    const { syncPlayLobby } = viewModel;

    if (!syncPlayLobby) {
        setBackground(
            ctx,
            'syncPlayBackdropCss',
            ctx.elements.syncPlayBackdrop,
            null
        );

        return;
    }

    setBackground(
        ctx,
        'syncPlayBackdropCss',
        ctx.elements.syncPlayBackdrop,
        syncPlayLobby.backdropUrl
    );
    setText(
        ctx,
        'syncPlayEyebrow',
        ctx.elements.syncPlayEyebrow,
        `SyncPlay · ${t('syncPlayLobbyTitle', viewModel.locale)}`
    );
    setText(
        ctx,
        'syncPlayGroupName',
        ctx.elements.syncPlayGroupName,
        syncPlayLobby.groupName
    );

    if (
        !areStringListsEqual(
            ctx.cache.lists.get('syncPlayParticipants'),
            syncPlayLobby.participants
        )
    ) {
        ctx.elements.syncPlayParticipants.replaceChildren();

        for (const participant of syncPlayLobby.participants) {
            const chip = ctx.doc.createElement('span');

            chip.className = 'syncPlayParticipant';
            chip.textContent = participant;
            ctx.elements.syncPlayParticipants.append(chip);
        }

        ctx.cache.lists.set('syncPlayParticipants', [
            ...syncPlayLobby.participants
        ]);
    }

    setVisible(
        ctx,
        'syncPlayParticipantsVisible',
        ctx.elements.syncPlayParticipants,
        syncPlayLobby.participants.length > 0
    );

    const itemTitle = syncPlayLobby.itemTitle ?? '';

    setVisible(
        ctx,
        'syncPlayItemPreviewVisible',
        ctx.elements.syncPlayItemPreview,
        itemTitle.length > 0
    );
    setText(
        ctx,
        'syncPlayItemTitle',
        ctx.elements.syncPlayItemTitle,
        itemTitle
    );
    setText(
        ctx,
        'syncPlayItemSubtitle',
        ctx.elements.syncPlayItemSubtitle,
        syncPlayLobby.itemSubtitle
    );
    setText(
        ctx,
        'syncPlayStatus',
        ctx.elements.syncPlayStatus,
        syncPlayLobby.statusLabel
    );
}

/**
 * Project the structured recovery error screen and legacy fallback error toast.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
function renderErrorUi(
    ctx: RendererContext,
    viewModel: ReceiverViewModel
): void {
    const errorToastText =
        viewModel.mode !== 'error' ? (viewModel.errorBanner ?? '') : '';

    setText(ctx, 'errorToast', ctx.elements.errorToast, errorToastText);
    setVisible(
        ctx,
        'errorToastVisible',
        ctx.elements.errorToast,
        errorToastText.length > 0
    );

    const { recoveryError } = viewModel;

    if (viewModel.mode !== 'error' || !recoveryError) {
        return;
    }

    const accentClass = ERROR_KIND_CLASS_MAP[recoveryError.kind];

    setExclusive(
        ctx,
        'errorScreenAccent',
        ctx.elements.errorScreen,
        ERROR_ACCENT_CLASSES,
        accentClass
    );
    setExclusive(
        ctx,
        'errorCardAccent',
        ctx.elements.errorCard,
        ERROR_ACCENT_CLASSES,
        accentClass
    );

    const itemTitle = recoveryError.itemTitle ?? '';

    setText(ctx, 'errorItemChip', ctx.elements.errorItemChip, itemTitle);
    setVisible(
        ctx,
        'errorItemChipVisible',
        ctx.elements.errorItemChip,
        itemTitle.length > 0
    );
    setText(
        ctx,
        'errorHeadline',
        ctx.elements.errorHeadline,
        recoveryError.headline
    );
    setText(
        ctx,
        'errorGuidance',
        ctx.elements.errorGuidance,
        recoveryError.guidance
    );

    const steps = recoveryError.steps ?? EMPTY_STRING_LIST;

    if (!areStringListsEqual(ctx.cache.lists.get('errorSteps'), steps)) {
        ctx.elements.errorSteps.replaceChildren();

        for (const step of steps) {
            const li = ctx.doc.createElement('li');

            li.textContent = step;
            ctx.elements.errorSteps.append(li);
        }

        ctx.cache.lists.set('errorSteps', [...steps]);
    }

    setVisible(
        ctx,
        'errorStepsVisible',
        ctx.elements.errorSteps,
        steps.length > 0
    );

    const countdownText = formatErrorCountdown(
        recoveryError,
        viewModel.locale,
        viewModel.errorCountdownSec
    );

    setText(ctx, 'errorCountdown', ctx.elements.errorCountdown, countdownText);
    setVisible(
        ctx,
        'errorLoaderRowVisible',
        ctx.elements.errorLoaderRow,
        countdownText.length > 0
    );
    renderBreadcrumbsList(
        ctx,
        'errorBreadcrumbs',
        ctx.elements.errorBreadcrumbs,
        viewModel.breadcrumbs,
        viewModel.locale
    );
    setText(
        ctx,
        'errorTechFooter',
        ctx.elements.errorTechFooter,
        recoveryError.techCode
    );
    setVisible(
        ctx,
        'errorTechFooterVisible',
        ctx.elements.errorTechFooter,
        recoveryError.techCode.length > 0
    );
}

/**
 * Project the branded video Pause HUD & OLED dimmer overlay.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
function renderPauseHud(
    ctx: RendererContext,
    viewModel: ReceiverViewModel
): void {
    const { pauseHud } = viewModel;

    if (!pauseHud) {
        ctx.images.pauseLogo.setSource(null, '');
        setVisible(ctx, 'pauseLogoVisible', ctx.elements.pauseLogo, false);
        setVisible(ctx, 'pauseHudVisible', ctx.elements.pauseHud, false);
        setClassFlag(
            ctx,
            'pauseHudDimmed',
            ctx.elements.pauseHud,
            'is-dimmed',
            false
        );
        setClassFlag(
            ctx,
            'pauseHudMinimal',
            ctx.elements.pauseHud,
            'is-minimal',
            false
        );
        renderPauseChapters(ctx, []);
        setText(ctx, 'pauseEndsAt', ctx.elements.pauseEndsAt, '');
        setVisible(ctx, 'pauseEndsAtVisible', ctx.elements.pauseEndsAt, false);
        setText(ctx, 'pauseRemaining', ctx.elements.pauseRemaining, '');
        setVisible(
            ctx,
            'pauseRemainingVisible',
            ctx.elements.pauseRemaining,
            false
        );
        setVisible(
            ctx,
            'pauseTimingRowVisible',
            ctx.elements.pauseTimingRow,
            false
        );
        setText(ctx, 'pauseSleepBadge', ctx.elements.pauseSleepBadge, '');
        setVisible(
            ctx,
            'pauseSleepBadgeVisible',
            ctx.elements.pauseSleepBadge,
            false
        );
        setText(ctx, 'pauseSubOffset', ctx.elements.pauseSubOffset, '');
        setVisible(
            ctx,
            'pauseSubOffsetVisible',
            ctx.elements.pauseSubOffset,
            false
        );
        setText(
            ctx,
            'pauseTranscodeReason',
            ctx.elements.pauseTranscodeReason,
            ''
        );
        setVisible(
            ctx,
            'pauseTranscodeReasonVisible',
            ctx.elements.pauseTranscodeReason,
            false
        );

        return;
    }

    setVisible(ctx, 'pauseHudVisible', ctx.elements.pauseHud, true);
    setClassFlag(
        ctx,
        'pauseHudDimmed',
        ctx.elements.pauseHud,
        'is-dimmed',
        pauseHud.isDimmed
    );
    setClassFlag(
        ctx,
        'pauseHudMinimal',
        ctx.elements.pauseHud,
        'is-minimal',
        pauseHud.style === 'minimal'
    );

    const hasLogo = ctx.images.pauseLogo.setSource(
        pauseHud.logoUrl,
        pauseHud.title
    );

    setVisible(ctx, 'pauseLogoVisible', ctx.elements.pauseLogo, hasLogo);
    setText(ctx, 'pauseTitle', ctx.elements.pauseTitle, pauseHud.title);
    setText(
        ctx,
        'pauseSubtitle',
        ctx.elements.pauseSubtitle,
        pauseHud.subtitle
    );

    const chapterName = pauseHud.chapterName ?? '';

    setText(ctx, 'pauseChapter', ctx.elements.pauseChapter, chapterName);
    setVisible(
        ctx,
        'pauseChapterVisible',
        ctx.elements.pauseChapter,
        chapterName.length > 0
    );

    const rateLabel = pauseHud.playbackRateLabel ?? '';

    setText(ctx, 'pauseRateBadge', ctx.elements.pauseRateBadge, rateLabel);
    setVisible(
        ctx,
        'pauseRateBadgeVisible',
        ctx.elements.pauseRateBadge,
        rateLabel.length > 0
    );

    const sleepLabel = pauseHud.sleepTimerLabel ?? '';

    setText(ctx, 'pauseSleepBadge', ctx.elements.pauseSleepBadge, sleepLabel);
    setVisible(
        ctx,
        'pauseSleepBadgeVisible',
        ctx.elements.pauseSleepBadge,
        sleepLabel.length > 0
    );

    const subOffsetLabel = pauseHud.subtitleOffsetLabel ?? '';

    setText(ctx, 'pauseSubOffset', ctx.elements.pauseSubOffset, subOffsetLabel);
    setVisible(
        ctx,
        'pauseSubOffsetVisible',
        ctx.elements.pauseSubOffset,
        subOffsetLabel.length > 0
    );

    const transcodeReason = pauseHud.transcodeReasonLabel ?? '';

    setText(
        ctx,
        'pauseTranscodeReason',
        ctx.elements.pauseTranscodeReason,
        transcodeReason
    );
    setVisible(
        ctx,
        'pauseTranscodeReasonVisible',
        ctx.elements.pauseTranscodeReason,
        transcodeReason.length > 0
    );
    setText(
        ctx,
        'pausePosition',
        ctx.elements.pausePosition,
        pauseHud.positionLabel
    );
    setVisible(
        ctx,
        'pauseProgressTrackVisible',
        ctx.elements.pauseProgressTrack,
        !pauseHud.isLive
    );
    setWidthPercent(
        ctx,
        'pauseProgressFill',
        ctx.elements.pauseProgressFill,
        pauseHud.progressPercent
    );
    renderPauseChapters(ctx, pauseHud.isLive ? [] : pauseHud.chapters);
    setText(
        ctx,
        'pauseDuration',
        ctx.elements.pauseDuration,
        pauseHud.durationLabel
    );

    const hasEndsAt = pauseHud.endsAtLabel.length > 0;
    const hasRemaining = pauseHud.remainingLabel.length > 0;

    setText(ctx, 'pauseEndsAt', ctx.elements.pauseEndsAt, pauseHud.endsAtLabel);
    setVisible(ctx, 'pauseEndsAtVisible', ctx.elements.pauseEndsAt, hasEndsAt);
    setText(
        ctx,
        'pauseRemaining',
        ctx.elements.pauseRemaining,
        pauseHud.remainingLabel
    );
    setVisible(
        ctx,
        'pauseRemainingVisible',
        ctx.elements.pauseRemaining,
        hasRemaining
    );
    setVisible(
        ctx,
        'pauseTimingRowVisible',
        ctx.elements.pauseTimingRow,
        hasEndsAt || hasRemaining
    );
    setText(ctx, 'pauseDimTitle', ctx.elements.pauseDimTitle, pauseHud.title);
    setText(
        ctx,
        'pauseDimClock',
        ctx.elements.pauseDimClock,
        viewModel.ambientClock
    );
}

/**
 * Project the Live TV EPG channel & program progress bar.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
function renderLiveTvBar(
    ctx: RendererContext,
    viewModel: ReceiverViewModel
): void {
    const { liveTv } = viewModel;

    if (!liveTv) {
        ctx.images.liveTvLogo.setSource(null, '');
        setVisible(ctx, 'liveTvLogoVisible', ctx.elements.liveTvLogo, false);
        setVisible(
            ctx,
            'liveTvLogoWrapVisible',
            ctx.elements.liveTvLogoWrap,
            false
        );
        setVisible(ctx, 'liveTvBarVisible', ctx.elements.liveTvBar, false);

        return;
    }

    setVisible(ctx, 'liveTvBarVisible', ctx.elements.liveTvBar, true);

    const hasLogo = ctx.images.liveTvLogo.setSource(
        liveTv.channelLogoUrl,
        liveTv.channelName
    );

    setVisible(ctx, 'liveTvLogoVisible', ctx.elements.liveTvLogo, hasLogo);
    setVisible(
        ctx,
        'liveTvLogoWrapVisible',
        ctx.elements.liveTvLogoWrap,
        hasLogo
    );

    const liveLabel = t('liveBadge', viewModel.locale);

    if (ctx.cache.strings.get('liveTvLivePill') !== liveLabel) {
        ctx.elements.liveTvLivePill.replaceChildren(
            ctx.elements.liveTvLiveDot,
            ctx.doc.createTextNode(liveLabel)
        );
        ctx.cache.strings.set('liveTvLivePill', liveLabel);
    }

    setVisible(
        ctx,
        'liveTvLivePillVisible',
        ctx.elements.liveTvLivePill,
        liveTv.isLive
    );

    const channelNumber = liveTv.channelNumber ?? '';

    setText(
        ctx,
        'liveTvChannelNumber',
        ctx.elements.liveTvChannelNumber,
        channelNumber
    );
    setVisible(
        ctx,
        'liveTvChannelNumberVisible',
        ctx.elements.liveTvChannelNumber,
        channelNumber.length > 0
    );
    setText(
        ctx,
        'liveTvChannelName',
        ctx.elements.liveTvChannelName,
        liveTv.channelName
    );
    setText(
        ctx,
        'liveTvProgramTitle',
        ctx.elements.liveTvProgramTitle,
        liveTv.programTitle
    );

    const showProgressRow =
        liveTv.programProgressPercent !== null ||
        liveTv.programTimeRange.length > 0;

    setVisible(
        ctx,
        'liveTvProgressRowVisible',
        ctx.elements.liveTvProgressRow,
        showProgressRow
    );
    setText(
        ctx,
        'liveTvTimeRange',
        ctx.elements.liveTvTimeRange,
        liveTv.programTimeRange
    );
    setWidthPercent(
        ctx,
        'liveTvProgressFill',
        ctx.elements.liveTvProgressFill,
        liveTv.programProgressPercent ?? 0
    );
}

/**
 * Project the mid-playback translucent rebuffer / stream-optimization / SyncPlay resync capsule.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
function renderRebufferCapsule(
    ctx: RendererContext,
    viewModel: ReceiverViewModel
): void {
    const capsule = viewModel.rebufferCapsule;

    if (!capsule) {
        setVisible(
            ctx,
            'rebufferScrimVisible',
            ctx.elements.rebufferScrim,
            false
        );

        return;
    }

    setVisible(ctx, 'rebufferScrimVisible', ctx.elements.rebufferScrim, true);
    setExclusive(
        ctx,
        'rebufferAccent',
        ctx.elements.rebufferCapsule,
        REBUFFER_ACCENT_CLASSES,
        REBUFFER_ACCENT_CLASS_MAP[capsule.accent]
    );

    const badgeText = capsule.badge ?? '';

    setText(ctx, 'rebufferBadge', ctx.elements.rebufferBadge, badgeText);
    setVisible(
        ctx,
        'rebufferBadgeVisible',
        ctx.elements.rebufferBadge,
        badgeText.length > 0
    );
    setText(ctx, 'rebufferLabel', ctx.elements.rebufferLabel, capsule.label);

    const sublabelText = capsule.sublabel ?? '';

    setText(
        ctx,
        'rebufferSublabel',
        ctx.elements.rebufferSublabel,
        sublabelText
    );
    setVisible(
        ctx,
        'rebufferSublabelVisible',
        ctx.elements.rebufferSublabel,
        sublabelText.length > 0
    );
}

/**
 * Project the top-left status chip, top-center OSD toast, and WebSocket reconnect pill.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 * @param isBrandedIdle - True when waiting mode shows branded idle.
 */
function renderGlobalTopOverlays(
    ctx: RendererContext,
    viewModel: ReceiverViewModel,
    isBrandedIdle: boolean
): void {
    const chip = resolveStatusChip(viewModel, isBrandedIdle);

    if (chip) {
        setExclusive(
            ctx,
            'statusChipAccent',
            ctx.elements.statusChip,
            STATUS_CHIP_CLASSES,
            STATUS_CHIP_CLASS_MAP[chip.accent]
        );
        setText(ctx, 'statusChipText', ctx.elements.statusChipText, chip.text);
        setVisible(ctx, 'statusChipVisible', ctx.elements.statusChip, true);
    } else {
        setVisible(ctx, 'statusChipVisible', ctx.elements.statusChip, false);
    }

    const { osdToast } = viewModel;

    if (osdToast) {
        const detailText = osdToast.detail ?? '';
        const isSleepToast = osdToast.kind === 'sleep';

        setExclusive(
            ctx,
            'osdToastAccent',
            ctx.elements.osdToast,
            OSD_ACCENT_CLASSES,
            OSD_ACCENT_CLASS_MAP[osdToast.accent]
        );

        if (ctx.cache.strings.get('osdToastKind') !== osdToast.kind) {
            ctx.elements.osdToast.dataset['kind'] = osdToast.kind;
            ctx.cache.strings.set('osdToastKind', osdToast.kind);
        }

        setVisible(
            ctx,
            'osdToastDotVisible',
            ctx.elements.osdToastDot,
            !isSleepToast
        );
        setVisible(
            ctx,
            'osdToastSleepIconVisible',
            ctx.elements.osdToastSleepIcon,
            isSleepToast
        );
        setText(
            ctx,
            'osdToastLabel',
            ctx.elements.osdToastLabel,
            osdToast.label
        );
        setText(ctx, 'osdToastDetail', ctx.elements.osdToastDetail, detailText);
        setVisible(
            ctx,
            'osdToastDetailVisible',
            ctx.elements.osdToastDetail,
            detailText.length > 0
        );
        setVisible(ctx, 'osdToastVisible', ctx.elements.osdToast, true);
    } else {
        if (ctx.cache.strings.get('osdToastKind') !== '') {
            delete ctx.elements.osdToast.dataset['kind'];
            ctx.cache.strings.set('osdToastKind', '');
        }

        setVisible(ctx, 'osdToastVisible', ctx.elements.osdToast, false);
    }

    setText(
        ctx,
        'wsReconnectLabel',
        ctx.elements.wsReconnectLabel,
        t('reconnectingJellyfin', viewModel.locale)
    );
    setVisible(
        ctx,
        'wsReconnectPillVisible',
        ctx.elements.wsReconnectPill,
        viewModel.wsReconnecting
    );
}

/**
 * Project media codec badges, segment skip toast, trickplay tile preview, up-next card, and telemetry card.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 * @param trickplayCss - Sanitized CSS url("...") for the active trickplay tile (or empty string).
 * @param segmentToastText - Active segment toast message (or empty string).
 */
function renderPlaybackOverlays(
    ctx: RendererContext,
    viewModel: ReceiverViewModel,
    trickplayCss: string,
    segmentToastText: string
): void {
    if (
        !areStringListsEqual(
            ctx.cache.lists.get('mediaBadges'),
            viewModel.mediaBadges
        )
    ) {
        ctx.elements.mediaBadges.replaceChildren();

        for (const badge of viewModel.mediaBadges) {
            const pill = ctx.doc.createElement('span');

            pill.className = isAccentBadge(badge)
                ? 'mediaBadge is-accent'
                : 'mediaBadge';
            pill.textContent = badge;
            ctx.elements.mediaBadges.append(pill);
        }

        ctx.cache.lists.set('mediaBadges', [...viewModel.mediaBadges]);
    }

    setVisible(
        ctx,
        'mediaBadgesVisible',
        ctx.elements.mediaBadges,
        viewModel.mediaBadges.length > 0
    );

    setText(ctx, 'segmentToast', ctx.elements.segmentToast, segmentToastText);
    setVisible(
        ctx,
        'segmentToastVisible',
        ctx.elements.segmentToast,
        segmentToastText.length > 0
    );

    const { trickplay } = viewModel;

    if (trickplay && trickplayCss) {
        const position = `${-trickplay.offsetX}px ${-trickplay.offsetY}px`;
        const width = `${trickplay.width}px`;
        const height = `${trickplay.height}px`;
        const timeText = viewModel.trickplayTimeLabel ?? '';
        const chapterText = viewModel.trickplayChapterName ?? '';

        if (ctx.cache.strings.get('trickplayBg') !== trickplayCss) {
            ctx.elements.trickplayPreview.style.backgroundImage = trickplayCss;
            ctx.cache.strings.set('trickplayBg', trickplayCss);
        }

        if (ctx.cache.strings.get('trickplayPos') !== position) {
            ctx.elements.trickplayPreview.style.backgroundPosition = position;
            ctx.cache.strings.set('trickplayPos', position);
        }

        if (ctx.cache.strings.get('trickplayWidth') !== width) {
            ctx.elements.trickplayPreview.style.width = width;
            ctx.cache.strings.set('trickplayWidth', width);
        }

        if (ctx.cache.strings.get('trickplayHeight') !== height) {
            ctx.elements.trickplayPreview.style.height = height;
            ctx.cache.strings.set('trickplayHeight', height);
        }

        setText(ctx, 'trickplayTime', ctx.elements.trickplayTime, timeText);
        setVisible(
            ctx,
            'trickplayTimeVisible',
            ctx.elements.trickplayTime,
            timeText.length > 0
        );
        setText(
            ctx,
            'trickplayChapter',
            ctx.elements.trickplayChapter,
            chapterText
        );
        setVisible(
            ctx,
            'trickplayChapterVisible',
            ctx.elements.trickplayChapter,
            chapterText.length > 0
        );
        setVisible(
            ctx,
            'trickplayFooterVisible',
            ctx.elements.trickplayFooter,
            timeText.length > 0 || chapterText.length > 0
        );
        setVisible(
            ctx,
            'trickplayVisible',
            ctx.elements.trickplayPreview,
            true
        );
    } else {
        if (ctx.cache.strings.get('trickplayBg') !== '') {
            ctx.elements.trickplayPreview.style.backgroundImage = '';
            ctx.cache.strings.set('trickplayBg', '');
        }

        if (ctx.cache.strings.get('trickplayPos') !== '') {
            ctx.elements.trickplayPreview.style.backgroundPosition = '';
            ctx.cache.strings.set('trickplayPos', '');
        }

        if (ctx.cache.strings.get('trickplayWidth') !== '') {
            ctx.elements.trickplayPreview.style.width = '';
            ctx.cache.strings.set('trickplayWidth', '');
        }

        if (ctx.cache.strings.get('trickplayHeight') !== '') {
            ctx.elements.trickplayPreview.style.height = '';
            ctx.cache.strings.set('trickplayHeight', '');
        }

        setText(ctx, 'trickplayTime', ctx.elements.trickplayTime, '');
        setVisible(
            ctx,
            'trickplayTimeVisible',
            ctx.elements.trickplayTime,
            false
        );
        setText(ctx, 'trickplayChapter', ctx.elements.trickplayChapter, '');
        setVisible(
            ctx,
            'trickplayChapterVisible',
            ctx.elements.trickplayChapter,
            false
        );
        setVisible(
            ctx,
            'trickplayFooterVisible',
            ctx.elements.trickplayFooter,
            false
        );
        setVisible(
            ctx,
            'trickplayVisible',
            ctx.elements.trickplayPreview,
            false
        );
    }

    if (viewModel.upNext) {
        const { upNext } = viewModel;

        setBackground(
            ctx,
            'upNextThumbCss',
            ctx.elements.upNextThumb,
            upNext.artworkUrl
        );
        setText(
            ctx,
            'upNextCountdown',
            ctx.elements.upNextCountdown,
            t('upNextIn', viewModel.locale, { seconds: upNext.countdownSec })
        );
        setText(ctx, 'upNextTitle', ctx.elements.upNextTitle, upNext.title);
        setText(
            ctx,
            'upNextSubtitle',
            ctx.elements.upNextSubtitle,
            upNext.subtitle
        );
        setVisible(ctx, 'upNextVisible', ctx.elements.upNextOverlay, true);
    } else {
        setBackground(ctx, 'upNextThumbCss', ctx.elements.upNextThumb, null);
        setText(ctx, 'upNextCountdown', ctx.elements.upNextCountdown, '');
        setText(ctx, 'upNextTitle', ctx.elements.upNextTitle, '');
        setText(ctx, 'upNextSubtitle', ctx.elements.upNextSubtitle, '');
        setVisible(ctx, 'upNextVisible', ctx.elements.upNextOverlay, false);
    }

    if (viewModel.stats) {
        const signature = serializeStatsSignature(viewModel.stats);

        if (ctx.cache.strings.get('statsSignature') !== signature) {
            buildStatsCardDom(ctx.doc, ctx.elements.statsBody, viewModel.stats);
            ctx.cache.strings.set('statsSignature', signature);
        }

        renderBreadcrumbsList(
            ctx,
            'statsBreadcrumbs',
            ctx.elements.statsBreadcrumbs,
            viewModel.breadcrumbs,
            viewModel.locale
        );
        setVisible(ctx, 'statsVisible', ctx.elements.statsOverlay, true);
    } else {
        if (ctx.cache.strings.get('statsSignature') !== '') {
            ctx.elements.statsBody.replaceChildren();
            ctx.cache.strings.set('statsSignature', '');
        }

        renderBreadcrumbsList(
            ctx,
            'statsBreadcrumbs',
            ctx.elements.statsBreadcrumbs,
            EMPTY_STRING_LIST,
            viewModel.locale
        );
        setVisible(ctx, 'statsVisible', ctx.elements.statsOverlay, false);
    }
}

/**
 * Cancel all active crossfade timers, detach image listeners, wipe the diff cache,
 * and reset every managed DOM node unless preserving the shutdown fade-to-black curtain.
 * @param ctx - RendererContext to dispose.
 * @param preserveShutdownCurtain - When true, keep the shutdown curtain and current DOM intact.
 */
function disposeRendererContext(
    ctx: RendererContext,
    preserveShutdownCurtain: boolean
): void {
    const { doc, elements, faders, images } = ctx;

    faders.waitingBackdrop.dispose(preserveShutdownCurtain);
    faders.detailsBackdrop.dispose(preserveShutdownCurtain);
    faders.musicBackdrop.dispose(preserveShutdownCurtain);
    faders.musicCover.dispose(preserveShutdownCurtain);
    faders.photoBg.dispose(preserveShutdownCurtain);
    faders.photoFg.dispose(preserveShutdownCurtain);
    cancelLoadingDissolve(ctx);

    images.loadingPoster.reset();
    images.loadingClearLogo.reset();
    images.pauseLogo.reset();
    images.liveTvLogo.reset();

    ctx.cache.booleans.clear();
    ctx.cache.lists.clear();
    ctx.cache.numbers.clear();
    ctx.cache.strings.clear();

    if (preserveShutdownCurtain) {
        return;
    }

    doc.body.className = 'waiting';
    doc.body.dataset['loader'] = 'shimmer-nord';
    doc.body.dataset['theme'] = 'nord';
    doc.body.dataset['scale'] = 'standard';
    clearCustomAccentProperties(doc.body);

    elements.bootStatus.textContent = '';

    elements.waitingReadyText.textContent = '';
    elements.waitingClock.textContent = '';
    elements.waitingDate.textContent = '';
    setElementVisible(elements.waitingDate, false);
    elements.waitingLabel.textContent = '';
    setElementVisible(elements.waitingLabel, false);
    elements.waitingDescription.textContent = '';
    elements.browseShelfHeading.textContent = '';
    elements.browseShelfItems.replaceChildren();
    setElementVisible(elements.browseShelf, false);

    elements.loadingBackdrop.style.backgroundImage = '';
    elements.loadingBackdrop.classList.remove('is-pending');
    setExclusiveClass(
        elements.loadingPosterCard,
        ASPECT_CLASSES,
        'aspect-portrait'
    );
    elements.loadingPosterCard.classList.remove('has-poster');
    elements.loadingMediaNoun.textContent = '';
    elements.loadingPosterImg.removeAttribute('src');
    elements.loadingPosterImg.alt = '';
    elements.loadingPosterImg.classList.remove('is-loaded');
    elements.loadingBadges.replaceChildren();
    setElementVisible(elements.loadingBadges, false);
    elements.loadingClearLogo.removeAttribute('src');
    elements.loadingClearLogo.alt = '';
    setElementVisible(elements.loadingClearLogo, false);
    elements.loadingTitle.textContent = '';
    setElementVisible(elements.loadingTitle, true);
    elements.loadingSubtitle.textContent = '';
    elements.loadingTagline.textContent = '';
    setElementVisible(elements.loadingTagline, false);
    elements.loadingStatusLabel.textContent = '';
    elements.loadingRecoveryNote.textContent = '';
    setElementVisible(elements.loadingRecoveryNote, false);
    elements.loadingTranscodeReason.textContent = '';
    setElementVisible(elements.loadingTranscodeReason, false);

    elements.detailContent.classList.remove('is-skeleton', 'is-refreshing');
    setElementVisible(elements.detailsSkeleton, false);
    elements.detailsSkeletonLabel.textContent = '';
    setExclusiveClass(elements.detailImage, ASPECT_CLASSES, 'aspect-portrait');
    elements.detailImage.style.backgroundImage = '';
    elements.detailLogo.style.backgroundImage = '';
    setElementVisible(elements.detailLogo, false);
    elements.displayName.textContent = '';
    elements.miscInfo.textContent = '';
    elements.genres.textContent = '';
    elements.detailTagline.textContent = '';
    setElementVisible(elements.detailTagline, false);
    elements.overview.textContent = '';
    elements.starRatingValue.textContent = '';
    setElementVisible(elements.starRating, false);
    setElementVisible(elements.starRatingValue, false);
    elements.criticRating.classList.remove('fresh', 'rotten');
    elements.criticRatingValue.textContent = '';
    setElementVisible(elements.criticRating, false);
    setElementVisible(elements.criticRatingValue, false);
    elements.playedValue.textContent = '';
    setElementVisible(elements.playedOk, false);
    setElementVisible(elements.playedValue, false);
    setElementVisible(elements.progressContainer, false);
    elements.progressBar.value = 0;

    elements.musicContent.classList.remove(
        'is-paused',
        'is-dimmed',
        'is-centered'
    );
    setElementVisible(elements.musicPauseBadge, false);
    elements.musicTrackCounter.textContent = '';
    setElementVisible(elements.musicTrackCounter, false);
    elements.musicRepeatPill.textContent = '';
    setElementVisible(elements.musicRepeatPill, false);
    elements.musicSleepPill.textContent = '';
    setElementVisible(elements.musicSleepPill, false);
    elements.musicPausedPill.textContent = '';
    setElementVisible(elements.musicPausedPill, false);
    setElementVisible(elements.musicVisualizer, false);
    elements.musicVisualizer.classList.add('is-hidden');
    elements.musicVisualizer.classList.remove('is-paused');
    elements.musicTitle.textContent = '';
    elements.musicArtist.textContent = '';
    elements.musicAlbum.textContent = '';
    elements.musicYear.textContent = '';
    setElementVisible(elements.musicYear, false);
    elements.musicBadge.textContent = '';
    setElementVisible(elements.musicBadge, false);
    setElementVisible(elements.musicBufferingRow, false);
    elements.musicBufferingLabel.textContent = '';
    elements.musicPosition.textContent = '';
    elements.musicProgress.value = 0;
    elements.musicDuration.textContent = '';
    setElementVisible(elements.musicLyrics, true);
    elements.musicLyrics.classList.remove('is-large-lyrics');
    elements.musicLyricPrev.textContent = '';
    elements.musicLyricActive.textContent = '';
    elements.musicLyricActive.classList.remove('lyric-enter');
    elements.musicLyricNext.textContent = '';
    setElementVisible(elements.musicQueuePanel, false);
    elements.musicQueueHeading.textContent = '';
    elements.musicQueueList.replaceChildren();

    elements.audiobookBackdrop.style.backgroundImage = '';
    elements.audiobookContent.classList.remove('is-paused', 'is-dimmed');
    elements.audiobookCover.style.backgroundImage = '';
    setElementVisible(elements.audiobookPauseBadge, false);
    elements.audiobookPill.textContent = '';
    elements.audiobookSpeedPill.textContent = '';
    setElementVisible(elements.audiobookSpeedPill, false);
    elements.audiobookSleepPill.textContent = '';
    setElementVisible(elements.audiobookSleepPill, false);
    elements.audiobookTitle.textContent = '';
    elements.audiobookAuthor.textContent = '';
    setElementVisible(elements.audiobookChapterCard, false);
    elements.audiobookChapterName.textContent = '';
    elements.audiobookChapterProgress.style.width = '';
    setElementVisible(elements.audiobookBufferingRow, false);
    elements.audiobookBufferingLabel.textContent = '';
    elements.audiobookPosition.textContent = '';
    elements.audiobookProgress.value = 0;
    elements.audiobookDuration.textContent = '';
    elements.audiobookRemaining.textContent = '';

    setElementVisible(elements.photoCaptionBar, false);
    elements.photoTitle.textContent = '';
    elements.photoAlbum.textContent = '';
    elements.photoDate.textContent = '';
    elements.photoIndex.textContent = '';
    elements.photoStatePill.textContent = '';
    setElementVisible(elements.photoStatePill, false);

    elements.syncPlayBackdrop.style.backgroundImage = '';
    elements.syncPlayEyebrow.textContent = '';
    elements.syncPlayGroupName.textContent = '';
    elements.syncPlayParticipants.replaceChildren();
    setElementVisible(elements.syncPlayParticipants, false);
    setElementVisible(elements.syncPlayItemPreview, false);
    elements.syncPlayItemTitle.textContent = '';
    elements.syncPlayItemSubtitle.textContent = '';
    elements.syncPlayStatus.textContent = '';

    setExclusiveClass(elements.errorScreen, ERROR_ACCENT_CLASSES, 'err-fatal');
    setExclusiveClass(elements.errorCard, ERROR_ACCENT_CLASSES, 'err-fatal');
    elements.errorItemChip.textContent = '';
    setElementVisible(elements.errorItemChip, false);
    elements.errorHeadline.textContent = '';
    elements.errorGuidance.textContent = '';
    elements.errorSteps.replaceChildren();
    setElementVisible(elements.errorSteps, false);
    setElementVisible(elements.errorLoaderRow, false);
    elements.errorCountdown.textContent = '';
    elements.errorBreadcrumbs.replaceChildren();
    setElementVisible(elements.errorBreadcrumbs, false);
    elements.errorTechFooter.textContent = '';
    setElementVisible(elements.errorTechFooter, false);

    setElementVisible(elements.pauseHud, false);
    elements.pauseHud.classList.remove('is-dimmed', 'is-minimal');
    elements.pauseLogo.removeAttribute('src');
    elements.pauseLogo.alt = '';
    setElementVisible(elements.pauseLogo, false);
    elements.pauseTitle.textContent = '';
    elements.pauseSubtitle.textContent = '';
    elements.pauseChapter.textContent = '';
    setElementVisible(elements.pauseChapter, false);
    elements.pauseRateBadge.textContent = '';
    setElementVisible(elements.pauseRateBadge, false);
    elements.pauseSleepBadge.textContent = '';
    setElementVisible(elements.pauseSleepBadge, false);
    elements.pauseSubOffset.textContent = '';
    setElementVisible(elements.pauseSubOffset, false);
    elements.pauseTranscodeReason.textContent = '';
    setElementVisible(elements.pauseTranscodeReason, false);
    elements.pausePosition.textContent = '';
    setElementVisible(elements.pauseProgressTrack, true);
    elements.pauseProgressFill.style.width = '';
    elements.pauseChapters.replaceChildren();
    setElementVisible(elements.pauseChapters, false);
    elements.pauseDuration.textContent = '';
    elements.pauseEndsAt.textContent = '';
    setElementVisible(elements.pauseEndsAt, false);
    elements.pauseRemaining.textContent = '';
    setElementVisible(elements.pauseRemaining, false);
    setElementVisible(elements.pauseTimingRow, false);
    elements.pauseDimTitle.textContent = '';
    elements.pauseDimClock.textContent = '';

    setElementVisible(elements.liveTvBar, false);
    elements.liveTvLogo.removeAttribute('src');
    elements.liveTvLogo.alt = '';
    setElementVisible(elements.liveTvLogo, false);
    setElementVisible(elements.liveTvLogoWrap, false);
    elements.liveTvLivePill.replaceChildren(
        elements.liveTvLiveDot,
        doc.createTextNode('')
    );
    setElementVisible(elements.liveTvLivePill, true);
    elements.liveTvChannelNumber.textContent = '';
    setElementVisible(elements.liveTvChannelNumber, false);
    elements.liveTvChannelName.textContent = '';
    elements.liveTvProgramTitle.textContent = '';
    setElementVisible(elements.liveTvProgressRow, false);
    elements.liveTvTimeRange.textContent = '';
    elements.liveTvProgressFill.style.width = '';

    setElementVisible(elements.rebufferScrim, false);
    setExclusiveClass(
        elements.rebufferCapsule,
        REBUFFER_ACCENT_CLASSES,
        'capsule-frost'
    );
    elements.rebufferBadge.textContent = '';
    setElementVisible(elements.rebufferBadge, false);
    elements.rebufferLabel.textContent = '';
    elements.rebufferSublabel.textContent = '';
    setElementVisible(elements.rebufferSublabel, false);

    setElementVisible(elements.statusChip, false);
    setExclusiveClass(elements.statusChip, STATUS_CHIP_CLASSES, 'chip-frost');
    elements.statusChipText.textContent = '';

    setElementVisible(elements.osdToast, false);
    setExclusiveClass(elements.osdToast, OSD_ACCENT_CLASSES, 'osd-frost');
    delete elements.osdToast.dataset['kind'];
    setElementVisible(elements.osdToastDot, true);
    setElementVisible(elements.osdToastSleepIcon, false);
    elements.osdToastLabel.textContent = '';
    elements.osdToastDetail.textContent = '';
    setElementVisible(elements.osdToastDetail, false);

    setElementVisible(elements.wsReconnectPill, false);
    elements.wsReconnectLabel.textContent = '';

    elements.mediaBadges.replaceChildren();
    setElementVisible(elements.mediaBadges, false);
    elements.segmentToast.textContent = '';
    setElementVisible(elements.segmentToast, false);
    elements.errorToast.textContent = '';
    setElementVisible(elements.errorToast, false);

    elements.trickplayPreview.style.backgroundImage = '';
    elements.trickplayPreview.style.backgroundPosition = '';
    elements.trickplayPreview.style.width = '';
    elements.trickplayPreview.style.height = '';
    setElementVisible(elements.trickplayPreview, false);
    setElementVisible(elements.trickplayFooter, false);
    elements.trickplayTime.textContent = '';
    setElementVisible(elements.trickplayTime, false);
    elements.trickplayChapter.textContent = '';
    setElementVisible(elements.trickplayChapter, false);

    elements.upNextThumb.style.backgroundImage = '';
    elements.upNextCountdown.textContent = '';
    elements.upNextTitle.textContent = '';
    elements.upNextSubtitle.textContent = '';
    setElementVisible(elements.upNextOverlay, false);

    elements.statsBody.replaceChildren();
    elements.statsBreadcrumbs.replaceChildren();
    setElementVisible(elements.statsBreadcrumbs, false);
    setElementVisible(elements.statsOverlay, false);
}

/**
 * Resolve every required DOM element handle from a Document.
 * @param doc - Target Document.
 * @returns Strongly typed RendererElements map.
 */
function resolveRendererElements(doc: Document): RendererElements {
    return {
        audiobookAuthor: requireElement(doc, '#audiobook-author'),
        audiobookBackdrop: requireElement(doc, '#audiobook-backdrop'),
        audiobookBufferingLabel: requireElement(
            doc,
            '#audiobook-buffering-row .audioBufferingLabel'
        ),
        audiobookBufferingRow: requireElement(doc, '#audiobook-buffering-row'),
        audiobookChapterCard: requireElement(doc, '#audiobook-chapter-card'),
        audiobookChapterName: requireElement(doc, '#audiobook-chapter-name'),
        audiobookChapterProgress: requireElement(
            doc,
            '#audiobook-chapter-progress'
        ),
        audiobookContent: requireElement(doc, '.audiobookContent'),
        audiobookCover: requireElement(doc, '#audiobook-cover'),
        audiobookDuration: requireElement(doc, '#audiobook-duration'),
        audiobookPauseBadge: requireElement(doc, '#audiobook-pause-badge'),
        audiobookPill: requireElement(doc, '#audiobook-pill'),
        audiobookPosition: requireElement(doc, '#audiobook-position'),
        audiobookProgress: requireTypedElement(
            doc,
            '#audiobook-progress',
            HTMLProgressElement
        ),
        audiobookRemaining: requireElement(doc, '#audiobook-remaining'),
        audiobookSleepPill: requireElement(doc, '#audiobook-sleep-pill'),
        audiobookSpeedPill: requireElement(doc, '#audiobook-speed-pill'),
        audiobookTitle: requireElement(doc, '#audiobook-title'),
        bootStatus: requireElement(doc, '#boot-status'),
        browseShelf: requireElement(doc, '#browse-shelf'),
        browseShelfHeading: requireElement(doc, '#browse-shelf-heading'),
        browseShelfItems: requireElement(doc, '#browse-shelf-items'),
        criticRating: requireElement(doc, '#critic-rating'),
        criticRatingValue: requireElement(doc, '#critic-rating-value'),
        detailContent: requireElement(doc, '.detailContent'),
        detailImage: requireElement(doc, '.detailImage'),
        detailLogo: requireElement(doc, '.detailLogo'),
        detailsBackdropA: requireElement(doc, '#details-backdrop-a'),
        detailsBackdropB: requireElement(doc, '#details-backdrop-b'),
        detailsSkeleton: requireElement(doc, '#details-skeleton'),
        detailsSkeletonLabel: requireElement(
            doc,
            '#details-skeleton .detailsSkeletonLabel'
        ),
        detailTagline: requireElement(doc, '#detail-tagline'),
        displayName: requireElement(doc, '.displayName'),
        errorBreadcrumbs: requireElement(doc, '#error-breadcrumbs'),
        errorCard: requireElement(doc, '#error-card'),
        errorCountdown: requireElement(doc, '#error-countdown'),
        errorGuidance: requireElement(doc, '#error-guidance'),
        errorHeadline: requireElement(doc, '#error-headline'),
        errorItemChip: requireElement(doc, '#error-item-chip'),
        errorLoaderRow: requireElement(doc, '#error-loader-row'),
        errorScreen: requireElement(doc, '#error-screen'),
        errorSteps: requireElement(doc, '#error-steps'),
        errorTechFooter: requireElement(doc, '#error-tech-footer'),
        errorToast: requireElement(doc, '#error-toast'),
        genres: requireElement(doc, '.genres'),
        liveTvBar: requireElement(doc, '#livetv-bar'),
        liveTvChannelName: requireElement(doc, '#livetv-channel-name'),
        liveTvChannelNumber: requireElement(doc, '#livetv-channel-number'),
        liveTvLiveDot: requireElement(doc, '#livetv-live-pill .liveDot'),
        liveTvLivePill: requireElement(doc, '#livetv-live-pill'),
        liveTvLogo: requireTypedElement(doc, '#livetv-logo', HTMLImageElement),
        liveTvLogoWrap: requireElement(doc, '.liveTvLogoWrap'),
        liveTvProgramTitle: requireElement(doc, '#livetv-program-title'),
        liveTvProgressFill: requireElement(doc, '#livetv-progress-fill'),
        liveTvProgressRow: requireElement(doc, '.liveTvProgressRow'),
        liveTvTimeRange: requireElement(doc, '#livetv-time-range'),
        loadingBackdrop: requireElement(doc, '#loading-backdrop'),
        loadingBadges: requireElement(doc, '#loading-badges'),
        loadingClearLogo: requireTypedElement(
            doc,
            '#loading-clearlogo',
            HTMLImageElement
        ),
        loadingMediaNoun: requireElement(doc, '#loading-media-noun'),
        loadingOverlay: requireElement(doc, '#loading-overlay'),
        loadingPosterCard: requireElement(doc, '#loading-poster-card'),
        loadingPosterImg: requireTypedElement(
            doc,
            '#loading-poster-img',
            HTMLImageElement
        ),
        loadingRecoveryNote: requireElement(doc, '#loading-recovery-note'),
        loadingStatusLabel: requireElement(doc, '#loading-status-label'),
        loadingSubtitle: requireElement(doc, '#loading-subtitle'),
        loadingTagline: requireElement(doc, '#loading-tagline'),
        loadingTitle: requireElement(doc, '#loading-title'),
        loadingTranscodeReason: requireElement(
            doc,
            '#loading-transcode-reason'
        ),
        mediaBadges: requireElement(doc, '#media-badges'),
        miscInfo: requireElement(doc, '#miscInfo'),
        musicAlbum: requireElement(doc, '#music-album'),
        musicArtist: requireElement(doc, '#music-artist'),
        musicBackdrop: requireElement(doc, '#music-backdrop'),
        musicBackdropAlt: requireElement(doc, '#music-backdrop-alt'),
        musicBadge: requireElement(doc, '#music-badge'),
        musicBufferingLabel: requireElement(doc, '#music-buffering-label'),
        musicBufferingRow: requireElement(doc, '#music-buffering-row'),
        musicContent: requireElement(doc, '.musicContent'),
        musicCover: requireElement(doc, '#music-cover'),
        musicCoverAlt: requireElement(doc, '#music-cover-alt'),
        musicDuration: requireElement(doc, '#music-duration'),
        musicLyricActive: requireElement(doc, '#music-lyric-active'),
        musicLyricNext: requireElement(doc, '#music-lyric-next'),
        musicLyricPrev: requireElement(doc, '#music-lyric-prev'),
        musicLyrics: requireElement(doc, '.musicLyrics'),
        musicPauseBadge: requireElement(doc, '#music-pause-badge'),
        musicPausedPill: requireElement(doc, '#music-paused-pill'),
        musicPosition: requireElement(doc, '#music-position'),
        musicProgress: requireTypedElement(
            doc,
            '#music-progress',
            HTMLProgressElement
        ),
        musicQueueHeading: requireElement(doc, '#music-queue-heading'),
        musicQueueList: requireElement(doc, '#music-queue-list'),
        musicQueuePanel: requireElement(doc, '#music-queue-panel'),
        musicRepeatPill: requireElement(doc, '#music-repeat-pill'),
        musicSleepPill: requireElement(doc, '#music-sleep-pill'),
        musicTitle: requireElement(doc, '#music-title'),
        musicTrackCounter: requireElement(doc, '#music-track-counter'),
        musicVisualizer: requireElement(doc, '#music-visualizer'),
        musicYear: requireElement(doc, '#music-year'),
        osdToast: requireElement(doc, '#osd-toast'),
        osdToastDetail: requireElement(doc, '#osd-toast-detail'),
        osdToastDot: requireElement(doc, '#osd-toast-dot'),
        osdToastLabel: requireElement(doc, '#osd-toast-label'),
        osdToastSleepIcon: requireElement(doc, '#osd-toast-sleep-icon'),
        overview: requireElement(doc, '.overview'),
        pauseChapter: requireElement(doc, '#pause-chapter'),
        pauseChapters: requireElement(doc, '#pause-chapters'),
        pauseDimClock: requireElement(doc, '#pause-dim-clock'),
        pauseDimTitle: requireElement(doc, '#pause-dim-title'),
        pauseDuration: requireElement(doc, '#pause-duration'),
        pauseEndsAt: requireElement(doc, '#pause-ends-at'),
        pauseHud: requireElement(doc, '#pause-hud'),
        pauseLogo: requireTypedElement(doc, '#pause-logo', HTMLImageElement),
        pausePosition: requireElement(doc, '#pause-position'),
        pauseProgressFill: requireElement(doc, '#pause-progress-fill'),
        pauseProgressTrack: requireElement(doc, '#pause-progress-track'),
        pauseRateBadge: requireElement(doc, '#pause-rate-badge'),
        pauseRemaining: requireElement(doc, '#pause-remaining'),
        pauseSleepBadge: requireElement(doc, '#pause-sleep-badge'),
        pauseSubOffset: requireElement(doc, '#pause-sub-offset'),
        pauseSubtitle: requireElement(doc, '#pause-subtitle'),
        pauseTimingRow: requireElement(doc, '#pause-timing-row'),
        pauseTitle: requireElement(doc, '#pause-title'),
        pauseTranscodeReason: requireElement(doc, '#pause-transcode-reason'),
        photoAlbum: requireElement(doc, '#photo-album'),
        photoBgA: requireElement(doc, '#photo-bg-a'),
        photoBgB: requireElement(doc, '#photo-bg-b'),
        photoCaptionBar: requireElement(doc, '#photo-caption-bar'),
        photoDate: requireElement(doc, '#photo-date'),
        photoFgA: requireTypedElement(doc, '#photo-fg-a', HTMLImageElement),
        photoFgB: requireTypedElement(doc, '#photo-fg-b', HTMLImageElement),
        photoIndex: requireElement(doc, '#photo-index'),
        photoStatePill: requireElement(doc, '#photo-state-pill'),
        photoTitle: requireElement(doc, '#photo-title'),
        playedOk: requireElement(doc, '#played-indicator-ok'),
        playedValue: requireElement(doc, '#played-indicator-value'),
        progressBar: requireTypedElement(
            doc,
            '.itemProgressBar',
            HTMLProgressElement
        ),
        progressContainer: requireElement(doc, '.detailImageProgressContainer'),
        rebufferBadge: requireElement(doc, '#rebuffer-badge'),
        rebufferCapsule: requireElement(doc, '#rebuffer-capsule'),
        rebufferLabel: requireElement(doc, '#rebuffer-label'),
        rebufferScrim: requireElement(doc, '#rebuffer-scrim'),
        rebufferSublabel: requireElement(doc, '#rebuffer-sublabel'),
        segmentToast: requireElement(doc, '#segment-toast'),
        starRating: requireElement(doc, '#star-rating'),
        starRatingValue: requireElement(doc, '#star-rating-value'),
        statsBody: requireElement(doc, '#stats-body'),
        statsBreadcrumbs: requireElement(doc, '#stats-breadcrumbs'),
        statsOverlay: requireElement(doc, '#stats-overlay'),
        statusChip: requireElement(doc, '#status-chip'),
        statusChipText: requireElement(doc, '#status-chip-text'),
        subtitleCanvas: requireTypedElement(
            doc,
            '#subtitle-canvas',
            HTMLCanvasElement
        ),
        syncPlayBackdrop: requireElement(doc, '#syncplay-backdrop'),
        syncPlayEyebrow: requireElement(doc, '#syncplay-eyebrow'),
        syncPlayGroupName: requireElement(doc, '#syncplay-group-name'),
        syncPlayItemPreview: requireElement(doc, '#syncplay-item-preview'),
        syncPlayItemSubtitle: requireElement(doc, '#syncplay-item-subtitle'),
        syncPlayItemTitle: requireElement(doc, '#syncplay-item-title'),
        syncPlayParticipants: requireElement(doc, '#syncplay-participants'),
        syncPlayStatus: requireElement(doc, '#syncplay-status'),
        trickplayChapter: requireElement(doc, '#trickplay-chapter'),
        trickplayFooter: requireElement(doc, '#trickplay-footer'),
        trickplayPreview: requireElement(doc, '#trickplay-preview'),
        trickplayTime: requireElement(doc, '#trickplay-time'),
        upNextCountdown: requireElement(doc, '#up-next-countdown'),
        upNextOverlay: requireElement(doc, '#up-next-overlay'),
        upNextSubtitle: requireElement(doc, '#up-next-subtitle'),
        upNextThumb: requireElement(doc, '#up-next-thumb'),
        upNextTitle: requireElement(doc, '#up-next-title'),
        waitingBackdrop: requireElement(doc, '#waiting-container-backdrop'),
        waitingBackdropAlt: requireElement(doc, '#waiting-backdrop-alt'),
        waitingClock: requireElement(doc, '#waiting-clock'),
        waitingDate: requireElement(doc, '#waiting-date'),
        waitingDescription: requireElement(doc, '#waiting-description'),
        waitingLabel: requireElement(doc, '#waiting-label'),
        waitingReadyText: requireElement(doc, '#waiting-ready-text'),
        wsReconnectLabel: requireElement(doc, '#ws-reconnect-label'),
        wsReconnectPill: requireElement(doc, '#ws-reconnect-pill')
    };
}

/**
 * Create a pure DOM projection renderer bound to a Document instance.
 * @param doc - Browser or test Document.
 * @param initialDisplaySupported - Initial video display capability flag (updated on CAF READY).
 * @returns Frozen DomRenderer handle.
 */
export function createDomRenderer(
    doc: Document,
    initialDisplaySupported: boolean
): DomRenderer {
    let displaySupported = initialDisplaySupported;

    if (!displaySupported) {
        doc.body.style.display = 'none';
    }

    const elements = resolveRendererElements(doc);
    const faders: RendererFaders = {
        detailsBackdrop: createBackgroundFader(
            [elements.detailsBackdropA, elements.detailsBackdropB],
            'backdropActive',
            DETAILS_BACKDROP_CLEAR_DELAY_MS
        ),
        musicBackdrop: createBackgroundFader(
            [elements.musicBackdrop, elements.musicBackdropAlt],
            'backdropActive',
            MUSIC_BACKDROP_CLEAR_DELAY_MS
        ),
        musicCover: createBackgroundFader(
            [elements.musicCover, elements.musicCoverAlt],
            'backdropActive',
            MUSIC_COVER_CLEAR_DELAY_MS
        ),
        photoBg: createBackgroundFader(
            [elements.photoBgA, elements.photoBgB],
            'photoActive',
            PHOTO_LAYER_CLEAR_DELAY_MS
        ),
        photoFg: createImageFader(
            [elements.photoFgA, elements.photoFgB],
            'photoActive',
            PHOTO_LAYER_CLEAR_DELAY_MS
        ),
        waitingBackdrop: createBackgroundFader(
            [elements.waitingBackdrop, elements.waitingBackdropAlt],
            'backdropActive',
            WAITING_BACKDROP_CLEAR_DELAY_MS
        )
    };
    const images: RendererImages = {
        liveTvLogo: createManagedLogoImage(elements.liveTvLogo, (): void => {
            setVisible(ctx, 'liveTvLogoVisible', elements.liveTvLogo, false);
            setVisible(
                ctx,
                'liveTvLogoWrapVisible',
                elements.liveTvLogoWrap,
                false
            );
        }),
        loadingClearLogo: createManagedLogoImage(
            elements.loadingClearLogo,
            (): void => {
                setVisible(
                    ctx,
                    'loadingClearLogoVisible',
                    elements.loadingClearLogo,
                    false
                );
                setVisible(
                    ctx,
                    'loadingTitleVisible',
                    elements.loadingTitle,
                    true
                );
            }
        ),
        loadingPoster: createManagedPosterImage(
            elements.loadingPosterCard,
            elements.loadingPosterImg
        ),
        pauseLogo: createManagedLogoImage(elements.pauseLogo, (): void => {
            setVisible(ctx, 'pauseLogoVisible', elements.pauseLogo, false);
        })
    };
    const ctx: RendererContext = {
        cache: createRenderCache(),
        doc,
        elements,
        faders,
        images,
        loadingDissolve: { timer: null }
    };

    return Object.freeze({
        dispose: (preserveShutdownCurtain = false): void => {
            disposeRendererContext(ctx, preserveShutdownCurtain);
        },
        getSubtitleCanvas: (): HTMLCanvasElement => elements.subtitleCanvas,
        preloadImage: (
            url: string | null,
            signal?: AbortSignal
        ): Promise<string | null> => {
            if (!displaySupported) {
                return Promise.resolve(null);
            }

            return preloadImageWithAbort(doc, url, signal);
        },
        render: (viewModel: ReceiverViewModel): void => {
            if (!displaySupported) {
                return;
            }

            const waitingBackdropCss = viewModel.showAmbientFanart
                ? formatSafeCssUrl(viewModel.waiting.imageUrl)
                : '';
            const isBrandedIdle =
                viewModel.mode === 'waiting' && waitingBackdropCss.length === 0;
            const trickplayCss = viewModel.trickplay
                ? formatSafeCssUrl(viewModel.trickplay.url, true)
                : '';
            const segmentToastText = viewModel.segmentToast ?? '';
            const hudBottomActive =
                viewModel.mode === 'playback' &&
                (viewModel.pauseHud !== null ||
                    viewModel.liveTv !== null ||
                    trickplayCss.length > 0 ||
                    segmentToastText.length > 0 ||
                    viewModel.upNext !== null);

            const prevMode = ctx.cache.strings.get('bodyMode');

            renderBodyState(ctx, viewModel, isBrandedIdle, hudBottomActive);
            renderBootAndWaiting(ctx, viewModel, waitingBackdropCss);
            renderLoading(ctx, viewModel, prevMode);
            renderDetails(ctx, viewModel);
            renderMusic(ctx, viewModel);
            renderAudiobook(ctx, viewModel);
            renderPhoto(ctx, viewModel);
            renderSyncPlayLobby(ctx, viewModel);
            renderErrorUi(ctx, viewModel);
            renderPauseHud(ctx, viewModel);
            renderLiveTvBar(ctx, viewModel);
            renderRebufferCapsule(ctx, viewModel);
            renderGlobalTopOverlays(ctx, viewModel, isBrandedIdle);
            renderPlaybackOverlays(
                ctx,
                viewModel,
                trickplayCss,
                segmentToastText
            );
        },
        setDeviceUiCapabilities: (caps: CastDeviceUiCapabilities): void => {
            doc.body.classList.toggle('is-lite', caps.castLiteOnly);
            doc.body.classList.toggle('is-touch', caps.touchInputSupported);
            doc.body.classList.toggle('is-dpad', caps.dpadInputSupported);
        },
        setDisplaySupported: (supported: boolean): void => {
            displaySupported = supported;
            doc.body.style.display = supported ? '' : 'none';
        }
    });
}
