import {
    parseAssAlphaLiteral,
    parseInlineAssColor,
    parseNumberList,
    type AssTransform
} from './assStyles';

export interface TransformColorBaseline {
    readonly outlineColor: string;
    readonly primaryColor: string;
}

interface MutableTransformTarget {
    alpha?: number;
    border?: number;
    fontSize?: number;
    outlineColor?: string;
    primaryAlpha?: number;
    primaryColor?: string;
    rotationZ?: number;
    scaleX?: number;
    scaleY?: number;
    shadow?: number;
}

interface ParsedTransformTiming {
    readonly accel: number;
    readonly t1Ms: number | null;
    readonly t2Ms: number | null;
}

/**
 * Tokenize an ASS override block (contents inside {...}) while balancing nested parentheses.
 * Keeps nested \t(...) animations intact as a single token so inner modifiers never leak statically.
 * @param tagBlock - Raw override block contents excluding surrounding braces.
 * @returns Array of trimmed tag tokens without leading backslashes.
 */
export function tokenizeAssTags(tagBlock: string): string[] {
    const tokens: string[] = [];
    let current = '';
    let parenDepth = 0;
    let inTag = false;

    for (let index = 0; index < tagBlock.length; index += 1) {
        const ch = tagBlock.charAt(index);

        if (ch === '\\' && parenDepth === 0) {
            if (inTag) {
                const trimmed = current.trim();

                if (trimmed.length > 0) {
                    tokens.push(trimmed);
                }
            }

            inTag = true;
            current = '';
            continue;
        }

        if (!inTag) {
            continue;
        }

        if (ch === '(') {
            parenDepth += 1;
        } else if (ch === ')' && parenDepth > 0) {
            parenDepth -= 1;
        }

        current += ch;
    }

    if (inTag) {
        const trimmed = current.trim();

        if (trimmed.length > 0) {
            tokens.push(trimmed);
        }
    }

    return tokens;
}

/**
 * Parse the optional numeric timing prefix (accel | t1,t2 | t1,t2,accel) of a \t(...) tag.
 * @param prefix - Substring before the first modifier backslash inside \t(...).
 * @returns ParsedTransformTiming or null when malformed or accel <= 0.
 */
function parseTransformTiming(prefix: string): ParsedTransformTiming | null {
    if (prefix.length === 0) {
        return { accel: 1, t1Ms: null, t2Ms: null };
    }

    const cleanedPrefix = prefix.endsWith(',') ? prefix.slice(0, -1) : prefix;
    const numbers = parseNumberList(cleanedPrefix);

    if (numbers === null) {
        return null;
    }

    let t1Ms: number | null = null;
    let t2Ms: number | null = null;
    let accel = 1;

    if (numbers.length === 1) {
        accel = Number(numbers[0]);
    } else if (numbers.length === 2) {
        t1Ms = Number(numbers[0]);
        t2Ms = Number(numbers[1]);
    } else if (numbers.length === 3) {
        t1Ms = Number(numbers[0]);
        t2Ms = Number(numbers[1]);
        accel = Number(numbers[2]);
    } else {
        return null;
    }

    return accel > 0 ? { accel, t1Ms, t2Ms } : null;
}

/**
 * Apply one color/alpha modifier token from inside \t(...) onto a mutable transform target.
 * @param token - Modifier token without leading backslash.
 * @param baseline - Active primary/outline colors for RGB alpha preservation.
 * @param target - Mutable target map collecting parsed properties.
 * @returns True when the modifier token was supported and applied.
 */
function applyTransformColorOrAlphaModifier(
    token: string,
    baseline: TransformColorBaseline,
    target: MutableTransformTarget
): boolean {
    if (token.startsWith('alpha')) {
        const parsed = parseAssAlphaLiteral(token.slice(5));

        if (parsed !== null) {
            target.alpha = parsed;

            return true;
        }

        return false;
    }

    if (token.startsWith('1a')) {
        const parsed = parseAssAlphaLiteral(token.slice(2));

        if (parsed !== null) {
            target.primaryAlpha = parsed;

            return true;
        }

        return false;
    }

    if (token.startsWith('1c') || token.startsWith('c')) {
        const rawColor = token.startsWith('1c')
            ? token.slice(2)
            : token.slice(1);
        const parsedColor = parseInlineAssColor(
            rawColor,
            baseline.primaryColor
        );

        if (parsedColor !== null) {
            target.primaryColor = parsedColor;

            return true;
        }

        return false;
    }

    if (token.startsWith('3c')) {
        const parsedColor = parseInlineAssColor(
            token.slice(2),
            baseline.outlineColor
        );

        if (parsedColor !== null) {
            target.outlineColor = parsedColor;

            return true;
        }
    }

    return false;
}

/**
 * Apply one numeric geometry/font modifier token from inside \t(...) onto a mutable transform target.
 * @param token - Modifier token without leading backslash.
 * @param target - Mutable target map collecting parsed properties.
 * @returns True when the modifier token was supported and applied.
 */
function applyTransformMetricModifier(
    token: string,
    target: MutableTransformTarget
): boolean {
    if (/^fscx\d+(?:\.\d+)?$/.test(token)) {
        target.scaleX = Number(token.slice(4));

        return true;
    }

    if (/^fscy\d+(?:\.\d+)?$/.test(token)) {
        target.scaleY = Number(token.slice(4));

        return true;
    }

    if (/^fs\d+(?:\.\d+)?$/.test(token)) {
        const size = Number(token.slice(2));

        if (size > 0) {
            target.fontSize = size;

            return true;
        }

        return false;
    }

    if (/^(?:frz|fr)-?\d+(?:\.\d+)?$/.test(token)) {
        const numPart = token.startsWith('frz')
            ? token.slice(3)
            : token.slice(2);

        target.rotationZ = Number(numPart);

        return true;
    }

    if (/^bord\d+(?:\.\d+)?$/.test(token)) {
        target.border = Number(token.slice(4));

        return true;
    }

    if (/^shad\d+(?:\.\d+)?$/.test(token)) {
        target.shadow = Number(token.slice(4));

        return true;
    }

    return false;
}

/**
 * Parse a \t([t1,t2,[accel,]]\modifiers) override tag into a structured AssTransform.
 * @param inner - Substring inside \t(...).
 * @param baseline - Active primary/outline colors used to preserve RGB alpha on inline color targets.
 * @returns Frozen AssTransform or null when malformed or containing no supported modifiers.
 */
export function parseTransformTag(
    inner: string,
    baseline: TransformColorBaseline
): AssTransform | null {
    const backslashIdx = inner.indexOf('\\');

    if (backslashIdx === -1) {
        return null;
    }

    const timing = parseTransformTiming(inner.slice(0, backslashIdx).trim());

    if (timing === null) {
        return null;
    }

    const modifierTokens = tokenizeAssTags(inner.slice(backslashIdx));
    const mutableTarget: MutableTransformTarget = {};
    let hasTarget = false;

    for (const token of modifierTokens) {
        if (
            applyTransformColorOrAlphaModifier(
                token,
                baseline,
                mutableTarget
            ) ||
            applyTransformMetricModifier(token, mutableTarget)
        ) {
            hasTarget = true;
        }
    }

    if (!hasTarget) {
        return null;
    }

    return Object.freeze({
        accel: timing.accel,
        t1Ms: timing.t1Ms,
        t2Ms: timing.t2Ms,
        target: Object.freeze(mutableTarget)
    });
}
