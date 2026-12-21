import { t, type SupportedLocale } from '../../domain/i18n';
import { CUSTOM_ACCENT_PROPS, EMPTY_STRING_LIST } from './constants';
import { formatSafeCssUrl } from './imageHelpers';
import type { RenderCache, RendererContext } from './types';

const ACCENT_BADGE_RE = /\b(?:4K|HDR|HDR10|HLG|DV|Dolby|Atmos|FLAC)\b|HDR10\+/i;
const CUSTOM_ACCENT_HEX_RE = /^#[0-9A-Fa-f]{6}$/;

/**
 * Create an empty map-backed render cache for zero-thrash DOM diffing.
 * @returns Fresh RenderCache instance.
 */
export function createRenderCache(): RenderCache {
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
export function requireElement(doc: Document, selector: string): HTMLElement {
    const element = doc.querySelector<HTMLElement>(selector);

    if (element === null) {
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
export function requireTypedElement<T extends HTMLElement>(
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
 * Clamp a numeric percentage value to the finite [0, 100] range.
 * @param value - Raw percentage number.
 * @returns Finite number clamped to [0, 100].
 */
export function clampPercent(value: number): number {
    return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
}

/**
 * Determine whether a media badge label represents a highlighted premium format (4K, HDR, Dolby, Atmos, FLAC).
 * @param badge - Media badge text.
 * @returns True when the badge should receive accent styling.
 */
export function isAccentBadge(badge: string): boolean {
    return ACCENT_BADGE_RE.test(badge);
}

/**
 * Compare two readonly string lists for exact element-by-element equality.
 * @param previous - Previously rendered string list or undefined.
 * @param next - Incoming string list.
 * @returns True when both lists have the exact same length and items.
 */
export function areStringListsEqual(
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
export function setElementVisible(
    element: HTMLElement,
    visible: boolean
): void {
    element.classList.toggle('d-none', !visible);
}

/**
 * Activate exactly one mutually exclusive class from a known list on an element.
 * @param element - Target HTMLElement.
 * @param classes - Complete list of mutually exclusive class names.
 * @param activeClass - Single class name to enable.
 */
export function setExclusiveClass(
    element: HTMLElement,
    classes: readonly string[],
    activeClass: string
): void {
    for (const cls of classes) {
        element.classList.toggle(cls, cls === activeClass);
    }
}

/**
 * Cache-diff and update textContent on an element.
 * @param ctx - RendererContext.
 * @param key - Unique cache key.
 * @param element - Target HTMLElement.
 * @param value - Next text content.
 */
export function setText(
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
 * Cache-diff and toggle d-none visibility using a RenderCache directly (avoiding context capture).
 * @param cache - RenderCache instance.
 * @param key - Unique cache key.
 * @param element - Target HTMLElement.
 * @param visible - True to display, false to hide.
 */
export function setVisibleWithCache(
    cache: RenderCache,
    key: string,
    element: HTMLElement,
    visible: boolean
): void {
    if (cache.booleans.get(key) !== visible) {
        setElementVisible(element, visible);
        cache.booleans.set(key, visible);
    }
}

/**
 * Cache-diff and toggle d-none visibility on an element.
 * @param ctx - RendererContext.
 * @param key - Unique cache key.
 * @param element - Target HTMLElement.
 * @param visible - True to display, false to hide.
 */
export function setVisible(
    ctx: RendererContext,
    key: string,
    element: HTMLElement,
    visible: boolean
): void {
    setVisibleWithCache(ctx.cache, key, element, visible);
}

/**
 * Cache-diff and toggle an arbitrary CSS modifier class on an element.
 * @param ctx - RendererContext.
 * @param key - Unique cache key.
 * @param element - Target HTMLElement.
 * @param className - CSS class name to toggle.
 * @param active - True to add, false to remove.
 */
export function setClassFlag(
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
export function setExclusive(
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
export function setBackground(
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
 * Cache-diff and set an HTML attribute string on an element.
 * @param ctx - RendererContext.
 * @param key - Unique cache key.
 * @param element - Target HTMLElement.
 * @param attrName - Attribute name.
 * @param value - Attribute value string.
 */
export function setAttributeText(
    ctx: RendererContext,
    key: string,
    element: HTMLElement,
    attrName: string,
    value: string
): void {
    if (ctx.cache.strings.get(key) !== value) {
        element.setAttribute(attrName, value);
        ctx.cache.strings.set(key, value);
    }
}

/**
 * Cache-diff and set a clamped 0-100 progress value on an HTMLProgressElement.
 * @param ctx - RendererContext.
 * @param key - Unique cache key.
 * @param element - Target HTMLProgressElement.
 * @param percent - Raw progress percentage.
 */
export function setProgressValue(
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
export function setWidthPercent(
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
 * Remove all inline custom accent CSS custom properties from document.body so the active data-theme preset applies.
 * @param body - Target document.body element.
 */
export function clearCustomAccentProperties(body: HTMLElement): void {
    for (const prop of CUSTOM_ACCENT_PROPS) {
        body.style.removeProperty(prop);
    }
}

/**
 * Validate, deduplicate, and apply or clear custom accent CSS custom properties on document.body.
 * @param ctx - RendererContext.
 * @param rawHex - Candidate `#RRGGBB` hex string or empty string to restore theme default.
 */
export function applyCustomAccentHex(
    ctx: RendererContext,
    rawHex: string
): void {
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
 * Render deduplicated diagnostic breadcrumbs into a container using safe DOM nodes.
 * @param ctx - RendererContext.
 * @param cacheKey - Unique cache key prefix for list and visibility diffing.
 * @param container - Target breadcrumbs container element.
 * @param breadcrumbs - Formatted breadcrumb lines to display.
 * @param locale - Active SupportedLocale for section heading.
 */
export function renderBreadcrumbsList(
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
